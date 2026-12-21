"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getLanguageModel } from "@/lib/ai/providers";
import { auth } from "@/lib/auth";
import { config } from "@/lib/config";
import { CostAccumulator } from "@/lib/credits/cost-accumulator";
import { deductCredits } from "@/lib/db/credits";
import { insertListingScan } from "@/lib/db/listing-queries";
import { getProjectById } from "@/lib/db/queries";
import { env } from "@/lib/env";
import { createListingAdapters } from "@/lib/listings/adapters/create-adapters";
import { currentListingDeployment } from "@/lib/listings/deployment";
import { createListingModelCalls } from "@/lib/listings/model-adapter";
import { type ListingScanOutcome, runListingScan } from "@/lib/listings/scan";
import {
  type ListingSearch,
  MAX_LISTING_SEARCH_CHARS,
} from "@/lib/listings/types";
import { createModuleLogger } from "@/lib/logger";
import { chargeUsageTo } from "@/lib/phases/model-adapters";

/**
 * Searches the marketplaces of businesses for sale for one founder and stores
 * what came back.
 *
 * Every judgement lives in the pure `lib/listings/scan.ts::runListingScan`. This
 * action supplies the session, the sockets, the model, the charge and the row.
 *
 * WHAT IT STORES IS NOT EVIDENCE. The row is a `ListingScan`, which only the
 * for-sale page reads. Nothing here writes a `ProjectFact`.
 */

const log = createModuleLogger("actions:scan-listings");

export type ScanListingsResult =
  | { status: "unauthorized" }
  | { status: "not-found" }
  /** The request itself is out of bounds. A whole sentence for the founder. */
  | { status: "invalid"; detail: string }
  /**
   * A fault of OURS, so there is no scan to show. Never a marketplace's: a scan
   * where every marketplace failed is `scanned`, and its lanes say so.
   */
  | { status: "failed"; detail: string }
  | { status: "scanned" };

const EMPTY_TEXT = "Describe the business you are looking for.";
const BAD_PRICE =
  "The highest price must be a whole number of dollars above zero. Leave it empty for no limit.";
const BAD_PROFIT =
  "The lowest yearly profit must be a whole number of dollars above zero. Leave it empty for no limit.";

/** Every message is shown as it is, so each is a whole sentence. */
const SearchRequestSchema = z.object({
  text: z
    .string(EMPTY_TEXT)
    .trim()
    .min(1, EMPTY_TEXT)
    .max(
      MAX_LISTING_SEARCH_CHARS,
      `The description is too long: at most ${MAX_LISTING_SEARCH_CHARS} characters. Shorten it to what the business does and for whom.`
    )
    // Postgres cannot store U+0000, so the scan would be paid for and then lost.
    .refine(
      (text) => !text.includes("\u0000"),
      "The description contains a null character (U+0000). Remove it and search again."
    ),
  maxPriceUsd: z.int(BAD_PRICE).positive(BAD_PRICE).nullable(),
  minAnnualProfitUsd: z.int(BAD_PROFIT).positive(BAD_PROFIT).nullable(),
});

/**
 * What one Flippa row costs on the operator's own Apify account, in cents, for
 * an account without a discount. An estimate from the scraper's price list:
 * Apify bills the account itself, and nothing in its answer says how much.
 */
const FLIPPA_CENTS_PER_ROW = 0.06;
/** The run's own ceiling (`maxTotalChargeUsd` in `adapters/flippa.ts`). */
const FLIPPA_MAX_CENTS = 10;

/**
 * Records the scraper's cost where the run ends, not from the finished scan: it
 * was paid for even if nothing in it could be read. A run that never said how
 * many rows it had is booked at the ceiling, because too much is the safer
 * mistake in a spend record.
 */
function recordFlippaRun(cost: CostAccumulator, rows: number | null) {
  if (rows === null) {
    log.warn("A Flippa run gave no row count; booked at its cost ceiling");
  }
  cost.addAPICost(
    "flippa-scraper",
    rows === null
      ? FLIPPA_MAX_CENTS
      : Math.min(rows * FLIPPA_CENTS_PER_ROW, FLIPPA_MAX_CENTS)
  );
}

