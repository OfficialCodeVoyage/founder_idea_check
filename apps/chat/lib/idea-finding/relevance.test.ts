import { describe, expect, it } from "vitest";
import { relevanceOf } from "./relevance";

/** The query. */
const QUERY = [1, 0, 0, 0, 0];

describe("relevanceOf", () => {
  it("keeps a signal at the threshold and drops one below it", () => {
    // Length 20, so the cosine with the query is exactly 7/20.
    expect(relevanceOf([7, 18, 5, 1, 1], [QUERY])).toBe(0.35);
    expect(relevanceOf([7, 18, 5, 1, 1.01], [QUERY])).toBeNull();
  });

  it("goes by the closest query", () => {
    const other = [0, 1, 0, 0, 0];
    // Length 5: 3/5 from the one and 4/5 from the other.
    expect(relevanceOf([3, 4, 0, 0, 0], [QUERY, other])).toBe(0.8);
    expect(relevanceOf([3, 4, 0, 0, 0], [other, QUERY])).toBe(0.8);
    expect(relevanceOf(QUERY, [other, QUERY])).toBe(1);
    expect(relevanceOf(QUERY, [other])).toBeNull();
    expect(relevanceOf(QUERY, [])).toBeNull();
  });

  it("drops what cannot be compared", () => {
    expect(relevanceOf([0, 0, 0, 0, 0], [QUERY])).toBeNull();
    expect(relevanceOf([1, 0], [QUERY])).toBeNull();
  });
});
