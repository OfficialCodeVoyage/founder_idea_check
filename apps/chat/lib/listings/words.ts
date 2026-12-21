import { tokenize } from "../phases/context";
import type { Listing, MatchedListing } from "./types";

/**
 * MATCHING WITHOUT A MODEL. Two jobs: the only matching a marketplace that
 * forbids AI use (TrustMRR) ever gets, and the fallback when a model call fails.
 *
 * It claims exactly what it did: a search word is in the listing's title or
 * summary. That is the fit `mentions`, never "same problem".
 *
 * PURE. No "ai", no network, no clock.
 */

const COMBINING_MARKS = /\p{M}+/gu;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/u;
const ONLY_DIGITS = /^\d+$/;

/** One letter is what is left of "e-commerce" or "hotel's". Never a search word. */
const MIN_SEARCH_WORD_CHARS = 2;
/** Longer than any English word: a pasted id or URL, not something to look for. */
const MAX_SEARCH_WORD_CHARS = 30;

/**
 * Words any listing, or any description of an idea, holds whatever its market.
 * Searching for one matches everything, which reads as "all of these are close
 * to your idea". Singular forms; `wordForms` covers the plurals and "helps".
 */
const GENERIC_WORDS: ReadonlySet<string> = new Set([
  // What everything for sale here is.
  "ai",
  "app",
  "application",
  "business",
  "company",
  "digital",
  "internet",
  "online",
  "platform",
  "product",
  "project",
  "saas",
  "service",
  "site",
  "software",
  "solution",
  "startup",
  "system",
  "tool",
  "web",
  "website",
  // What every tool says it does.
  "management",
  "manager",
  "support",
  "tracker",
  "tracking",
  // Half of "real estate", whose other half finds it. Alone it is any "real".
  "real",
  // Who everything is for.
  "anyone",
  "client",
  "customer",
  "everyone",
  "founder",
  "owner",
  "people",
  "person",
  "someone",
  "team",
  "user",
  // How an idea is told.
  "able",
  "about",
  "after",
  "all",
  "also",
  "always",
  "any",
  "because",
  "been",
  "before",
  "being",
  "best",
  "better",
  "build",
  "cannot",
  "cost",
  "could",
  "current",
  "currently",
  "day",
  "did",
  "does",
  "doesn",
  "don",
  "each",
  "easily",
  "easy",
  "even",
  "every",
  "find",
  "first",
  "get",
  "give",
  "good",
  "had",
  "having",
  "help",
  "hour",
  "idea",
  "instead",
  "isn",
  "just",
  "keep",
  "let",
  "like",
  "lose",
  "lot",
  "make",
  "making",
  "manage",
  "managing",
  "many",
  "money",
  "month",
  "more",
  "most",
  "much",
  "need",
  "never",
  "new",
  "often",
  "one",
  "only",
  "over",
  "pay",
  "price",
  "problem",
  "same",
  "should",
  "simple",
  "small",
  "some",
  "something",
  "spend",
  "still",
  "such",
  "take",
  "thing",
  "through",
  "time",
  "today",
  "too",
  "two",
  "use",
  "used",
  "using",
  "very",
  "want",
  "way",
  "week",
  "where",
  "while",
  "without",
  "work",
  "year",
]);

/**
 * Words that end in "s" and mean something else without it. "sales" is here
 * because every listing says "for sale", "news" because every one says "new".
 */
const NOT_A_PLURAL: ReadonlySet<string> = new Set([
  "customs",
  "goods",
  "news",
  "sales",
]);
const ES_PLURAL_ENDING = /(?:s|sh|ch|x|z)es$/;
/** "gas", "sms" and "ios" are whole words; "apps" and "gyms" are plurals. */
const MIN_PLURAL_CHARS = 4;

/** Two ways to write one word, which the split below would make two. */
const E_COMMERCE = /\be[- ]commerce\b/g;

/**
 * PURE. Lowercase, accents dropped, so "Hôtel" and "hotel" are one word, and
 * "e-commerce" the one word "ecommerce".
 */
function plain(text: string): string {
  return text
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(E_COMMERCE, "ecommerce");
}

/**
 * PURE. Every spelling of a search word, for a marketplace whose own search
 * finds only the one it was given.
 */
export function spellingsOf(word: string): string[] {
  return word === "ecommerce" ? [word, "e-commerce"] : [word];
}

/** PURE. Every word of a text, in any script, in order. */
export function wordsOf(text: string): string[] {
  return plain(text)
    .split(NOT_LETTER_OR_DIGIT)
    .filter((word) => word.length > 0);
}

/**
 * PURE. The word, and what it could be the plural of. Every candidate is kept
 * rather than one guessed ("movies" is not "movy", "companies" is not
 * "companie"), and two words are the same when any of their forms agree. A
 * candidate that is no word ("busines") matches nothing, so it costs nothing.
 */
