import {
  decideProviderGate,
  type HarvestDeps,
  runSignalHarvest,
  sanitizeSignals,
} from "@/lib/signals/provider";
import { ARCTIC_SHIFT, HACKERNEWS } from "@/lib/signals/providers";
import type {
  CommunityAnswer,
  CommunityCheckOutcome,
} from "@/lib/signals/sidecar";
import type {
  DemandSignal,
  DeploymentMode,
  ProviderDescriptor,
  SignalFailure,
  SignalQuery,
} from "@/lib/signals/types";
import { TimeLimitError, withTimeLimit } from "@/lib/utils/time-limit";
import { describeLanes } from "@/tools/platform/deep-research/lane-report";
import {
  droppedNote,
  LANE_GAVE_UP,
  noAnswerWhy,
  notReachedNote,
  notReadFailure,
  OUT_OF_TIME,
  OVER_THE_CAP,
  sourceOffNote,
  unansweredNote,
} from "./lane-notes";
import type {
  CheckedCommunity,
  IdeaFindingPlan,
  IdeaFindingResult,
} from "./types";
import type { RunSignal } from "./verify-quote";

/**
 * READING THE TWO SOURCES: which communities are real, then their newest posts
 * and comments, and beside that Hacker News, query by query. No model.
 *
 * THE ARCHIVE IS A FREE SERVICE THAT IS OFTEN DOWN. It is asked one call at a
 * time, left alone when it says so, and not asked at all once `readMs` is over.
 * What was missed is returned by name, never as "nothing there". Never throws.
 */

/** The sources a run reads. `./types.ts::IDEA_FINDING_SOURCE_IDS` stores them. */
export const IDEA_FINDING_SOURCES: readonly ProviderDescriptor[] = [
  HACKERNEWS,
  ARCTIC_SHIFT,
];

const MAX_COMMUNITIES = 6;
const SIGNALS_PER_COMMUNITY_READ = 100;
/**
 * With 25, 80 posts on DevOps were close enough to read; with 100, 236. A post that
 * is not costs its embedding only: 850 of them, 0.15 cents.
 */
const HITS_PER_HACKERNEWS_SEARCH = 100;
/** The archive read cuts to the same year (`arctic_shift.py::_RECENT_DAYS`). */
const LOOKBACK_DAYS = 365;
const DAY_MS = 86_400_000;

/** How long the archive is left alone when a failure does not say how long. */
const DEFAULT_PAUSE_SECONDS = 60;
/** Hacker News names no pause. After so many failures in a row it is down. */
const MAX_FAILURES_IN_A_ROW = 3;
/** Failures no wait can cure: the source, or the sidecar, refuses this app. */
const REFUSED_FOR_GOOD: ReadonlySet<SignalFailure["kind"]> = new Set([
  "blocked",
  "disabled",
  "missing-credential",
]);

export type ReadingDeps = Pick<HarvestDeps, "fetcherFor"> & {
  checkCommunities: (
    names: readonly string[],
    abortSignal: AbortSignal
  ) => Promise<CommunityCheckOutcome>;
  /** Milliseconds since 1970. */
  now: () => number;
  wait: (ms: number) => Promise<void>;
};

export type SourceSettings = {
  mode: DeploymentMode;
  /** Names in `RESEARCH_ENABLED_SOURCES` that are no source. */
  unknownSourceIds: readonly string[];
};

export type MarketReading = Pick<
  IdeaFindingResult,
  "communities" | "gaps" | "lanes"
> & { signals: RunSignal[] };

/** One request to one source, and what only this file knows of its answer. */
type Read = {
  query: SignalQuery;
  kind: RunSignal["kind"];
  community: string | null;
};

type ReadOutcome = { read: Read } & (
  | { state: "answered"; signals: DemandSignal[] }
  | { state: "failed"; failure: SignalFailure }
  | { state: "not-reached"; why: string }
);

/**
 * What came of one source.
 *
 * WHAT IS A FAILURE OF THE SOURCE IS DECIDED IN THIS FILE, by the list a reason is
 * put in. It failed when it was needed and did not answer, or not in time, so that
 * nobody knows what it holds. It did not fail when it answered and there was
 * nothing to read. Both are told in the lane report. Only a failure can end a run.
 */
