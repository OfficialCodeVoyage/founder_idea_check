import type { ListingAdapter, ListingSourceId } from "../types";
import { createAcquireAdapter } from "./acquire";
import { createEmpireFlippersAdapter } from "./empire-flippers";
import { createFlippaAdapter, type OnFlippaRun } from "./flippa";
import { createSideProjectorsAdapter } from "./sideprojectors";
import { createTrustMrrAdapter } from "./trustmrr";

/**
 * One connection per marketplace. Keys are passed in rather than read from
 * `lib/env`, so this can run without the app's environment. Whether a
 * marketplace may be asked at all is `../sources.ts::decideListingGate`, which
 * the caller applies first.
 */
export function createListingAdapters({
  keys,
  fetchImpl = fetch,
  onFlippaRun,
}: {
  keys: {
    trustmrr: string | undefined;
    acquire: string | undefined;
    apify: string | undefined;
  };
  fetchImpl?: typeof fetch;
  onFlippaRun?: OnFlippaRun;
}): Record<ListingSourceId, ListingAdapter> {
  return {
    "empire-flippers": createEmpireFlippersAdapter({ fetchImpl }),
    sideprojectors: createSideProjectorsAdapter({ fetchImpl }),
    trustmrr: createTrustMrrAdapter({ apiKey: keys.trustmrr, fetchImpl }),
    acquire: createAcquireAdapter({ apiKey: keys.acquire, fetchImpl }),
    flippa: createFlippaAdapter({
      apifyToken: keys.apify,
      fetchImpl,
      onRun: onFlippaRun,
    }),
  };
}
