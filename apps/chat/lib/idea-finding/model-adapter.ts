import type { LanguageModel } from "ai";
import type { ModelCall } from "../ai/model-call";
import { createStructuredCall } from "../ai/structured-call";
import { countTextTokens } from "../ai/token-utils";
import type { EmbeddingProvider } from "../embeddings/provider";
import type { ModelUsage, UsageSink } from "../phases/model-adapters";
import { ClassifyOutputSchema } from "./classify";
import { PlanOutputSchema } from "./plan";
import type { EmbedTexts } from "./run";
import { SynthesiseOutputSchema } from "./synthesise";

/**
 * THE REAL CALLS of a run, for `./run.ts::runIdeaFinding`, and the one place that
 * sees what each of them spent.
 *
 * A CALL THE TIME LIMIT STOPPED WAS PAID FOR, and its provider never says how
 * much. It is booked at the most it can have cost, under a name that says so: too
 * much is the safer mistake in a spend record.
 */

/**
 * A ceiling, not a target: a full batch where every post names a problem is about
 * 2,500 tokens. It is also what bounds a run's cost: 28 calls at most.
 */
const MAX_OUTPUT_TOKENS = 8000;

const STOPPED = " (estimate: stopped)";

export function createIdeaFindingModelCalls({
  getModel,
  onUsage,
}: {
  /**
   * Asked for inside each call, so a model that cannot be resolved is a failed
   * step with a reason, not an exception.
   */
  getModel: () => Promise<LanguageModel>;
  onUsage: UsageSink;
}): Record<"planCall" | "classifyCall" | "synthesiseCall", ModelCall> {
  const charged =
    (functionId: string, create: (sink: UsageSink) => ModelCall): ModelCall =>
    async (request) => {
      let reported = false;
      const report = (usage: ModelUsage) => {
        reported = true;
        onUsage(usage);
      };
      try {
        return await create(report)(request);
      } catch (error) {
        if (!reported && request.abortSignal.aborted) {
          onUsage({
            functionId: `${functionId}${STOPPED}`,
            inputTokens: countTextTokens(request.system + request.prompt),
            outputTokens: MAX_OUTPUT_TOKENS,
            totalTokens: null,
          });
        }
        throw error;
      }
    };
  const shared = { getModel, maxOutputTokens: MAX_OUTPUT_TOKENS };
  return {
    planCall: charged("idea-finding-plan", (onCallUsage) =>
      createStructuredCall({
        ...shared,
        functionId: "idea-finding-plan",
        onUsage: onCallUsage,
        schema: PlanOutputSchema,
      })
    ),
    classifyCall: charged("idea-finding-classify", (onCallUsage) =>
      createStructuredCall({
        ...shared,
        functionId: "idea-finding-classify",
        onUsage: onCallUsage,
        schema: ClassifyOutputSchema,
      })
    ),
    synthesiseCall: charged("idea-finding-synthesise", (onCallUsage) =>
      createStructuredCall({
        ...shared,
        functionId: "idea-finding-synthesise",
        onUsage: onCallUsage,
        schema: SynthesiseOutputSchema,
      })
    ),
  };
}

/**
 * Texts per request. OpenAI takes at most 300,000 tokens in one, and 2,800 posts
 * in a language that costs a token a character are more than that.
 */
const TEXTS_PER_REQUEST = 300;

export function createIdeaFindingEmbed({
  provider,
  onTokens,
}: {
  provider: Pick<EmbeddingProvider, "embed">;
  onTokens: (tokens: number) => void;
}): EmbedTexts {
  const embedPart = async (texts: string[], abortSignal: AbortSignal) => {
    const estimate = () =>
      texts.reduce((sum, text) => sum + countTextTokens(text), 0);
    try {
      const { vectors, tokens } = await provider.embed(texts, abortSignal);
      onTokens(tokens ?? estimate());
      return vectors;
    } catch (error) {
      if (abortSignal.aborted) {
        onTokens(estimate());
      }
      throw error;
    }
  };
  return async (texts, abortSignal) => {
    const parts: string[][] = [];
    for (let start = 0; start < texts.length; start += TEXTS_PER_REQUEST) {
      parts.push(texts.slice(start, start + TEXTS_PER_REQUEST));
    }
    // All of them are waited for, also when one fails: the others are paid for,
    // and the run is charged as soon as it ends.
    const settled = await Promise.allSettled(
      parts.map((part) => embedPart(part, abortSignal))
    );
    return settled.flatMap((part) => {
      if (part.status === "rejected") {
        throw part.reason;
      }
      return part.value;
    });
  };
}
