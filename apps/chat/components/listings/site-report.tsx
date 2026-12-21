import { appliedALimit } from "@/lib/listings/sources";
import type { ListingLane, ListingSearch } from "@/lib/listings/types";
import { cn } from "@/lib/utils";

/** Where the line above the results points for the reasons. */
export const SITE_REPORT_ID = "marketplaces";

const STATE_LABEL: Record<ListingLane["state"], string> = {
  failed: "Failed",
  off: "Off",
  searched: "Searched",
};

const STATE_TONE: Record<ListingLane["state"], string> = {
  failed: "text-state-unmet",
  off: "text-muted-foreground",
  searched: "text-state-met",
};

function countsOf(lane: ListingLane, search: ListingSearch): string {
  if (lane.found === 0) {
    return appliedALimit(lane.sourceId, search)
      ? "Nothing found within your limits."
      : "Nothing found.";
  }
  const parts = [
    `${lane.found} found`,
    lane.shown === 0 ? "none shown" : `${lane.shown} shown`,
  ];
  if (lane.outsideLimits > 0) {
    parts.push(`${lane.outsideLimits} left out by your limits`);
  }
  return `${parts.join(", ")}.`;
}

/**
 * One line per marketplace, including the ones that were not searched. Without it a
 * thin result reads as "there is little for sale" when it can mean "two
 * marketplaces were not searched".
 */
export function SiteReport({
  lanes,
  search,
}: {
  lanes: readonly ListingLane[];
  search: ListingSearch;
}) {
  return (
    <section aria-labelledby={SITE_REPORT_ID}>
      <h2 className="scroll-mt-4 font-medium text-sm" id={SITE_REPORT_ID}>
        Marketplaces
      </h2>
      {lanes.some((lane) => lane.found > 0) ? (
        <p className="mt-1 text-muted-foreground text-xs">
          “Found” is everything a marketplace sent back for this search. Only
          listings close to it, or with one of its search words, are shown.
        </p>
      ) : null}
      <ul className="mt-2 divide-y rounded-md border">
        {lanes.map((lane) => (
          <li
            className="grid @2xl:grid-cols-[8.5rem_4.5rem_minmax(0,1fr)] grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-3 py-2 text-sm"
            key={lane.sourceId}
          >
            <span className="font-medium">{lane.label}</span>
            <span className={cn(STATE_TONE[lane.state])}>
              {STATE_LABEL[lane.state]}
            </span>
            <span className="@2xl:col-span-1 col-span-2 break-words text-muted-foreground tabular-nums">
              {lane.state === "searched" ? countsOf(lane, search) : null}
              {lane.state === "searched" && lane.note ? " " : null}
              {lane.note}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
