/**
 * THE SEAM between a pure module and a model. Businesses for sale
 * (`lib/listings/`) and market idea finding (`lib/idea-finding/`) are handed one
 * of these and import no "ai", so both run with a plain function in its place.
 * `./structured-call.ts` makes the real ones.
 */
export type ModelRequest = { system: string; prompt: string };

/** Answers with whatever the model said. The caller validates it. */
export type AskModel = (request: ModelRequest) => Promise<unknown>;

/** The same call, told when to give up. The caller sets the time limit. */
export type ModelCall = (
  request: ModelRequest & { abortSignal: AbortSignal }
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
