import { generateText, type LanguageModel, Output } from "ai";
import type { z } from "zod";
import {
  generateReportingUsage,
  LENIENT_SCHEMA_OPTIONS,
  type UsageSink,
} from "../phases/model-adapters";
import { MatchOutputSchema } from "./match";
import type { ListingModelCall } from "./model-call";
import { PlanOutputSchema } from "./plan";

/**
 * THE ONLY FILE HERE THAT CALLS A MODEL. No tools on either call: the text they
 * read is written by strangers, and all it can influence is the reply.
 */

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
}): { planCall: ListingModelCall; matchCall: ListingModelCall } {
  const structuredCall =
    <T>(functionId: string, schema: z.ZodType<T>): ListingModelCall =>
    async ({ system, prompt, abortSignal }) => {
      const model = await getModel();
      return await generateReportingUsage(onUsage, functionId, () =>
        generateText({
          model,
          system,
          prompt,
          abortSignal,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          output: Output.object({ schema }),
          providerOptions: LENIENT_SCHEMA_OPTIONS,
          experimental_telemetry: { isEnabled: true, functionId },
        })
      );
    };
  return {
    planCall: structuredCall("listings-plan", PlanOutputSchema),
    matchCall: structuredCall("listings-match", MatchOutputSchema),
  };
}
