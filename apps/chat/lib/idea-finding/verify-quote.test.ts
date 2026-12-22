import { describe, expect, it } from "vitest";
import { type RunSignal, verifyQuote } from "./verify-quote";

/** Invented posts: nothing here was written by a real person. */
const nightAudit: RunSignal = {
  community: "hotels",
  kind: "post",
  signal: {
    publishedAt: "2026-05-01",
    snippet:
      "Every night I spend three hours\nreconciling the room charges by hand.",
    sourceId: "arctic-shift",
    threadId: "t3_aaa",
    title: "Night audit is eating my whole shift",
    url: "https://www.reddit.com/r/hotels/comments/aaa/night_audit/",
  },
};

const thisRun = new Map([[1, nightAudit]]);

describe("verifyQuote", () => {
  it("drops a paraphrase", () => {
    expect(
      verifyQuote(
        { quote: "I spend three hours each night matching charges", ref: 1 },
        thisRun
      )
    ).toBeNull();
    // The words as written, with the line break the model did not copy.
    expect(
      verifyQuote(
        { quote: "I spend three hours reconciling the room charges", ref: 1 },
        thisRun
      )
    ).toEqual({
      community: "hotels",
      publishedAt: "2026-05-01",
      sourceId: "arctic-shift",
      text: "I spend three hours\nreconciling the room charges",
      threadId: "t3_aaa",
      url: "https://www.reddit.com/r/hotels/comments/aaa/night_audit/",
    });
  });

  it("drops a quote from another run's signal", () => {
    const otherRun: RunSignal = {
      community: null,
      kind: "comment",
      signal: {
        publishedAt: null,
        snippet: "We still copy every booking into a spreadsheet by hand.",
        sourceId: "hackernews",
        threadId: "4000",
        title: "Running a small hotel",
        url: "https://news.ycombinator.com/item?id=4001",
      },
    };
    const quote = "copy every booking into a spreadsheet";

    expect(verifyQuote({ quote, ref: 1 }, thisRun)).toBeNull();
    expect(verifyQuote({ quote, ref: 2 }, thisRun)).toBeNull();
    expect(
      verifyQuote({ quote, ref: 1 }, new Map([[1, otherRun]]))
    ).not.toBeNull();
  });

  it("drops a quote found only in a comment's title", () => {
    const comment: RunSignal = {
      community: null,
      kind: "comment",
      signal: {
        publishedAt: "2026-05-02",
        snippet: "This matches what my cousin told me last year.",
        sourceId: "hackernews",
        threadId: "5000",
        title: "Front desks are drowning in paperwork",
        url: "https://news.ycombinator.com/item?id=5001",
      },
    };
    const cited = { quote: "Front desks are drowning in paperwork", ref: 1 };

    expect(verifyQuote(cited, new Map([[1, comment]]))).toBeNull();
    // The kind decides: a story's title is its author's.
    expect(
      verifyQuote(cited, new Map([[1, { ...comment, kind: "post" }]]))
    ).not.toBeNull();
  });
});
