import { z } from "zod";
import { fetchJson, type HttpFailure } from "../http";
import type { ListingAdapter } from "../types";
import { spellingsOf } from "../words";
import {
  type ItemReading,
  missingKey,
  noteOf,
  readItems,
  sourceFailure,
  toListing,
  uniqueById,
  unreadableReply,
  unreadableSentence,
} from "./shared";

/**
 * Flippa through Apify's `solidcode/flippa-scraper`: one paid run that takes
 * every keyword's search page at once, on the operator's own Apify account.
 */

const SOURCE_ID = "flippa";
/** `maxTotalChargeUsd` is the hard ceiling on what one scan may cost. */
const RUN_URL =
  "https://api.apify.com/v2/acts/solidcode~flippa-scraper/run-sync-get-dataset-items?timeout=110&maxTotalChargeUsd=0.10";
const MAX_RESULTS = 100;
const MAX_KEYWORDS = 5;
/** A little longer than the run's own `timeout`, so Apify answers first. */
const TIMEOUT_MS = 120_000;
/** An auction's figure is a bid or an opening bid, not what the seller asks. */
const AUCTION_PRICES: ReadonlySet<string> = new Set([
  "Starting Price",
  "Highest Bid",
]);
const SOLD_STATUSES: ReadonlySet<string> = new Set(["won", "sold"]);

const STATUS_FAILURES: Readonly<Partial<Record<number, HttpFailure>>> = {
  400: {
    kind: "unavailable",
    detail: "Apify did not finish the Flippa search, so nothing was returned.",
  },
  401: {
    kind: "missing-credential",
    detail: "Apify refused the key, so check the value of APIFY_TOKEN.",
  },
  402: {
    kind: "blocked",
    detail:
      "Apify would not run the Flippa search because the account's credit or plan limit is used up.",
  },
  403: {
    kind: "blocked",
    detail:
      "Apify refused the Flippa search because this account may not run the scraper.",
  },
  408: {
    kind: "unavailable",
    detail: "The Flippa search on Apify ran out of time.",
  },
};

const ItemSchema = z.object({
  id: z.union([z.string().min(1), z.number()]),
  url: z.string(),
  title: z.string().nullish(),
  displayName: z.string().nullish(),
  summary: z.string().nullish(),
  propertyType: z.string().nullish(),
  price: z.number().nullish(),
  currency: z.string().nullish(),
  annualRevenue: z.number().nullish(),
  annualProfit: z.number().nullish(),
  hasVerifiedRevenue: z.boolean().nullish(),
  status: z.string().nullish(),
  saleMethodTitle: z.string().nullish(),
});

const ReplySchema = z.array(z.unknown());

function readItem(item: unknown): ItemReading {
  const parsed = ItemSchema.safeParse(item);
  if (!parsed.success) {
    return null;
  }
  const listing = parsed.data;
  const saleLabel = listing.saleMethodTitle ?? "";
  if (
    saleLabel === "Sold" ||
    SOLD_STATUSES.has(listing.status?.toLowerCase() ?? "")
  ) {
    return "not-for-sale";
  }
  // "USD $". Money in any other currency is left unknown, not converted.
  const inUsd = listing.currency?.trim().toUpperCase().startsWith("USD");
  const usd = (value: number | null | undefined) =>
    inUsd ? (value ?? null) : null;
  return toListing(SOURCE_ID, {
    ownId: String(listing.id),
    title: listing.title || listing.displayName,
    url: listing.url,
    summary: listing.summary,
    kind: listing.propertyType,
    askingPriceUsd: AUCTION_PRICES.has(saleLabel) ? null : usd(listing.price),
    annualRevenueUsd: usd(listing.annualRevenue),
    annualProfitUsd: usd(listing.annualProfit),
    revenueVerified: listing.hasVerifiedRevenue === true,
    // The scraper gives "monthly x 12" for both.
    figuresAnnualised: true,
    listedAt: null,
  });
}

/** PURE. The address of one keyword's search page on flippa.com. */
function searchPageUrl(keyword: string, maxPriceUsd: number | null): string {
  const url = new URL("https://flippa.com/search");
  url.searchParams.set("query[keyword]", keyword);
  url.searchParams.set("filter[status]", "open");
  if (maxPriceUsd !== null) {
    url.searchParams.set("filter[price][max]", String(maxPriceUsd));
  }
  return url.href;
}

/** Apify's answers for a run that started and did not finish. */
const FAILED_RUN_STATUSES: ReadonlySet<number> = new Set([400, 408]);
/** A server error sooner than this came instead of a run, not after one. */
const MIN_RUN_MS = 3000;

/**
 * PURE. Whether a reply without rows may still be a run Apify bills. Yes unless
 * something shows that none started: a run booked for nothing is the smaller
 * mistake.
 */
function mayHaveRun({
  elapsedMs,
  neverSent,
  status,
}: {
  elapsedMs: number;
  neverSent: boolean;
  status: number | null;
}): boolean {
  if (status === null) {
    return !neverSent;
  }
  if (status >= 500) {
    return elapsedMs >= MIN_RUN_MS;
  }
  return status < 300 || FAILED_RUN_STATUSES.has(status);
}

/**
 * Told once per run Apify may have billed. `rows` is every row it returned,
 * including the sold, repeated and unreadable ones, because it bills them all.
 * Null when it did not say: a run that timed out may still have been billed.
 */
export type OnFlippaRun = (rows: number | null) => void;

export function createFlippaAdapter({
  apifyToken,
  fetchImpl,
  onRun,
}: {
  apifyToken: string | undefined;
  fetchImpl: typeof fetch;
  onRun?: OnFlippaRun;
}): ListingAdapter {
  return async ({ plan, abortSignal }) => {
    const token = apifyToken?.trim();
    if (!token) {
      return missingKey(SOURCE_ID, "APIFY_TOKEN");
    }
    const keywords = plan.keywords.flatMap(spellingsOf).slice(0, MAX_KEYWORDS);
    // With no search page the scraper browses everything, and still charges.
    if (keywords.length === 0) {
      return sourceFailure(SOURCE_ID, {
        kind: "unavailable",
        detail:
          "Flippa was not searched because there was nothing to search for.",
      });
    }
    const startedAt = Date.now();
    const reply = await fetchJson({
      site: "Apify",
      url: RUN_URL,
      init: {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          searchUrls: keywords.map((keyword) =>
            searchPageUrl(keyword, plan.maxPriceUsd)
          ),
          status: "open",
          maxResults: MAX_RESULTS,
        }),
      },
      fetchImpl,
      timeoutMs: TIMEOUT_MS,
      abortSignal,
      statusFailures: STATUS_FAILURES,
    });
    if (!reply.ok) {
      if (mayHaveRun({ ...reply, elapsedMs: Date.now() - startedAt })) {
        onRun?.(null);
      }
      return sourceFailure(SOURCE_ID, reply.failure);
    }
    const parsed = ReplySchema.safeParse(reply.body);
    onRun?.(parsed.success ? parsed.data.length : null);
    const read = parsed.success ? readItems(parsed.data, readItem) : null;
    if (!(parsed.success && read)) {
      return sourceFailure(SOURCE_ID, unreadableReply(SOURCE_ID));
    }
    return {
      ok: true,
      sourceId: SOURCE_ID,
      listings: uniqueById(read.listings),
      note: noteOf(
        parsed.data.length >= MAX_RESULTS &&
          `Only the first ${MAX_RESULTS} Flippa results were read, for all search words together.`,
        unreadableSentence(read.unreadable)
      ),
    };
  };
}
