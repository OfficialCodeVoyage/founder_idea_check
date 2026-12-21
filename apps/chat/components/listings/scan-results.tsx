import {
  LISTING_FITS,
  type ListingLane,
  type ListingScanResult,
  type MatchedListing,
} from "@/lib/listings/types";
import { formatDollars } from "./figures";
import { FigureColumnHeadings, ListingRow } from "./listing-row";
import { SITE_REPORT_ID, SiteReport } from "./site-report";

type Fit = MatchedListing["fit"];

/**
 * Who said the listings fit is part of what the group means, so it is said once
 * per group: an AI's reading and a word found by code are not the same claim.
 */
const FIT_GROUP: Record<Fit, { title: string; meaning: string }> = {
  "same-problem": {
    meaning:
      "An AI read these listings and says they solve the same problem for the same customers.",
    title: "Same problem",
  },
  "same-market": {
    meaning:
      "An AI read these listings and says they serve the same customers or industry, but do a different job.",
    title: "Same market",
  },
  mentions: {
    meaning:
      "One of your search words is in the listing. No AI has judged how close it is.",
    title: "Mentions a search word",
  },
};

/** Formatted on the server, so it names the zone: it may not be the reader's. */
const SCANNED_AT = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
  timeZoneName: "short",
  year: "numeric",
});

const NAMES = new Intl.ListFormat("en-US", { type: "conjunction" });

function namesOf(lanes: readonly ListingLane[]): string {
  return NAMES.format(lanes.map((lane) => lane.label));
}

/**
 * The two limits treat a missing figure differently (`lib/listings/scan.ts::
 * isWithinLimits`), so each says what it did with one.
 */
function searchLimits({
  maxPriceUsd,
  minAnnualProfitUsd,
}: ListingScanResult["search"]): string[] {
  return [
    ...(maxPriceUsd === null
      ? []
      : [`Priced up to ${formatDollars(maxPriceUsd)}, or price not stated`]),
    ...(minAnnualProfitUsd === null
      ? []
      : [
          `Stated yearly profit of ${formatDollars(minAnnualProfitUsd)} or more`,
        ]),
  ];
}

function hasLimits({
  maxPriceUsd,
  minAnnualProfitUsd,
}: ListingScanResult["search"]): boolean {
  return maxPriceUsd !== null || minAnnualProfitUsd !== null;
}

/** How much of the market was looked at, before any result is read. */
function MarketplacesLine({ lanes }: { lanes: readonly ListingLane[] }) {
  const searched = lanes.filter((lane) => lane.state === "searched");
  const partly = searched.filter((lane) => lane.note);
  const failed = lanes.filter((lane) => lane.state === "failed");
  const off = lanes.filter((lane) => lane.state === "off");
  const isWhole = searched.length === lanes.length && partly.length === 0;

  return (
    <p className="text-sm">
      {isWhole
        ? `All ${lanes.length} marketplaces were searched.`
        : `${searched.length} of ${lanes.length} marketplaces were searched.`}
      {partly.length > 0 ? ` ${namesOf(partly)} only in part.` : null}
      {failed.length > 0 ? ` ${namesOf(failed)} failed.` : null}
      {off.length > 0
        ? ` ${namesOf(off)} ${off.length === 1 ? "is" : "are"} off.`
        : null}
      {isWhole ? null : (
        <>
          {" "}
          <a
            className="rounded-sm underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
            href={`#${SITE_REPORT_ID}`}
          >
            See why
          </a>
        </>
      )}
    </p>
  );
}

/**
 * WHY NOTHING IS SHOWN. Three different facts, and only one of them is about
 * the market: nothing close is for sale, the founder's own limits left it out,
 * or nobody looked.
 */
function describeEmpty({
  lanes,
  search,
}: Pick<ListingScanResult, "lanes" | "search">): {
  title: string;
  detail: string;
} {
  const searched = lanes.filter((lane) => lane.state === "searched");
  if (searched.length === 0) {
    return {
      detail:
        "This says nothing about what is for sale. The reason for each marketplace is below.",
      title: "No marketplace could be searched",
    };
  }

  const found = searched.reduce((sum, lane) => sum + lane.found, 0);
  const outside = searched.reduce((sum, lane) => sum + lane.outsideLimits, 0);
  if (found > 0 && outside === found) {
    return {
      detail: `All ${found} listings found were outside your price or profit limit. Change a limit and scan again.`,
      title: "Your limits left everything out",
    };
  }
  if (outside > 0) {
    return {
      detail: `Your limits left out ${outside} of the ${found} listings found before they were compared with your search, and none of the rest was close to it. A wider limit may find more.`,
      title: "Nothing close within your limits",
    };
  }
  // Some marketplaces apply the limits themselves and send back only what is
  // inside them, so nothing says how much there was outside.
  if (hasLimits(search)) {
    return {
      detail:
        "The marketplaces that were searched had nothing close to this within your limits. A wider limit, or other words for the same market, may find more.",
      title: "Nothing close within your limits",
    };
  }
  return {
    detail:
      "The marketplaces that were searched had nothing close to this. Other words for the same market may find more.",
    title: "Nothing close was found",
  };
}

