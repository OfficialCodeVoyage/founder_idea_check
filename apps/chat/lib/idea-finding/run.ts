import type { ModelCall } from "@/lib/ai/model-call";
import { isDeclinedCall } from "@/lib/ai/refused-reply";
import { TimeLimitError, withTimeLimit } from "@/lib/utils/time-limit";
import { findCommonDomains } from "./address";
import { classifySignals, type PainPoint } from "./classify";
import { clusterThemes } from "./cluster";
import {
  IDEA_FINDING_SOURCES,
  type MarketReading,
  type ReadingDeps,
  readMarket,
  type SourceSettings,
} from "./harvest";
import { planMarket } from "./plan";
import { relevanceOf } from "./relevance";
import { rankCandidates, uniqueSignals } from "./score";
import { synthesiseThemes } from "./synthesise";
import {
  type IdeaFindingPlan,
  type IdeaFindingResult,
  MAX_CANDIDATES,
  MIN_CANDIDATE_QUOTES,
  type ProblemCandidate,
  type QuotedSignal,
} from "./types";
import { isQuotable, type RunSignal } from "./verify-quote";

/**
 * ONE RUN OF MARKET IDEA FINDING: plan, check the communities, fetch, drop
 * duplicates, keep what is relevant, classify, cluster, synthesise, verify the
 * quotes, rank.
 *
 * Everything that touches the world is handed in (the model, the embeddings, the
 * sidecar, the clock and the waiting), so this imports no "ai", no environment
 * and no database, and runs whole with fakes. `app/actions/idea-finding.ts`
 * supplies the real ones, charges the spend and stores the result.
 *
 * WHAT IT NEVER DOES. It writes no `ProjectFact`, and nothing it returns is read
 * by the gate, the extractor or the interviewer (ADR-0007). A stranger's post
 * reaches a model as data only, and every link, date and quote in the result
 * comes from what was fetched, never from a model's answer.
 */

/** The closest to a pain query. How many were not read is reported (`leftOut`). */
const MAX_CLASSIFIED = 300;
/** One model call each. The most in twelve real runs was 14. */
const MAX_THEMES = 15;
/**
 * With fewer posts read than this, finding nothing says nothing about the market.
 * In a market that Hacker News covers, about a third of what is read names a
 * problem, so 50 posts would have brought some 15.
 */
const MIN_READ_TO_SAY_NONE = 50;

/**
 * How long each step may take. They run one after another and each is bounded, so
 * a run ends within about five minutes, with what it has by then.
 */
export type RunTimeLimits = {
  planMs: number;
  /** The check of the communities and both sources, together. */
  readMs: number;
  /** Each of the two uses. */
  embedMs: number;
  /** One batch, and one write-up. They run side by side. */
  classifyMs: number;
  synthesiseMs: number;
  /** After a limit a call is told to stop, and has this long to do it. */
  graceMs: number;
};

export const RUN_TIME_LIMITS: RunTimeLimits = {
  planMs: 20_000,
  readMs: 150_000,
  embedMs: 20_000,
  classifyMs: 45_000,
  synthesiseMs: 40_000,
  graceMs: 5000,
};

export type IdeaFindingStep =
  | "plan"
  | "fetch"
  | "relevance"
  | "classify"
  | "cluster"
  | "synthesise"
  | "rank";

/** One vector for each text, in the same order. Rejects otherwise. */
export type EmbedTexts = (
  texts: string[],
  abortSignal: AbortSignal
) => Promise<number[][]>;

export type IdeaFindingDeps = ReadingDeps & {
  planCall: ModelCall;
  classifyCall: ModelCall;
  synthesiseCall: ModelCall;
  embed: EmbedTexts;
  /** Every fault, for the caller's log. The founder sees a sentence instead. */
  onProblem?: (error: unknown, problem: { step: IdeaFindingStep }) => void;
  timeLimits?: RunTimeLimits;
};

