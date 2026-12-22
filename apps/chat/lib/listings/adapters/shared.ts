import { setTimeout as sleep } from "node:timers/promises";
import type { SignalFailureKind } from "@/lib/signals/types";
import type { HttpFailure } from "../http";
import { unreadableNote } from "../lane-notes";
import { LISTING_SOURCES } from "../sources";
import {
  type Listing,
  type ListingFetchOutcome,
  type ListingSourceId,
  MAX_LISTING_SUMMARY_CHARS,
  MAX_LISTING_TITLE_CHARS,
} from "../types";

/**
 * What the five marketplace connections share: the rules a seller's text, link
 * and figures pass before they become a `Listing`, and the loop for a
 * marketplace that needs more than one request. No network of its own.
 */

const CONTROL_OR_SPACE_RUN = /[\s\p{Cc}]+/gu;
const HALF_CHARACTER = /[\uD800-\uDBFF]$/;
const MAX_KIND_CHARS = 80;

/** PURE. One line, no control characters, cut to `maxChars`. */
function cleanText(raw: string | null | undefined, maxChars: number): string {
  return (
    (raw ?? "")
      .replace(CONTROL_OR_SPACE_RUN, " ")
      .trim()
      .slice(0, maxChars)
      // The cut may fall between the two halves of one emoji.
      .replace(HALF_CHARACTER, "")
      .trimEnd()
  );
}

/** PURE. The link, or null unless it is https on the marketplace's own domain. */
function listingUrl(sourceId: ListingSourceId, raw: string): string | null {
  if (!URL.canParse(raw)) {
    return null;
  }
  const url = new URL(raw);
  const { host } = LISTING_SOURCES[sourceId];
  const onSite = url.hostname === host || url.hostname.endsWith(`.${host}`);
  const plain = url.username === "" && url.password === "";
  return url.protocol === "https:" && onSite && plain ? url.href : null;
}

/** PURE. A loss is a real figure, so this keeps the sign. */
function signedDollars(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? Math.round(value) : null;
}

/** PURE. A price or a revenue: whole dollars, and never below zero. */
function wholeDollars(value: number | null): number | null {
  return value !== null && value >= 0 ? signedDollars(value) : null;
}