type Lane = {
  signals: (RunSignal & { signal: DemandSignal })[];
  failures: SignalFailure[];
  /** Why it was not read, when that is no failure of the source. */
  notRead: SignalFailure[];
};

type Reader = {
  /** Asks one source, and stops when the time for reading is over. */
  ask: (
    descriptor: ProviderDescriptor,
    query: SignalQuery
  ) => Promise<
    | { ok: true; signals: DemandSignal[] }
    | { ok: false; failure: SignalFailure }
  >;
  msLeft: () => number;
  wait: (ms: number) => Promise<void>;
};

/**
 * Asks for each read in turn, one at a time.
 *
 * `pauseAfter` answers with the milliseconds to leave the source alone before the
 * next read, or null to ask it nothing more. A pause that would outlast the time
 * for reading is not waited out: nothing could be asked after it.
 *
 * NO READ IS ASKED TWICE. One that hangs would hang again, and the time it takes
 * is the other communities'.
 */
async function readInTurn({
  descriptor,
  reads,
  reader,
  pauseAfter,
  firstPauseMs = 0,
}: {
  descriptor: ProviderDescriptor;
  reads: readonly Read[];
  reader: Reader;
  /** A pause that was already running before the first read. */
  firstPauseMs?: number;
  pauseAfter: (failure: SignalFailure, failuresInARow: number) => number | null;
}): Promise<ReadOutcome[]> {
  let stopped: string | null = null;
  let pauseMs = firstPauseMs;
  let failuresInARow = 0;

  const askFor = async (read: Read): Promise<ReadOutcome> => {
    if (stopped === null && pauseMs >= reader.msLeft()) {
      stopped = OUT_OF_TIME;
    }
    if (stopped !== null) {
      return { read, state: "not-reached", why: stopped };
    }
    if (pauseMs > 0) {
      await reader.wait(pauseMs);
      pauseMs = 0;
    }
    const answer = await reader.ask(descriptor, read.query);
    if (answer.ok) {
      failuresInARow = 0;
      return { read, state: "answered", signals: answer.signals };
    }
    failuresInARow += 1;
    const pause = pauseAfter(answer.failure, failuresInARow);
    if (pause === null) {
      stopped = LANE_GAVE_UP;
    } else {
      pauseMs = pause;
    }
    return { read, state: "failed", failure: answer.failure };
  };

  const outcomes: ReadOutcome[] = [];
  for (const read of reads) {
    outcomes.push(await askFor(read));
  }
  return outcomes;
}

/** PURE. The rule for the archive: `./harvest.ts::readInTurn`'s `pauseAfter`. */
function pauseArchive(failure: SignalFailure): number | null {
  if (failure.retryAfterSeconds) {
    return Math.max(failure.retryAfterSeconds, 1) * 1000;
  }
  if (REFUSED_FOR_GOOD.has(failure.kind)) {
    return null;
  }
  // A request it rejected, or an answer nobody could read, says nothing about its
  // load: the next read is another request and may well be answered.
  return failure.kind === "schema-drift" ? 0 : DEFAULT_PAUSE_SECONDS * 1000;
}

function pauseHackerNews(
  failure: SignalFailure,
  failuresInARow: number
): number | null {
  return REFUSED_FOR_GOOD.has(failure.kind) ||
    failuresInARow >= MAX_FAILURES_IN_A_ROW
    ? null
    : 0;
}

/** PURE. The signals of a lane, each with what only its read could say. */
function toLane(
  descriptor: ProviderDescriptor,
  outcomes: readonly ReadOutcome[]
): Lane {
  const signals: Lane["signals"] = [];
  const failures: SignalFailure[] = [];
  let why: string | null = null;
  for (const outcome of outcomes) {
    if (outcome.state === "answered") {
      const { kind, community } = outcome.read;
      signals.push(
        ...outcome.signals.map((signal) => ({ signal, kind, community }))
      );
    } else if (outcome.state === "failed") {
      failures.push(outcome.failure);
    } else {
      why ??= outcome.why;
    }
  }
  // Without it a lane that was only partly asked would read as "found nothing".
  if (why !== null && failures.length === 0) {
    const inPart = outcomes.some(({ state }) => state === "answered");
    failures.push(notReadFailure(descriptor, why, { inPart }));
  }
  return { signals, failures, notRead: [] };
}

