import { LISTING_SOURCES } from "./sources";
import type { MatchedListing } from "./types";

/** A number, money, or a word for it: never something the founder knows. */
const FIGURE =
  /[$€£%#\d]|\b(?:mrr|arr|revenues?|profits?|profitable|earnings?)\b/i;
/** In a title these boast ("Fastest growing"). In a sentence they describe. */
const BOAST =
  /\b(?:sales|users?|customers?|clients?|subscribers?|downloads?|traffic|growing|growth|viral|proven|best|top|fastest)\b/i;

/** Where a title stops being the name: "PayChaser | Invoices that get paid". */
const AFTER_NAME = /\s+[|–—-]\s+|:\s/;
/** Longer is a description: "Hotel Management System App". */
const MAX_NAME_WORDS = 3;
const SPACES = /\s+/;

/** Kinds that say nothing about the business. */
const EMPTY_KIND = /^(?:other|domain(?: only)?)$/i;
const ENDS_WITH_BUSINESS = /\bbusiness$/i;

/** PURE. The business's own name, or null when the title may be a claim. */
function nameIn(title: string): string | null {
  const name = title.split(AFTER_NAME)[0].trim();
  const isName =
    name.length > 0 &&
    name.split(SPACES).length <= MAX_NAME_WORDS &&
    !(FIGURE.test(name) || BOAST.test(name));
  return isName ? name : null;
}

/** PURE. "SaaS business", "Service Business", or "A business" when unknown. */
function businessOf(kind: string | null): string {
  if (!kind || EMPTY_KIND.test(kind) || FIGURE.test(kind)) {
    return "A business";
  }
  const named = kind.charAt(0).toUpperCase() + kind.slice(1);
  return ENDS_WITH_BUSINESS.test(named) ? named : `${named} business`;
}

/**
 * PURE. The text "Test this business" puts in the founder's idea box.
 *
 * WHAT IT LEAVES OUT IS THE POINT. The founder sends it as their own first
 * message, so the interviewer, the extractor and the gate judge read it as the
 * founder's words. A seller's claim in it ("$16.9K Per Month") would arrive as
 * something the founder knows. So the title is used only for a plain name, and
 * what the business does comes from the match model's sentence, which is told to
 * hold no claims and is dropped if it does. Without one, a visible gap asks the
 * founder, because the interviewer cannot open the link.
 *
 * It starts with the business, because `components/chat/idea-name.ts` names the
 * project after the first words.
 */
export function businessTestText({
  fit,
  kind,
  sourceId,
  title,
  url,
  why,
}: Pick<
  MatchedListing,
  "fit" | "kind" | "sourceId" | "title" | "url" | "why"
>): string {
  const { label, titleIsName } = LISTING_SOURCES[sourceId];
  const name = titleIsName ? nameIn(title) : null;
  const what = name ? `${name}, a business` : businessOf(kind);
  // "mentions" is code's own sentence about search words, not a description.
  const isDescription = fit !== "mentions" && !FIGURE.test(why);
  const does = isDescription ? why : "[say in your own words what it does]";
  return `${what} for sale on ${label} (${url}). What it does: ${does}\n\nI'm considering buying it. Help me test whether people really have the problem it solves.`;
}