export type IdeaFindingInput = {
  market: string;
  sources: SourceSettings;
  /** `./classify.ts::readRubricBands`. */
  rubric: string;
};

/**
 * `ok: false` names the step that failed and says why, in whole sentences. A run
 * that found nothing is `ok`: it has no candidates, and `result.thinReason` says
 * what that does and does not mean.
 */
export type IdeaFindingOutcome =
  | { ok: true; result: IdeaFindingResult; candidates: ProblemCandidate[] }
  | { ok: false; step: IdeaFindingStep; detail: string };

/** A run that has to stop. Its message is shown to the founder as it is. */
class RunStoppedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunStoppedError";
  }
}

const STEP_FAILED: Record<IdeaFindingStep, string> = {
  plan: "The AI could not plan the search, so nothing was read",
  fetch: "The posts could not be read",
  relevance:
    "The posts were fetched, but they could not be compared with the market",
  classify: "The posts were fetched, but the AI could not read them",
  cluster:
    "The posts were read, but the problems in them could not be compared with each other",
  synthesise:
    "Problems were found in the posts, but the AI could not write them up",
  rank: "Problems were found in the posts, but they could not be put in order",
};

/** PURE. Never quotes the error itself: one can carry a URL or a key. */
function explainFailure(step: IdeaFindingStep, error: unknown): string {
  if (error instanceof RunStoppedError) {
    return error.message;
  }
  let why = "a call failed or its answer could not be used";
  if (error instanceof TimeLimitError) {
    why = "it took too long";
  } else if (isDeclinedCall(error)) {
    why = "the model declined to answer";
  }
  return `${STEP_FAILED[step]}: ${why}. Try again in a few minutes.`;
}

/** Runs a call under a limit, and says so when the limit is what ended it. */
async function limited<T>(
  { limitMs, graceMs }: { limitMs: number; graceMs: number },
  run: (abortSignal: AbortSignal) => Promise<T>
): Promise<T> {
  let limit: AbortSignal | undefined;
  try {
    return await withTimeLimit({
      graceMs,
      limitMs,
      run: (abortSignal) => {
        limit = abortSignal;
        return run(abortSignal);
      },
    });
  } catch (error) {
    // A call that obeys the signal rejects with an error of its own.
    throw limit?.aborted ? new TimeLimitError(limitMs) : error;
  }
}

/** PURE. No date is the oldest; then by url, so no order of arrival matters. */
function newestFirst(a: RunSignal, b: RunSignal): number {
  const time = ({ signal }: RunSignal) =>
    Date.parse(signal.publishedAt ?? "") || 0;
  return (
    time(b) - time(a) ||
    Number(a.signal.url > b.signal.url) - Number(a.signal.url < b.signal.url)
  );
}

/** PURE. What a signal is compared by: its author's words, not its thread's. */
function wordsOf({ signal, kind }: RunSignal): string {
  return kind === "comment"
    ? signal.snippet
    : `${signal.title}\n${signal.snippet}`;
}

/** PURE. Each quoted signal once, for `IdeaFindingRun.result`. */
function toQuotedSignals(
  candidates: readonly ProblemCandidate[],
  signals: readonly RunSignal[]
): QuotedSignal[] {
  const readAt = new Map(signals.map((read) => [read.signal.url, read]));
  const quoted = new Map<string, QuotedSignal>();
  for (const quote of candidates.flatMap(({ quotes }) => quotes)) {
    const { community, publishedAt, sourceId, threadId, url } = quote;
    const read = readAt.get(url);
    if (read) {
      const { title, snippet } = read.signal;
      quoted.set(url, {
        community,
        kind: read.kind,
        publishedAt,
        snippet,
        sourceId,
        threadId,
        title,
        url,
      });
    }
  }
  return [...quoted.values()];
}

const END_MARK = /[.!?]\s*$/;