function wordForms(word: string): string[] {
  const isPlural =
    word.endsWith("s") &&
    word.length >= MIN_PLURAL_CHARS &&
    !NOT_A_PLURAL.has(word);
  if (!isPlural) {
    return [word];
  }
  const forms = [word, word.slice(0, -1)];
  if (word.endsWith("ies")) {
    forms.push(`${word.slice(0, -3)}y`);
  } else if (ES_PLURAL_ENDING.test(word)) {
    forms.push(word.slice(0, -2));
  }
  return forms;
}

function isGeneric(word: string): boolean {
  return wordForms(word).some((form) => GENERIC_WORDS.has(form));
}

/**
 * PURE. The first `max` words worth searching for: each once (a plural is not a
 * second word), without the generic ones. When there is nothing BUT generic
 * words they are kept, because a broad search the founder can narrow beats none.
 */
export function pickSearchWords(
  words: readonly string[],
  max: number
): string[] {
  const usable = words.filter(
    (word) =>
      word.length >= MIN_SEARCH_WORD_CHARS &&
      word.length <= MAX_SEARCH_WORD_CHARS &&
      !(ONLY_DIGITS.test(word) || SMALL_WORDS.has(word))
  );
  const specific = usable.filter((word) => !isGeneric(word));

  const picked: string[] = [];
  const seen = new Set<string>();
  for (const word of specific.length > 0 ? specific : usable) {
    if (picked.length === max) {
      break;
    }
    const forms = wordForms(word);
    if (!forms.some((form) => seen.has(form))) {
      picked.push(word);
    }
    for (const form of forms) {
      seen.add(form);
    }
  }
  return picked;
}

/**
 * The small words a sentence cannot do without, in English and in the other
 * languages written in the same letters. A word that is also English ("die",
 * "met", "pour", "fur") or starts a name ("Los Angeles", "MIT", "OS") is in
 * neither list.
 */
const ENGLISH_GLUE: ReadonlySet<string> = new Set(
  "the and to for that are with who their they an by from it is of".split(" ")
);
/** Never a search word, whatever the model answers ("software as a service"). */
const SMALL_WORDS: ReadonlySet<string> = new Set([
  ...ENGLISH_GLUE,
  ..."as at be in no on or our we your".split(" "),
]);
const OTHER_GLUE: ReadonlySet<string> = new Set(
  [
    "les une qui dans avec aux ils leurs", // French
    "el una para que por como sus", // Spanish
    "der das und ein eine einen nicht ist auf wir", // German
    "il gli che della sono nel", // Italian
    "uma nao em sao", // Portuguese
    "het een voor niet zijn", // Dutch
    "dla nie jest ktore oraz", // Polish
  ]
    .join(" ")
    .split(" ")
);
/** One can be part of a name ("El Paso"). */
const MIN_OTHER_GLUE = 2;

/** PURE. More small words of another language than of English. */
function isInAnotherLanguage(text: string): boolean {
  const words = wordsOf(text);
  const count = (glue: ReadonlySet<string>) =>
    words.filter((word) => glue.has(word)).length;
  const others = count(OTHER_GLUE);
  return others >= MIN_OTHER_GLUE && others > count(ENGLISH_GLUE);
}

/**
 * PURE. The founder's own words to search with when the model gave none: the
 * ones said most often, earliest first among equals.
 *
 * ENGLISH ONLY, because the marketplaces are. `lib/phases/context.ts::tokenize`
 * keeps no other script, and `isInAnotherLanguage` turns away the languages that
 * share this one. Such an idea yields nothing here, and the scan says so rather
 * than searching English listings for words they cannot hold and reporting that
 * nothing was for sale.
 */
export function contentWords(text: string, max: number): string[] {
  if (isInAnotherLanguage(text)) {
    return [];
  }
  const words = tokenize(plain(text));
  const counts = new Map<string, number>();
  for (const word of words) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const mostSaidFirst = [...counts].sort(([, a], [, b]) => b - a);
  return pickSearchWords(
    mostSaidFirst.map(([word]) => word),
    max
  );
}

const QUOTED_LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** PURE. The listing with the search words it holds, or null when it has none. */
export function matchByWords(
  listing: Listing,
  keywords: readonly string[]
): MatchedListing | null {
  const present = new Set(
    wordsOf(`${listing.title} ${listing.summary}`).flatMap(wordForms)
  );
  const mentioned = keywords.filter((keyword) =>
    wordForms(keyword).some((form) => present.has(form))
  );
  if (mentioned.length === 0) {
    return null;
  }
  return {
    ...listing,
    fit: "mentions",
    why: `Mentions ${QUOTED_LIST.format(mentioned.map((word) => `"${word}"`))}`,
  };
}
