import { MAX_LISTING_SEARCH_CHARS } from "./types";

/**
 * The facts that say what a business like this would be, in the order a reader
 * wants them: the problem, who has it, what the founder would build, and what
 * the buyer files it under. Keys from `lib/phases/definitions.ts` (phase 1),
 * `definitions-discovery.ts` (phase 2) and `definitions-delivery.ts` (phase 5).
 *
 * Deliberately few. The others are evidence, prices and plans, which say
 * nothing about the market and would only blur the search words.
 */
const IDEA_FACT_KEYS = [
  "problem_statement",
  "target_user",
  "solution_concept",
  "category_frame",
] as const;

const LAST_PARTIAL_WORD = /\s+\S*$/;
/**
 * The four labels the interviewer puts on a claim
 * (`prompts/persona/honesty-protocol.md`). They say how well it is known, not
 * what the business is.
 */
const CLAIM_LABEL = /\[(?:Data|Estimate|Assumption|Opinion)\]\s*/g;

/**
 * PURE. The search text a project's page starts with, one fact per line, for
 * the founder to edit. Empty when the project has none of these facts yet.
 */
export function ideaTextFromFacts(
  facts: readonly { key: string; value: string }[]
): string {
  const text = IDEA_FACT_KEYS.flatMap((key) => {
    const value = facts
      .find((fact) => fact.key === key)
      ?.value.replace(CLAIM_LABEL, "")
      .trim();
    return value ? [value] : [];
  }).join("\n");
  if (text.length <= MAX_LISTING_SEARCH_CHARS) {
    return text;
  }
  return text.slice(0, MAX_LISTING_SEARCH_CHARS).replace(LAST_PARTIAL_WORD, "");
}
