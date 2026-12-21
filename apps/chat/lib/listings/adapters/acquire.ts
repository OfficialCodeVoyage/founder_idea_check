import { z } from "zod";
import { fetchJson } from "../http";
import type { ListingAdapter } from "../types";
import {
  accountRefusals,
  type ItemReading,
  missingKey,
  readItems,
  searchInTurn,
  toListing,
  unreadableReply,
} from "./shared";

/** Acquire.com's REST search, one request per phrase. Figures are yearly USD. */

const SOURCE_ID = "acquire";
const SEARCH_URL = "https://app.acquire.com/api/v1/search/listings";
const MAX_PHRASES = 4;
const RESULTS_PER_PHRASE = 25;
const ON_SALE: ReadonlySet<string> = new Set(["listed", "under_offer"]);

const ItemSchema = z.object({
  listingUrl: z.url(),
  listingHeadline: z.string(),
  listingStatus: z.string(),
  type: z.string().nullish(),
  about: z.string().nullish(),
  askingPrice: z.number().nullable(),
  totalRevenueAnnual: z.number().nullable(),
  totalProfitAnnual: z.number().nullable(),
});

const ReplySchema = z.object({ results: z.array(z.unknown()) });

function readItem(item: unknown): ItemReading {
  const parsed = ItemSchema.safeParse(item);
  if (!parsed.success) {
    return null;
  }
  const listing = parsed.data;
  if (!ON_SALE.has(listing.listingStatus)) {
    return "not-for-sale";
  }
  // The last part of the path is the startup; the one before it is the seller.
  const ownId = new URL(listing.listingUrl).pathname
    .split("/")
    .filter(Boolean)
    .at(-1);
  return toListing(SOURCE_ID, {
    ownId: ownId ?? "",
    title: listing.listingHeadline,
    url: listing.listingUrl,
    summary: listing.about,
    kind: listing.type,
    askingPriceUsd: listing.askingPrice,
    annualRevenueUsd: listing.totalRevenueAnnual,
    annualProfitUsd: listing.totalProfitAnnual,
    // `hasMetrics` says an account is connected, not that they checked it.
    revenueVerified: false,
    figuresAnnualised: false,
    listedAt: null,
  });
}

export function createAcquireAdapter({
  apiKey,
  fetchImpl,
}: {
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
}): ListingAdapter {
  return ({ plan, abortSignal }) => {
    const key = apiKey?.trim();
    if (!key) {
      return Promise.resolve(missingKey(SOURCE_ID, "ACQUIRE_API_KEY"));
    }
    const filters =
      plan.maxPriceUsd === null
        ? {}
        : { filters: { askingPrice: { max: plan.maxPriceUsd } } };
    return searchInTurn({
      sourceId: SOURCE_ID,
      terms: plan.phrases.slice(0, MAX_PHRASES),
      label: (phrase) => `"${phrase}"`,
      search: async (phrase) => {
        const reply = await fetchJson({
          site: "Acquire.com",
          url: SEARCH_URL,
          init: {
            method: "POST",
            headers: {
              authorization: `Bearer ${key}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              query: phrase,
              take: RESULTS_PER_PHRASE,
              ...filters,
            }),
          },
          fetchImpl,
          abortSignal,
          statusFailures: accountRefusals("Acquire.com", "ACQUIRE_API_KEY"),
        });
        if (!reply.ok) {
          return { listings: null, failure: reply.failure };
        }
        const parsed = ReplySchema.safeParse(reply.body);
        const listings = parsed.success
          ? readItems(parsed.data.results, readItem)
          : null;
        return listings
          ? { listings, failure: null }
          : { listings: null, failure: unreadableReply(SOURCE_ID) };
      },
    });
  };
}
