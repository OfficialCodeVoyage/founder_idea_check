import type { DeploymentMode } from "@/lib/signals/types";
import {
  brokenConnectionNote,
  offNote,
  tooSlowNote,
  unjudgedNote,
  unreadableNote,
} from "./lane-notes";
import { judgeListings } from "./match";
import type { AskListingModel, ListingModelCall } from "./model-call";
import { planListingSearch } from "./plan";
import { decideListingGate, isModelSafe, LISTING_SOURCES } from "./sources";
import {
  LISTING_FITS,
  LISTING_SOURCE_IDS,
  type Listing,
  type ListingAdapter,
  type ListingLane,
  type ListingPlan,
  type ListingScanResult,
  ListingSchema,
  type ListingSearch,
  type ListingSourceId,
  type MatchedListing,
} from "./types";
import { matchByWords } from "./words";

/**
 * ONE SCAN OF THE MARKETPLACES: gate, plan, ask, limit, match, order, report.
 *
 * Everything that touches the world is handed in (the adapters, the two model
 * calls, the problem sink), so this imports no "ai", no environment and no
 * database and runs whole with fakes. `app/actions/scan-listings.ts` supplies
 * the real ones, charges the spend and stores the result.
 *
 * WHAT IT NEVER DOES. It writes no `ProjectFact` and returns nothing the gate,
 * the extractor or the interviewer reads: a listing is an advertisement, not
 * evidence. And it hands the model only what `./sources.ts::isModelSafe` lets
 * through. The plan call runs before any marketplace is asked, so TrustMRR data
 * cannot be in it; the match call takes `ModelSafeListing` only.
 */

const MAX_SHOWN_LISTINGS = 60;

/**
 * How long each step may take. The steps run one after another and each is
 * bounded, so a scan ends within about three and a half minutes even with
 * Flippa, and within two without it.
 */
export type ScanTimeLimits = {
  planMs: number;
  /** One batch. The batches run side by side. */
  matchMs: number;
  sourceMs: Readonly<Record<ListingSourceId, number>>;
  /**
   * After a limit the call is told to stop, and has this long to hand back what
   * it had. A marketplace searched word by word answers a stop with the words it
   * finished, and those listings are worth keeping.
   */
  graceMs: number;
};

const DIRECT_SOURCE_MS = 40_000;

export const SCAN_TIME_LIMITS: ScanTimeLimits = {
  planMs: 20_000,
  matchMs: 50_000,
  sourceMs: {
    "empire-flippers": DIRECT_SOURCE_MS,
    sideprojectors: DIRECT_SOURCE_MS,
    trustmrr: DIRECT_SOURCE_MS,
    acquire: DIRECT_SOURCE_MS,
    // A scraper run is started for the scan and waited for. Longer than the
    // adapter's own limit, so its sentence about Apify is the one shown.
    flippa: 125_000,
  },
  graceMs: 5000,
};

class TimeLimitError extends Error {
  constructor(limitMs: number) {
    super(`gave no answer within ${limitMs} ms`);
    this.name = "TimeLimitError";
  }
}

/**
 * Runs `run`, tells it to stop at `limitMs`, and rejects `graceMs` later whether
 * or not it listened. The second half is what keeps the scan's promise: a
 * connection that ignores its signal cannot hold the others' results.
 */
