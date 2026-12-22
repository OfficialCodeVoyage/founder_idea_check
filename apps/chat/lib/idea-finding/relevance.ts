import { cosineSimilarity } from "@/lib/embeddings/text";

/**
 * How close a signal's embedding must come to at least one pain query's for the
 * signal to be read on. Measured on 2026-12-22 on 1,223 posts of five real runs:
 * of those from 0.35 to 0.4, 23% named a problem, from 0.3 to 0.35 only 7%, and
 * below that 1%. Embeddings decide this because shared words do not: of the first
 * 10 Hacker News comments for "hotel front desk software", 2 were on topic.
 */
const RELEVANCE_MIN = 0.35;

/**
 * PURE. How close a signal comes to the pain query it is closest to, or null when
 * that is not close enough to read it. A run reads the closest first.
 *
 * No queries, a zero vector or a vector of another length: null, since
 * `cosineSimilarity` answers 0 for what it cannot compare.
 */
export function relevanceOf(
  signal: number[],
  queries: readonly number[][]
): number | null {
  const best = Math.max(
    0,
    ...queries.map((query) => cosineSimilarity(signal, query))
  );
  return best >= RELEVANCE_MIN ? best : null;
}
