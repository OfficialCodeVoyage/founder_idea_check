import { config } from "@/lib/config";
import { env } from "@/lib/env";
import type { DeploymentMode } from "@/lib/signals/types";
import { LISTING_SOURCES, parseEnabledListingSources } from "./sources";
import type { ListingSourceId } from "./types";

/**
 * WHERE THIS DEPLOYMENT SITS, for the marketplaces of businesses for sale. The
 * twin of `tools/platform/deep-research/deployment-mode.ts::currentDeployment`,
 * with its own id union. Every caller that gates a marketplace reads it here, so
 * a page and the scan cannot disagree about what is switched on.
 */

/**
 * Derived from the descriptors rather than restated, so a marketplace added to
 * `./sources.ts` is not refused for a key the operator did set.
 */
const CREDENTIAL_ENV_NAMES: ReadonlySet<string> = new Set(
  Object.values(LISTING_SOURCES).flatMap((source) => source.requiredCredentials)
);

export function currentListingDeployment(): {
  mode: DeploymentMode<ListingSourceId>;
  /**
   * Names in `LISTING_ENABLED_SOURCES` that are no marketplace. Returned, never
   * dropped: a typo must not read as a marketplace that is simply off.
   */
  unknownSourceIds: readonly string[];
} {
  const values: Readonly<Record<string, unknown>> = env;
  const requested = parseEnabledListingSources(env.LISTING_ENABLED_SOURCES);
  return {
    mode: {
      // The one switch for "this app serves people other than its operator".
      hosted: config.ai.tools.deepResearch.hosted,
      availableCredentials: [...CREDENTIAL_ENV_NAMES].filter((name) => {
        const value = values[name];
        return typeof value === "string" && value.trim().length > 0;
      }),
      operatorEnabled: requested.enabled,
    },
    unknownSourceIds: requested.unknown,
  };
}