/** PURE. A reason ends with whatever a failed connection said. */
function asSentence(detail: string): string {
  return END_MARK.test(detail) ? detail.trim() : `${detail.trim()}.`;
}

/** PURE. "1 post or comment", "12 posts and comments". */
function countPosts(count: number): string {
  return count === 1 ? "1 post or comment" : `${count} posts and comments`;
}

/**
 * PURE. Why a run has no candidate and none was even proposed. "NO PROBLEM WAS
 * FOUND" IS SAID ONLY WHEN ENOUGH WAS READ TO SAY IT. Everything else says how
 * little was read, because the two send a founder in opposite directions.
 */
function explainNone({
  found,
  relevant,
  read,
  pains,
  lost,
  uncompared,
  unusable,
}: {
  /** Posts that could be quoted. */
  found: number;
  relevant: number;
  /** Posts the model read. */
  read: number;
  pains: number;
  /** Problems the model could not write up. */
  lost: number;
  /** Posts with a problem that no write-up was shown. */
  uncompared: number;
  /** Posts said to have a problem, in an answer that could not be used. */
  unusable: number;
}): string {
  const notAFinding =
    "This is not a finding that the market has no problems. Try other words for it.";
  if (found === 0) {
    // Not "the sources had none": one of them may not have been read at all.
    return `No post or comment that could be quoted came back for this search. ${notAFinding}`;
  }
  if (relevant === 0) {
    return `${countPosts(found)} came back and none was close to the problems searched for, so none was read. ${notAFinding}`;
  }
  if (read < MIN_READ_TO_SAY_NONE) {
    return `Only ${countPosts(read)} could be read, too few to say whether this market has problems worth testing. ${notAFinding}`;
  }
  if (lost > 0) {
    return `Problems were found in the ${countPosts(read)} that were read, but none could be written up. ${notAFinding}`;
  }
  if (uncompared > 0) {
    return `The AI saw a problem in ${pains} of the ${countPosts(read)} that were read, but did not compare ${uncompared} of them with the others. ${notAFinding}`;
  }
  if (unusable > 0) {
    const seen = `The AI saw a problem in ${pains + unusable} of the ${countPosts(read)} that were read`;
    return pains === 0
      ? `${seen}, but none of its answers could be used, so there is nothing to show. ${notAFinding}`
      : `${seen}, but ${unusable} of its answers could not be used and the others do not show one problem ${MIN_CANDIDATE_QUOTES} times. ${notAFinding}`;
  }
  return pains === 0
    ? `No problem was found in the ${countPosts(read)} that were read.`
    : `No single problem was described in ${MIN_CANDIDATE_QUOTES} or more of the ${countPosts(read)} that were read.`;
}

/** PURE. Few candidates out of few posts is not a small market. */
function withReadCount(thinReason: string | null, read: number): string | null {
  return thinReason !== null && read < MIN_READ_TO_SAY_NONE
    ? `${thinReason} Only ${countPosts(read)} could be read, so there may be more.`
    : thinReason;
}

function describeGaps({
  unread,
  unusable,
  asked,
  lost,
  notShown,
  problems,
  uncompared,
}: {
  unread: number;
  unusable: number;
  asked: number;
  lost: number;
  /** Problems that passed the checks and did not fit on the list. */
  notShown: number;
  problems: number;
  uncompared: number;
}): string[] {
  const gaps: string[] = [];
  if (unread > 0) {
    gaps.push(
      `The AI could not read ${unread} of ${countPosts(asked)}, so a problem in them may be missing.`
    );
  }
  if (unusable > 0) {
    gaps.push(
      `The AI saw a problem in ${countPosts(unusable)}, but its answer on ${unusable === 1 ? "it" : "them"} could not be used, so a problem may be missing.`
    );
  }
  if (uncompared > 0) {
    gaps.push(
      `The AI saw a problem in ${countPosts(uncompared)} more than it could compare, so a problem may be missing.`
    );
  }
  if (lost > 0) {
    gaps.push(
      `The AI could not write up ${lost} of the ${problems} problems it found, so they are missing here.`
    );
  }
  if (notShown > 0) {
    gaps.push(
      `${notShown} more ${notShown === 1 ? "problem" : "problems"} passed the checks with a lower score, and the list holds ${MAX_CANDIDATES}.`
    );
  }
  return gaps;
}

