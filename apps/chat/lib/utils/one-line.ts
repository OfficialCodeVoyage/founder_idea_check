const BREAKS = /[\s\p{Cc}]+/gu;

/**
 * PURE. A text on one line: every run of whitespace and control characters
 * becomes one space.
 *
 * For text a stranger can steer, printed into a list where a line is a record. A
 * line break in it would start a record of its own, without the marker that says
 * where the text came from.
 */
export function oneLine(text: string): string {
  return text.replace(BREAKS, " ").trim();
}
