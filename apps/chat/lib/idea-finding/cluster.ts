import { cosineSimilarity } from "@/lib/embeddings/text";

/**
 * How close a pain sentence's embedding must come to a theme's leader to join
 * it. The spec's starting value, like `./relevance.ts::isRelevant`'s.
 */
const THEME_MIN = 0.75;
const MAX_THEMES = 10;

/**
 * PURE. Greedy leader clustering: each item joins the first theme whose LEADER
 * (its first item) it is close enough to, and otherwise leads a new one. Likeness
 * is not passed on from member to member, so a theme cannot drift.
 *
 * Items are taken in the order of their keys (a signal's url), so the order the
 * caller got them in changes nothing. Returns the largest themes first, equal
 * ones in the order of their leaders' keys, and at most `MAX_THEMES`.
 */
export function clusterThemes<T extends { key: string; vector: number[] }>(
  items: readonly T[]
): T[][] {
  const themes: [T, ...T[]][] = [];
  const inKeyOrder = items.toSorted(
    (a, b) => Number(a.key > b.key) - Number(a.key < b.key)
  );
  for (const item of inKeyOrder) {
    const theme = themes.find(
      ([leader]) => cosineSimilarity(leader.vector, item.vector) >= THEME_MIN
    );
    if (theme) {
      theme.push(item);
    } else {
      themes.push([item]);
    }
  }
  // Stable, so equal themes stay in the order their leaders were taken.
  return themes.toSorted((a, b) => b.length - a.length).slice(0, MAX_THEMES);
}
