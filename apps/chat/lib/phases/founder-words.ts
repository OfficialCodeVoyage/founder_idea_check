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

function tellingWords(text: string): string[] {
  const words = norm(text).toLowerCase().match(WORD) ?? [];
  return words
    .filter((word) => !UNTELLING_WORDS.has(word))
    .map((word) => word.replace(PLURAL_S, ""));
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
 * PURE. The founder's own words behind an extracted fact, or null when this
 * exchange holds none.
 *
 *  1. Every quoted part of the evidence stands in one of the founder's own
 *     messages. An interviewer repeating the suggestion does not count.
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
