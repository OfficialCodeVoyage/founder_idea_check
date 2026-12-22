import type { DemandSignal } from "@/lib/signals/types";
import { norm } from "@/lib/utils/norm";
import {
  MAX_QUOTE_CHARS,
  MIN_QUOTE_CHARS,
  PublicTextSchema,
  type QuotedSignal,
  type VerifiedQuote,
} from "./types";

/**
 * IS THIS REALLY THERE, AND WHAT DID ITS AUTHOR SAY AROUND IT? A model cites a
 * reference number and some words, never a url. Code decides whether the number
 * names a signal it was given and whether the words stand in what that signal's
 * author wrote, and takes everything else about the quote from the signal.
 *
 * THE FOUNDER ALWAYS SEES THE WHOLE SENTENCE. The quote is not the cited words
 * but the sentences they stand in, as the source has them: "need a better tool"
 * is shown as "We do not need a better tool.", and "5 hours" as part of "3–5
 * hours". A quote that fails is DROPPED, never repaired or cut. Pure.
 */

/** One signal as this run fetched it, with what only the caller knows of it. */
export type RunSignal = {
  signal: Pick<
    DemandSignal,
    "publishedAt" | "snippet" | "sourceId" | "title" | "url"
  > & { threadId?: string };
  /** A signal does not say. `post` covers a Hacker News story. */
  kind: QuotedSignal["kind"];
  /** The subreddit it was read in, without "r/". Null on Hacker News. */
  community: string | null;
};

/** Where `apps/research/app/schema.py::to_demand_signal` cuts a snippet. */
const SNIPPET_CUT_CHARS = 500;
/** A line that quotes somebody else. */
const QUOTED_LINE = /^[^\S\r\n]*>.*$/m;
/**
 * The title the sidecar gives a post whose own was taken down
 * (`apps/research/app/sources/arctic_shift.py::parse_posts`).
 */
const PLACEHOLDER_TITLE = /^Post in r\/\w+$/i;
const SPACE = /\s/;
const LINKS = /https?:\/\/\S+/g;
/**
 * A line break inside a sentence: the line before it has no end mark and the
 * next goes on in lower case, or in a script that has no case, as Japanese,
 * Chinese and Thai do. Any other line break ends a sentence. Without this, "we
 * do not⏎need a better tool" would be shown as "need a better tool".
 */
const SOFT_WRAP =
  /(?<![.!?。！？\s])[^\S\r\n]*\r?\n(?=[^\S\r\n]*[\p{Ll}\p{Lo}])/gu;
/**
 * A full stop before a lower-case letter, which ends a sentence for somebody who
 * types no capitals. The segmenter goes on through it (it does end one at "!"
 * and "?"), and such a post would be one sentence, too long to quote. Not after
 * a number, which may count a list or a day, nor after an ellipsis, a pause.
 */
const LOWER_CASE_STOP = /(?<![.…\p{N}\s])\.[^\S\r\n]+(?=\p{Ll})/gu;
/**
 * A full stop that ends no sentence, whatever follows: "Mr.", "St.", "the U.S.
 * Army", "the mgr. on duty". Joining two sentences shows more; splitting one
 * can hide its "not".
 */
const ABBREVIATION =
  /(?<![\p{L}\p{M}])(?:\p{L}|Mr|Mrs|Ms|Dr|Prof|St|Mt|vs|etc|approx|appt|avg|dept|excl|hrs?|incl|mgr|mins?|rm)\.[^\S\r\n]*/giu;

// A named locale, so the same text splits the same way on every machine.
const WORD_SEGMENTS = new Intl.Segmenter("en", { granularity: "word" });
const SENTENCE_SEGMENTS = new Intl.Segmenter("en", {
  granularity: "sentence",
});

/** PURE. Where each sentence of `text` starts. */
function sentenceStarts(text: string): number[] {
  // Spaces in place of a soft wrap, so every index still points into `text`.
  const unwrapped = text.replace(SOFT_WRAP, (wrap) => " ".repeat(wrap.length));
  const starts = [
    ...Array.from(SENTENCE_SEGMENTS.segment(unwrapped), ({ index }) => index),
    ...Array.from(
      unwrapped.matchAll(LOWER_CASE_STOP),
      (stop) => stop.index + stop[0].length
    ),
  ];
  const held = new Set(
    Array.from(
      unwrapped.matchAll(ABBREVIATION),
      (stop) => stop.index + stop[0].length
    )
  );
  return starts.filter((start) => !held.has(start)).toSorted((a, b) => a - b);
}

