import { EXAMPLE_IDEAS } from "@/lib/example-ideas";
import { PICK_TEXT } from "@/lib/idea-finding/pick-text";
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

/** A stretch of a message, and where in the whole message it stands. */
type Passage = { text: string; message: string; at: number };

/** In order. One that is not found stands at -1. */
function inMessage(texts: readonly string[], message: string): Passage[] {
  const whole = norm(message);
  let from = 0;
  return texts.map((text) => {
    const at = whole.indexOf(text, from);
    from = at < 0 ? from : at + text.length;
    return { at, message: whole, text };
  });
}

/**
 * Asked in the passage, or in the message it was taken from: "Do auditors match
 * totals by hand, and can you then help me plan interviews?" ends in a sentence
 * of the app's, which takes the question mark with it.
 */
function isAskedIn(
  { text, message, at }: Passage,
  start: number,
  end: number
): boolean {
  return (
    at < 0 ||
    isAsked(text, start, end) ||
    isAsked(message, at + start, at + end)
  );
}

/**
 * The parts as they stand in a passage, or null when one is missing or is asked.
 *
 * Case is ignored, because a model capitalises a quote it starts a sentence
 * with. Whole words only: "HR" is not found in "three". In order, because that
 * is what an ellipsis claims.
 */
function findInOrder(
  passage: Passage,
  parts: readonly string[]
): string | null {
  const { text } = passage;
  const found: string[] = [];
  let from = 0;
  for (const part of parts) {
    const pattern = new RegExp(
      `(?<![${WORD_CHARS}])${part.replace(REGEXP_SYNTAX, "\\$&")}(?![${WORD_CHARS}])`,
      "giu"
    );
    pattern.lastIndex = from;
    const match = pattern.exec(text);
    if (match === null || isAskedIn(passage, match.index, pattern.lastIndex)) {
      return null;
    }
    found.push(asWritten(text, match.index, pattern.lastIndex));
    from = pattern.lastIndex;
  }
  return found.join(" ... ");
}

/**
 * THE APP'S OWN SENTENCES IN A FOUNDER'S MESSAGE.
 *
 * The first message of a picked project is `PICK_TEXT`, which the app wrote and
 * the founder only sent. It can share a word with any suggestion ("posts",
 * "interviews"), so left in it would state one that nobody has stated. An example
 * idea can stand beside it, put there with one click, and states a whole problem.
 */
const SENTENCE_BREAK = /(?<=[.!?\u3002\uFF01\uFF1F])\s+|\n/u;
const APP_SENTENCES = [PICK_TEXT, ...EXAMPLE_IDEAS.map(({ text }) => text)]
  .flatMap((text) => text.split(SENTENCE_BREAK))
  .filter((sentence) => sentence.length > 0)
  .map((sentence) => ({
    sentence,
    telling: new Set(tellingWords(sentence)),
    words: wordsOf(sentence),
  }));

/** One of them word for word, whatever the case, line breaks and punctuation. */
const APP_SENTENCE = new RegExp(
  `(?<![${WORD_CHARS}])(?:${APP_SENTENCES.map(({ sentence }) =>
    (sentence.match(new RegExp(`[${WORD_CHARS}]+`, "gu")) ?? []).join(
      `[^${WORD_CHARS}]+`
    )
  ).join("|")})(?![${WORD_CHARS}])[.!?]*`,
  "giu"
);

/** This many of our words in a row are a piece of our sentence, not a chance. */
const APP_PASSAGE_WORDS = 4;

/**
 * How much of an app sentence is still in `words`: the words the two have in the
 * same order, and whether a run of `APP_PASSAGE_WORDS` with a telling word in it
 * was left as it stood ("what the problem is" is anybody's).
 */
function keptOf(
  words: readonly string[],
  app: (typeof APP_SENTENCES)[number]
): { inOrder: number; hasPassage: boolean } {
  let hasPassage = false;
  let above = app.words.map(() => ({ inOrder: 0, run: 0 }));
  for (const [at, word] of words.entries()) {
    const row: typeof above = [];
    for (const [i, appWord] of app.words.entries()) {
      const before = above[i - 1] ?? { inOrder: 0, run: 0 };
      if (word !== appWord) {
        const left = row[i - 1]?.inOrder ?? 0;
        row.push({ inOrder: Math.max(above[i].inOrder, left), run: 0 });
        continue;
      }
      const run = before.run + 1;
      row.push({ inOrder: before.inOrder + 1, run });
      hasPassage ||=
        run >= APP_PASSAGE_WORDS &&
        words.slice(at + 1 - run, at + 1).some((w) => app.telling.has(w));
    }
    above = row;
  }
  return { hasPassage, inOrder: above.at(-1)?.inOrder ?? 0 };
}

/**
 * An app sentence the founder changed. Which of its words are then theirs cannot
 * be told, so ALL OF IT IS REFUSED: they are asked again, and a wrong yes would
 * open the gate.
 *
 * Beside a sentence of ours it is enough that most of its words, or a passage,
 * are ours. Alone in a message it must also hold most of our sentence, or a
 * founder who happens to write four of our words would never be heard.
 */
function isChangedAppSentence(sentence: string, isBesideOurs: boolean) {
  const words = wordsOf(sentence);
  return APP_SENTENCES.some((app) => {
    if (!words.some((word) => app.telling.has(word))) {
      return false;
    }
    const { hasPassage, inOrder } = keptOf(words, app);
    const isMostlyOurs = inOrder > 1 && inOrder * 2 > words.length;
    return (
      (isMostlyOurs || hasPassage) &&
      (isBesideOurs || inOrder * 2 > app.words.length)
    );
  });
}