function headingFor(result: ListingScanResult): string {
  const count = result.listings.length;
  if (count === 0) {
    return describeEmpty(result).title;
  }
  return count === 1 ? "1 business for sale" : `${count} businesses for sale`;
}

function WordsOnlyNotice() {
  return (
    <p className="rounded-md border border-notice-edge bg-notice-surface p-3 text-notice-on-surface text-sm">
      Matched by words only. The AI could not be used for this scan, so a
      listing was kept only if it contains one of the search words, and none was
      judged for how close it really is.
    </p>
  );
}

function FitGroup({
  canTest,
  fit,
  listings,
}: {
  canTest: boolean;
  fit: Fit;
  listings: readonly MatchedListing[];
}) {
  const { meaning, title } = FIT_GROUP[fit];
  return (
    <section aria-label={title} className="border-t first:border-t-0">
      <div className="flex flex-wrap items-baseline gap-x-3 border-b bg-muted/60 px-3 py-2">
        <h3 className="font-medium text-sm">
          {title}{" "}
          <span className="font-normal text-muted-foreground tabular-nums">
            ({listings.length})
          </span>
        </h3>
        <p className="text-muted-foreground text-xs">{meaning}</p>
      </div>
      <ul className="divide-y">
        {listings.map((listing) => (
          <ListingRow canTest={canTest} key={listing.id} listing={listing} />
        ))}
      </ul>
    </section>
  );
}

function Listings({
  canTest,
  listings,
}: {
  canTest: boolean;
  listings: readonly MatchedListing[];
}) {
  const groups = LISTING_FITS.map((fit) => ({
    fit,
    // The scan's own order (`lib/listings/scan.ts::compareListings`).
    listings: listings.filter((listing) => listing.fit === fit),
  })).filter((group) => group.listings.length > 0);
  const hasVerified = listings.some(
    (listing) => listing.revenueVerified && listing.annualRevenueUsd !== null
  );

  return (
    <div className="space-y-2">
      <p className="max-w-3xl text-muted-foreground text-xs">
        Figures are the listings’ own, in US dollars, and IdeaGate has not
        checked them.
        {hasVerified
          ? " “Verified revenue” means the marketplace says it checked the revenue itself."
          : null}{" "}
        The price multiple is the asking price divided by yearly profit, or by
        yearly revenue when there is no profit to divide by. In each group, the
        highest yearly profit comes first.
      </p>
      <div>
        <FigureColumnHeadings />
        <div className="rounded-md border">
          {groups.map((group) => (
            <FitGroup
              canTest={canTest}
              fit={group.fit}
              key={group.fit}
              listings={group.listings}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ScanResults({
  canTest,
  createdAt,
  result,
}: {
  canTest: boolean;
  createdAt: Date;
  result: ListingScanResult;
}) {
  const { keywords, lanes, leftOff, listings, matchedBy, search } = result;
  const wasSearched = lanes.some((lane) => lane.state === "searched");

  return (
    <div className="@container space-y-6 border-t pt-4">
      <section aria-labelledby="scan-results" className="space-y-3">
        <div className="space-y-1">
          <h2 className="font-medium text-base" id="scan-results">
            {headingFor(result)}
          </h2>
          {listings.length === 0 ? (
            <p className="max-w-3xl text-sm">{describeEmpty(result).detail}</p>
          ) : null}
          {leftOff > 0 ? (
            <p className="text-sm">
              {leftOff} more matched and {leftOff === 1 ? "is" : "are"} not
              shown, because the list stops at {listings.length}. Set a limit or
              narrow the search to see {leftOff === 1 ? "it" : "them"}.
            </p>
          ) : null}
          {wasSearched ? <MarketplacesLine lanes={lanes} /> : null}
        </div>

        <div className="max-w-3xl space-y-1 text-muted-foreground text-xs">
          <p className="flex flex-wrap gap-x-3">
            <span>
              Scanned{" "}
              <time dateTime={createdAt.toISOString()}>
                {SCANNED_AT.format(createdAt)}
              </time>
            </span>
            {searchLimits(search).map((limit) => (
              <span key={limit}>{limit}</span>
            ))}
            {keywords.length > 0 ? (
              <span>Search words: {keywords.join(", ")}</span>
            ) : null}
          </p>
          <p className="line-clamp-2 break-words">
            Searched for: {search.text}
          </p>
        </div>

        {matchedBy === "words" && wasSearched ? <WordsOnlyNotice /> : null}
        {listings.length > 0 ? (
          <Listings canTest={canTest} listings={listings} />
        ) : null}
      </section>

      <SiteReport hasLimits={hasLimits(search)} lanes={lanes} />
    </div>
  );
}
