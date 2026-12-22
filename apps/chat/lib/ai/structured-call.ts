import { generateText, type LanguageModel, Output } from "ai";
import type { z } from "zod";
import {
  generateReportingUsage,
  LENIENT_SCHEMA_OPTIONS,
  type UsageSink,
} from "../phases/model-adapters";
import type { ModelCall } from "./model-call";

/**
 * A real model call behind the seam of `./model-call.ts`: one structured answer,
 * its usage reported whether or not the answer parsed.
 *
 * NO TOOLS, EVER. The text these calls read is written by strangers, and all it
 * can influence is the reply.
 */
export function createStructuredCall<T>({
  functionId,
  schema,
  getModel,
  onUsage,
  maxOutputTokens,
}: {
  /** Names the call in telemetry and in the spend record. */
  functionId: string;
  schema: z.ZodType<T>;
  /**
   * Asked for inside the call, so a model that cannot be resolved (no key, not
   * in the catalog) is a failed call the caller recovers from.
   */
  getModel: () => Promise<LanguageModel>;
  onUsage?: UsageSink;
  /**
   * A ceiling, not a target. A reply that runs on ends here, where its usage is
   * still reported and charged.
   */
  maxOutputTokens: number;
}): ModelCall {
  return async ({ system, prompt, abortSignal }) => {
    const model = await getModel();
    return await generateReportingUsage(onUsage, functionId, () =>
      generateText({
        model,
        system,
        prompt,
        abortSignal,
        maxOutputTokens,
        output: Output.object({ schema }),
        providerOptions: LENIENT_SCHEMA_OPTIONS,
        experimental_telemetry: { isEnabled: true, functionId },
      })
    );
  };
}
