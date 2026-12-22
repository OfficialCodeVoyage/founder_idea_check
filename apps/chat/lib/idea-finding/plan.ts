import { z } from "zod";
import type { IdeaFindingPlan } from "./types";

/**
 * WHAT A MODEL MAY ANSWER FOR A MARKET, and what code keeps of it: who works
 * there, what they would complain about, and where they talk. Pure: no prompt
 * and no call.
 */

const MAX_ROLES = 6;
const MAX_ROLE_CHARS = 60;
const MAX_PAIN_QUERIES = 8;
const MAX_QUERY_CHARS = 100;
/** Also the most names `POST /v1/communities` takes in one call. */
const MAX_SUBREDDITS = 10;

/**
 * What the model is asked for. No length limits here: a reply that breaks one
 * fails WHOLE, and a ninth query is not a reason to lose the first eight.
 * `readPlan` applies them.
 */
export const PlanOutputSchema = z.object({
  roles: z.array(z.string()),
  painQueries: z.array(z.string()),
  subreddits: z.array(z.string()),
});

const WHITESPACE_OR_CONTROL = /[\s\p{Cc}]+/gu;
/** A community as a model may write it: "r/hotels/", or a whole link to it. */
const COMMUNITY_LINK =
  /^(?:(?:https?:\/\/)?(?:[\w-]+\.)*reddit\.com)?\/?r\/([^/?#]*)(?:[/?#].*)?$/i;
/**
 * The names the sidecar reads
 * (`apps/research/app/sources/arctic_shift.py::_is_community_name`). A `u_…`
 * name is a user's profile.
 */
const COMMUNITY_NAME = /^(?!u_)[A-Za-z0-9][A-Za-z0-9_]{1,20}$/i;

/**
 * PURE. Each entry on one line, only those that fit, each once whatever its
 * case, and only the first `max` of them.
 */
function readEntries(
  raw: readonly string[],
  { max, fits }: { max: number; fits: (text: string) => boolean }
): string[] {
  const kept = new Map<string, string>();
  for (const entry of raw) {
    const text = entry.replace(WHITESPACE_OR_CONTROL, " ").trim();
    const key = text.toLowerCase();
    if (text && fits(text) && !kept.has(key)) {
      kept.set(key, text);
    }
  }
  return [...kept.values()].slice(0, max);
}

/** PURE. The name in an entry, which may still be no community's. */
function communityName(entry: string): string {
  const text = entry.trim();
  return COMMUNITY_LINK.exec(text)?.[1] ?? text;
}

/** PURE. Throws when the reply is not in the agreed shape. */
export function readPlan(raw: unknown): IdeaFindingPlan {
  const output = PlanOutputSchema.parse(raw);
  return {
    roles: readEntries(output.roles, {
      max: MAX_ROLES,
      fits: (role) => role.length <= MAX_ROLE_CHARS,
    }),
    painQueries: readEntries(output.painQueries, {
      max: MAX_PAIN_QUERIES,
      fits: (query) => query.length <= MAX_QUERY_CHARS,
    }),
    subreddits: readEntries(output.subreddits.map(communityName), {
      max: MAX_SUBREDDITS,
      fits: (name) => COMMUNITY_NAME.test(name),
    }),
  };
}
