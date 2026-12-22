import { norm } from "@/lib/utils/norm";
import {
  type ExtractedFact,
  MAX_EXTRACTED_VALUE,
  type TranscriptTurn,
} from "./types";

/**
 * DID THE FOUNDER SAY THIS, AND IN WHICH WORDS?
 *
 * The check a project faces while a suggestion from market idea finding could
 * still be taken for something the founder said (ADR-0007). The extractor also
 * reads the assistant's reply, and the interviewer has the suggestion in its
 * prompt, so none of this is left to the model.
 *
 * Pure: no model, no DB, no clock.
 */

/**
 * Words that say nothing about WHICH problem, or WHOSE. A founder can agree with
 * a suggestion at any length in these alone ("Yes, that is exactly the problem",
 * "Yes, most of them do"), and an extractor's rewrite nearly always contains one
 * of them, so sharing one proves nothing.
 *
 * NOT `context.ts::STOP_WORDS`. That list tunes a search ranking and is short on
 * purpose; this one decides what counts as a statement and leans to refusing.
 * English only: agreement in another language is not recognised here.
 */
const UNTELLING_WORDS: ReadonlySet<string> = new Set(
  [
    // Agreement, and the words that stretch it.
    "yes yeah yep yup ya yo ok okay sure right correct exactly exact precisely true indeed absolutely definitely",
    "totally completely certainly clearly obviously agree agreed agrees fine good great cool nice perfect spot fair",
    "sounds sound looks look seems seem no nope nah not oh ah hm hmm um uh eh thanks thank please",
    // Filler.
    "well just really very quite actually basically probably maybe perhaps like kind sort thing things stuff way",
    "bit going go goes got get gets getting make makes made take takes took taken taking long longer think guess know mean means say says said saying told",
    "tell see seen hear heard feel happens happen happening described describes describe mentioned works work process else",
    // Quantity and frequency.
    "all most many much more some few lot lots none one ones every each any both several often always usually",
    "sometimes never ever everyone everybody anyone anybody someone somebody nobody everything something anything",
    // Generic nouns, and the adjectives that go with them.
    "problem problems issue issues pain painful point points case cases situation people person persons user users",
    "customer customers client clients buyer buyers founder founders company companies business businesses market",
    "idea ideas suggestion fact statement time times big bigger biggest huge main major real serious same common",
    "bad worst hard difficult annoying important need needs want wants",
    // Common short words. By name and not by length, so "HR" and "QA" count.
    "a an the of to in on at by for from with without into onto over under about as if or and but so than then",
    "because while up down out off again also too yet is are was were am be been being do does did done doing don",
    "doesn didn isn aren wasn weren won have has had having can could will would should may might must shall ve re",
    "ll nt im ive id it its this that these those they them their theirs he him his she her hers we us our ours you",
    "your yours my mine me myself who whom whose which what where when why how here there now",
  ]
    .join(" ")
    .split(" ")
);

const WORD_CHARS = "\\p{L}\\p{M}\\p{N}";
/** Two characters or more, or a single digit: "7 auditors" says something. */
const WORD = new RegExp(`[${WORD_CHARS}]{2,}|\\p{N}`, "gu");
/** "The dentist" and "Dentists" are the same answer. Never "HR" or "gas". */
const PLURAL_S = /(?<=.{3})s$/u;

function wordsOf(text: string, ignored?: ReadonlySet<string>): string[] {
  const words = norm(text).toLowerCase().match(WORD) ?? [];
  return words
    .filter((word) => !ignored?.has(word))
    .map((word) => word.replace(PLURAL_S, ""));
}

function tellingWords(text: string): string[] {
  return wordsOf(text, UNTELLING_WORDS);
}

/**
 * The only words an extractor may bring of its own when it joins two statements
 * into one sentence. MUCH shorter than `UNTELLING_WORDS`, which also holds "not",
 * "never", "most", "always" and "must": those say nothing about WHICH problem,
 * but they turn a statement round or make it bigger. "Because" and "when" are out
 * too: they claim a link the founder did not make.
 */
