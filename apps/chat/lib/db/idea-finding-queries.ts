import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  type IdeaFindingResult,
  IdeaFindingResultSchema,
  MAX_CANDIDATES,
  MAX_MARKET_CHARS,
  type ProblemCandidate,
  ProblemCandidateSchema,
} from "@/lib/idea-finding/types";
import { pickedProjectName } from "@/lib/idea-name";
import { PHASE_ONE } from "@/lib/phases/definitions";
import { MIN_FACT_CONFIDENCE } from "@/lib/phases/extract";
import { SUGGESTED_FACT_KEYS } from "@/lib/phases/types";
import { db } from "./client";
import {
  chat,
  ideaFindingRun,
  problemCandidate,
  project,
  projectFact,
} from "./schema";
import { toStorableJson } from "./storable-json";

/**
 * Persistence for market idea finding: its runs, their ranked candidates, and
 * the pick that turns a candidate into a project.
 *
 * THE USER IS IN EVERY PREDICATE. A run or a candidate that is not this user's
 * is `null`, the same answer as one that does not exist. Ids go to Postgres as
 * they come, and it throws on one that is no uuid: the caller checks that.
 *
 * Neither table is ever evidence. `pickCandidate` is the one way out of them,
 * and it writes suggestions, which never count (ADR-0007).
 */

/**
 * A run is stored and can no longer be read.
 *
 * THROWN, never answered with `null`, for the reason
 * `UnreadableListingScanError` is: `null` means there is none, and a founder may
 * have paid for this one.
 */
export class UnreadableIdeaFindingError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super("The stored idea-finding run can no longer be read.");
    this.name = "UnreadableIdeaFindingError";
    this.runId = runId;
  }
}

export type StoredProblemCandidate = ProblemCandidate & {
  id: string;
  runId: string;
  /** The project it was picked into, while that project exists. */
  pickedProjectId: string | null;
};

export type StoredIdeaFindingRun = {
  id: string;
  createdAt: Date;
  market: string;
  result: IdeaFindingResult;
  spentCents: number;
  /** By rank. Empty when the run found none, and `result.thinReason` says why. */
  candidates: StoredProblemCandidate[];
};

const RunToStoreSchema = z.object({
  market: z.string().trim().min(1).max(MAX_MARKET_CHARS),
  result: IdeaFindingResultSchema,
  candidates: z.array(ProblemCandidateSchema).max(MAX_CANDIDATES),
});

/**
 * INSERT only, once, when the run has ended: the run and all its candidates, or
 * nothing.
 *
 * Parsed with the schemas the reads use, after the clean-up that can change a
 * text. A shape that could not be read back fails here, where the engine that
 * made it is, and not on every later visit to the page.
 */
export async function saveIdeaFindingRun({
  userId,
  market,
  result,
  candidates,
  spentCents,
}: {
  userId: string;
  market: string;
  result: IdeaFindingResult;
  candidates: readonly ProblemCandidate[];
  spentCents: number;
}): Promise<{ id: string }> {
  try {
    const run = RunToStoreSchema.parse(
      toStorableJson({ market, result, candidates })
    );
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(ideaFindingRun)
        .values({ market: run.market, result: run.result, spentCents, userId })
        .returning({ id: ideaFindingRun.id });
      if (run.candidates.length > 0) {
        await tx
          .insert(problemCandidate)
          .values(run.candidates.map((c) => ({ ...c, runId: row.id })));
      }
      return row;
    });
  } catch (error) {
    console.error("Failed to save idea-finding run in database", error);
    throw error;
  }
}

function readCandidate(
  row: typeof problemCandidate.$inferSelect
): StoredProblemCandidate {
  const parsed = ProblemCandidateSchema.safeParse(row);
  if (!parsed.success) {
    console.error(
      `Stored problem candidate ${row.id} no longer parses`,
      parsed.error
    );
    throw new UnreadableIdeaFindingError(row.runId);
  }
  return {
    ...parsed.data,
    id: row.id,
    pickedProjectId: row.pickedProjectId,
    runId: row.runId,
  };
}

/**
 * The user's newest run, whole, or null when they never ran one.
 *
 * Throws `UnreadableIdeaFindingError` when one part of the newest does not parse.
 * An older readable run is not shown in its place: it would pass for the latest.
 */
export async function getLatestIdeaFindingRun({
  userId,
}: {
  userId: string;
}): Promise<StoredIdeaFindingRun | null> {
  let rows: (typeof ideaFindingRun.$inferSelect)[];
  let candidateRows: (typeof problemCandidate.$inferSelect)[] = [];
  try {
    rows = await db
      .select()
      .from(ideaFindingRun)
      .where(eq(ideaFindingRun.userId, userId))
      .orderBy(desc(ideaFindingRun.createdAt))
      .limit(1);
    if (rows.length > 0) {
      candidateRows = await db
        .select()
        .from(problemCandidate)
        .where(eq(problemCandidate.runId, rows[0].id))
        .orderBy(asc(problemCandidate.rank));
    }
  } catch (error) {
    console.error("Failed to get idea-finding run from database", error);
    throw error;
  }

  const row = rows.at(0);
  if (!row) {
    return null;
  }

  const parsed = IdeaFindingResultSchema.safeParse(row.result);
  if (!parsed.success) {
    console.error(
      `Stored idea-finding run ${row.id} no longer parses`,
      parsed.error
    );
    throw new UnreadableIdeaFindingError(row.id);
  }

  return {
    candidates: candidateRows.map(readCandidate),
    createdAt: row.createdAt,
    id: row.id,
    market: row.market,
    result: parsed.data,
    spentCents: row.spentCents,
  };
}

