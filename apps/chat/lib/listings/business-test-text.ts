import { LISTING_SOURCES } from "./sources";
import type { Listing } from "./types";

/** Money, a percentage, or a word that only a sales claim needs. */
const SALES_CLAIM =
  /[$€£]|\d\s*%|\b(?:mrr|arr|revenue|profit|profitable|earning|earnings)\b/i;

/**
 * PURE. The text "Test this business" puts in the founder's idea box.
 *
 * WHAT IT LEAVES OUT IS THE POINT. The founder sends it as their own first
 * message, so the interviewer, the extractor and the gate judge read it as the
 * founder's words. A seller's claim in it ("$16.9K Per Month") would arrive as
 * something the founder knows. So a title is copied only where it is a name and
 * holds no claim; otherwise the listing's kind says what it is, and the link
 * says which one.
 *
 * It starts with the business, because `components/chat/idea-name.ts` names the
 * project after the first words.
 */
export function businessTestText({
  kind,
  sourceId,
  title,
  url,
}: Pick<Listing, "kind" | "sourceId" | "title" | "url">): string {
  const { label, titleIsName } = LISTING_SOURCES[sourceId];
  const isName = titleIsName && !SALES_CLAIM.test(title);
  const isKind = kind !== null && !SALES_CLAIM.test(kind);
  const generic = isKind
    ? `${kind.charAt(0).toUpperCase()}${kind.slice(1)} business`
    : "A business";
  const what = isName ? `${title}, a business` : generic;
  return `${what} for sale on ${label} (${url}). I'm considering buying it. Help me test whether people really have the problem it solves.`;
}
