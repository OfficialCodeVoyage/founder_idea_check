import "server-only";
import type { Logger } from "pino";
import { deductCredits } from "@/lib/db/credits";
import type { CostAccumulator } from "./cost-accumulator";

/**
 * Charges what one run spent and answers with the cents. NEVER THROWS: a failed
 * charge is logged, and the founder still gets the run it paid for. The cents
 * are returned even then, because they were spent.
 */
export async function chargeSpend({
  userId,
  cost,
  what,
  log,
}: {
  userId: string;
  cost: CostAccumulator;
  /** Names the run in the log, such as "listing scan". */
  what: string;
  log: Logger;
}): Promise<number> {
  let spentCents = 0;
  try {
    const { cents, unpriced } = await cost.settle();
    spentCents = cents;
    if (unpriced.length > 0) {
      log.error(
        { unpriced, cents, what },
        "Part of a run could not be priced; the deducted total is an undercount"
      );
    }
    log.info(
      { userId, cents, what, entries: cost.getEntries() },
      "Cost of a run"
    );
    if (cents > 0) {
      await deductCredits(userId, cents);
    }
  } catch (error) {
    log.error(
      { err: error, userId, spentCents, what },
      "Failed to charge a run"
    );
  }
  return spentCents;
}