/**
 * PURE. The archive's lane when the check left no community to read. One name
 * without an answer makes it a failure, also beside others that were dropped: that
 * one might have been worth reading.
 */
function toLaneWithoutReads(
  names: readonly string[],
  answers: ReadonlyMap<string, CommunityAnswer>
): Lane {
  const unanswered = names.filter(
    (name) => answers.get(name)?.status !== "dropped"
  );
  if (unanswered.length > 0) {
    const reasons = unanswered.map((name) => answers.get(name)?.reason ?? null);
    return {
      failures: [
        notReadFailure(ARCTIC_SHIFT, noAnswerWhy(names.length, reasons)),
      ],
      notRead: [],
      signals: [],
    };
  }
  const why =
    names.length === 0
      ? "the AI named no community where this market talks"
      : "none of the communities the AI named is worth reading";
  return {
    failures: [],
    notRead: [notReadFailure(ARCTIC_SHIFT, why)],
    signals: [],
  };
}

/** PURE. What became of one community's two reads. */
function toCommunityOutcome(
  name: string,
  outcomes: readonly ReadOutcome[]
): CheckedCommunity["outcome"] {
  const answered = outcomes.filter((outcome) => outcome.state === "answered");
  const missed = outcomes.find((outcome) => outcome.state !== "answered");
  if (answered.length > 0) {
    const signals = answered.reduce((sum, one) => sum + one.signals.length, 0);
    if (!missed) {
      return { kind: "read", signals, note: null };
    }
    const part = missed.read.kind === "post" ? "posts" : "comments";
    return {
      kind: "read",
      signals,
      note:
        missed.state === "failed"
          ? `Its ${part} could not be read. ${missed.failure.detail}`
          : notReachedNote(`Its ${part} were`, missed.why),
    };
  }
  const failed = outcomes.find((outcome) => outcome.state === "failed");
  if (failed) {
    return { kind: "failed", detail: failed.failure.detail };
  }
  return {
    kind: "not-reached",
    detail: notReachedNote(
      `r/${name} was`,
      missed?.state === "not-reached" ? missed.why : OUT_OF_TIME
    ),
  };
}

/** PURE. What the check says of a community that is not going to be read. */
function toUnreadCommunity(
  name: string,
  answer: CommunityAnswer | undefined
): CheckedCommunity {
  const subscribers = answer?.subscribers ?? null;
  if (answer?.status === "dropped") {
    return {
      name,
      outcome: { kind: "dropped", detail: droppedNote(name, answer.reason) },
      subscribers,
    };
  }
  return {
    name,
    outcome: {
      kind: "unanswered",
      detail: unansweredNote(name, answer?.reason ?? null),
    },
    subscribers,
  };
}

/** PURE. A call that threw, or that ignored its stop signal. Both break a rule. */
function brokenFailure(
  descriptor: ProviderDescriptor,
  error: unknown
): SignalFailure {
  return notReadFailure(
    descriptor,
    error instanceof TimeLimitError
      ? OUT_OF_TIME
      : "IdeaGate's connection to it broke"
  );
}

async function checkCommunities({
  deps,
  reader,
  names,
  graceMs,
}: {
  deps: ReadingDeps;
  reader: Reader;
  names: readonly string[];
  graceMs: number;
}): Promise<CommunityCheckOutcome> {
  try {
    return await withTimeLimit({
      graceMs,
      limitMs: reader.msLeft(),
      run: (abortSignal) => deps.checkCommunities(names, abortSignal),
    });
  } catch (error) {
    return { ok: false, failure: brokenFailure(ARCTIC_SHIFT, error) };
  }
}

type CheckedNames = {
  ok: true;
  answers: ReadonlyMap<string, CommunityAnswer>;
  /** How long the archive has still to be left alone. */
  pauseMs: number;
};

/**
 * Checks the proposed names, and once more those left unanswered by a pause.
 *
 * One slow answer pauses the archive and ends the sidecar's check, with every
 * name after it unanswered, so a single check could lose all of Reddit to one
 * name. A reply that names no pause is not asked about again: what is unanswered
 * there was rejected or not said, which a second time will not change.
 */
