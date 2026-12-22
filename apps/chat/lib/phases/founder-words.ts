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

/**
 * The parts as they stand in `text`, or null when one is missing.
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
    if (match === null) {
      return null;
    }
    found.push(match[0]);
    from = pattern.lastIndex;
  }
  return found.join(" ... ");
}

/**
 * THE APP'S OWN SENTENCES IN A FOUNDER'S MESSAGE.
 *
 * The first message of a picked project is `PICK_TEXT`, which the app wrote and
 * the founder only sent. It can share a word with any suggestion ("posts",
 * "interviews"), so left in it would state one that nobody has stated.
 */
const SENTENCE_BREAK = /(?<=[.!?\u3002\uFF01\uFF1F])\s+|\n/u;
const APP_SENTENCES = PICK_TEXT.split(SENTENCE_BREAK)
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
    .flatMap((message) => typedPassages(message.text));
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
