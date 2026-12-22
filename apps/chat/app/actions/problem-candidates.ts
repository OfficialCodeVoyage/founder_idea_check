"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { config } from "@/lib/config";
import {
  deleteIdeaFindingRun,
  pickCandidate,
} from "@/lib/db/idea-finding-queries";

/**
 * What a founder does with a stored run of market idea finding: picks one of its
 * problems, or deletes it.
 *
 * An id that is no uuid names nothing, and Postgres throws on it. It gets the
 * same answer as an id that does not exist and as somebody else's.
 */

export type PickProblemCandidateResult =
  | { status: "unauthorized" }
  /** `features.ideaFinding` is off. */
  | { status: "disabled" }
  | { status: "not-found" }
  /** `created` false: it was picked before, and that project is still there. */
  | { status: "picked"; projectId: string; created: boolean };

/** Creates the project of a pick. Sends nothing to a chat and spends nothing. */
export async function pickProblemCandidate({
  candidateId,
}: {
  candidateId: string;
}): Promise<PickProblemCandidateResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return { status: "unauthorized" };
  }
  if (!config.features.ideaFinding) {
    return { status: "disabled" };
  }
  const id = z.uuid().safeParse(candidateId);
  const picked = id.success
    ? await pickCandidate({ candidateId: id.data, userId: session.user.id })
    : null;
  return picked ? { status: "picked", ...picked } : { status: "not-found" };
}

export type DeleteIdeaFindingRunResult =
  | { status: "unauthorized" }
  | { status: "not-found" }
  | { status: "deleted" };

/** Not behind the flag: switching the feature off must not keep a founder's data. */
export async function deleteProblemRun({
  runId,
}: {
  runId: string;
}): Promise<DeleteIdeaFindingRunResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return { status: "unauthorized" };
  }
  const id = z.uuid().safeParse(runId);
  const isDeleted =
    id.success &&
    (await deleteIdeaFindingRun({ runId: id.data, userId: session.user.id }));
  // Also when it was gone already: the page that asked is then out of date.
  revalidatePath("/idea-finding");
  return { status: isDeleted ? "deleted" : "not-found" };
}
