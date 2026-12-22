const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F]/g;
const WHITESPACE = /\s+/g;

/**
 * PURE. The form two texts are compared in when one claims to QUOTE the other:
 * NFKC, straight quotes, collapsed whitespace. A model that copies a sentence
 * often changes exactly these and nothing else.
 *
 * CASE IS KEPT, and nothing is stripped or repaired: a quote that differs in a
 * word is not a quote. One function on purpose, so every "is this verbatim?"
 * check in the app answers the same way.
 */
export function norm(text: string): string {
  return text
    .normalize("NFKC")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(WHITESPACE, " ")
    .trim();
}
