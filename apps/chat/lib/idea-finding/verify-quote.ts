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
 * IS THIS SENTENCE REALLY THERE? A model cites a reference number and a quote,
 * never a url. Code decides whether the number names a signal it was given,
 * whether the words stand in what that signal's author wrote, and takes
 * everything else about the quote from the signal. A quote that fails is
 * DROPPED, never repaired. Pure.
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
/** What the cut may have left half of. */
const LAST_WORD = /\S+$/u;
/** A line that quotes somebody else. */
const QUOTED_LINE = /^[^\S\r\n]*>.*$/m;
/**
 * The title the sidecar gives a post whose own was taken down
 * (`apps/research/app/sources/arctic_shift.py::parse_posts`).
 */
const PLACEHOLDER_TITLE = /^Post in r\/\w+$/i;
const SPACE = /\s/;
/** A word or a number with what holds it together: "can't", "check-in", "3.5". */
const WORD =
  /[\p{L}\p{M}\p{N}]+(?:(?:['\u2018-\u201B\u2032\uFF07\u2010\u2011-]|(?<=\p{N})[.,](?=\p{N}))[\p{L}\p{M}\p{N}]+)*/gu;

/**
 * PURE. The texts of a signal that are its author's words, each on its own: a
 * quote may not run from the title into the text, or across a quoted line.
 *
 * A comment's title is its thread's or its community's name. A snippet at the
 * cut may end inside a word, and "is not" could be the start of "is notable".
 */
function ownPassages({ signal, kind }: RunSignal): string[] {
  const snippet =
    [...signal.snippet].length >= SNIPPET_CUT_CHARS
      ? signal.snippet.replace(LAST_WORD, "")
      : signal.snippet;
  const passages = snippet.split(QUOTED_LINE);
  if (kind === "post" && !PLACEHOLDER_TITLE.test(signal.title)) {
    passages.unshift(signal.title);
  }
  return passages;
}

/**
 * PURE. The first stretch of `passage` that reads as `wanted` after `norm`, with
 * the characters it has there. It may not cut a word or a number in two: "happy
 * with the audit" does not stand in "unhappy with the audit". Null when there is
 * none.
 */
function asItStands(passage: string, wanted: string): string | null {
  if (!norm(passage).includes(wanted)) {
    return null;
  }
  const words = [...passage.matchAll(WORD)];
  const cuts = (at: number) =>
    words.some((word) => word.index < at && at < word.index + word[0].length);
  for (let start = 0; start < passage.length; start++) {
    // Not from a space: every one in a run of them would be tried in turn.
    if (
      SPACE.test(passage.charAt(start)) ||
      cuts(start) ||
      !norm(passage.slice(start)).startsWith(wanted)
    ) {
      continue;
    }
    for (let end = start + 1; end <= passage.length; end++) {
      if (!cuts(end) && norm(passage.slice(start, end)) === wanted) {
        // The shortest such stretch, so it ends on no space either.
        return passage.slice(start, end);
      }
    }
  }
  return null;
}

function hasQuoteLength(text: string): boolean {
  return text.length >= MIN_QUOTE_CHARS && text.length <= MAX_QUOTE_CHARS;
}

/**
 * PURE. The quote as it stands in the source, or null.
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
    const text = asItStands(passage, wanted);
    // Checked again: the source's own characters can be more or fewer.
    if (text !== null && hasQuoteLength(text)) {
      return { ...where.data, text };
    }
  }
  return null;
}
