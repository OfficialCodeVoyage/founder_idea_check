import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { businessTestText } from "@/lib/listings/business-test-text";
import { LISTING_SOURCES } from "@/lib/listings/sources";
import type { MatchedListing } from "@/lib/listings/types";
import { cn } from "@/lib/utils";
import { formatDollars, priceMultiple } from "./figures";
import { TestBusinessButton } from "./test-business-button";

/**
 * One business for sale, laid out to be compared with the ones above and below.
 *
 * The same four figures in the same order for every listing. In a wide
 * container they sit in right-aligned columns under `FigureColumnHeadings`; in
 * a narrow one each carries its own label. The labels are always in the markup,
 * so a screen reader hears "Asking price" at any width. The actions go under the
 * figures there, in room that would otherwise stay empty, which keeps the rows
 * short enough to compare several at once.
 *
 * EVERY WORD FROM THE LISTING IS A STRANGER'S, and is rendered as plain text.
 */

/**
 * Shared by the headings and the rows, so the columns cannot drift apart. The
 * second column is the figures' own width, spelled out: sized by its content, a
 * long line under the figures would push that row's numbers out of line.
 */
const ROW_GRID = "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_28rem] @3xl:gap-x-6";
const FIGURE_GRID = "@3xl:grid-cols-[5.5rem_6.5rem_6.5rem_6.5rem] @3xl:gap-x-4";

const PRICE = "Asking price";
const REVENUE = "Yearly revenue";
const PROFIT = "Yearly profit";
const MULTIPLE = "Price multiple";

/** `-top-4` takes back the scroller's own padding, or rows show above it. */
export function FigureColumnHeadings() {
  return (
    <div
      aria-hidden
      className={cn(
        "sticky -top-4 z-10 hidden bg-background px-3 py-2 text-muted-foreground text-xs",
        ROW_GRID
      )}
    >
      <span>Business</span>
      <div className={cn("grid text-right", FIGURE_GRID)}>
        <span>{PRICE}</span>
        <span>{REVENUE}</span>
        <span>{PROFIT}</span>
        <span>{MULTIPLE}</span>
      </div>
    </div>
  );
}

function Figure({
  children,
  label,
  notes = [],
}: {
  children: ReactNode;
  label: string;
  /** Short qualifiers under the number: what it is based on, who checked it. */
  notes?: readonly string[];
}) {
  return (
    <div className="@lg:block flex items-baseline justify-between gap-4">
      <dt className="@3xl:sr-only text-muted-foreground text-xs">{label}</dt>
      <dd className="@lg:text-left @3xl:text-right text-right text-sm tabular-nums">
        {children}
        {notes.map((note) => (
          <span className="block text-muted-foreground text-xs" key={note}>
            {note}
          </span>
        ))}
      </dd>
    </div>
  );
}

function Dollars({
  isMain = false,
  value,
}: {
  isMain?: boolean;
  value: number | null;
}) {
  if (value === null) {
    return <span className="text-muted-foreground">Not stated</span>;
  }
  return (
    <span
      className={cn(isMain && "font-medium", value < 0 && "text-state-unmet")}
    >
      {formatDollars(value)}
    </span>
  );
}

function ListingFigures({ listing }: { listing: MatchedListing }) {
  const multiple = priceMultiple(listing);
  // Said under the figures it changes, and never under "Not stated".
  // TrustMRR's month is the last one, which may not have been a usual one.
  const basis =
    listing.sourceId === "trustmrr" ? "last month × 12" : "monthly × 12";
  const annualised = listing.figuresAnnualised ? [basis] : [];
  const revenueNotes = [
    ...(listing.revenueVerified ? ["Verified revenue"] : []),
    ...annualised,
  ];

  return (
    <dl
      className={cn(
        "@3xl:mt-0 mt-2 grid @lg:grid-cols-4 @lg:gap-x-4 gap-y-1",
        FIGURE_GRID
      )}
    >
      <Figure label={PRICE}>
        <Dollars isMain value={listing.askingPriceUsd} />
      </Figure>
      <Figure
        label={REVENUE}
        notes={listing.annualRevenueUsd === null ? [] : revenueNotes}
      >
        <Dollars value={listing.annualRevenueUsd} />
      </Figure>
      <Figure
        label={PROFIT}
        notes={listing.annualProfitUsd === null ? [] : annualised}
      >
        <Dollars value={listing.annualProfitUsd} />
      </Figure>
      <Figure label={MULTIPLE} notes={multiple ? [multiple.basis] : []}>
        {multiple ? (
          multiple.times
        ) : (
          <span className="text-muted-foreground">No multiple</span>
        )}
      </Figure>
    </dl>
  );
}

const LISTED_ON = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  // The marketplace gives a date, not a moment. Read in any other zone it can
  // land on the day before.
  timeZone: "UTC",
  year: "numeric",
});

function listedOn(listedAt: string | null): string {
  const date = listedAt ? new Date(listedAt) : null;
  return date && !Number.isNaN(date.getTime())
    ? `Listed ${LISTED_ON.format(date)}`
    : "Listing date not stated";
}

/** A missing button is explained, so nobody goes looking for it. */
function TestBusiness({ listing }: { listing: MatchedListing }) {
  const source = LISTING_SOURCES[listing.sourceId];
  if (!source.mayReachModel) {
    return (
      <p className="text-muted-foreground text-xs">
        No test button: {source.label} does not allow its listings to be passed
        to an AI.
      </p>
    );
  }
  return (
    <TestBusinessButton
      text={businessTestText(listing)}
      title={listing.title}
    />
  );
}

export function ListingRow({
  canTest,
  listing,
}: {
  /** Only outside a project: a project already has its idea. */
  canTest: boolean;
  listing: MatchedListing;
}) {
  const { label } = LISTING_SOURCES[listing.sourceId];

  return (
    // `relative` holds the screen-reader-only labels inside the scrolling list.
    // Without it they are placed against the page and make it scroll too.
    <li className={cn("relative px-3 py-3", ROW_GRID)}>
      <div className="min-w-0">
        <h4 className="break-words font-medium text-sm">{listing.title}</h4>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          <span>{label}</span>
          {listing.kind ? <span>{listing.kind}</span> : null}
          <span>{listedOn(listing.listedAt)}</span>
        </p>
      </div>

      <ListingFigures listing={listing} />

      <div className="mt-2 min-w-0 max-w-prose">
        <p className="break-words text-sm">{listing.why}</p>
        {listing.summary ? (
          <p className="mt-1 line-clamp-2 break-words text-muted-foreground text-sm">
            {listing.summary}
          </p>
        ) : null}
      </div>

      <div className="@3xl:mt-0 mt-2 flex flex-wrap items-center @3xl:justify-end gap-x-4 gap-y-2 @3xl:self-end">
        <a
          className="inline-flex items-center gap-1.5 rounded-sm text-sm underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
          href={listing.url}
          rel="noopener noreferrer nofollow"
          target="_blank"
        >
          Open on {label}
          <ExternalLink aria-hidden className="size-3.5" />
          <span className="sr-only">: {listing.title} (new tab)</span>
        </a>
        {canTest ? <TestBusiness listing={listing} /> : null}
      </div>
    </li>
  );
}
