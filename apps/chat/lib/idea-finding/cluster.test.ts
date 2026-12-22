import { describe, expect, it } from "vitest";
import { clusterThemes } from "./cluster";

type Pain = { key: string; vector: number[] };

/** A unit vector at `degrees`: two of them are alike by the cosine between. */
function at(key: string, degrees: number): Pain {
  const radians = (degrees * Math.PI) / 180;
  return { key, vector: [Math.cos(radians), Math.sin(radians)] };
}

const keys = (themes: Pain[][]) => themes.map((t) => t.map((p) => p.key));

describe("clusterThemes", () => {
  it("joins a pain to a theme at the threshold and not below it", () => {
    const leader = { key: "a", vector: [1, 0, 0, 0, 0] };
    // Length 4, so the cosine with the leader is exactly 3/4.
    const atIt = { key: "b", vector: [3, 2, 1, 1, 1] };
    const below = { key: "c", vector: [3, 2, 1, 1, 1.01] };

    expect(keys(clusterThemes([leader, atIt, below]))).toEqual([
      ["a", "b"],
      ["c"],
    ]);
  });

  it("compares with a theme's leader, not with its other members", () => {
    // 40 degrees apart is alike enough; 80 is not.
    const themes = clusterThemes([at("a", 0), at("b", 40), at("c", 80)]);

    expect(keys(themes)).toEqual([["a", "b"], ["c"]]);
  });

  it("gives the same themes whatever order the pains come in", () => {
    const a = at("a", 0);
    const b = at("b", 40);
    const c = at("c", 80);

    for (const order of [
      [a, b, c],
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a],
    ]) {
      expect(keys(clusterThemes(order))).toEqual([["a", "b"], ["c"]]);
    }
  });

  it("returns the ten largest themes, the largest first", () => {
    // Eleven directions unlike each other. The last has the most pains.
    const axis = (index: number, key: string): Pain => ({
      key,
      vector: Array.from({ length: 11 }, (_, i) => (i === index ? 1 : 0)),
    });
    const pains = [
      ...Array.from({ length: 11 }, (_, i) => axis(i, `a${10 + i}`)),
      axis(10, "b1"),
      axis(10, "b2"),
      axis(3, "b3"),
    ];
    const themes = keys(clusterThemes(pains));

    expect(themes).toHaveLength(10);
    expect(themes.slice(0, 3)).toEqual([
      ["a20", "b1", "b2"],
      ["a13", "b3"],
      ["a10"],
    ]);
    // Of the equal ones, the last in key order is the one left out.
    expect(themes.flat()).not.toContain("a19");
  });
});
