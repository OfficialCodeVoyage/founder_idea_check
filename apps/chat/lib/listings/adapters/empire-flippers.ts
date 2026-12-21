import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { fetchJson, type HttpFailure } from "../http";
import type { Listing, ListingAdapter, ListingFetchOutcome } from "../types";
import {
  type ItemReading,
  type ItemsRead,
  noteOf,
  readItems,
  sourceFailure,
  toListing,
  uniqueById,
  unreadableReply,
  unreadableSentence,
} from "./shared";

/**
 * Empire Flippers' Marketplace API. Its own text search is poor, so the whole
 * list is returned and matching is left to the scan.
 */

const SOURCE_ID = "empire-flippers";
const LIST_URL =
  "https://api.empireflippers.com/api/v1/listings/list?listing_status=For%20Sale";
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
/** They ask for at most one request a second. */
const REQUEST_GAP_MS = 1100;
const CACHE_MS = 60 * 60 * 1000;

const ItemSchema = z.object({
  listing_number: z.number().int().positive(),
  listing_status: z.string(),
  public_title: z.string(),
  summary: z.string().nullable(),
  listing_price: z.number().nullable(),
  average_annual_gross_revenue: z.number().nullable(),
  average_annual_net_profit: z.number().nullable(),
  monetizations: z.array(z.object({ monetization: z.string() })).nullish(),
  niches: z.array(z.object({ niche: z.string() })).nullish(),
  first_listed_at: z.string().nullish(),
});

const ReplySchema = z.object({
  data: z.object({
    listings: z.array(z.unknown()),
    count: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative(),
  }),
});

function readItem(item: unknown): ItemReading {
  const parsed = ItemSchema.safeParse(item);
  if (!parsed.success) {
    return null;
  }
  const listing = parsed.data;
  if (listing.listing_status !== "For Sale") {
    return "not-for-sale";
  }
  // The niches say what market it is in, and the text below them gets cut.
  const niches = (listing.niches ?? []).map(({ niche }) => niche).join(", ");
  return toListing(SOURCE_ID, {
    ownId: String(listing.listing_number),
    title: listing.public_title,
    url: `https://empireflippers.com/listing/${listing.listing_number}/`,
    summary: niches ? `${niches}. ${listing.summary ?? ""}` : listing.summary,
    kind: (listing.monetizations ?? [])
      .map(({ monetization }) => monetization)
      .join(", "),
    askingPriceUsd: listing.listing_price,
    annualRevenueUsd: listing.average_annual_gross_revenue,
    annualProfitUsd: listing.average_annual_net_profit,
    revenueVerified: false,
    figuresAnnualised: false,
    listedAt: listing.first_listed_at,
  });
}

type Page =
  | { ok: true; read: ItemsRead; count: number; pages: number }
  | { ok: false; failure: HttpFailure };

// Module memory, so every scan in this process shares one list, one fetch and
// one clock: the request limit is theirs, not one scan's.
let cached: { until: number; outcome: ListingFetchOutcome } | null = null;
let inFlight: Promise<ListingFetchOutcome> | null = null;
let lastReplyAt = 0;

async function fetchPage(page: number, fetchImpl: typeof fetch): Promise<Page> {
  await sleep(Math.max(0, lastReplyAt + REQUEST_GAP_MS - Date.now()));
  const reply = await fetchJson({
    site: "Empire Flippers",
    url: `${LIST_URL}&limit=${PAGE_SIZE}&page=${page}`,
    fetchImpl,
  });
  lastReplyAt = Date.now();
  if (!reply.ok) {
    return reply;
  }
  const parsed = ReplySchema.safeParse(reply.body);
  const read = parsed.success
    ? readItems(parsed.data.data.listings, readItem)
    : null;
  if (!(parsed.success && read)) {
    return { ok: false, failure: unreadableReply(SOURCE_ID) };
  }
  const { count, pages } = parsed.data.data;
  return { ok: true, read, count, pages };
}

async function fetchList(
  fetchImpl: typeof fetch
): Promise<ListingFetchOutcome> {
  const listings: Listing[] = [];
  const unreadable: string[] = [];
  let pages = 1;
  let count = 0;
  for (let page = 1; page <= Math.min(pages, MAX_PAGES); page += 1) {
    // Their limit is one request a second, and page 1 says how many there are.
    const reply = await fetchPage(page, fetchImpl);
    if (!reply.ok) {
      if (page === 1) {
        return sourceFailure(SOURCE_ID, reply.failure);
      }
      // Returned before the cache is written: a partial list is not kept.
      return {
        ok: true,
        sourceId: SOURCE_ID,
        listings: uniqueById(listings),
        note: noteOf(
          `Only the first ${(page - 1) * PAGE_SIZE} of ${count} Empire Flippers listings were searched, because a later page could not be fetched.`,
          unreadableSentence(unreadable)
        ),
      };
    }
    listings.push(...reply.read.listings);
    unreadable.push(...reply.read.unreadable);
    ({ pages, count } = reply);
  }

  const outcome: ListingFetchOutcome = {
    ok: true,
    sourceId: SOURCE_ID,
    listings: uniqueById(listings),
    note: noteOf(
      pages > MAX_PAGES &&
        `Only the first ${MAX_PAGES * PAGE_SIZE} of ${count} Empire Flippers listings were searched.`,
      unreadableSentence(unreadable)
    ),
  };
  cached = { until: Date.now() + CACHE_MS, outcome };
  return outcome;
}

const STOPPED = sourceFailure(SOURCE_ID, {
  kind: "unavailable",
  detail: "The search was stopped before Empire Flippers answered.",
});

/** `work`, or `STOPPED` as soon as this caller gives up on it. */
function unlessStopped(
  work: Promise<ListingFetchOutcome>,
  abortSignal: AbortSignal
): Promise<ListingFetchOutcome> {
  return new Promise((resolve, reject) => {
    const stop = () => resolve(STOPPED);
    abortSignal.addEventListener("abort", stop, { once: true });
    work
      .finally(() => abortSignal.removeEventListener("abort", stop))
      .then(resolve, reject);
  });
}

export function createEmpireFlippersAdapter({
  fetchImpl,
}: {
  fetchImpl: typeof fetch;
}): ListingAdapter {
  return ({ abortSignal }) => {
    if (abortSignal?.aborted) {
      return Promise.resolve(STOPPED);
    }
    if (cached && Date.now() < cached.until) {
      return Promise.resolve(cached.outcome);
    }
    // The shared fetch is not tied to any one caller's stop, because others may
    // be waiting for the same pages; each caller only stops waiting.
    inFlight ??= fetchList(fetchImpl).finally(() => {
      inFlight = null;
    });
    return abortSignal ? unlessStopped(inFlight, abortSignal) : inFlight;
  };
}
