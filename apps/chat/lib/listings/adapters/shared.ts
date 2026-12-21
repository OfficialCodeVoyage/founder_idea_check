import { setTimeout as sleep } from "node:timers/promises";
import type { SignalFailureKind } from "@/lib/signals/types";
import type { HttpFailure } from "../http";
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

/**
 * PURE. Reads a reply item by item, so one odd item is skipped. Null when the
 * reply had items and not one could be read: the site changed its shape, and
 * that must not look like an empty market.
 */
export function readItems(
  items: readonly unknown[],
  read: (item: unknown) => ItemReading
): Listing[] | null {
  const readings = items.map(read);
  if (readings.length > 0 && readings.every((reading) => reading === null)) {
    return null;
  }
  return readings.filter(
    (reading): reading is Listing =>
      reading !== null && reading !== "not-for-sale"
  );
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
  listings: Listing[] | null;
  failure: HttpFailure | null;
};

/**
 * Searches a marketplace one term after another, never in parallel: these are
 * other people's rate limits.
 *
 * One answered request makes the outcome `ok`, with `note` naming the terms
 * that were not (fully) searched. None answered is the failure itself.
 */
export async function searchInTurn<Term>({
  sourceId,
  terms,
  label,
  search,
  pauseMs = 0,
}: {
  sourceId: ListingSourceId;
  terms: readonly Term[];
  /** How the note names a term. */
  label: (term: Term) => string;
  search: (term: Term) => Promise<TermResult>;
  pauseMs?: number;
}): Promise<ListingFetchOutcome> {
  const found: Listing[] = [];
  const missed: string[] = [];
  let answered = false;
  let failure: HttpFailure | null = null;

  for (const [index, term] of terms.entries()) {
    if (failure && ENDS_THE_SEARCH.has(failure.kind)) {
      missed.push(label(term));
      continue;
    }
    if (index > 0 && pauseMs > 0) {
      // A deliberate gap between requests to one site.
      await sleep(pauseMs);
    }
    const result = await search(term);
    if (result.listings) {
      answered = true;
      found.push(...result.listings);
    }
    if (result.failure) {
      failure = result.failure;
      missed.push(label(term));
    }
  }

  const site = LISTING_SOURCES[sourceId].label;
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
    note: failure
      ? `${site} was not fully searched for ${LIST_FORMAT.format(missed)} because ${MISSED_BECAUSE[failure.kind]}.`
      : null,
  };
}