type Steps = {
  deps: IdeaFindingDeps;
  input: IdeaFindingInput;
  limits: RunTimeLimits;
  /** Names the step that is running, and gives the sink for its faults. */
  start: (step: IdeaFindingStep) => (error: unknown) => void;
};

async function makePlan({
  deps,
  input,
  limits,
  start,
}: Steps): Promise<IdeaFindingPlan> {
  start("plan");
  const plan = await planMarket(
    (request) =>
      limited({ graceMs: limits.graceMs, limitMs: limits.planMs }, (signal) =>
        deps.planCall({ ...request, abortSignal: signal })
      ),
    input.market
  );
  if (plan.painQueries.length === 0) {
    throw new RunStoppedError(
      "The AI could not work out what to search for in this market, so nothing was read. Name the market in other words, such as the kind of business."
    );
  }
  return plan;
}

async function fetchPosts(
  { deps, input, limits, start }: Steps,
  plan: IdeaFindingPlan
): Promise<MarketReading> {
  start("fetch");
  const { failed, ...reading } = await readMarket(deps, {
    graceMs: limits.graceMs,
    market: input.market,
    plan,
    readMs: limits.readMs,
    sources: input.sources,
  });
  if (reading.signals.length === 0 && failed.length > 0) {
    const why = IDEA_FINDING_SOURCES.flatMap(({ id }) => {
      // The first is enough: a source that is down fails every read alike.
      const failure = failed.find((one) => one.sourceId === id);
      return failure ? [asSentence(failure.detail)] : [];
    });
    throw new RunStoppedError(
      `No post could be read, so this run says nothing about the market. ${why.join(" ")}`
    );
  }
  return reading;
}

function embedWithin({ deps, limits }: Steps, texts: string[]) {
  return limited(
    { graceMs: limits.graceMs, limitMs: limits.embedMs },
    (abortSignal) => deps.embed(texts, abortSignal)
  );
}

/** The signals close enough to a pain query, the closest first. */
async function keepRelevant(
  steps: Steps,
  { queries, signals }: { queries: string[]; signals: RunSignal[] }
): Promise<RunSignal[]> {
  steps.start("relevance");
  if (signals.length === 0) {
    return [];
  }
  // One use of the embeddings for both, the queries first.
  const vectors = await embedWithin(steps, [
    ...queries,
    ...signals.map(wordsOf),
  ]);
  const queryVectors = vectors.slice(0, queries.length);
  return (
    signals
      .flatMap((signal, index) => {
        const relevance = relevanceOf(
          vectors[queries.length + index],
          queryVectors
        );
        return relevance === null ? [] : [{ relevance, signal }];
      })
      // Stable, so equally close ones stay newest first.
      .toSorted((a, b) => b.relevance - a.relevance)
      .map(({ signal }) => signal)
  );
}

/** Themes with enough posts for a candidate, the largest first. */
async function findThemes(
  steps: Steps,
  pains: readonly PainPoint[]
): Promise<{
  themes: PainPoint[][];
  /** Posts in the themes over `MAX_THEMES`. */
  unread: number;
}> {
  steps.start("cluster");
  if (pains.length < MIN_CANDIDATE_QUOTES) {
    return { themes: [], unread: 0 };
  }
  const vectors = await embedWithin(
    steps,
    pains.map(({ pain }) => pain)
  );
  const themes = clusterThemes(
    pains.map((point, index) => ({
      key: point.read.signal.url,
      point,
      vector: vectors[index],
    }))
  )
    // A smaller theme can never have its three quotes, so no call is spent on it.
    .filter((theme) => theme.length >= MIN_CANDIDATE_QUOTES)
    .map((theme) => theme.map(({ point }) => point));
  return {
    themes: themes.slice(0, MAX_THEMES),
    unread: themes.slice(MAX_THEMES).flat().length,
  };
}