/** PURE. `YYYY-MM-DD`, or null for no date and for one that does not parse. */
function isoDate(raw: string | null | undefined): string | null {
  const time = raw ? Date.parse(raw) : Number.NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** What one reply item says, before the shared rules are applied to it. */
export type ListingDraft = {
  /** The marketplace's own id. */
  ownId: string;
  title: string | null | undefined;
  url: string;
  summary: string | null | undefined;
  kind: string | null | undefined;
  askingPriceUsd: number | null;
  annualRevenueUsd: number | null;
  annualProfitUsd: number | null;
  revenueVerified: boolean;
  figuresAnnualised: boolean;
  listedAt: string | null | undefined;
};

/** PURE. Null when the item has no title or no acceptable link. */
export function toListing(
  sourceId: ListingSourceId,
  draft: ListingDraft
): Listing | null {
  const title = cleanText(draft.title, MAX_LISTING_TITLE_CHARS);
  const url = listingUrl(sourceId, draft.url);
  if (!(title && url && draft.ownId)) {
    return null;
  }
  const annualRevenueUsd = wholeDollars(draft.annualRevenueUsd);
  return {
    id: `${sourceId}:${draft.ownId}`,
    sourceId,
    title,
    url,
    summary: cleanText(draft.summary, MAX_LISTING_SUMMARY_CHARS),
    kind: cleanText(draft.kind, MAX_KIND_CHARS) || null,
    askingPriceUsd: wholeDollars(draft.askingPriceUsd),
    annualRevenueUsd,
    annualProfitUsd: signedDollars(draft.annualProfitUsd),
    revenueVerified: draft.revenueVerified && annualRevenueUsd !== null,
    figuresAnnualised: draft.figuresAnnualised,
    listedAt: isoDate(draft.listedAt),
  };
}

/** A listing, a business that is no longer for sale, or (null) unreadable. */
export type ItemReading = Listing | "not-for-sale" | null;

/** What one reply held. */
export type ItemsRead = {
  listings: Listing[];
  /** The items that could not be read, as text, so a repeat counts once. */
  unreadable: string[];
};

/**
 * PURE. Reads a reply item by item, so one odd item is skipped and counted.
 * Null when some items could not be read and no listing was: the site changed
 * its shape, and that must not look like an empty market, not even when a sold
 * business beside them was still readable.
 */
export function readItems(
  items: readonly unknown[],
  read: (item: unknown) => ItemReading
): ItemsRead | null {
  const listings: Listing[] = [];
  const unreadable: string[] = [];
  for (const item of items) {
    const reading = read(item);
    if (reading === null) {
      unreadable.push(JSON.stringify(item) ?? "");
    } else if (reading !== "not-for-sale") {
      listings.push(reading);
    }
  }
  return unreadable.length > 0 && listings.length === 0
    ? null
    : { listings, unreadable };
}

export function uniqueById(listings: readonly Listing[]): Listing[] {
  return [
    ...new Map(listings.map((listing) => [listing.id, listing])).values(),
  ];
}

export function sourceFailure(
  sourceId: ListingSourceId,
  { kind, detail }: HttpFailure
): ListingFetchOutcome {
  return { ok: false, failure: { sourceId, kind, detail } };
}

export function unreadableReply(sourceId: ListingSourceId): HttpFailure {
  return {
    kind: "schema-drift",
    detail: `${LISTING_SOURCES[sourceId].label} sent a reply in an unexpected shape, so its listings could not be read.`,
  };
}

/** The adapter's own stop: without a key, nothing is asked at all. */
export function missingKey(
  sourceId: ListingSourceId,
  variable: string
): ListingFetchOutcome {
  return sourceFailure(sourceId, {
    kind: "missing-credential",
    detail: `${LISTING_SOURCES[sourceId].label} was not searched because ${variable} is not set.`,
  });
}

/** The two refusals of a marketplace that sells API access with an account. */
export function accountRefusals(
  site: string,
  variable: string
): Readonly<Partial<Record<number, HttpFailure>>> {
  return {
    401: {
      kind: "missing-credential",
      detail: `${site} refused the key, so check the value of ${variable}.`,
    },
    403: {
      kind: "blocked",
      detail: `${site} refused the request because this account or plan has no API access.`,
    },
  };
}

/** Refusals the next request would meet too, so no more are sent. */
const ENDS_THE_SEARCH: ReadonlySet<SignalFailureKind> = new Set([
  "blocked",
  "rate-limited",
  "missing-credential",
]);

const MISSED_BECAUSE: Readonly<Record<SignalFailureKind, string>> = {
  blocked: "it refused the request",
  unavailable: "it did not answer",
  "rate-limited": "too many requests were made",
  disabled: "it is switched off",
  "missing-credential": "it refused the key",
  "schema-drift": "its reply could not be read",
};

const LIST_FORMAT = new Intl.ListFormat("en-US");

/** How one search word, phrase or category went. */
export type TermResult = {
  /** Null when no request for it was answered. */
  read: ItemsRead | null;
  /** The marketplace had more for it than was read. */
  hasMore: boolean;
  failure: HttpFailure | null;
};

export function unanswered(failure: HttpFailure): TermResult {
  return { read: null, hasMore: false, failure };
}

/** PURE. The sentences that are true, as one note, or null for none. */
export function noteOf(
  ...sentences: readonly (string | false | null)[]
): string | null {
  return sentences.filter(Boolean).join(" ") || null;
}

/** PURE. How many items could not be read, or null when all could. */
export function unreadableSentence(
  unreadable: readonly string[]
): string | null {
  const count = new Set(unreadable).size;
  return count > 0 ? unreadableNote(count) : null;
}

/**
 * Searches a marketplace one term after another, never in parallel: these are
 * other people's rate limits.
 *
 * One answered request makes the outcome `ok`, with `note` naming the terms
 * that were not (fully) searched, or had more results than were read. None
 * answered is the failure itself.
 */
export async function searchInTurn<Term>({
  sourceId,
  terms,
  label,
  search,
  pauseMs = 0,
  abortSignal,
}: {
  sourceId: ListingSourceId;
  terms: readonly Term[];
  /** How the note names a term. */
  label: (term: Term) => string;
  search: (term: Term) => Promise<TermResult>;
  pauseMs?: number;
  abortSignal: AbortSignal | undefined;
}): Promise<ListingFetchOutcome> {
  const found: Listing[] = [];
  const unreadable: string[] = [];
  const missed: string[] = [];
  const cut: string[] = [];
  let answered = false;
  let failure: HttpFailure | null = null;

  const site = LISTING_SOURCES[sourceId].label;
  for (const [index, term] of terms.entries()) {
    // No pause after a stop: the pauses alone could outlast the time the scan
    // still waits, and what was found would be lost.
    if (abortSignal?.aborted) {
      failure ??= {
        kind: "unavailable",
        detail: `The search was stopped before ${site} answered.`,
      };
      missed.push(label(term));
      continue;
    }
    if (failure && ENDS_THE_SEARCH.has(failure.kind)) {
      missed.push(label(term));
      continue;
    }
    if (index > 0 && pauseMs > 0) {
      // A deliberate gap between requests to one site.
      await sleep(pauseMs);
    }
    const result = await search(term);
    if (result.read) {
      answered = true;
      found.push(...result.read.listings);
      unreadable.push(...result.read.unreadable);
    }
    if (result.hasMore) {
      cut.push(label(term));
    }
    if (result.failure) {
      failure = result.failure;
      missed.push(label(term));
    }
  }

  if (!answered) {
    return sourceFailure(
      sourceId,
      failure ?? {
        kind: "unavailable",
        detail: `${site} was not searched because there was nothing to search for.`,
      }
    );
  }
  return {
    ok: true,
    sourceId,
    listings: uniqueById(found),
    note: noteOf(
      failure !== null &&
        `${site} was not fully searched for ${LIST_FORMAT.format(missed)} because ${MISSED_BECAUSE[failure.kind]}.`,
      cut.length > 0 &&
        `${site} has more results for ${LIST_FORMAT.format(cut)} than IdeaGate reads, so only the first ones were compared.`,
      unreadableSentence(unreadable)
    ),
  };
}
