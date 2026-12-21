import { z } from "zod";
import type { SignalFailureKind } from "@/lib/signals/types";

/**
 * Vocabulary for BUSINESSES FOR SALE: what the marketplaces list, close to a
 * founder's idea ("could I buy this instead of building it?").
 *
 * A LISTING IS NOT EVIDENCE. It is a seller's advertisement. Nothing here is
 * written to `ProjectFact`, and nothing here reaches the gate judge, the fact
 * extractor or the interviewer's prompt. That is why it does not reuse
 * `DemandSignal` (`lib/signals/types.ts`), which those do read.
 *
 * Schemas rather than bare types because a scan is stored as jsonb and read
 * back: a stored value is parsed, never cast.
 */

export const LISTING_SOURCE_IDS = [
  "empire-flippers",
  "sideprojectors",
  "trustmrr",
  "acquire",
  "flippa",
] as const;

export type ListingSourceId = (typeof LISTING_SOURCE_IDS)[number];

/** Longest listing text kept, shown or sent to a model. An excerpt, not a copy. */
export const MAX_LISTING_SUMMARY_CHARS = 400;
export const MAX_LISTING_TITLE_CHARS = 160;

/**
 * One business for sale, normalised across marketplaces.
 *
 * MONEY IS WHOLE US DOLLARS AND YEARLY, and `null` means the marketplace did
 * not state it. Never 0 for unknown: a business that earns nothing and one
 * that does not say are different facts to a buyer (Incident 1's rule).
 *
 * DELIBERATELY NO SELLER FIELD (name, handle, avatar), for the reason
 * `DemandSignal` has no author: the shape refuses to carry personal data.
 */
export const ListingSchema = z.object({
  /** `<sourceId>:<the marketplace's own id>`. Unique across a scan. */
  id: z.string().min(1),
  sourceId: z.enum(LISTING_SOURCE_IDS),
  title: z.string().min(1).max(MAX_LISTING_TITLE_CHARS),
  /** https, on the marketplace's own domain. Anything else is dropped. */
  url: z.url(),
  summary: z.string().max(MAX_LISTING_SUMMARY_CHARS),
  /** The marketplace's own label: "SaaS", "Amazon FBA", "website". */
  kind: z.string().nullable(),
  askingPriceUsd: z.number().nullable(),
  annualRevenueUsd: z.number().nullable(),
  annualProfitUsd: z.number().nullable(),
  /** True only when the marketplace says it checked the revenue itself. */
  revenueVerified: z.boolean(),
  /** True when the yearly figures are monthly ones times twelve. */
  figuresAnnualised: z.boolean(),
  /** ISO date the listing went up, or null when not stated. */
  listedAt: z.string().nullable(),
});

export type Listing = z.infer<typeof ListingSchema>;

/** What the founder asked for, plus the words the scan searched with. */
export const ListingSearchSchema = z.object({
  /** The founder's own text, or the idea the project's facts describe. */
  text: z.string().min(1),
  maxPriceUsd: z.number().int().positive().nullable(),
  minAnnualProfitUsd: z.number().int().positive().nullable(),
});

export type ListingSearch = z.infer<typeof ListingSearchSchema>;

export const MAX_LISTING_SEARCH_CHARS = 2000;

/**
 * TrustMRR's own category slugs (its API reference, read 2026-12-21). It has no
 * text search, so a category is the only way to ask it for a market.
 */
export const TRUSTMRR_CATEGORIES = [
  "ai",
  "saas",
  "developer-tools",
  "fintech",
  "marketing",
  "ecommerce",
  "productivity",
  "design-tools",
  "no-code",
  "analytics",
  "crypto-web3",
  "education",
  "health-fitness",
  "social-media",
  "content-creation",
  "sales",
  "customer-support",
  "recruiting",
  "real-estate",
  "travel",
  "legal",
  "security",
  "iot-hardware",
  "green-tech",
  "entertainment",
  "games",
  "community",
  "news-magazines",
  "utilities",
  "marketplace",
  "mobile-apps",
] as const;

export type TrustMrrCategory = (typeof TRUSTMRR_CATEGORIES)[number];

/** What an adapter is told to look for. Built once per scan, by `./plan.ts`. */
export type ListingPlan = {
  /**
   * 1 to 5 words a listing in this market would use ("hotel"). A market named
   * by two or three words is one of them ("real estate").
   */
  keywords: readonly string[];
  /** 1 to 4 short phrases for a marketplace with real text search. */
  phrases: readonly string[];
  /** At most 2, and possibly none when nothing fits. */
  trustmrrCategories: readonly TrustMrrCategory[];
  maxPriceUsd: number | null;
  minAnnualProfitUsd: number | null;
};

export type ListingFailure = {
  kind: SignalFailureKind;
  sourceId: ListingSourceId;
  /** A whole sentence, shown to the founder as it is. Never a key or a URL. */
  detail: string;
};

/**
 * A marketplace either answered or named why it did not. `listings: []` means
 * "it was searched and had nothing", never "it could not be searched".
 */
export type ListingFetchOutcome =
  | {
      ok: true;
      sourceId: ListingSourceId;
      listings: Listing[];
      /** Set when part of the search failed: a whole sentence, else null. */
      note: string | null;
    }
  | { ok: false; failure: ListingFailure };

/** One marketplace connection. NEVER THROWS and never answers `[]` for a fault. */
export type ListingAdapter = (args: {
  plan: ListingPlan;
  abortSignal?: AbortSignal;
}) => Promise<ListingFetchOutcome>;

/**
 * How a listing relates to the idea, strongest first.
 * - `same-problem` / `same-market`: a model read it and said so.
 * - `mentions`: code found one of the search words in it. No model saw it.
 */
export const LISTING_FITS = [
  "same-problem",
  "same-market",
  "mentions",
] as const;

export const MatchedListingSchema = ListingSchema.extend({
  fit: z.enum(LISTING_FITS),
  /** One short plain sentence saying why it is shown. */
  why: z.string(),
});

export type MatchedListing = z.infer<typeof MatchedListingSchema>;

/** One marketplace's line in the site report under the results. */
export const ListingLaneSchema = z.object({
  sourceId: z.enum(LISTING_SOURCE_IDS),
  label: z.string(),
  /** `off`: the gate refused it (no key, not switched on, hosted). */
  state: z.enum(["searched", "failed", "off"]),
  /** Listings the marketplace returned. 0 unless `searched`. */
  found: z.number().int().nonnegative(),
  /** Of those, how many are shown. */
  shown: z.number().int().nonnegative(),
  /** Of those, how many the founder's price or profit limit left out. */
  outsideLimits: z.number().int().nonnegative(),
  /** The reason for `failed` and `off`; a partial problem for `searched`. */
  note: z.string().nullable(),
});

export type ListingLane = z.infer<typeof ListingLaneSchema>;

/** Everything one scan produced: what `ListingScan` stores and the page reads. */
export const ListingScanResultSchema = z.object({
  search: ListingSearchSchema,
  keywords: z.array(z.string()),
  /** `words` when the model could not be used, so nothing was judged. */
  matchedBy: z.enum(["model", "words"]),
  lanes: z.array(ListingLaneSchema),
  listings: z.array(MatchedListingSchema),
  /** Listings that fit and are not in `listings`, which is kept short. */
  leftOff: z.number().int().nonnegative(),
});

export type ListingScanResult = z.infer<typeof ListingScanResultSchema>;
