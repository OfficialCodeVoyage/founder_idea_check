import { decideProviderGate, type GateOutcome } from "@/lib/signals/provider";
import { parseSourceIdList } from "@/lib/signals/providers";
import type { DeploymentMode, ProviderDescriptor } from "@/lib/signals/types";
import {
  LISTING_SOURCE_IDS,
  type Listing,
  type ListingSearch,
  type ListingSourceId,
} from "./types";

type SearchLimits = Pick<ListingSearch, "maxPriceUsd" | "minAnnualProfitUsd">;

/**
 * THE MARKETPLACES, AND WHAT EACH ONE LETS US DO.
 *
 * Same gate as the demand-signal sources (`lib/signals/provider.ts::
 * decideProviderGate`): hosted bar, self-host bar, operator toggle, credential,
 * in that order, and a missing key never falls back to a keyless path. Terms
 * and API docs were read on 2026-12-21; `docs/ADR/0006-businesses-for-sale-sources.md`
 * records the reasoning.
 *
 * Little Exits and Microns forbid automated reading and offer no API, and
 * BizBuySell refused an automated visitor, so none of them is here.
 */
export type ListingSourceDescriptor = ProviderDescriptor<ListingSourceId> & {
  /**
   * May this marketplace's listings be sent to an AI model? No default: an
   * author adding a source has to answer it. `isModelSafe` below is the only
   * way to get a `ModelSafeListing`, so the answer is enforced by the compiler.
   */
  mayReachModel: boolean;
  /**
   * The founder's limits this marketplace is asked to apply itself. It then
   * sends back only what is inside them, and nobody counts the rest.
   */
  appliesLimits: readonly (keyof SearchLimits)[];
  /**
   * Is a listing's title the business's name? Elsewhere it is a sales headline,
   * often with the revenue in it ("$16.9K Per Month Subscription Business").
   */
  titleIsName: boolean;
  /** Listing links are accepted only on this host (or a subdomain of it). */
  host: string;
};

export const LISTING_SOURCES: Readonly<
  Record<ListingSourceId, ListingSourceDescriptor>
> = {
  "empire-flippers": {
    id: "empire-flippers",
    label: "Empire Flippers",
    host: "empireflippers.com",
    enabledInHosted: true,
    enabledInSelfHost: true,
    requiredCredentials: [],
    mayReachModel: true,
    appliesLimits: [],
    titleIsName: false,
    gateReason:
      "Official Marketplace API, no key. Its documentation invites other sites to show the listings and asks for at most one request a second.",
  },
  sideprojectors: {
    id: "sideprojectors",
    label: "SideProjectors",
    host: "sideprojectors.com",
    enabledInHosted: true,
    enabledInSelfHost: true,
    requiredCredentials: [],
    mayReachModel: true,
    appliesLimits: [],
    titleIsName: true,
    gateReason:
      "Official public, read-only MCP server, offered to AI agents without an account.",
  },
  trustmrr: {
    id: "trustmrr",
    label: "TrustMRR",
    host: "trustmrr.com",
    enabledInHosted: false,
    enabledInSelfHost: true,
    requiredCredentials: ["TRUSTMRR_API_KEY"],
    // Its API policy (terms section 9.3) forbids using API data to "ground" an
    // AI model or fill a recommendation system without written permission.
    mayReachModel: false,
    appliesLimits: ["maxPriceUsd"],
    titleIsName: true,
    gateReason:
      "Official API with your own key. TrustMRR allows private research with it, and forbids showing the data in a product for other people without written permission.",
  },
  acquire: {
    id: "acquire",
    label: "Acquire.com",
    host: "acquire.com",
    enabledInHosted: false,
    enabledInSelfHost: true,
    requiredCredentials: ["ACQUIRE_API_KEY"],
    mayReachModel: true,
    appliesLimits: ["maxPriceUsd", "minAnnualProfitUsd"],
    titleIsName: false,
    gateReason:
      "Official API with your own key, which needs a paid Acquire.com buyer plan. The key is personal, so it cannot serve other people.",
  },
  flippa: {
    id: "flippa",
    label: "Flippa",
    host: "flippa.com",
    enabledInHosted: false,
    enabledInSelfHost: true,
    requiredCredentials: ["APIFY_TOKEN"],
    mayReachModel: true,
    appliesLimits: ["maxPriceUsd"],
    titleIsName: false,
    gateReason:
      "Flippa has no open API and its terms forbid automated reading. This uses a paid third-party scraper on your own Apify account, at your own risk.",
  },
};

/**
 * What runs when `LISTING_ENABLED_SOURCES` is unset: every marketplace with an
 * official way in. FLIPPA IS LEFT OUT ON PURPOSE; it runs only when the
 * operator names it.
 */
export const DEFAULT_LISTING_SOURCE_IDS: readonly ListingSourceId[] =
  LISTING_SOURCE_IDS.filter((id) => id !== "flippa");

export function parseEnabledListingSources(raw: string | undefined): {
  enabled: readonly ListingSourceId[];
  unknown: readonly string[];
} {
  return parseSourceIdList({
    raw,
    defaults: DEFAULT_LISTING_SOURCE_IDS,
    find: (id) => LISTING_SOURCE_IDS.find((known) => known === id) ?? null,
  });
}

/** PURE. Whether one marketplace may be asked in this deployment. */
export function decideListingGate(
  sourceId: ListingSourceId,
  mode: DeploymentMode<ListingSourceId>
): GateOutcome {
  return decideProviderGate(LISTING_SOURCES[sourceId], mode);
}

/** PURE. Whether this marketplace left something out because of a limit. */
export function appliedALimit(
  sourceId: ListingSourceId,
  search: SearchLimits
): boolean {
  return LISTING_SOURCES[sourceId].appliesLimits.some(
    (limit) => search[limit] !== null
  );
}

declare const modelSafe: unique symbol;

/**
 * A listing its marketplace lets us send to a model. The brand cannot be
 * written by hand; `isModelSafe` is the one way to get it, so handing a
 * TrustMRR listing to `./match.ts` does not compile.
 */
export type ModelSafeListing = Listing & { readonly [modelSafe]: true };

export function isModelSafe(listing: Listing): listing is ModelSafeListing {
  return LISTING_SOURCES[listing.sourceId].mayReachModel;
}