async function checkNames({
  names,
  reader,
  ...asked
}: {
  deps: ReadingDeps;
  reader: Reader;
  names: readonly string[];
  graceMs: number;
}): Promise<CheckedNames | Extract<CommunityCheckOutcome, { ok: false }>> {
  const first = await checkCommunities({ ...asked, names, reader });
  if (!first.ok) {
    return first;
  }
  const answers = new Map(first.communities.map((one) => [one.name, one]));
  const pauseMs = (first.retryAfterSeconds ?? 0) * 1000;
  const kept = first.communities.filter(({ status }) => status === "kept");
  const unanswered = names.filter(
    (name) => (answers.get(name)?.status ?? "unanswered") === "unanswered"
  );
  if (
    pauseMs <= 0 ||
    pauseMs >= reader.msLeft() ||
    unanswered.length === 0 ||
    // Enough for the run. More names would not be read.
    kept.length >= MAX_COMMUNITIES
  ) {
    return { ok: true, answers, pauseMs };
  }

  await reader.wait(pauseMs);
  const second = await checkCommunities({
    ...asked,
    // The slow name stands before those it kept from being asked. Asked first
    // again, it could cost them the second check as well.
    names: unanswered.toReversed(),
    reader,
  });
  for (const answer of second.ok ? second.communities : []) {
    answers.set(answer.name, answer);
  }
  const { retryAfterSeconds = 0 } = second.ok ? second : second.failure;
  return { ok: true, answers, pauseMs: retryAfterSeconds * 1000 };
}

/** The Reddit archive: check the proposed names, then read the first real ones. */
async function readArchive({
  deps,
  reader,
  plan,
  baseQuery,
  graceMs,
}: {
  deps: ReadingDeps;
  reader: Reader;
  plan: IdeaFindingPlan;
  baseQuery: Omit<SignalQuery, "limit">;
  graceMs: number;
}): Promise<Lane & { communities: CheckedCommunity[] }> {
  if (plan.subreddits.length === 0) {
    return { ...toLaneWithoutReads([], new Map()), communities: [] };
  }

  const check = await checkNames({
    deps,
    graceMs,
    names: plan.subreddits,
    reader,
  });
  if (!check.ok) {
    return {
      communities: plan.subreddits.map((name) =>
        toUnreadCommunity(name, undefined)
      ),
      failures: [check.failure],
      notRead: [],
      signals: [],
    };
  }

  const { answers } = check;
  const isKept = (name: string) => answers.get(name)?.status === "kept";
  const toRead = plan.subreddits.filter(isKept).slice(0, MAX_COMMUNITIES);
  const outcomes = await readInTurn({
    descriptor: ARCTIC_SHIFT,
    firstPauseMs: check.pauseMs,
    pauseAfter: pauseArchive,
    reader,
    reads: toRead.flatMap((community) =>
      (["post", "comment"] as const).map((kind) => ({
        community,
        kind,
        query: {
          ...baseQuery,
          limit: SIGNALS_PER_COMMUNITY_READ,
          sourceOptions: {
            "arctic-shift": {
              kind: `${kind}s`,
              recent: true,
              subreddits: [community],
            },
          },
        },
      }))
    ),
  });

  const communities = plan.subreddits.map((name): CheckedCommunity => {
    if (!isKept(name)) {
      return toUnreadCommunity(name, answers.get(name));
    }
    return {
      name,
      outcome: toRead.includes(name)
        ? toCommunityOutcome(
            name,
            outcomes.filter(({ read }) => read.community === name)
          )
        : {
            kind: "not-reached",
            detail: notReachedNote(`r/${name} was`, OVER_THE_CAP),
          },
      subscribers: answers.get(name)?.subscribers ?? null,
    };
  });
  const lane =
    toRead.length > 0
      ? toLane(ARCTIC_SHIFT, outcomes)
      : toLaneWithoutReads(plan.subreddits, answers);
  return { ...lane, communities };
}

