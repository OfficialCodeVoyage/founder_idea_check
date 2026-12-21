import type { DeploymentMode } from "@/lib/signals/types";
import { LISTING_SOURCES } from "./sources";
import type { ListingSourceId } from "./types";

/**
 * THE SENTENCES A FOUNDER READS NEXT TO A MARKETPLACE. PURE.
 *
 * The gate's own `reason` is written for the operator's log ("is not enabled for
 * this deployment"). These say what to do about it. Nothing here quotes a thrown
 * error: one can carry a URL or a key.
 */

/** What a key costs or needs, where the founder has to know before asking. */
const KEY_SOURCE: Readonly<Partial<Record<ListingSourceId, string>>> = {
  acquire: "your own API key, which comes with their paid buyer plan,",
  flippa: "an Apify token for the paid scraper that reads it",
};

/**
 * PURE. Why the gate refused a marketplace, as the thing to do about it. Asked
 * only after `./sources.ts::decideListingGate` said no.
 */
export function offNote({
  sourceId,
  mode,
  unknownSourceIds,
}: {
  sourceId: ListingSourceId;
  mode: DeploymentMode<ListingSourceId>;
  /** Names in `LISTING_ENABLED_SOURCES` that are no marketplace. */
  unknownSourceIds: readonly string[];
}): string {
  const source = LISTING_SOURCES[sourceId];
  if (mode.hosted) {
    return source.enabledInHosted
      ? `${source.label} is switched off on this site.`
      : `${source.label} can only be searched when you run IdeaGate on your own computer with your own key.`;
  }

  if (!mode.operatorEnabled.includes(sourceId)) {
    // The variable REPLACES the default list, so naming one marketplace alone
    // would switch the others off. The whole line is given, ready to paste.
    const line = `LISTING_ENABLED_SOURCES=${[...mode.operatorEnabled, sourceId].join(",")}`;
    const why =
      sourceId === "flippa"
        ? "Flippa is off because its terms forbid automated reading. To search it at your own risk"
        : `${source.label} is switched off. To search it`;
    const typo =
      unknownSourceIds.length > 0
        ? ` That setting now also names ${unknownSourceIds.map((id) => `"${id}"`).join(", ")}, which IdeaGate does not know.`
        : "";
    return `${why}, put ${line} in .env.local and restart the app.${typo}`;
  }

  const missing = source.requiredCredentials.filter(
    (name) => !mode.availableCredentials.includes(name)
  );
  return `To search ${source.label}, put ${KEY_SOURCE[sourceId] ?? "your own API key"} in .env.local as ${missing.join(" and ")} and restart the app.`;
}

export function tooSlowNote(sourceId: ListingSourceId): string {
  return `${LISTING_SOURCES[sourceId].label} took too long to answer, so it was left out. Try again in a few minutes.`;
}

export function brokenConnectionNote(sourceId: ListingSourceId): string {
  return `${LISTING_SOURCES[sourceId].label} was not searched because IdeaGate's connection to it broke. The other marketplaces are not affected.`;
}

export function unreadableNote(count: number): string {
  return count === 1
    ? "1 of its listings could not be read and was left out."
    : `${count} of its listings could not be read and were left out.`;
}

/** Said only when the model judged the rest: see `./scan.ts::runListingScan`. */
export function unjudgedNote(count: number): string {
  return count === 1
    ? "The AI could not check 1 of its listings, so that one is shown only if it mentions a search word."
    : `The AI could not check ${count} of its listings, so those are shown only if they mention a search word.`;
}

/** Said when the list is full, so a missing listing is not read as no match. */
export function leftOffNote(count: number): string {
  return count === 1
    ? "1 more that fits was left out to keep the list short."
    : `${count} more that fit were left out to keep the list short.`;
}