/**
 * PURE. What the founder typed, without the app's sentences. In passages, and a
 * quote must stand in one of them: what was written before a sentence of ours and
 * what was written after it are two statements, not one.
 *
 * A message with nothing of ours in it is one passage, unchanged.
 */
function typedPassages(text: string): string[] {
  const pieces = text.split(APP_SENTENCE);
  const isBesideOurs =
    pieces.length > 1 ||
    text
      .split(SENTENCE_BREAK)
      .some((sentence) => isChangedAppSentence(sentence, false));

  const passages: string[][] = [];
  for (const piece of pieces) {
    passages.push([]);
    for (const sentence of piece.split(SENTENCE_BREAK)) {
      if (isChangedAppSentence(sentence, isBesideOurs)) {
        passages.push([]);
      } else {
        passages.at(-1)?.push(sentence);
      }
    }
  }
  return passages.map((sentences) => norm(sentences.join(" ")));
}

/**
 * PURE. The founder's own words behind an extracted fact, or null when this
 * exchange holds none.
 *
 *  1. Every quoted part of the evidence stands in what the founder typed in one
 *     message (`typedPassages`). An interviewer repeating the suggestion does not
 *     count, and neither does the text the app put in the idea box, nor a message
 *     sent with a click (`TranscriptTurn.isClicked`).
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
  const typed = turn
    .filter((message) => message.role === "user" && !message.isClicked)
    .flatMap((message) => inMessage(typedPassages(message.text), message.text));
  for (const passage of typed) {
    const words = findInOrder(passage, parts);
    if (words === null) {
      continue;
    }
    const said = new Set(tellingWords(words));
    const isAboutTheFact = tellingWords(fact.value).some((w) => said.has(w));
    return isAboutTheFact && words.length <= MAX_EXTRACTED_VALUE ? words : null;
  }
  return null;
}

/**
 * Words that change nothing about a statement when they are said again around
 * it. MUCH shorter than `UNTELLING_WORDS`: a word that is not here counts as
 * something new, so what is missing costs a repeated sentence and what is wrongly
 * here costs a correction. No negation, no quantity, no time, no past tense.
 */
const EMPTY_WORDS: ReadonlySet<string> = new Set(
  "yes yeah yep yup ok okay sure right correct exactly exact precisely true indeed absolutely definitely totally certainly clearly agree agreed well really very quite actually basically oh ah hm hmm um uh thanks thank please a an the and is are be do does have has it its this that these those they their i me my we us our you your".split(
    " "
  )
);
/** In a stored statement: leaving one out says something else. */
const TURNING_WORDS =
  /^(?:not|no|never|none|nobody|nothing|neither|nor|without|cannot|hardly|barely|rarely|seldom|only|except|unless)$/;
const NOT_SHORTENED = /n't(?![\p{L}\p{N}])/gu;
/** A number with everything that stands against it ("$300", "20%", "3.5"), a sign alone, or a word. */
const SAID_WORD = new RegExp(
  `\\S*\\p{N}\\S*|[\\p{Sc}%<>~\u2248\u2264\u2265]|[${WORD_CHARS}]+`,
  "gu"
);
const AFTER_NUMBER = /[.,;:!?)\]}"']+$/;

/** The words of a statement in order, without the empty ones. */
function saidWords(text: string): string[] {
  const words =
    norm(text).toLowerCase().replace(NOT_SHORTENED, " not").match(SAID_WORD) ??
    [];
  return words
    .map((word) => word.replace(AFTER_NUMBER, "").replace(PLURAL_S, ""))
    .filter((word) => word.length > 0 && !EMPTY_WORDS.has(word));
}

/**
 * PURE. Does `stored` say this already? Only when every word of it stands there
 * in the same order, and no word that turns the statement round is left out:
 * "auditors trust the totals" is not in "auditors do not trust the totals".
 */
function isSaidAlready(words: string, stored: string): boolean {
  const said = saidWords(words);
  const known = saidWords(stored);
  let next = 0;
  for (const word of known) {
    if (word === said[next]) {
      next += 1;
    }
  }
  return (
    next === said.length &&
    known.every((word) => !TURNING_WORDS.test(word) || said.includes(word))
  );
}

const SENTENCE_END = /[.!?]$/;

/**
 * PURE. An established statement with what the founder has now added after it, or
 * null when they added nothing.
 *
 * For a guarded key that already holds a fact. Writing only the new words there
 * would lose the old ones: "the night audit is done by a temp at weekends" is
 * about the same thing as "night audit takes me three hours a night", and does
 * not replace it. A correction stands beside what it corrects, and the judge
 * reads both.
 *
 * The extractor's own sentence is never used to join the two, although it would
 * read better. No comparison of words can show that a rewrite still says the
 * same: it can drop a "not", swap who does what, or turn 20 into 20%.
 *
 * `words` is what `founderWordsFor` found.
 */
export function extendStatement(stored: string, words: string): string | null {
  if (isSaidAlready(words, stored)) {
    return null;
  }
  const extended = `${stored}${SENTENCE_END.test(stored) ? "" : "."} ${words}`;
  return extended.length <= MAX_EXTRACTED_VALUE ? extended : null;
}
