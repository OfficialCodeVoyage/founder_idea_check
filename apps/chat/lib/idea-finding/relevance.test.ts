import { describe, expect, it } from "vitest";
import { isRelevant } from "./relevance";

/** The query. */
const QUERY = [1, 0, 0, 0, 0];

describe("isRelevant", () => {
  it("keeps a signal at the threshold and drops one below it", () => {
    // Length 20, so the cosine with the query is exactly 7/20.
    expect(isRelevant([7, 18, 5, 1, 1], [QUERY])).toBe(true);
    expect(isRelevant([7, 18, 5, 1, 1.01], [QUERY])).toBe(false);
  });

  it("goes by the closest query", () => {
    const other = [0, 1, 0, 0, 0];
    expect(isRelevant(QUERY, [other, QUERY])).toBe(true);
    expect(isRelevant(QUERY, [other])).toBe(false);
    expect(isRelevant(QUERY, [])).toBe(false);
  });

  it("drops what cannot be compared", () => {
    expect(isRelevant([0, 0, 0, 0, 0], [QUERY])).toBe(false);
    expect(isRelevant([1, 0], [QUERY])).toBe(false);
  });
});
