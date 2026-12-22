import { DEFAULT_WHY } from "./match";
import { LISTING_SOURCES } from "./sources";
import type { MatchedListing } from "./types";

/** Digits and "profit" that are no figure. */
const NO_FIGURE = /\b(?:b2[bc]|[23]d|24\/7|web3|non-?profits?)\b/gi;
const FIGURE =
  /[$€£%#\d]|\b(?:mrr|arr|revenues?|profits?|profitable|earnings?)\b/i;
/** In a title these sell. In a sentence they describe. */
const SALES_WORD =
  /\b(?:sales?|selling|income|money|cash|passive|turnkey|users?|customers?|clients?|subscribers?|downloads?|traffic|growing|growth|viral|proven|best|top|fastest)\b/i;

/** Where a title stops being the name: "PayChaser | Invoices that get paid". */
const AFTER_NAME = /\s+[|–—-]\s+|:\s/;
/** Longer is a description: "Hotel Management System App". */
const MAX_NAME_WORDS = 3;
const SPACES = /\s+/;

/** Kinds that say nothing about the business. */
const EMPTY_KIND = /^(?:other|domain(?: only)?)$/i;
const ENDS_WITH_BUSINESS = /\bbusiness$/i;

const NO_DESCRIPTION: ReadonlySet<string> = new Set(Object.values(DEFAULT_WHY));

function hasFigure(text: string): boolean {
  return FIGURE.test(text.replace(NO_FIGURE, ""));
}

/** PURE. The business's own name, or null when the title may be a claim. */
function nameIn(title: string): string | null {
  const name = title.split(AFTER_NAME)[0].trim();
  const isName =
    name.length > 0 &&
    name.split(SPACES).length <= MAX_NAME_WORDS &&
    !(hasFigure(name) || SALES_WORD.test(name));
  return isName ? name : null;
}

/** PURE. "SaaS business", "Service Business", or "A business" when unknown. */
function businessOf(kind: string | null): string {
  if (!kind || EMPTY_KIND.test(kind) || hasFigure(kind)) {
    return "A business";
  }
  const named = kind.charAt(0).toUpperCase() + kind.slice(1);
  return ENDS_WITH_BUSINESS.test(named) ? named : `${named} business`;
}

/**
 * PURE. The text "Test this business" puts in the founder's idea box.
 *
 * The founder sends it as their own first message, so the interviewer, the
 * extractor and the gate judge read it as the founder's words. TWO THINGS KEEP A
 * SELLER'S CLAIM FROM BECOMING THE FOUNDER'S KNOWLEDGE. What the business does
 * is the match model's sentence, never the seller's text, and it is said to come
 * from a listing nobody checked. And no figure is passed on at all: not from the
 * title, which on some marketplaces is the revenue ("$16.9K Per Month"), and not
 * from the sentence.
 *
 * Without a usable sentence the interviewer is told to ask, because it cannot
 * open the link.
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
  // "mentions" and the default sentences are code's own, not a description.
  const isDescription =
    fit !== "mentions" && !NO_DESCRIPTION.has(why) && !hasFigure(why);
  const does = isDescription
    ? `According to its listing, which I have not checked: ${why}`
    : "Ask me first what it does and for whom.";
  return `${what} for sale on ${label} (${url}). ${does}\n\nI'm considering buying it. Help me test whether people really have the problem it solves.`;
}
