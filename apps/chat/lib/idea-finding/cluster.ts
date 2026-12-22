import { cosineSimilarity } from "@/lib/embeddings/text";

/**
 * How alike two themes' pain sentences must be, on average, to become one theme.
 * Measured on 2026-12-22 by replaying the same posts of three markets: at 0.45 and
 * at 0.4 they gave 13 problems in all, at 0.5 nine and at 0.55 eight. Below 0.45
 * one theme can take in half of what was said. A theme may hold more than one
 * problem: `./synthesise.ts` picks the posts that share one.
 */
const THEME_MIN = 0.45;
const MAX_THEMES = 10;

/** The two themes that are most alike on average, or null when none are enough. */
function closestThemes(
  themes: ReadonlyMap<number, readonly number[]>,
  likeness: readonly (readonly number[])[]
): [into: number, from: number] | null {
  let closest: [number, number] | null = null;
  let best = 0;
  const entries = [...themes];
  for (const [position, [into, members]] of entries.entries()) {
    for (const [from, others] of entries.slice(position + 1)) {
      const average = likeness[into][from] / (members.length * others.length);
      // The first of equal pairs, so the result does not depend on chance.
      if (average >= THEME_MIN && average > best) {
        best = average;
        closest = [into, from];
      }
    }
  }
  return closest;
}

/**
 * PURE. Average-linkage clustering: every item starts as its own theme, and the
 * two themes whose items are most alike ON AVERAGE become one, until no two are
 * alike enough. Comparing with one item of a theme instead gave a founder the same
 * problem three times, since what joined depended on which item came first.
 *
 * Items are taken in the order of their keys (a signal's url), so the order the
 * caller got them in changes nothing. Returns the largest themes first, equal
 * ones in the order of their first keys, and at most `MAX_THEMES`.
 */
export function clusterThemes<T extends { key: string; vector: number[] }>(
  items: readonly T[]
): T[][] {
  const inKeyOrder = items.toSorted(
    (a, b) => Number(a.key > b.key) - Number(a.key < b.key)
  );
  // Each theme under the index of its first item.
  const themes = new Map(inKeyOrder.map((_, index) => [index, [index]]));
  // Between two themes: the SUM over their pairs of items, so joining two adds up.
  const likeness = inKeyOrder.map((a) =>
    inKeyOrder.map((b) => cosineSimilarity(a.vector, b.vector))
  );
  for (
    let pair = closestThemes(themes, likeness);
    pair !== null;
    pair = closestThemes(themes, likeness)
  ) {
    const [into, from] = pair;
    themes.set(into, [
      ...(themes.get(into) ?? []),
      ...(themes.get(from) ?? []),
    ]);
    themes.delete(from);
    for (const other of themes.keys()) {
      likeness[into][other] += likeness[from][other];
      likeness[other][into] = likeness[into][other];
    }
  }
  // Stable, so equal themes stay in the order of their first items.
  return [...themes.values()]
    .toSorted((a, b) => b.length - a.length)
    .slice(0, MAX_THEMES)
    .map((members) =>
      members.toSorted((a, b) => a - b).map((index) => inKeyOrder[index])
    );
}