/** Hacker News: the stories and the comments for each pain query. */
async function readHackerNews({
  reader,
  plan,
  baseQuery,
}: {
  reader: Reader;
  plan: IdeaFindingPlan;
  baseQuery: Omit<SignalQuery, "limit">;
}): Promise<Lane & { gaps: string[] }> {
  const outcomes = await readInTurn({
    descriptor: HACKERNEWS,
    pauseAfter: pauseHackerNews,
    reader,
    reads: plan.painQueries.flatMap((query) =>
      // The story search is asked for by its tag, never without options: only
      // then does a story name its thread, which the two-thread rule counts.
      (["story", "comment"] as const).map((tag) => ({
        community: null,
        kind: tag === "story" ? "post" : "comment",
        query: {
          ...baseQuery,
          limit: HITS_PER_HACKERNEWS_SEARCH,
          query,
          sourceOptions: { hackernews: { tags: tag } },
        },
      }))
    ),
  });
  const lane = toLane(HACKERNEWS, outcomes);
  const missed = outcomes.filter((one) => one.state !== "answered").length;
  return {
    ...lane,
    // A lane that returned something says only how much, so what is missing
    // beside it is said here.
    gaps:
      missed > 0 && lane.signals.length > 0
        ? [
            `${missed} of ${outcomes.length} Hacker News searches failed or were not made, so posts from there may be missing.`,
          ]
        : [],
  };
}

function createReader({
  deps,
  mode,
  endsAt,
  graceMs,
}: {
  deps: ReadingDeps;
  mode: DeploymentMode;
  endsAt: number;
  graceMs: number;
}): Reader {
  const msLeft = () => endsAt - deps.now();
  return {
    ask: async (descriptor, query) => {
      try {
        const { signals, failures } = await withTimeLimit({
          graceMs,
          limitMs: msLeft(),
          run: (abortSignal) =>
            runSignalHarvest(deps, {
              abortSignal,
              descriptors: [descriptor],
              mode,
              query,
            }),
        });
        const failure = failures.at(0);
        return failure ? { ok: false, failure } : { ok: true, signals };
      } catch (error) {
        return { ok: false, failure: brokenFailure(descriptor, error) };
      }
    },
    msLeft,
    wait: deps.wait,
  };
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** PURE. The sources that may be asked, and why the others may not. */
export function openSources({ mode, unknownSourceIds }: SourceSettings): {
  open: ProviderDescriptor[];
  off: SignalFailure[];
} {
  const open: ProviderDescriptor[] = [];
  const off: SignalFailure[] = [];
  for (const descriptor of IDEA_FINDING_SOURCES) {
    const gate = decideProviderGate(descriptor, mode);
    if (gate.allowed) {
      open.push(descriptor);
    } else {
      off.push({
        detail: sourceOffNote({
          descriptor,
          mode,
          refusal: gate,
          unknownSourceIds,
        }),
        kind: gate.kind,
        sourceId: descriptor.id,
      });
    }
  }
  return { off, open };
}

/**
 * Both sources, side by side, within `readMs` in all: the check of the
 * communities asks the same archive, so it is inside that time too.
 */
export async function readMarket(
  deps: ReadingDeps,
  {
    market,
    plan,
    sources,
    readMs,
    graceMs,
  }: {
    market: string;
    plan: IdeaFindingPlan;
    sources: SourceSettings;
    readMs: number;
    graceMs: number;
  }
): Promise<
  MarketReading & {
    /** Failures of a source (`Lane`), and not every reason why one was not read. */
    failed: SignalFailure[];
  }
> {
  const startedAt = deps.now();
  const { mode } = sources;
  const { off, open } = openSources(sources);
  const reader = createReader({
    deps,
    endsAt: startedAt + readMs,
    graceMs,
    mode,
  });
  const baseQuery = {
    from: isoDate(startedAt - LOOKBACK_DAYS * DAY_MS),
    // The archive reads send no words, but the sidecar wants a query.
    query: market,
    to: isoDate(startedAt),
  };

  const [archive, hackerNews] = await Promise.all([
    open.includes(ARCTIC_SHIFT)
      ? readArchive({ baseQuery, deps, graceMs, plan, reader })
      : null,
    open.includes(HACKERNEWS)
      ? readHackerNews({ baseQuery, plan, reader })
      : null,
  ]);

  const signals = [...(archive?.signals ?? []), ...(hackerNews?.signals ?? [])];
  const failed = [
    ...(archive?.failures ?? []),
    ...(hackerNews?.failures ?? []),
  ];
  return {
    communities: archive?.communities ?? [],
    failed,
    gaps: hackerNews?.gaps ?? [],
    lanes: describeLanes({
      attempted: true,
      descriptors: IDEA_FINDING_SOURCES,
      failures: [...off, ...failed, ...(archive?.notRead ?? [])],
      signals: sanitizeSignals(signals.map(({ signal }) => signal)),
    }),
    signals,
  };
}
