import { isDeclinedCall } from "@/lib/ai/refused-reply";
import { norm } from "@/lib/utils/norm";
import { STOP_WORDS } from "./context";
import { DOCUMENT_MARKER_NOTE, renderFacts, renderTranscript } from "./gate";
import {
  countsAsEstablished,
  type ExtractedFact,
  ExtractionOutputSchema,
  FACT_KEY_PATTERN,
  type KnownFact,
  type PhaseDefinition,
  type TranscriptTurn,
} from "./types";

export type ExtractRequest = {
  system: string;
  prompt: string;
};

/** THE SEAM — same shape and same discipline as GateJudge. */
export type FactExtractor = (request: ExtractRequest) => Promise<unknown>;

export type ExtractDeps = {
  extract: FactExtractor;
  /**
   * Optional failure sink. PURE MODULE RULE: this file must not import the
   * logger (it would drag `server-only` into vitest), so the caller injects
   * one. runtime.ts wires it to the module logger.
   */
  onError?: (
    error: unknown,
    stage:
      | "extract-call-failed"
      | "extract-declined"
      | "extract-schema-mismatch"
  ) => void;
};

export type BuildExtractionPromptInput = {
  phase: PhaseDefinition;
  personaPrompt: string;
  /** The last user turn + the assistant reply that just finished. */
  turn: TranscriptTurn[];
  knownFacts: KnownFact[];
};

/** Below this, a fact is noise and is discarded before it reaches the store. */
export const MIN_FACT_CONFIDENCE = 40;

/**
 * Added ONLY when a known fact is a suggestion from market idea finding, so the
 * prompt of every other project stays byte for byte what it was.
 *
 * "Do not repeat unchanged" would otherwise swallow the one extraction that
 * matters: a founder who agrees with the suggestion often restates it in nearly
 * the same words. `reconcileFacts` checks in code what this asks for.
 */
const RESTATEMENT_RULE = `
- A known fact marked "suggested by market idea finding" is NOT established and
  nobody on this project has said it. When the USER states that fact, emit it
  even if the value is the same as the one listed. Its evidence must be quoted
  word for word from a USER message, never from the ASSISTANT, and its value must
  use the USER's own words and language. A bare agreement ("yes", "exactly") and
  the ASSISTANT repeating the suggestion do not state it: emit nothing for them.`;

export function buildExtractionPrompt(
  input: BuildExtractionPromptInput
): ExtractRequest {
  const { phase, personaPrompt, turn, knownFacts } = input;
  const restatementRule = knownFacts.every(countsAsEstablished)
    ? ""
    : RESTATEMENT_RULE;

  const system = [
    personaPrompt,
    `# Your job right now

You are NOT talking to the founder. You are reading one exchange and extracting
durable facts about the project into a structured store.

Rules:
- Only these keys are permitted: ${phase.factKeys.join(", ")}. Anything else is discarded.
- One fact per key. If the exchange revises a known fact, emit the revised value.
- value: a single sentence, concrete, no hedging, no markdown.
- evidence: a direct quote from the exchange. No quote, no fact.
- confidence: 0-100. Score what the FOUNDER evidenced, not what they hope.
  Observed behaviour or money spent scores high; a survey answer or "people
  would love this" scores below ${MIN_FACT_CONFIDENCE} and will be discarded.
- Extract nothing rather than something speculative. An empty list is a valid answer.
- ${DOCUMENT_MARKER_NOTE}${restatementRule}`,
  ].join("\n\n---\n\n");

  const prompt = [
    "## Already established (do not repeat unchanged)",
    renderFacts(knownFacts),
    "",
    "## The exchange",
    renderTranscript(turn),
  ].join("\n");

  return { system, prompt };
}

/**
 * PURE. Drops facts that are out of vocabulary, unevidenced, empty or
 * low-confidence, then dedupes by key keeping the highest confidence.
 */
export function sanitizeFacts(
  facts: ExtractedFact[],
  allowedKeys: readonly string[]
): ExtractedFact[] {
  const allowed = new Set(allowedKeys);
  const best = new Map<string, ExtractedFact>();

  for (const raw of facts) {
    const key = raw.key.trim().toLowerCase();
    const value = raw.value.trim();
    if (!(allowed.has(key) && FACT_KEY_PATTERN.test(key))) {
      continue;
    }
    if (value.length === 0 || raw.evidence.trim().length === 0) {
      continue;
    }
    if (raw.confidence < MIN_FACT_CONFIDENCE) {
      continue;
    }
    const candidate: ExtractedFact = { ...raw, key, value };
    const existing = best.get(key);
    if (!existing || candidate.confidence > existing.confidence) {
      best.set(key, candidate);
    }
  }

  // Code point, NOT localeCompare. localeCompare depends on the host's ICU
  // locale, so the same facts sort differently on two machines and the prompt
  // built from them differs byte for byte — which silently breaks prompt
  // caching and makes an extraction bug unreproducible. context.ts made the
  // same call deliberately (see compareScored); this is the file that forgot.
  return [...best.values()].sort((a, b) => {
    if (a.key < b.key) {
      return -1;
    }
    return a.key > b.key ? 1 : 0;
  });
}

export type FactReconciliation = {
  /** Keys not currently in the store. */
  inserts: ExtractedFact[];
  /** Keys already in the store whose value or confidence changes. */
  updates: ExtractedFact[];
  /** Keys deliberately left alone. */
  skipped: {
    key: string;
    why:
      | "unchanged"
      | "lower-confidence"
      | "founder-asserted"
      | "not-stated-by-founder";
  }[];
};