/**
 * PURE. Where `wanted` first stands in `passage` after `norm`, starting and
 * ending where the segmenter sees a word do so: "happy with the audit" does not
 * stand in "unhappy with the audit".
 */
function findWords(
  passage: string,
  wanted: string
): { start: number; end: number } | null {
  if (!norm(passage).includes(wanted)) {
    return null;
  }
  const edges = Array.from(
    WORD_SEGMENTS.segment(passage),
    ({ index }) => index
  );
  edges.push(passage.length);
  for (const [at, start] of edges.entries()) {
    if (
      SPACE.test(passage.charAt(start)) ||
      !norm(passage.slice(start)).startsWith(wanted)
    ) {
      continue;
    }
    const end = edges
      .slice(at + 1)
      .find((edge) => norm(passage.slice(start, edge)) === wanted);
    if (end !== undefined) {
      return { start, end };
    }
  }
  return null;
}

/** PURE. The whole sentences of `passage` that hold `wanted`, as they stand. */
function sentencesAround(passage: string, wanted: string): string | null {
  const found = findWords(passage, wanted);
  if (!found) {
    return null;
  }
  const starts = sentenceStarts(passage);
  const from = starts.findLast((start) => start <= found.start) ?? 0;
  const to = starts.find((start) => start >= found.end) ?? passage.length;
  return passage.slice(from, to).trim();
}

/**
 * PURE. The texts of a signal that are its author's words, each on its own: a
 * quote does not run from the title into the text, or across a quoted line.
 *
 * A comment's title is its thread's or its community's name. A post with no text
 * of its own (none but a link, or the title, which the sidecar repeats as the
 * text) is a link or a bare headline, which may be a newspaper's words: nothing
 * in it can be quoted.
 */
function ownPassages({ signal, kind }: RunSignal): string[] {
  const text = norm(signal.snippet.replace(LINKS, ""));
  if (kind === "post" && (text === "" || text === norm(signal.title))) {
    return [];
  }
  // At the cut the last sentence may go on: "is not" could start "is notable".
  const snippet =
    [...signal.snippet].length >= SNIPPET_CUT_CHARS
      ? signal.snippet.slice(0, sentenceStarts(signal.snippet).at(-1))
      : signal.snippet;
  const passages = snippet.split(QUOTED_LINE);
  if (kind === "post" && !PLACEHOLDER_TITLE.test(signal.title)) {
    passages.unshift(signal.title);
  }
  return passages;
}

/**
 * PURE. Can any of its words ever be quoted? Asked before a run pays to read it:
 * a bare headline or a signal that names no thread can support no candidate.
 */
export function isQuotable(read: RunSignal): boolean {
  return (
    PublicTextSchema.safeParse({ ...read.signal, community: read.community })
      .success && ownPassages(read).some((passage) => passage.trim() !== "")
  );
}

function hasQuoteLength(text: string): boolean {
  return text.length >= MIN_QUOTE_CHARS && text.length <= MAX_QUOTE_CHARS;
}

/**
 * PURE. The sentences that hold the cited words, or null. Both the words cited
 * and the sentences returned must have a quote's length.
 *
 * `runSignals` holds the signals the model was shown, by the reference number it
 * was shown them under. No other signal can be quoted.
 */
export function verifyQuote(
  cited: { ref: number; quote: string },
  runSignals: ReadonlyMap<number, RunSignal>
): Omit<VerifiedQuote, "speaker" | "levels"> | null {
  const found = runSignals.get(cited.ref);
  const wanted = norm(cited.quote);
  if (!(found && hasQuoteLength(wanted))) {
    return null;
  }
  // The stored shape is the rule: a source a run does not read, a signal that
  // names no thread or one with no web address cannot be quoted.
  const where = PublicTextSchema.safeParse({
    ...found.signal,
    community: found.community,
  });
  if (!where.success) {
    return null;
  }
  for (const passage of ownPassages(found)) {
    const text = sentencesAround(passage, wanted);
    // The first place the words stand decides.
    if (text !== null) {
      return hasQuoteLength(text) ? { ...where.data, text } : null;
    }
  }
  return null;
}