/**
 * Charges what the scan spent and answers with the cents. NEVER THROWS: a failed
 * charge is logged, and the founder still gets the scan it paid for. The cents
 * are returned even then, because they were spent.
 */
async function chargeScan(
  userId: string,
  cost: CostAccumulator
): Promise<number> {
  let spentCents = 0;
  try {
    const { cents, unpriced } = await cost.settle();
    spentCents = cents;
    if (unpriced.length > 0) {
      log.error(
        { unpriced, cents },
        "Part of a listing scan could not be priced; the deducted total is an undercount"
      );
    }
    log.info(
      { userId, cents, entries: cost.getEntries() },
      "Listing scan cost"
    );
    if (cents > 0) {
      await deductCredits(userId, cents);
    }
  } catch (error) {
    log.error(
      { err: error, userId, spentCents },
      "Failed to charge a listing scan"
    );
  }
  return spentCents;
}

/** One scan with the real marketplaces and model. Charged whatever happens. */
async function scanAndCharge(
  userId: string,
  search: ListingSearch
): Promise<{ outcome: ListingScanOutcome; spentCents: number }> {
  const { mode, unknownSourceIds } = currentListingDeployment();
  if (unknownSourceIds.length > 0) {
    log.warn(
      { unknownSourceIds },
      "LISTING_ENABLED_SOURCES names unrecognised marketplace ids"
    );
  }

  const cost = new CostAccumulator();
  const modelId = config.ai.workflows.listings;
  const adapters = createListingAdapters({
    keys: {
      trustmrr: env.TRUSTMRR_API_KEY,
      acquire: env.ACQUIRE_API_KEY,
      apify: env.APIFY_TOKEN,
    },
    onFlippaRun: (rows) => recordFlippaRun(cost, rows),
  });

  let outcome: ListingScanOutcome;
  let spentCents = 0;
  try {
    outcome = await runListingScan(
      {
        adapters,
        ...createListingModelCalls({
          getModel: () => getLanguageModel(modelId, "listings"),
          onUsage: chargeUsageTo(cost, modelId),
        }),
        // `err`, the one key pino serialises an Error under: any other loses
        // its message.
        onProblem: (error, problem) =>
          log.warn(
            { err: error, ...problem },
            "A step of a listing scan failed"
          ),
      },
      { search, mode, unknownSourceIds }
    );
  } finally {
    // A model call or a scraper run that happened is paid for, whatever became
    // of the scan after it.
    spentCents = await chargeScan(userId, cost);
  }
  return { outcome, spentCents };
}

export async function scanListings({
  projectId,
  text,
  maxPriceUsd,
  minAnnualProfitUsd,
}: {
  /** Null searches outside any project. */
  projectId: string | null;
  text: string;
  maxPriceUsd: number | null;
  minAnnualProfitUsd: number | null;
}): Promise<ScanListingsResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return { status: "unauthorized" };
  }
  const userId = session.user.id;

  if (projectId !== null) {
    // An id that is no uuid names no project, and Postgres throws on it.
    const id = z.uuid().safeParse(projectId);
    const project = id.success ? await getProjectById({ id: id.data }) : null;
    // "No such project" and "not yours" are deliberately the same answer, the
    // posture run-simulation.ts takes.
    if (!project || project.userId !== userId) {
      return { status: "not-found" };
    }
  }

  const request = SearchRequestSchema.safeParse({
    text,
    maxPriceUsd,
    minAnnualProfitUsd,
  });
  if (!request.success) {
    return {
      status: "invalid",
      detail: request.error.issues[0]?.message ?? EMPTY_TEXT,
    };
  }

  try {
    const { outcome, spentCents } = await scanAndCharge(userId, request.data);
    if (!outcome.ok) {
      return { status: "failed", detail: outcome.detail };
    }
    await insertListingScan({
      userId,
      projectId,
      result: outcome.result,
      spentCents,
    });
  } catch (error) {
    log.error({ err: error, userId, projectId }, "A listing scan was lost");
    return {
      status: "failed",
      detail:
        "The search stopped because of a fault in IdeaGate, not in a marketplace, so there is nothing new to show. Try again.",
    };
  }

  revalidatePath(projectId ? `/project/${projectId}/for-sale` : "/for-sale");
  return { status: "scanned" };
}