async function withTimeLimit<T>({
  limitMs,
  graceMs,
  run,
}: {
  limitMs: number;
  graceMs: number;
  run: (abortSignal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const controller = new AbortController();
  const stop = setTimeout(() => controller.abort(), limitMs);
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    giveUp = setTimeout(
      () => reject(new TimeLimitError(limitMs)),
      limitMs + graceMs
    );
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(stop);
    clearTimeout(giveUp);
  }
}

/** Where a fault was met, for the caller's log. */
export type ScanProblem =
  | { stage: "plan" | "match" }
  | { stage: "adapter" | "adapter-rows"; sourceId: ListingSourceId };

export type ListingScanDeps = {
  adapters: Readonly<Record<ListingSourceId, ListingAdapter>>;
  planCall: ListingModelCall;
  matchCall: ListingModelCall;
  /** Every fault the scan recovered from. The founder sees a sentence instead. */
  onProblem?: (error: unknown, problem: ScanProblem) => void;
  timeLimits?: ScanTimeLimits;
};

export type ListingScanInput = {
  search: ListingSearch;
  mode: DeploymentMode<ListingSourceId>;
  /** Names in `LISTING_ENABLED_SOURCES` that are no marketplace. */
  unknownSourceIds: readonly string[];
};

/**
 * `ok: false` means nothing could be asked at all, and `detail` tells the
 * founder why. A scan where every marketplace failed is still `ok`: it ran, and
 * its lanes say what happened.
 */
export type ListingScanOutcome =
  | { ok: true; result: ListingScanResult }
  | { ok: false; detail: string };

/** What came of one marketplace, before anything is matched. */
type Reading = { sourceId: ListingSourceId } & (
  | { state: "off" | "failed"; note: string }
  | { state: "searched"; listings: Listing[]; note: string | null }
);

function joinNotes(...notes: readonly (string | null)[]): string | null {
  const said = notes.filter((note) => note !== null);
  return said.length > 0 ? said.join(" ") : null;
}

/**
 * Asks one marketplace. Never throws, whatever the adapter does.
 *
 * EVERY ROW IS CHECKED AGAIN HERE. A row naming another marketplace is dropped,
 * because `isModelSafe` goes by that name: a TrustMRR row that called itself
 * anything else would be sent to a model. A row that breaks `ListingSchema` is
 * dropped because the stored scan is parsed when it is read, and one bad row
 * would make the whole scan unreadable.
 */
async function askSource({
  sourceId,
  adapter,
  plan,
  limitMs,
  graceMs,
  onProblem,
}: {
  sourceId: ListingSourceId;
  adapter: ListingAdapter;
  plan: ListingPlan;
  limitMs: number;
  graceMs: number;
  onProblem: ListingScanDeps["onProblem"];
}): Promise<Reading> {
  let limit: AbortSignal | undefined;
  try {
    const outcome = await withTimeLimit({
      limitMs,
      graceMs,
      run: (abortSignal) => {
        limit = abortSignal;
        return adapter({ plan, abortSignal });
      },
    });
    if (!outcome.ok) {
      return {
        sourceId,
        state: "failed",
        // An adapter that obeys the limit says it "was stopped", which reads as
        // if the founder had done it.
        note: limit?.aborted ? tooSlowNote(sourceId) : outcome.failure.detail,
      };
    }

    const readable = new Map<string, Listing>();
    let unreadable = 0;
    for (const row of outcome.listings) {
      const parsed = ListingSchema.safeParse(row);
      if (parsed.success && parsed.data.sourceId === sourceId) {
        readable.set(parsed.data.id, parsed.data);
      } else {
        unreadable += 1;
      }
    }
    if (unreadable > 0) {
      onProblem?.(new Error(`${unreadable} listings failed the schema`), {
        stage: "adapter-rows",
        sourceId,
      });
    }
    if (unreadable > 0 && readable.size === 0) {
      return {
        sourceId,
        state: "failed",
        note: brokenConnectionNote(sourceId),
      };
    }
    return {
      sourceId,
      state: "searched",
      listings: [...readable.values()],
      note: joinNotes(
        outcome.note,
        unreadable > 0 ? unreadableNote(unreadable) : null
      ),
    };
  } catch (error) {
    onProblem?.(error, { stage: "adapter", sourceId });
    return {
      sourceId,
      state: "failed",
      note:
        error instanceof TimeLimitError
          ? tooSlowNote(sourceId)
          : brokenConnectionNote(sourceId),
    };
  }
}

/**
 * PURE. An unknown price stays, because most sellers who hide it will say it
 * when asked. An unknown profit goes when a minimum was set: the founder asked
 * for a business that earns that much, and nothing says this one does.
 */
function isWithinLimits(listing: Listing, search: ListingSearch): boolean {
  const { maxPriceUsd, minAnnualProfitUsd } = search;
  const tooExpensive =
    maxPriceUsd !== null &&
    listing.askingPriceUsd !== null &&
    listing.askingPriceUsd > maxPriceUsd;
  const earnsTooLittle =
    minAnnualProfitUsd !== null &&
    (listing.annualProfitUsd === null ||
      listing.annualProfitUsd < minAnnualProfitUsd);
  return !(tooExpensive || earnsTooLittle);
}

/** PURE. Compares two figures, with "not stated" after every stated one. */
function compareFigures(
  a: number | null,
  b: number | null,
  direction: "high-first" | "low-first"
): number {
  if (a === null || b === null) {
    return Number(a === null) - Number(b === null);
  }
  return direction === "high-first" ? b - a : a - b;
}

/**
 * PURE. The order the founder sees: fit, then yearly profit, revenue and price.
 * Figures come from the marketplace and never from a model's reply, so nothing
 * a seller writes in a listing moves it within its group.
 */
function compareListings(a: MatchedListing, b: MatchedListing): number {
  return (
    LISTING_FITS.indexOf(a.fit) - LISTING_FITS.indexOf(b.fit) ||
    compareFigures(a.annualProfitUsd, b.annualProfitUsd, "high-first") ||
    compareFigures(a.annualRevenueUsd, b.annualRevenueUsd, "high-first") ||
    compareFigures(a.askingPriceUsd, b.askingPriceUsd, "low-first")
  );
}

type Matching = {
  matched: MatchedListing[];
  matchedBy: ListingScanResult["matchedBy"];
  /** Listings the model was to judge and did not. */
  unjudged: readonly Listing[];
};

/**
 * Matches what is left after the limits: by a model where the marketplace allows
 * it and the model can be used, by words everywhere else. Never throws.
 */
async function matchListings({
  listings,
  idea,
  keywords,
  ask,
  onProblem,
}: {
  listings: readonly Listing[];
  idea: string;
  keywords: readonly string[];
  /** Null when the plan call already failed: the model is not asked again. */
  ask: AskListingModel | null;
  onProblem: (error: unknown) => void;
}): Promise<Matching> {
  const byWords = (candidates: readonly Listing[]) =>
    candidates.flatMap((listing) => matchByWords(listing, keywords) ?? []);

  if (!ask) {
    return { matched: byWords(listings), matchedBy: "words", unjudged: [] };
  }

  const forModel = listings.filter(isModelSafe);
  const notForModel = listings.filter((listing) => !isModelSafe(listing));
  const { matched, unjudged } = await judgeListings(
    { ask, onProblem },
    { idea, listings: forModel }
  );
  // Nothing to judge is not a model that failed: with no listing it could read,
  // the model was still the one that chose the search words.
  const everyCallFailed =
    forModel.length > 0 && unjudged.length === forModel.length;
  return {
    matched: [...matched, ...byWords(unjudged), ...byWords(notForModel)],
    matchedBy: everyCallFailed ? "words" : "model",
    unjudged,
  };
}

function toLane({
  reading,
  shown,
  search,
  unjudged,
}: {
  reading: Reading;
  shown: readonly MatchedListing[];
  search: ListingSearch;
  unjudged: readonly Listing[];
}): ListingLane {
  const { sourceId, state } = reading;
  const { label } = LISTING_SOURCES[sourceId];
  if (state !== "searched") {
    return {
      sourceId,
      label,
      state,
      found: 0,
      shown: 0,
      outsideLimits: 0,
      note: reading.note,
    };
  }
  const isHere = (listing: Listing) => listing.sourceId === sourceId;
  const unjudgedHere = unjudged.filter(isHere).length;
  return {
    sourceId,
    label,
    state,
    found: reading.listings.length,
    shown: shown.filter(isHere).length,
    outsideLimits: reading.listings.filter(
      (listing) => !isWithinLimits(listing, search)
    ).length,
    note: joinNotes(
      reading.note,
      unjudgedHere > 0 ? unjudgedNote(unjudgedHere) : null
    ),
  };
}

const NO_SEARCH_WORDS =
  "IdeaGate could not work out what to search for: the AI model gave no usable answer, and your text has no English words to use instead. Try again, or describe the idea in a few English words.";

/**
 * HOW A MODEL FAILURE IS REPORTED. `matchedBy: "words"` says the whole scan was
 * matched without a model: the plan call failed, or every match call did. When
 * only some match calls failed the scan is still `"model"`, because most of it
 * was judged, and each marketplace that lost listings to the failed part says
 * how many in its lane's note. Calling that scan "words" would disown judgements
 * that were made; calling it "model" with no note would hide that a listing may
 * be missing because nobody read it.
 */
export async function runListingScan(
  deps: ListingScanDeps,
  { search, mode, unknownSourceIds }: ListingScanInput
): Promise<ListingScanOutcome> {
  const { onProblem, timeLimits = SCAN_TIME_LIMITS } = deps;
  const { graceMs } = timeLimits;

  const isAllowed = (sourceId: ListingSourceId) =>
    decideListingGate(sourceId, mode).allowed;
  const offReading = (sourceId: ListingSourceId): Reading => ({
    sourceId,
    state: "off",
    note: offNote({ sourceId, mode, unknownSourceIds }),
  });

  // Asked before the plan, which costs money: with every marketplace off there
  // is nothing to plan for. `matchedBy` is not "words", which would tell the
  // founder that the model failed.
  if (!LISTING_SOURCE_IDS.some(isAllowed)) {
    return {
      ok: true,
      result: {
        search,
        keywords: [],
        matchedBy: "model",
        lanes: LISTING_SOURCE_IDS.map((sourceId) =>
          toLane({
            reading: offReading(sourceId),
            shown: [],
            search,
            unjudged: [],
          })
        ),
        listings: [],
        leftOff: 0,
      },
    };
  }

  const limited =
    (call: ListingModelCall, limitMs: number): AskListingModel =>
    (request) =>
      withTimeLimit({
        limitMs,
        graceMs,
        run: (abortSignal) => call({ ...request, abortSignal }),
      });

  const planned = await planListingSearch(
    {
      ask: limited(deps.planCall, timeLimits.planMs),
      onProblem: (error) => onProblem?.(error, { stage: "plan" }),
    },
    search
  );
  if (!planned) {
    return { ok: false, detail: NO_SEARCH_WORDS };
  }
  const { plan, plannedBy } = planned;

  const readings = await Promise.all(
    LISTING_SOURCE_IDS.map(async (sourceId) =>
      isAllowed(sourceId)
        ? await askSource({
            sourceId,
            adapter: deps.adapters[sourceId],
            plan,
            limitMs: timeLimits.sourceMs[sourceId],
            graceMs,
            onProblem,
          })
        : offReading(sourceId)
    )
  );

  const { matched, matchedBy, unjudged } = await matchListings({
    listings: readings
      .flatMap((reading) =>
        reading.state === "searched" ? reading.listings : []
      )
      .filter((listing) => isWithinLimits(listing, search)),
    idea: search.text,
    keywords: plan.keywords,
    ask:
      plannedBy === "model"
        ? limited(deps.matchCall, timeLimits.matchMs)
        : null,
    onProblem: (error) => onProblem?.(error, { stage: "match" }),
  });

  const ordered = matched.toSorted(compareListings);
  const shown = ordered.slice(0, MAX_SHOWN_LISTINGS);
  return {
    ok: true,
    result: {
      search,
      keywords: [...plan.keywords],
      matchedBy,
      lanes: readings.map((reading) =>
        toLane({
          reading,
          shown,
          search,
          // With every call failed the whole scan says "words" once, so the
          // lanes do not each repeat it.
          unjudged: matchedBy === "model" ? unjudged : [],
        })
      ),
      listings: shown,
      leftOff: ordered.length - shown.length,
    },
  };
}