/** Quote marks a model wraps around a quote. They are not part of it. */
const OUTER_QUOTES = /^["'\s]+|["'\s]+$/g;
const WORD = /[\p{L}\p{M}\p{N}]{3,}/gu;

function contentWords(text: string): string[] {
  const words = norm(text).toLowerCase().match(WORD) ?? [];
  return words.filter((word) => !STOP_WORDS.has(word));
}

/**
 * PURE. Did the FOUNDER state this fact in this exchange?
 *
 * The extractor also reads the assistant's reply, and the interviewer has the
 * suggestion in its prompt. So two things are checked here and not left to the
 * model:
 *
 *  1. The evidence is found word for word in one of the founder's own messages.
 *     An interviewer repeating the suggestion does not count.
 *  2. The value shares at least one real word with that evidence. Without this,
 *     "is it that night audits take hours?" answered by "yes" would store the
 *     suggestion as something the founder said, with "yes" as its proof.
 *
 * Fails closed: no quote, or no founder message, is a no. A restatement this
 * misses (the value came back in another language, or in a script written
 * without spaces) leaves the suggestion in place, and Correct on the facts
 * screen still makes the fact the founder's.
 */
function statedByFounder(
  fact: ExtractedFact,
  turn: readonly TranscriptTurn[]
): boolean {
  const quote = norm(fact.evidence).replace(OUTER_QUOTES, "");
  if (quote.length === 0) {
    return false;
  }
  const isFounders = turn.some(
    (t) => t.role === "user" && norm(t.text).includes(quote)
  );
  if (!isFounders) {
    return false;
  }
  const said = new Set(contentWords(quote));
  return contentWords(fact.value).some((word) => said.has(word));
}

/**
 * PURE. Decides insert vs update vs skip. The SQL upsert is deliberately dumb
 * (plain onConflictDoUpdate) so that every judgement call lives here, where it
 * is unit-testable.
 *
 * Policy: a new value overwrites only if its confidence is >= the stored
 * value's. A lower-confidence contradiction is dropped, not merged — a later,
 * better evidenced turn will clear the bar and overwrite.
 *
 * AND A FOUNDER'S CORRECTION IS NEVER OVERWRITTEN. Once someone has fixed a
 * fact by hand, an extractor that silently reverted it on the next turn would
 * make the correction feature a lie — the founder would watch their fix
 * disappear with no message. It is checked FIRST, before the confidence
 * comparison, because a high-confidence extraction is exactly the case that
 * would otherwise win.
 *
 * A SUGGESTION IS REPLACED BY THE FOUNDER'S WORDS AND BY NOTHING ELSE. It has
 * its own branch before the "unchanged" and confidence tests, because neither
 * applies: its confidence is the system's number, and the founder saying the
 * same thing is news. `turn` is the exchange the extraction read. A caller that
 * leaves it out has shown no founder's words, so every suggestion stays.
 */
export function reconcileFacts(
  existing: KnownFact[],
  incoming: ExtractedFact[],
  turn: readonly TranscriptTurn[] = []
): FactReconciliation {
  const byKey = new Map(existing.map((f) => [f.key, f]));
  const result: FactReconciliation = {
    inserts: [],
    updates: [],
    skipped: [],
  };

  for (const fact of incoming) {
    const prior = byKey.get(fact.key);
    if (!prior) {
      result.inserts.push(fact);
      continue;
    }
    if (prior.origin === "founder") {
      result.skipped.push({ key: fact.key, why: "founder-asserted" });
      continue;
    }
    if (!countsAsEstablished(prior)) {
      if (statedByFounder(fact, turn)) {
        result.updates.push(fact);
      } else {
        result.skipped.push({ key: fact.key, why: "not-stated-by-founder" });
      }
      continue;
    }
    if (prior.value === fact.value && prior.confidence === fact.confidence) {
      result.skipped.push({ key: fact.key, why: "unchanged" });
      continue;
    }
    if (fact.confidence < prior.confidence) {
      result.skipped.push({ key: fact.key, why: "lower-confidence" });
      continue;
    }
    result.updates.push(fact);
  }

  return result;
}

/**
 * Runs the extraction pass. NEVER throws and NEVER rejects — a failed
 * extraction returns [] so it can never break the chat stream.
 */
export async function extractFacts(
  deps: ExtractDeps,
  input: BuildExtractionPromptInput
): Promise<ExtractedFact[]> {
  const request = buildExtractionPrompt(input);

  let raw: unknown;
  try {
    raw = await deps.extract(request);
  } catch (error) {
    // Returning [] is right — a failed extraction must not break the turn, and
    // the gate's empty-fact guard will BLOCK rather than pass. But it must not
    // be SILENT: "the extractor 500'd" and "this turn genuinely said nothing"
    // both produce zero facts, and without this the only visible symptom is a
    // gate BLOCK for "nothing established", pointing at the wrong cause.
    //
    // A DECLINED call (`isDeclinedCall`) is not a failure and is reported as
    // its own stage: the model would not read this exchange, so nothing is
    // taken from it, and the facts already stored stay exactly as they are.
    deps.onError?.(
      error,
      isDeclinedCall(error) ? "extract-declined" : "extract-call-failed"
    );
    return [];
  }

  const parsed = ExtractionOutputSchema.safeParse(raw);
  if (!parsed.success) {
    deps.onError?.(parsed.error, "extract-schema-mismatch");
    return [];
  }

  return sanitizeFacts(parsed.data.facts, input.phase.factKeys);
}
