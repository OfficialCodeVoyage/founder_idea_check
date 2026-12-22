import {
  MAX_CANDIDATES,
  MIN_CANDIDATE_QUOTES,
  type ProblemCandidate,
  RUBRIC_DIMENSIONS,
  type RubricDimension,
  type VerifiedQuote,
} from "./types";

/**
 * THE PUBLIC-SIGNAL SCORE of a problem candidate, worked out by code and never
 * by a model: the four questions of
 * `prompts/persona/problem-validation-rubric.md` multiplied, with its bands.
 * What a model proposes is a statement, a target user and quotes. Which
 * candidates are shown, in which order and with what number is decided here.
 *
 * It is not a validation score, and the gate never reads it. Pure.
 */

/** For a candidate to be shown, and for a rubric question to count. */
const MIN_THREADS = 2;
const MIN_WORKS_IN_MARKET_QUOTES = 2;
/** Fewer candidates than this come with a written reason. */
const MIN_USUAL_CANDIDATES = 5;

const WORDS = /[\p{L}\p{M}\p{N}]+/gu;

/** A candidate as proposed, its quotes already verified. */
export type ProposedCandidate = Pick<
  ProblemCandidate,
  "problemStatement" | "targetUser" | "quotes"
>;

export function scoreBand(
  rubricScore: number
): "strong" | "promising" | "weak" {
  if (rubricScore >= 250) {
    return "strong";
  }
  return rubricScore >= 100 ? "promising" : "weak";
}

/** Newest first, then by url and text, so no order given by a model matters. */
function newestFirst(a: VerifiedQuote, b: VerifiedQuote): number {
  // No date, or one that cannot be read, is the oldest.
  const newer =
    (Date.parse(b.publishedAt ?? "") || 0) -
    (Date.parse(a.publishedAt ?? "") || 0);
  return (
    newer ||
    Number(a.url > b.url) - Number(a.url < b.url) ||
    Number(a.text > b.text) - Number(a.text < b.text)
  );
}

/** The words alone, so that a full stop or a capital does not make two of one. */
function wordsAlone(text: string): string {
  return (text.normalize("NFKC").toLowerCase().match(WORDS) ?? []).join(" ");
}

/**
 * PURE. One quote for each post or comment, and the same words once whoever
 * posted them: two sentences of one post are one person, and so is a complaint
 * pasted into three communities.
 */
function countedOnce(quotes: readonly VerifiedQuote[]): VerifiedQuote[] {
  const urls = new Set<string>();
  const texts = new Set<string>();
  return quotes.toSorted(newestFirst).filter((quote) => {
    const text = wordsAlone(quote.text);
    if (urls.has(quote.url) || texts.has(text)) {
      return false;
    }
    urls.add(quote.url);
    texts.add(text);
    return true;
  });
}

function countThreads(quotes: readonly { threadId: string }[]): number {
  return new Set(quotes.map((quote) => quote.threadId)).size;
}

function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
}

/**
 * PURE. The floor of the median of what the quotes show. 1 when fewer than two
 * threads show it: one conversation is not a pattern.
 */
function levelOf(
  dimension: RubricDimension,
  quotes: readonly VerifiedQuote[]
): number {
  const showing = quotes.flatMap(({ levels, threadId }) => {
    const level = levels[dimension];
    return level === undefined ? [] : [{ level, threadId }];
  });
  if (countThreads(showing) < MIN_THREADS) {
    return 1;
  }
  return Math.floor(median(showing.map((quote) => quote.level)));
}

/** PURE. The numbers of one candidate. Whether it is shown is `rankCandidates`'. */
export function scoreCandidate(
  proposed: ProposedCandidate
): Omit<ProblemCandidate, "rank"> {
  const quotes = countedOnce(proposed.quotes);
  const levels = {
    frequency: levelOf("frequency", quotes),
    intensity: levelOf("intensity", quotes),
    workarounds: levelOf("workarounds", quotes),
    wtp: levelOf("wtp", quotes),
  };
  return {
    problemStatement: proposed.problemStatement,
    targetUser: proposed.targetUser,
    quotes,
    ...levels,
    rubricScore: RUBRIC_DIMENSIONS.reduce(
      (product, dimension) => product * levels[dimension],
      1
    ),
    distinctThreads: countThreads(quotes),
    // Reddit's names ignore case. Null, Hacker News, counts as one community.
    distinctCommunities: new Set(
      quotes.map((quote) => quote.community?.toLowerCase() ?? null)
    ).size,
  };
}

const SHORTFALLS = {
  quotes: `with fewer than ${MIN_CANDIDATE_QUOTES} verified quotes from different posts or comments`,
  threads: "with quotes from one thread only",
  speakers: `with fewer than ${MIN_WORKS_IN_MARKET_QUOTES} quotes from people who work in the market`,
} as const;

type Shortfall = keyof typeof SHORTFALLS;

/** PURE. The first rule a candidate fails, or null when it may be shown. */
function shortfall({
  quotes,
  distinctThreads,
}: Omit<ProblemCandidate, "rank">): Shortfall | null {
  if (quotes.length < MIN_CANDIDATE_QUOTES) {
    return "quotes";
  }
  if (distinctThreads < MIN_THREADS) {
    return "threads";
  }
  const fromTheMarket = quotes.filter(
    (quote) => quote.speaker === "works-in-market"
  );
  return fromTheMarket.length < MIN_WORKS_IN_MARKET_QUOTES ? "speakers" : null;
}

/** PURE. Why there are so few, for the founder. Null when there are enough. */
function explainThin(
  passed: number,
  dropped: readonly Shortfall[]
): string | null {
  if (passed >= MIN_USUAL_CANDIDATES) {
    return null;
  }
  const proposed = passed + dropped.length;
  if (proposed === 0) {
    return "No problem was proposed from the posts that were read.";
  }
  if (dropped.length === 0) {
    const found = passed === 1 ? "problem was" : "problems were";
    return `Only ${passed} ${found} proposed from the posts that were read.`;
  }
  const why = Object.entries(SHORTFALLS).flatMap(([rule, words]) => {
    const count = dropped.filter((failed) => failed === rule).length;
    return count > 0 ? [`${count} ${words}`] : [];
  });
  return `Problems that passed the checks: ${passed} of ${proposed} proposed. Dropped: ${why.join("; ")}.`;
}

/**
 * PURE. The candidates a run shows: those with three quotes, two threads and two
 * quotes from people who work in the market, the highest score first, then more
 * threads, more communities and the newer quote; ten at most. `thinReason` is
 * set when fewer than five are left.
 */
export function rankCandidates(proposed: readonly ProposedCandidate[]): {
  candidates: ProblemCandidate[];
  thinReason: string | null;
} {
  const passed: Omit<ProblemCandidate, "rank">[] = [];
  const dropped: Shortfall[] = [];
  for (const candidate of proposed.map(scoreCandidate)) {
    const failed = shortfall(candidate);
    if (failed) {
      dropped.push(failed);
    } else {
      passed.push(candidate);
    }
  }
  const inOrder = passed.toSorted(
    (a, b) =>
      b.rubricScore - a.rubricScore ||
      b.distinctThreads - a.distinctThreads ||
      b.distinctCommunities - a.distinctCommunities ||
      // Each list starts with its newest quote.
      newestFirst(a.quotes[0], b.quotes[0])
  );
  return {
    candidates: inOrder
      .slice(0, MAX_CANDIDATES)
      .map((candidate, index) => ({ ...candidate, rank: index + 1 })),
    thinReason: explainThin(passed.length, dropped),
  };
}