/** The steps in order. Throws what a step throws. */
async function runSteps(
  steps: Steps
): Promise<Extract<IdeaFindingOutcome, { ok: true }>> {
  const { deps, input, limits, start } = steps;
  const { market, rubric } = input;
  const { graceMs } = limits;

  const plan = await makePlan(steps);
  const reading = await fetchPosts(steps, plan);

  // Newest first, so that of two copies the newest stays, and of equally close
  // posts the newest is read. What can never be quoted goes before that, or it
  // could be the copy that stays.
  const found = uniqueSignals(
    reading.signals.filter(isQuotable).toSorted(newestFirst)
  );
  // All of them, whatever their date: comparing one costs almost nothing, and only
  // that tells whether an older post is worth more than a newer one.
  const relevant = await keepRelevant(steps, {
    queries: plan.painQueries,
    signals: found,
  });
  const toRead = relevant.slice(0, MAX_CLASSIFIED);

  const { pains, unread, unusable } = await classifySignals(
    {
      ask: (request) =>
        limited({ graceMs, limitMs: limits.classifyMs }, (abortSignal) =>
          deps.classifyCall({ ...request, abortSignal })
        ),
      onProblem: start("classify"),
    },
    { market, rubric, signals: toRead }
  );

  const { themes, unread: inOtherThemes } = await findThemes(steps, pains);
  const {
    proposed,
    lost,
    unread: overThePrompt,
  } = await synthesiseThemes(
    {
      ask: (request) =>
        limited({ graceMs, limitMs: limits.synthesiseMs }, (abortSignal) =>
          deps.synthesiseCall({ ...request, abortSignal })
        ),
      onProblem: start("synthesise"),
    },
    // From everything that came back, not only what was read: whether a name is
    // common does not depend on what the posts are about.
    { commonDomains: findCommonDomains(found), market, themes }
  );

  start("rank");
  const { candidates, thinReason, notShown } = rankCandidates(proposed);
  const read = toRead.length - unread;
  const uncompared = inOtherThemes + overThePrompt;
  return {
    ok: true,
    candidates,
    result: {
      communities: reading.communities,
      gaps: [
        ...reading.gaps,
        ...describeGaps({
          asked: toRead.length,
          lost,
          notShown,
          problems: proposed.length + lost,
          uncompared,
          unread,
          unusable,
        }),
      ],
      lanes: reading.lanes,
      leftOut: relevant.length - toRead.length,
      plan,
      quotedSignals: toQuotedSignals(candidates, toRead),
      thinReason:
        proposed.length > 0
          ? withReadCount(thinReason, read)
          : explainNone({
              found: found.length,
              lost,
              pains: pains.length,
              read,
              relevant: relevant.length,
              uncompared,
              unusable,
            }),
    },
  };
}

/**
 * Never throws. A step that fails ends the run, with its name and a reason; what
 * only part of a step missed is in the result (`lanes`, `communities`, `gaps`,
 * `leftOut`) and the run carries on.
 */
export async function runIdeaFinding(
  deps: IdeaFindingDeps,
  input: IdeaFindingInput
): Promise<IdeaFindingOutcome> {
  let running: IdeaFindingStep = "plan";
  try {
    return await runSteps({
      deps,
      input,
      limits: deps.timeLimits ?? RUN_TIME_LIMITS,
      start: (step) => {
        running = step;
        return (error) => deps.onProblem?.(error, { step });
      },
    });
  } catch (error) {
    deps.onProblem?.(error, { step: running });
    return { ok: false, step: running, detail: explainFailure(running, error) };
  }
}
