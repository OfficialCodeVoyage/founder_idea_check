import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  type ListingScanResult,
  ListingScanResultSchema,
} from "@/lib/listings/types";
import { db } from "./client";
import { listingScan } from "./schema";

/**
 * Persistence for scans of the marketplaces of businesses for sale.
 *
 * Its own file, following the simulation-queries precedent. A scan is never
 * evidence: only the page that shows it reads it back.
 */

/**
 * A scan is stored and can no longer be read.
 *
 * THROWN, never answered with `null`: `null` means "no scan yet", and telling a
 * founder they never searched would hide a scan they may have paid for. A
 * caller that can say "run it again" catches this class.
 */
export class UnreadableListingScanError extends Error {
  readonly scanId: string;

  constructor(scanId: string) {
    super("The stored scan can no longer be read.");
    this.name = "UnreadableListingScanError";
    this.scanId = scanId;
  }
}

/**
 * Postgres jsonb refuses two things a JavaScript string can hold: half of a
 * surrogate pair (an emoji cut in two when a text is shortened) and the NUL
 * character. Listing text is written by strangers, and one such character
 * anywhere would fail the whole insert and lose the scan.
 */
function toStorableJson(result: ListingScanResult): unknown {
  return JSON.parse(
    JSON.stringify(result, (_key, value: unknown) =>
      typeof value === "string"
        ? value.toWellFormed().replaceAll("\u0000", "")
        : value
    )
  );
}

/**
 * INSERT only: a scan is a record of what the marketplaces listed at one time.
 * The caller has checked that `projectId`, when set, is this user's project.
 */
export async function insertListingScan({
  userId,
  projectId,
  result,
  spentCents,
}: {
  userId: string;
  projectId: string | null;
  result: ListingScanResult;
  spentCents: number;
}): Promise<{ id: string }> {
  try {
    const [row] = await db
      .insert(listingScan)
      .values({
        projectId,
        result: toStorableJson(result),
        spentCents,
        userId,
      })
      .returning({ id: listingScan.id });
    return row;
  } catch (error) {
    console.error("Failed to insert listing scan in database", error);
    throw error;
  }
}

/**
 * The newest scan of one user, for one project or, with `projectId: null`, from
 * outside any project. The two never fall back to each other.
 *
 * Throws `UnreadableListingScanError` when the newest one does not parse. An
 * older readable scan is not shown in its place: it would pass for the latest.
 */
export async function getLatestListingScan({
  userId,
  projectId,
}: {
  userId: string;
  projectId: string | null;
}): Promise<{
  id: string;
  createdAt: Date;
  result: ListingScanResult;
} | null> {
  const rows = await db
    .select({
      createdAt: listingScan.createdAt,
      id: listingScan.id,
      result: listingScan.result,
    })
    .from(listingScan)
    .where(
      and(
        // THE USER IS IN THE PREDICATE: a project id alone is not permission.
        eq(listingScan.userId, userId),
        // `= NULL` matches nothing in SQL, so "no project" needs IS NULL.
        projectId === null
          ? isNull(listingScan.projectId)
          : eq(listingScan.projectId, projectId)
      )
    )
    .orderBy(desc(listingScan.createdAt))
    .limit(1)
    .catch((error: unknown) => {
      console.error("Failed to get latest listing scan from database", error);
      throw error;
    });

  const row = rows.at(0);
  if (!row) {
    return null;
  }

  const parsed = ListingScanResultSchema.safeParse(row.result);
  if (!parsed.success) {
    console.error(
      `Stored listing scan ${row.id} no longer parses`,
      parsed.error
    );
    throw new UnreadableListingScanError(row.id);
  }

  return { createdAt: row.createdAt, id: row.id, result: parsed.data };
}
