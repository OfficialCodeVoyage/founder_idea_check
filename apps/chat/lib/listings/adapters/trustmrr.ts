import { z } from "zod";
import { fetchJson, type HttpFailure } from "../http";
import type { ListingAdapter, ListingPlan, TrustMrrCategory } from "../types";
import {
  accountRefusals,
  type ItemReading,
  type ItemsRead,
  missingKey,
  readItems,
  searchInTurn,
  type TermResult,
  toListing,
  unreadableReply,
} from "./shared";

/**
 * TrustMRR's list endpoint. It has no text search, so a category is the only
 * way to ask it for a market. ALL ITS MONEY IS IN CENTS.
 */

const SOURCE_ID = "trustmrr";
const API_URL = "https://trustmrr.com/api/v1/startups";
const PAGE_SIZE = 10;
/** With two categories this is six requests, of the ten a minute they allow. */
const MAX_PAGES = 3;
const MAX_CATEGORIES = 2;
const CENTS_PER_DOLLAR = 100;
const MONTHS_PER_YEAR = 12;

/** `xHandle` is left out on purpose: no seller is ever read. */
const ItemSchema = z.object({
  name: z.string(),
  slug: z.string().min(1),
  description: z.string().nullable(),
  category: z.string().nullable(),
  revenue: z.object({ last30Days: z.number().nullable() }),
  profitMarginLast30Days: z.number().nullish(),
  askingPrice: z.number().nullable(),
  onSale: z.boolean(),
  firstListedForSaleAt: z.string().nullish(),
});

const ReplySchema = z.object({
  data: z.array(z.unknown()),
  meta: z.object({ hasMore: z.boolean() }),
});

function readItem(item: unknown): ItemReading {
  const parsed = ItemSchema.safeParse(item);
  if (!parsed.success) {
    return null;
  }
  const startup = parsed.data;
  if (!startup.onSale) {
    return "not-for-sale";
  }
  const { last30Days } = startup.revenue;
  const yearlyRevenue =
    last30Days === null || last30Days < 0
      ? null
      : (last30Days * MONTHS_PER_YEAR) / CENTS_PER_DOLLAR;
  const margin = startup.profitMarginLast30Days;
  return toListing(SOURCE_ID, {
    ownId: startup.slug,
    title: startup.name,
    url: `https://trustmrr.com/startup/${encodeURIComponent(startup.slug)}`,
    summary: startup.description,
    kind: startup.category,
    askingPriceUsd:
      startup.askingPrice === null
        ? null
        : startup.askingPrice / CENTS_PER_DOLLAR,
    annualRevenueUsd: yearlyRevenue,
    annualProfitUsd:
      yearlyRevenue === null || margin === null || margin === undefined
        ? null
        : (yearlyRevenue * margin) / 100,
    // They read the revenue from the payment provider themselves.
    revenueVerified: true,
    figuresAnnualised: true,
    listedAt: startup.firstListedForSaleAt,
  });
}

function pageUrl(
  category: TrustMrrCategory | null,
  page: number,
  maxPriceUsd: number | null
): string {
  const url = new URL(API_URL);
  url.searchParams.set("onSale", "true");
  url.searchParams.set("limit", String(PAGE_SIZE));
  url.searchParams.set("sort", "best-deal");
  url.searchParams.set("page", String(page));
  if (category) {
    url.searchParams.set("category", category);
  }
  if (maxPriceUsd !== null) {
    url.searchParams.set("maxPrice", String(maxPriceUsd * CENTS_PER_DOLLAR));
  }
  return url.href;
}

/** One category's pages. What arrived before a failure is kept. */
async function searchCategory({
  category,
  maxPriceUsd,
  apiKey,
  fetchImpl,
  abortSignal,
}: {
  category: TrustMrrCategory | null;
  maxPriceUsd: ListingPlan["maxPriceUsd"];
  apiKey: string;
  fetchImpl: typeof fetch;
  abortSignal?: AbortSignal;
}): Promise<TermResult> {
  const read: ItemsRead = { listings: [], unreadable: [] };
  // What came before is kept; a first page that failed is no answer at all.
  const stoppedAt = (page: number, failure: HttpFailure): TermResult => ({
    read: page > 1 ? read : null,
    hasMore: false,
    failure,
  });
  let hasMore = true;
  for (let page = 1; hasMore && page <= MAX_PAGES; page += 1) {
    // Each page says whether there is another, and they limit requests per minute.
    const reply = await fetchJson({
      site: "TrustMRR",
      url: pageUrl(category, page, maxPriceUsd),
      init: { headers: { authorization: `Bearer ${apiKey}` } },
      fetchImpl,
      abortSignal,
      statusFailures: accountRefusals("TrustMRR", "TRUSTMRR_API_KEY"),
    });
    if (!reply.ok) {
      return stoppedAt(page, reply.failure);
    }
    const parsed = ReplySchema.safeParse(reply.body);
    const found = parsed.success ? readItems(parsed.data.data, readItem) : null;
    if (!(parsed.success && found)) {
      return stoppedAt(page, unreadableReply(SOURCE_ID));
    }
    read.listings.push(...found.listings);
    read.unreadable.push(...found.unreadable);
    ({ hasMore } = parsed.data.meta);
  }
  return { read, hasMore, failure: null };
}

export function createTrustMrrAdapter({
  apiKey,
  fetchImpl,
}: {
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
}): ListingAdapter {
  return ({ plan, abortSignal }) => {
    const key = apiKey?.trim();
    if (!key) {
      return Promise.resolve(missingKey(SOURCE_ID, "TRUSTMRR_API_KEY"));
    }
    const categories = [...new Set(plan.trustmrrCategories)].slice(
      0,
      MAX_CATEGORIES
    );
    return searchInTurn<TrustMrrCategory | null>({
      sourceId: SOURCE_ID,
      terms: categories.length > 0 ? categories : [null],
      abortSignal,
      label: (category) =>
        category ? `the ${category} category` : "all categories",
      search: (category) =>
        searchCategory({
          category,
          maxPriceUsd: plan.maxPriceUsd,
          apiKey: key,
          fetchImpl,
          abortSignal,
        }),
    });
  };
}
