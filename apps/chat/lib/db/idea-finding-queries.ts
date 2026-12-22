import "server-only";
import { and, asc, desc, eq, type SQL } from "drizzle-orm";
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

/** The newest run that matches, whole. One unreadable part makes it unreadable. */
async function readRun(
  where: SQL | undefined
): Promise<StoredIdeaFindingRun | null> {
  let rows: (typeof ideaFindingRun.$inferSelect)[];
  let candidateRows: (typeof problemCandidate.$inferSelect)[] = [];
  try {
    rows = await db
      .select()
      .from(ideaFindingRun)
      .where(where)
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
 * The user's newest run, or null when they never ran one.
 *
 * Throws `UnreadableIdeaFindingError` when the newest one does not parse. An
 * older readable run is not shown in its place: it would pass for the latest.
 */
export function getLatestIdeaFindingRun({
  userId,
}: {
  userId: string;
}): Promise<StoredIdeaFindingRun | null> {
  return readRun(eq(ideaFindingRun.userId, userId));
}

export function getIdeaFindingRun({
  runId,
  userId,
}: {
  runId: string;
  userId: string;
}): Promise<StoredIdeaFindingRun | null> {
  return readRun(
    and(eq(ideaFindingRun.id, runId), eq(ideaFindingRun.userId, userId))
  );
}

/** The candidate, when it is in one of this user's runs. */
function ownCandidate(candidateId: string, userId: string): SQL | undefined {
  return and(
    eq(problemCandidate.id, candidateId),
    eq(ideaFindingRun.userId, userId)
  );
}

export async function getProblemCandidate({
  candidateId,
  userId,
}: {
  candidateId: string;
  userId: string;
}): Promise<StoredProblemCandidate | null> {
  const rows = await db
    .select({ candidate: problemCandidate })
    .from(problemCandidate)
    .innerJoin(ideaFindingRun, eq(ideaFindingRun.id, problemCandidate.runId))
    .where(ownCandidate(candidateId, userId))
    .catch((error: unknown) => {
      console.error("Failed to get problem candidate from database", error);
      throw error;
    });

  const row = rows.at(0);
  return row ? readCandidate(row.candidate) : null;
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
 * the row as the first one left it, with the project set. `created: false` says
 * the project was there already, so the caller opens it and sends no first
 * message. If that project has been deleted since, the next pick makes a new one.
 *
 * The quotes are not read, so quotes that no longer parse do not stop a pick.
 */
export async function pickCandidate({
  candidateId,
  userId,
}: {
  candidateId: string;
  userId: string;
}): Promise<{ projectId: string; created: boolean } | null> {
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
        .where(ownCandidate(candidateId, userId))
        .for("update", { of: problemCandidate });
      if (!candidate) {
        return null;
      }
      if (candidate.pickedProjectId) {
        return { created: false, projectId: candidate.pickedProjectId };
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
      return { created: true, projectId };
    });
  } catch (error) {
    console.error("Failed to pick problem candidate in database", error);
    throw error;
  }
}
