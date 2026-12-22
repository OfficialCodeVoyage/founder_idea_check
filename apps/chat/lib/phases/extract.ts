import { isDeclinedCall } from "@/lib/ai/refused-reply";
import { founderWordsFor } from "./founder-words";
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

/** PURE. Does this list hold a fact that is only a suggestion (ADR-0007)? */
export function holdsSuggestion(facts: readonly KnownFact[]): boolean {
  return !facts.every(countsAsEstablished);
}

/**
 * Added ONLY when a known fact is a suggestion from market idea finding, so the
 * prompt of every other project stays byte for byte what it was.
 *
 * "Do not repeat unchanged" would otherwise swallow the one extraction that
 * matters: a founder who agrees with the suggestion often restates it in nearly
 * the same words. `reconcileFacts` checks in code what this asks for, and stores
 * the quoted words instead of the value. The value still has to be in the
 * founder's language, because the check looks for a word the two share.
 */
const RESTATEMENT_RULE = `
- A known fact marked "suggested by market idea finding" is NOT established and
  nobody on this project has said it. When the USER states that fact, emit it
  even if the value is the same as the one listed.
- While such a fact is listed, quote the evidence for EVERY fact word for word
  from a USER message, never from the ASSISTANT, and write the value in the
  USER's language. A bare agreement ("yes", "exactly") and the ASSISTANT
  repeating a suggestion state nothing: emit nothing for them.`;

export function buildExtractionPrompt(
  input: BuildExtractionPromptInput
): ExtractRequest {
  const { phase, personaPrompt, turn, knownFacts } = input;
  const restatementRule = holdsSuggestion(knownFacts) ? RESTATEMENT_RULE : "";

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

function isBetter(
  candidate: ExtractedFact,
  existing: ExtractedFact,
  isUsable: (fact: ExtractedFact) => boolean
): boolean {
  const usable = isUsable(candidate);
  return usable === isUsable(existing)
    ? candidate.confidence > existing.confidence
    : usable;
}

/**
 * PURE. Drops facts that are out of vocabulary, unevidenced, empty or
 * low-confidence, then dedupes by key keeping the highest confidence.
 *
 * `isUsable` goes before confidence. In a guarded project the extractor can
 * return one key twice, once from the assistant's words and once from the
 * founder's. The first is refused later, and by then the second would be gone.
 */
export function sanitizeFacts(
  facts: ExtractedFact[],
  allowedKeys: readonly string[],
  isUsable: (fact: ExtractedFact) => boolean = () => true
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
    if (!existing || isBetter(candidate, existing, isUsable)) {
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

/** The fact with the founder's words as its value, or null when it has none. */
function inFounderWords(
  fact: ExtractedFact,
  turn: readonly TranscriptTurn[]
): ExtractedFact | null {
  const value = founderWordsFor(fact, turn);
  return value === null ? null : { ...fact, value };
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
 * IN A GUARDED PROJECT ONLY THE FOUNDER'S OWN WORDS ARE WRITTEN, under any key.
 * Guarded means it started from a suggestion of market idea finding (ADR-0007).
 * Checking only the suggested key is not enough: the interviewer repeats the
 * suggestion, and it would come back as `problem_intensity`, or as a new
 * `problem_statement` once the suggested row is deleted. So every write needs
 * words of the founder's in `turn`, and what is stored is those words, never the
 * extractor's rewrite, which can claim more than they said
 * (`./founder-words`).
 *
 * A suggestion is then replaced before the "unchanged" and confidence tests,
 * because neither applies: its confidence is the system's number, and the
 * founder saying the same thing is news.
 *
 * `guarded` can only add protection. A list that holds a suggestion is guarded
 * whatever the caller says, and with no `turn` nothing is written to it. An
 * unguarded project never reaches the check.
 */
export function reconcileFacts(
  existing: KnownFact[],
  incoming: ExtractedFact[],
  options: { guarded: boolean; turn: readonly TranscriptTurn[] } = {
    guarded: false,
    turn: [],
  }
): FactReconciliation {
  const guarded = options.guarded || holdsSuggestion(existing);
  const byKey = new Map(existing.map((f) => [f.key, f]));
  const result: FactReconciliation = {
    inserts: [],
    updates: [],
    skipped: [],
  };

  for (const extracted of incoming) {
    const prior = byKey.get(extracted.key);
    if (prior?.origin === "founder") {
      result.skipped.push({ key: extracted.key, why: "founder-asserted" });
      continue;
    }
    const fact = guarded ? inFounderWords(extracted, options.turn) : extracted;
    if (fact === null) {
      result.skipped.push({ key: extracted.key, why: "not-stated-by-founder" });
      continue;
    }
    if (!prior) {
      result.inserts.push(fact);
      continue;
    }
    if (!countsAsEstablished(prior)) {
      result.updates.push(fact);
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

  const guarded = holdsSuggestion(input.knownFacts);
  return sanitizeFacts(
    parsed.data.facts,
    input.phase.factKeys,
    (fact) => !guarded || founderWordsFor(fact, input.turn) !== null
  );
}
