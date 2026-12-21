/**
 * THE SEAM between the listing modules and a model: `./plan.ts` and
 * `./match.ts` are handed one of these and import no "ai", so both run with a
 * plain function in its place. `./model-adapter.ts` makes the real ones.
 */
export type ListingModelRequest = { system: string; prompt: string };

/** Answers with whatever the model said. The caller validates it. */
export type AskListingModel = (
  request: ListingModelRequest
) => Promise<unknown>;

/** The same call, told when to give up. `./scan.ts` sets the time limit. */
export type ListingModelCall = (
  request: ListingModelRequest & { abortSignal: AbortSignal }
) => Promise<unknown>;

/**
 * PURE. A value as text inside a prompt's data tags. JSON, so a quote or a line
 * break in it cannot end the field it sits in, and with every `<` escaped (JSON
 * reads the escape back as `<`), so no text can write the closing tag and carry
 * on as if it were the prompt.
 */
export function asPromptData(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}
