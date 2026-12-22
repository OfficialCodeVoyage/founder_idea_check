import "server-only";
import {
  getLatestIdeaFindingRun,
  type StoredIdeaFindingRun,
  UnreadableIdeaFindingError,
} from "@/lib/db/idea-finding-queries";

/**
 * The last run as the screen shows it. "Never ran" and "ran, and the record can no
 * longer be read" stay apart: the second one was paid for, and can be deleted.
 */
export type LatestRun =
  | { kind: "none" }
  | { kind: "unreadable"; runId: string }
  | { kind: "read"; run: StoredIdeaFindingRun };

export async function readLatestRun(args: {
  userId: string;
}): Promise<LatestRun> {
  try {
    const run = await getLatestIdeaFindingRun(args);
    return run ? { kind: "read", run } : { kind: "none" };
  } catch (error) {
    if (error instanceof UnreadableIdeaFindingError) {
      return { kind: "unreadable", runId: error.runId };
    }
    throw error;
  }
}