const JOINING_WORDS: ReadonlySet<string> = new Set(
  "a an the of to in on at by for from with and but who which that this these those it its their they is are was were be been being has have had does do did also".split(
    " "
  )
);

/** What a model puts around a quote. Not "$" or "%": those are part of it. */
const OUTER_PUNCTUATION =
  /^[\s"'`.,;:!?()[\]{}<>*_\u2013\u2014-]+|[\s"'`.,;:!?()[\]{}<>*_\u2013\u2014-]+$/g;
/** `renderTranscript` puts "USER: " before a turn, and a model may copy it. */
const ROLE_PREFIX = /^(?:user|founder)\s*:/i;
/** `norm` has already turned "…" into three dots. */
const ELLIPSIS = /\.{3,}/;
const REGEXP_SYNTAX = /[\\^$.*+?()[\]{}|/]/g;

function unwrap(text: string): string {
  return text.replace(OUTER_PUNCTUATION, "");
}

/** The stretches of text the evidence claims to quote, in order. */
function quotedParts(evidence: string): string[] {
  return unwrap(norm(evidence))
    .replace(ROLE_PREFIX, "")
    .split(ELLIPSIS)
    .map(unwrap)
    .filter((part) => part.length > 0);
}

/** "-20%", "$ 300", "> 40 rooms": a number without what stands before it is another number. */
const NUMBER_FIRST = /^[\p{Sc}\p{N}]/u;
const SIGN_BEFORE =
  /(?<=^|[\s("'[])(?:[-+\u2212\u2013]|[~\u2248<>\u2264\u2265]\s?)?(?:\p{Sc}\s?)?$/u;
const PAIRS = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
] as const;

/**
 * The stretch of `text` from `start` to `end`, with what `unwrap` took from the
 * quote and the founder did write: the sign of a number, and the other half of a
 * bracket.
 */
function asWritten(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  let words = text.slice(start, end);
  if (NUMBER_FIRST.test(words)) {
    words = `${SIGN_BEFORE.exec(before)?.[0] ?? ""}${words}`;
  }
  for (const [open, close] of PAIRS) {
    const missing = words.split(open).length - words.split(close).length;
    if (missing > 0 && after.trimStart().startsWith(close)) {
      words += close;
    } else if (missing < 0 && before.trimEnd().endsWith(open)) {
      words = open + words;
    }
  }
  return words;
}

/** Not the point in "3.5". A bracket or a quote mark can stand after it. */
const SENTENCE_STOP = /([.!?\u3002]+)["')\]}]*(?=\s|$)/gu;
const ASKS =
  /^\W*(?:(?:and|but|so|or)\s+)?(?:is|are|was|were|am|do|does|did|has|have|had|can|could|will|would|should|may|might|isn't|aren't|wasn't|don't|doesn't|didn't|haven't|hasn't|can't|couldn't|won't|wouldn't|shouldn't|what|which|who|whose|when|where|why|how)\b/i;
const NEW_CLAUSE = /[,;:\u2013\u2014]/;

/**
 * Does the founder ASK this rather than say it? A question states nothing.
 *
 * "Night audit takes me three hours, is that normal?" does say something: the
 * quote ends before a new clause does the asking. A sentence that begins as a
 * question is one to its end.
 */
function isAsked(text: string, start: number, end: number): boolean {
  let from = 0;
  for (const { 0: stop, 1: marks, index } of text.matchAll(SENTENCE_STOP)) {
    const to = index + stop.length;
    if (marks.includes("?") && from < end && start < to) {
      const isStatedFirst =
        !ASKS.test(text.slice(from, to)) &&
        NEW_CLAUSE.test(text.slice(end, to));
      if (!isStatedFirst) {
        return true;
      }
    }
    from = to;
  }
  return false;
}

/**
 * The parts as they stand in `text`, or null when one is missing or is asked.
 *
 * Case is ignored, because a model capitalises a quote it starts a sentence
 * with. Whole words only: "HR" is not found in "three". In order, because that
 * is what an ellipsis claims.
 */
function findInOrder(text: string, parts: readonly string[]): string | null {
  const found: string[] = [];
  let from = 0;
  for (const part of parts) {
    const pattern = new RegExp(
      `(?<![${WORD_CHARS}])${part.replace(REGEXP_SYNTAX, "\\$&")}(?![${WORD_CHARS}])`,
      "giu"
    );
    pattern.lastIndex = from;
    const match = pattern.exec(text);
    if (match === null || isAsked(text, match.index, pattern.lastIndex)) {
      return null;
    }
    found.push(asWritten(text, match.index, pattern.lastIndex));
    from = pattern.lastIndex;
  }
  return found.join(" ... ");
}

/**
 * PURE. The founder's own words behind an extracted fact, or null when this
 * exchange holds none.
 *
 *  1. Every quoted part of the evidence stands in one of the founder's own
 *     messages. An interviewer repeating the suggestion does not count.
 *  2. Those words and the extractor's value share a telling word. Without this,
 *     "is it that night audits take hours?" answered by "yes, exactly" would
 *     count as stating it.
 *  3. They say it and do not ask it.
 *
 * What comes back is the FOUNDER'S text, not the extractor's value, so a caller
 * that stores it cannot store more than was said.
 *
 * Fails closed: no quote, no founder message, or a passage too long to be a
 * fact is a null.
 */
export function founderWordsFor(
  fact: Pick<ExtractedFact, "value" | "evidence">,
  turn: readonly TranscriptTurn[]
): string | null {
  const parts = quotedParts(fact.evidence);
  if (parts.length === 0) {
    return null;
  }
  for (const message of turn) {
    if (message.role !== "user") {
      continue;
    }
    const words = findInOrder(norm(message.text), parts);
    if (words === null) {
      continue;
    }
    const said = new Set(tellingWords(words));
    const isAboutTheFact = tellingWords(fact.value).some((w) => said.has(w));
    return isAboutTheFact && words.length <= MAX_EXTRACTED_VALUE ? words : null;
  }
  return null;
}

const SENTENCE_END = /[.!?]$/;

/**
 * PURE. An established statement together with what the founder has now added to
 * it, or null when they added nothing.
 *
 * For a guarded key that already holds a fact. Writing only the new words there
 * would lose the old ones: "the night audit is done by a temp at weekends" is
 * about the same thing as "night audit takes me three hours a night", and does
 * not replace it.
 *
 *  1. `merged`, the extractor's own sentence, when it loses no telling word of
 *     the statement and every word in it is the founder's, already stored or
 *     said now (`JOINING_WORDS` aside). Both halves are needed: a sentence that
 *     holds only the new words claims nothing extra and still wipes out the old.
 *  2. Otherwise the statement with the founder's words after it, when they bring
 *     a telling word it lacks. A correction therefore stands beside what it
 *     corrects, and the judge reads both.
 *
 * `words` is what `founderWordsFor` found.
 */
export function extendStatement({
  stored,
  words,
  merged,
}: {
  stored: string;
  words: string;
  merged: string;
}): string | null {
  const known = new Set(tellingWords(stored));
  const kept = new Set(tellingWords(merged));
  const founders = new Set([...wordsOf(stored), ...wordsOf(words)]);
  const losesNothing =
    known.size > 0 && [...known].every((word) => kept.has(word));
  const addsNothingOfItsOwn = wordsOf(merged, JOINING_WORDS).every((word) =>
    founders.has(word)
  );
  if (losesNothing && addsNothingOfItsOwn) {
    return norm(merged);
  }
  if (tellingWords(words).every((word) => known.has(word))) {
    return null;
  }
  const extended = `${stored}${SENTENCE_END.test(stored) ? "" : "."} ${words}`;
  return extended.length <= MAX_EXTRACTED_VALUE ? extended : null;
}
