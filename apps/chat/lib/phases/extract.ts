import { isDeclinedCall } from "@/lib/ai/refused-reply";
import { extendStatement, founderWordsFor } from "./founder-words";
import { DOCUMENT_MARKER_NOTE, renderFacts, renderTranscript } from "./gate";
import {
  countsAsEstablished,
  type ExtractedFact,
  ExtractionOutputSchema,
  FACT_KEY_PATTERN,
  type KnownFact,
  type PhaseDefinition,
  SUGGESTED_FACT_KEYS,
  type TranscriptTurn,
  unstatedSuggestions,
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
  /** `Project.startedFromSuggestion`: see `guardedKeys`. */
  guarded: boolean;
};

/** Below this, a fact is noise and is discarded before it reaches the store. */
export const MIN_FACT_CONFIDENCE = 40;

/** PURE. Does this list hold a fact that is only a suggestion (ADR-0007)? */
function holdsSuggestion(facts: readonly KnownFact[]): boolean {
  return !facts.every(countsAsEstablished);
}

/**
 * PURE. Which of `keys` may be written only in the founder's own words. The one
 * answer for the prompt and for `reconcileFacts`, so they cannot disagree.
 *
 * `guarded` is the project's own mark (`Project.startedFromSuggestion`): it
 * started from a pick of market idea finding (ADR-0007). The stored facts alone
 * cannot say so. Once both suggestions are deleted nothing in them is left to
 * see, while the interviewer has read them and goes on repeating them.
 *
 *  - Every key, until the problem and the target user are both established.
 *  - Then those two only, for good. Later phases store what the extractor works
 *    out or the founder accepts ("yes, use that" to a drafted positioning), and
 *    asking for a quote there would refuse those facts for ever.
 *
 * It is worked out from the facts as they stand, so deleting one of the two
 * later guards every key again. A list that holds a suggestion is guarded
 * whatever the caller says. Any other project gets an empty list.
 */
function guardedKeys({
  keys,
  facts,
  guarded,
}: {
  keys: readonly string[];
  facts: readonly KnownFact[];
  guarded: boolean;
}): readonly string[] {
  if (unstatedSuggestions(facts, guarded).length > 0) {
    return keys;
  }
  if (!guarded) {
    return [];
  }
  const kept: ReadonlySet<string> = new Set(SUGGESTED_FACT_KEYS);
  return keys.filter((key) => kept.has(key));
}

/**
 * Added ONLY when a known fact is a suggestion from market idea finding.
 *
 * "Do not repeat unchanged" would otherwise swallow the one extraction that
 * matters: a founder who agrees with the suggestion often restates it in nearly
 * the same words.
 */
const RESTATEMENT_RULE = `
- A known fact marked "suggested by market idea finding" is NOT established and
  nobody on this project has said it. When the USER states that fact, emit it
  even if the value is the same as the one listed.`;

/**
 * Added ONLY when this phase can write a guarded key, so the prompt of every
 * other project stays byte for byte what it was.
 *
 * `reconcileFacts` checks in code what this asks for, and stores the quoted
 * words, not the value. The value still has to be in the founder's language,
 * because the check looks for a word the two share.
 */
function ownWordsRule(what: string): string {
  return `
- Quote the evidence for ${what} word for word from a USER message, never from
  the ASSISTANT, and write the value in the USER's language. A bare agreement
  ("yes", "exactly") and the ASSISTANT repeating a suggestion state nothing:
  emit nothing for them.`;
}

/** PURE. The rules a guarded project adds to the prompt, or "" for any other. */
function guardRules({
  phase,
  knownFacts,
  guarded,
}: BuildExtractionPromptInput): string {
  const keys = guardedKeys({
    keys: phase.factKeys,
    facts: knownFacts,
    guarded,
  });
  if (keys.length === 0) {
    return "";
  }
  const ownWords = ownWordsRule(
    keys.length === phase.factKeys.length ? "EVERY fact" : keys.join(" and ")
  );
  return holdsSuggestion(knownFacts) ? RESTATEMENT_RULE + ownWords : ownWords;
}

export function buildExtractionPrompt(
  input: BuildExtractionPromptInput
): ExtractRequest {
  const { phase, personaPrompt, turn, knownFacts } = input;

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
- ${DOCUMENT_MARKER_NOTE}${guardRules(input)}`,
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

type SkipReason = FactReconciliation["skipped"][number]["why"];

/**
 * What a guarded key takes: the fact with the founder's words as its value, or
 * why there is nothing to write. An established statement is extended and never
 * replaced (`./founder-words.ts::extendStatement`), because the founder says
 * more about the same problem in every later message.
 */
function inFounderWords(
  fact: ExtractedFact,
  prior: KnownFact | undefined,
  turn: readonly TranscriptTurn[]
): ExtractedFact | SkipReason {
  const words = founderWordsFor(fact, turn);
  if (words === null) {
    return "not-stated-by-founder";
  }
  if (!(prior && countsAsEstablished(prior))) {
    return { ...fact, value: words };
  }
  const value = extendStatement(prior.value, words);
  return value === null
    ? "unchanged"
    : {
        ...fact,
        value,
        // The old statement is still in it. A lower number would also have the
        // whole write skipped, and with it a founder who takes something back.
        confidence: Math.max(prior.confidence, fact.confidence),
      };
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
 * A GUARDED KEY TAKES ONLY THE FOUNDER'S OWN WORDS. Which keys those are, in a
 * project that started from a suggestion of market idea finding (ADR-0007), is
 * `guardedKeys`. It is not only the suggested ones: the interviewer repeats the
 * suggestion, and it would come back as `problem_intensity`, or as a new
 * `problem_statement` once the suggested row is deleted. So such a write needs
 * words of the founder's in `turn`, and what is stored is those words, never an
 * extractor's rewrite that claims more than they said (`./founder-words`). A
 * fact that is already established only grows: the words are joined to it.
 *
 * A suggestion is then replaced before the "unchanged" and confidence tests,
 * because neither applies: its confidence is the system's number, and the
 * founder saying the same thing is news.
 *
 * `guarded` can only add protection, and with no `turn` nothing is written under
 * a guarded key. A project without one never reaches the check.
 */
export function reconcileFacts(
  existing: KnownFact[],
  incoming: ExtractedFact[],
  options: { guarded: boolean; turn: readonly TranscriptTurn[] } = {
    guarded: false,
    turn: [],
  }
): FactReconciliation {
  const ownWordsOnly = new Set(
    guardedKeys({
      keys: incoming.map((fact) => fact.key),
      facts: existing,
      guarded: options.guarded,
    })
  );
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
    const fact = ownWordsOnly.has(extracted.key)
      ? inFounderWords(extracted, prior, options.turn)
      : extracted;
    if (typeof fact === "string") {
      result.skipped.push({ key: extracted.key, why: fact });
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

  const ownWordsOnly = new Set(
    guardedKeys({
      keys: input.phase.factKeys,
      facts: input.knownFacts,
      guarded: input.guarded,
    })
  );
  return sanitizeFacts(
    parsed.data.facts,
    input.phase.factKeys,
    (fact) =>
      !ownWordsOnly.has(fact.key) || founderWordsFor(fact, input.turn) !== null
  );
}
