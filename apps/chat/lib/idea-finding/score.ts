import {
  MAX_CANDIDATES,
  MIN_CANDIDATE_QUOTES,
  type ProblemCandidate,
  RUBRIC_DIMENSIONS,
  type RubricDimension,
  type VerifiedQuote,
} from "./types";
import type { RunSignal } from "./verify-quote";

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

/** PURE. The first of each url and of each run of words, in the order given. */
function firstOfEach<T>(
  items: readonly T[],
  read: (item: T) => { url: string; text: string }
): T[] {
  const urls = new Set<string>();
  const texts = new Set<string>();
  return items.filter((item) => {
    const { url, text } = read(item);
    const words = wordsAlone(text);
    // A text of no words is nobody's copy.
    if (urls.has(url) || (words !== "" && texts.has(words))) {
      return false;
    }
    urls.add(url);
    texts.add(words);
    return true;
  });
}

/**
 * PURE. ONE COMPLAINT COUNTS ONCE, however often it was posted. For what was
 * fetched, BEFORE anything is classified: one signal for each url and one for
 * each run of words, which are a post's title and text and a comment's text
 * alone (its title is where it was said). The first of each is kept, so the
 * caller's order decides which. `countedOnce` checks the quotes again.
 */
export function uniqueSignals<
  T extends {
    kind: RunSignal["kind"];
    signal: Pick<RunSignal["signal"], "snippet" | "title" | "url">;
  },
>(signals: readonly T[]): T[] {
  return firstOfEach(signals, ({ kind, signal }) => ({
    url: signal.url,
    text:
      kind === "comment"
        ? signal.snippet
        : `${signal.title}\n${signal.snippet}`,
  }));
}

/**
 * Which copy of a repeated quote to keep: from somebody who works in the market,
 * then the one that shows the most, then the newest. Keeping the newest alone
 * let a vendor's copy take a candidate below its two quotes from the market.
 */
function mostTellingFirst(a: VerifiedQuote, b: VerifiedQuote): number {
  const fromTheMarket = (quote: VerifiedQuote) =>
    Number(quote.speaker === "works-in-market");
  const shown = (quote: VerifiedQuote) =>
    RUBRIC_DIMENSIONS.filter((d) => quote.levels[d] !== undefined).length;
  return (
    fromTheMarket(b) - fromTheMarket(a) ||
    shown(b) - shown(a) ||
    newestFirst(a, b)
  );
}

/**
 * PURE. One quote for each post or comment, and the same words once whoever
 * posted them: two sentences of one post are one person, and so is a complaint
 * pasted into three communities. Newest first.
 */
function countedOnce(quotes: readonly VerifiedQuote[]): VerifiedQuote[] {
  return firstOfEach(
    quotes.toSorted(mostTellingFirst),
    (quote) => quote
  ).toSorted(newestFirst);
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
 * threads, more communities and the newer quote; ten at most, and `notShown` is how
 * many more there were. `thinReason` is set when fewer than five are left.
 */
export function rankCandidates(proposed: readonly ProposedCandidate[]): {
  candidates: ProblemCandidate[];
  notShown: number;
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
    notShown: Math.max(0, passed.length - MAX_CANDIDATES),
    thinReason: explainThin(passed.length, dropped),
  };
}
