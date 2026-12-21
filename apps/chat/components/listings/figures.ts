import type { Listing } from "@/lib/listings/types";

const DOLLARS = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 0,
  style: "currency",
});

/** One decimal always, so the points line up down a column. */
const TIMES = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
});

const SMALLEST_SHOWN_MULTIPLE = 0.1;

export function formatDollars(value: number): string {
  return DOLLARS.format(value);
}

export type PriceMultiple = {
  times: string;
  basis: "yearly profit" | "yearly revenue";
};

/**
 * PURE. How many years of profit the price is, or of revenue when the business
 * has no profit to divide by. Null when neither can be worked out.
 *
 * The basis is returned with the number because the two are not comparable:
 * three times profit is a different offer from three times revenue.
 */
export function priceMultiple({
  annualProfitUsd,
  annualRevenueUsd,
  askingPriceUsd,
}: Pick<
  Listing,
  "annualProfitUsd" | "annualRevenueUsd" | "askingPriceUsd"
>): PriceMultiple | null {
  if (askingPriceUsd === null || askingPriceUsd <= 0) {
    return null;
  }
  if (annualProfitUsd !== null && annualProfitUsd > 0) {
    return {
      basis: "yearly profit",
      times: formatTimes(askingPriceUsd / annualProfitUsd),
    };
  }
  if (annualRevenueUsd !== null && annualRevenueUsd > 0) {
    return {
      basis: "yearly revenue",
      times: formatTimes(askingPriceUsd / annualRevenueUsd),
    };
  }
  return null;
}

function formatTimes(multiple: number): string {
  // "0.0×" would read as free.
  return multiple < SMALLEST_SHOWN_MULTIPLE
    ? "<0.1×"
    : `${TIMES.format(multiple)}×`;
}
