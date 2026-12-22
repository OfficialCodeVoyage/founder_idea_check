import "server-only";
import {
  getLatestListingScan,
  UnreadableListingScanError,
} from "@/lib/db/listing-queries";
import type { ListingScanResult } from "@/lib/listings/types";

/**
 * The last scan as a screen shows it. "Never scanned" and "scanned, and the
 * record can no longer be read" stay apart: folding them together would tell a
 * founder they never searched.
 */
export type LatestScan =
  | { kind: "none" }
  | { kind: "unreadable" }
  | { kind: "read"; id: string; createdAt: Date; result: ListingScanResult };

export async function readLatestScan(args: {
  userId: string;
  projectId: string | null;
}): Promise<LatestScan> {
  try {
    const scan = await getLatestListingScan(args);
    return scan ? { kind: "read", ...scan } : { kind: "none" };
  } catch (error) {
    if (error instanceof UnreadableListingScanError) {
      return { kind: "unreadable" };
    }
    throw error;
  }
}