/**
 * Deletes a run with its candidates and quotes. False when it is not this user's
 * or does not exist, which are the same answer.
 *
 * Projects started from it stay, and stay guarded: their mark is a column of
 * their own (`Project.startedFromSuggestion`).
 */
export async function deleteIdeaFindingRun({
  runId,
  userId,
}: {
  runId: string;
  userId: string;
}): Promise<boolean> {
  try {
    const deleted = await db
      .delete(ideaFindingRun)
      .where(
        and(eq(ideaFindingRun.id, runId), eq(ideaFindingRun.userId, userId))
      )
      .returning({ id: ideaFindingRun.id });
    return deleted.length > 0;
  } catch (error) {
    console.error("Failed to delete idea-finding run from database", error);
    throw error;
  }
}

/**
 * What a project was started from: the candidate, and the run it stood in. Null
 * when the run has been deleted, and for a project that did not start from one.
 *
 * FOR THE FOUNDER'S EYES ONLY. The quotes are strangers' posts and must not reach
 * the chat, the facts or the gate (ADR-0007).
 */
export async function getPickedCandidate({
  projectId,
  userId,
}: {
  projectId: string;
  userId: string;
}): Promise<{
  candidate: StoredProblemCandidate;
  market: string;
  ranAt: Date;
} | null> {
  const rows = await db
    .select({
      candidate: problemCandidate,
      market: ideaFindingRun.market,
      ranAt: ideaFindingRun.createdAt,
    })
    .from(problemCandidate)
    .innerJoin(ideaFindingRun, eq(ideaFindingRun.id, problemCandidate.runId))
    .where(
      and(
        eq(problemCandidate.pickedProjectId, projectId),
        eq(ideaFindingRun.userId, userId)
      )
    )
    .limit(1)
    .catch((error: unknown) => {
      console.error("Failed to get picked candidate from database", error);
      throw error;
    });

  const row = rows.at(0);
  return row ? { ...row, candidate: readCandidate(row.candidate) } : null;
}

/**
 * THE FOUNDER PICKS A CANDIDATE: a new project at phase 1 that holds its
 * statement and its target user as SUGGESTIONS, and nothing else.
 *
 * The only writer of the `idea-finding` origin, and of
 * `Project.startedFromSuggestion`, the mark that keeps the assistant from making
 * facts of the two later (`lib/phases/extract.ts::guardedKeys`). Both in one
 * transaction, so a project with a suggestion and no mark cannot exist.
 *
 * ONE PROJECT PER CANDIDATE, however often and however fast it is picked. The
 * row lock makes a second pick wait for the first, and Postgres then hands it
 * the row as the first one left it, with the project set. If that project has been
 * deleted since, the next pick makes a new one.
 *
 * `hasChat` says whether its first chat was held, which "the project was there
 * already" does not: when the answer to a first pick is lost on the way, the
 * project exists and nothing was ever sent to it.
 *
 * The quotes are not read, so quotes that no longer parse do not stop a pick.
 */
export async function pickCandidate({
  candidateId,
  userId,
}: {
  candidateId: string;
  userId: string;
}): Promise<{ projectId: string; hasChat: boolean } | null> {
  try {
    return await db.transaction(async (tx) => {
      const [candidate] = await tx
        .select({
          market: ideaFindingRun.market,
          pickedProjectId: problemCandidate.pickedProjectId,
          problemStatement: problemCandidate.problemStatement,
          rank: problemCandidate.rank,
          targetUser: problemCandidate.targetUser,
        })
        .from(problemCandidate)
        .innerJoin(
          ideaFindingRun,
          eq(ideaFindingRun.id, problemCandidate.runId)
        )
        .where(
          and(
            eq(problemCandidate.id, candidateId),
            eq(ideaFindingRun.userId, userId)
          )
        )
        .for("update", { of: problemCandidate });
      if (!candidate) {
        return null;
      }
      if (candidate.pickedProjectId) {
        const projectId = candidate.pickedProjectId;
        const chats = await tx
          .select({ id: chat.id })
          .from(chat)
          .where(and(eq(chat.projectId, projectId), eq(chat.userId, userId)))
          .limit(1);
        return { hasChat: chats.length > 0, projectId };
      }

      const now = new Date();
      const [{ projectId }] = await tx
        .insert(project)
        .values({
          createdAt: now,
          name: pickedProjectName(candidate),
          startedFromSuggestion: true,
          updatedAt: now,
          userId,
        })
        .returning({ projectId: project.id });

      const suggested: Record<(typeof SUGGESTED_FACT_KEYS)[number], string> = {
        problem_statement: candidate.problemStatement,
        target_user: candidate.targetUser,
      };
      await tx.insert(projectFact).values(
        SUGGESTED_FACT_KEYS.map((key) => ({
          // The system's number, the lowest a fact may have. Nobody was sure of
          // anything here, and no reader takes it for certainty (ADR-0007).
          confidence: MIN_FACT_CONFIDENCE,
          extractedAt: now,
          key,
          origin: "idea-finding" as const,
          phaseKey: PHASE_ONE.key,
          projectId,
          value: suggested[key],
        }))
      );

      await tx
        .update(problemCandidate)
        .set({ pickedProjectId: projectId })
        .where(eq(problemCandidate.id, candidateId));
      return { hasChat: false, projectId };
    });
  } catch (error) {
    console.error("Failed to pick problem candidate in database", error);
    throw error;
  }
}
