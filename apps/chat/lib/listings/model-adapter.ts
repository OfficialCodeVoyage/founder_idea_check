import type { LanguageModel } from "ai";
import type { ModelCall } from "../ai/model-call";
import { createStructuredCall } from "../ai/structured-call";
import type { UsageSink } from "../phases/model-adapters";
import { MatchOutputSchema } from "./match";
import { PlanOutputSchema } from "./plan";

/** The two model calls of a scan, for `./scan.ts::runListingScan`. */

/**
 * A ceiling, not a target: a full batch where every listing fits is about 3,000
 * tokens. A reply that runs on ends here, where its usage is still reported and
 * charged, instead of at the scan's time limit, where it is not.
 */
const MAX_OUTPUT_TOKENS = 16_000;

export function createListingModelCalls({
  getModel,
  onUsage,
}: {
  /**
   * Asked for inside each call, so a model that cannot be resolved (no key, not
   * in the catalog) is a failed call the scan falls back from, not a dead scan.
   */
  getModel: () => Promise<LanguageModel>;
  onUsage?: UsageSink;
}): { planCall: ModelCall; matchCall: ModelCall } {
  const shared = { getModel, maxOutputTokens: MAX_OUTPUT_TOKENS, onUsage };
  return {
    planCall: createStructuredCall({
      ...shared,
      functionId: "listings-plan",
      schema: PlanOutputSchema,
    }),
    matchCall: createStructuredCall({
      ...shared,
      functionId: "listings-match",
      schema: MatchOutputSchema,
    }),
  };
}
