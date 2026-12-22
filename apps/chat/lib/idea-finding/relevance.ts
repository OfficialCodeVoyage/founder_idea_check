import { cosineSimilarity } from "@/lib/embeddings/text";

/**
 * How close a signal's embedding must come to at least one pain query's for the
 * signal to be read on. THE SPEC'S STARTING VALUE, NOT A MEASURED ONE: the first
 * paid run (hotels) sets it. Embeddings decide this because shared words do not:
 * of the first 10 Hacker News comments for "hotel front desk software", 2 were
 * on topic.
 */
const RELEVANCE_MIN = 0.35;

/**
 * PURE. No queries, a zero vector or a vector of another length: not relevant,
 * since `cosineSimilarity` answers 0 for what it cannot compare.
 */
export function isRelevant(
  signal: number[],
  queries: readonly number[][]
): boolean {
  return queries.some(
    (query) => cosineSimilarity(signal, query) >= RELEVANCE_MIN
  );
}
