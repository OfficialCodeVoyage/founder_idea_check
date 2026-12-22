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
/** Reddit's own limit on a name. */
const MAX_SUBREDDIT_CHARS = 21;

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
const SUBREDDIT_PREFIX = /^\s*\/?r\//i;

/**
 * PURE. Each entry on one line, none empty or over-long, each once whatever its
 * case, and only the first `max`.
 */
function readEntries(
  raw: readonly string[],
  { max, maxChars }: { max: number; maxChars: number }
): string[] {
  const kept = new Map<string, string>();
  for (const entry of raw) {
    const text = entry.replace(WHITESPACE_OR_CONTROL, " ").trim();
    const key = text.toLowerCase();
    if (text && text.length <= maxChars && !kept.has(key)) {
      kept.set(key, text);
    }
  }
  return [...kept.values()].slice(0, max);
}

/** PURE. Throws when the reply is not in the agreed shape. */
export function readPlan(raw: unknown): IdeaFindingPlan {
  const output = PlanOutputSchema.parse(raw);
  return {
    roles: readEntries(output.roles, {
      max: MAX_ROLES,
      maxChars: MAX_ROLE_CHARS,
    }),
    painQueries: readEntries(output.painQueries, {
      max: MAX_PAIN_QUERIES,
      maxChars: MAX_QUERY_CHARS,
    }),
    subreddits: readEntries(
      output.subreddits.map((name) => name.replace(SUBREDDIT_PREFIX, "")),
      { max: MAX_SUBREDDITS, maxChars: MAX_SUBREDDIT_CHARS }
    ),
  };
}
