import { describe, expect, it } from "vitest";
import {
  type ProposedCandidate,
  rankCandidates,
  scoreBand,
  scoreCandidate,
  uniqueSignals,
} from "./score";
import type { VerifiedQuote } from "./types";

/** Each `id` is another post in another thread, unless a test says otherwise. */
function quote(
  id: number,
  overrides: Partial<VerifiedQuote> = {}
): VerifiedQuote {
  return {
    community: "hotels",
    levels: {},
    publishedAt: "2026-05-01",
    sourceId: "arctic-shift",
    speaker: "works-in-market",
    text: `The night audit takes far too long, case ${id}`,
    threadId: `t3_${id}`,
    url: `https://www.reddit.com/r/hotels/comments/${id}/`,
    ...overrides,
  };
}

function proposed(name: string, quotes: VerifiedQuote[]): ProposedCandidate {
  return { problemStatement: name, quotes, targetUser: "Night auditors" };
}

describe("scoreCandidate", () => {
  it("multiplies the floored median of what the quotes show", () => {
    const candidate = scoreCandidate(
      proposed("audit", [
        quote(1, { levels: { frequency: 5, intensity: 5, workarounds: 4 } }),
        quote(2, { levels: { frequency: 4, intensity: 5, workarounds: 4 } }),
        quote(3, { levels: { frequency: 3, intensity: 2 } }),
        quote(4, { levels: { frequency: 2 } }),
      ])
    );

    // An even count: the median of 2, 3, 4, 5 is 3.5. Nobody showed `wtp`.
    expect(candidate).toMatchObject({
      frequency: 3,
      intensity: 5,
      workarounds: 4,
      wtp: 1,
      rubricScore: 60,
    });
  });

  it("uses the rubric's bands", () => {
    expect([99, 100, 249, 250].map(scoreBand)).toEqual([
      "weak",
      "promising",
      "promising",
      "strong",
    ]);
  });

  it("counts a dimension, and shows a candidate, only with two threads", () => {
    const sameThread = { levels: { frequency: 5 }, threadId: "t3_long" };
    const oneThread = [quote(1, sameThread), quote(2, sameThread)];
    expect(scoreCandidate(proposed("a", oneThread)).frequency).toBe(1);
    expect(
      scoreCandidate(
        proposed("a", [...oneThread, quote(3, { levels: { frequency: 5 } })])
      ).frequency
    ).toBe(5);

    const ranked = rankCandidates([
      proposed("shown", [quote(1), quote(2), quote(3, { speaker: "vendor" })]),
      proposed("one thread", [
        quote(1, sameThread),
        quote(2, sameThread),
        quote(3, sameThread),
      ]),
      // The third says the same words as the second, from another account.
      proposed("two quotes", [
        quote(1),
        quote(2),
        quote(3, { text: quote(2).text }),
      ]),
      proposed("guests", [
        quote(1),
        quote(2, { speaker: "customer" }),
        quote(3, { speaker: "unclear" }),
      ]),
    ]);

    expect(ranked.candidates.map((c) => c.problemStatement)).toEqual(["shown"]);
    expect(ranked.thinReason).toBe(
      "Problems that passed the checks: 1 of 4 proposed. Dropped: 1 with fewer than 3 verified quotes from different posts or comments; 1 with quotes from one thread only; 1 with fewer than 2 quotes from people who work in the market."
    );
  });

  it("keeps the copy of a repeated quote that says the most", () => {
    const repeated = { text: "The night audit is eating every shift" };
    const vendorCopy = quote(4, {
      ...repeated,
      publishedAt: "2026-06-01",
      speaker: "vendor",
    });

    // The vendor's copy is the newest, and keeping it would leave one quote
    // from the market.
    const ranked = rankCandidates([
      proposed("audit", [
        quote(1),
        quote(2, repeated),
        quote(3, { speaker: "customer" }),
        vendorCopy,
      ]),
    ]);
    expect(ranked.candidates[0]?.quotes.map((q) => q.threadId)).toEqual([
      "t3_1",
      "t3_2",
      "t3_3",
    ]);

    // Both from the market: the one that shows more, though it is older.
    const older = quote(5, { ...repeated, levels: { frequency: 5 } });
    const newer = quote(6, { ...repeated, publishedAt: "2026-06-01" });
    expect(scoreCandidate(proposed("a", [newer, older])).quotes).toEqual([
      older,
    ]);
  });

  it("counts one complaint once, in however many communities it was posted", () => {
    const signal = (url: string, snippet: string, title = "Night audit") => ({
      kind: "post" as const,
      signal: { snippet, title, url },
    });
    const complaint = signal("https://x.test/1", "Our audit takes all night.");
    const crosspost = signal("https://x.test/2", "our audit takes all night");
    const another = signal("https://x.test/3", "Check-in queues never end.");
    const sameUrl = signal("https://x.test/3", "Another text altogether.");
    // With no text, the title is all there is to tell two apart.
    const bare = signal("https://x.test/4", "", "Rates are wrong again");
    const bareAgain = signal("https://x.test/5", "", "Rates are wrong again");
    const otherBare = signal("https://x.test/6", "", "Nobody answers phones");

    expect(
      uniqueSignals([
        complaint,
        crosspost,
        another,
        sameUrl,
        bare,
        bareAgain,
        otherBare,
      ])
    ).toEqual([complaint, another, bare, otherBare]);

    // Posts whose text says nothing are told apart by their titles.
    const titled = [
      signal("https://x.test/7", "Title says it all.", "Audits take all night"),
      signal("https://x.test/8", "title says it all", "Rates never match"),
      signal("https://x.test/9", ".", "Phones never stop"),
      signal("https://x.test/10", "...", "Keys go missing"),
    ];
    expect(uniqueSignals(titled)).toEqual(titled);

    // A comment's title says where it was said, and two wordless ones are two.
    const comment = (url: string, snippet: string, title: string) => ({
      ...signal(url, snippet, title),
      kind: "comment" as const,
    });
    const said = comment("https://x.test/11", "Same here, all night.", "One");
    const saidAgain = comment(
      "https://x.test/12",
      "same here all night",
      "Two"
    );
    const wordless = comment("https://x.test/13", "...", "One");
    const alsoWordless = comment("https://x.test/14", "?", "One");

    expect(uniqueSignals([said, saidAgain, wordless, alsoWordless])).toEqual([
      said,
      wordless,
      alsoWordless,
    ]);
  });

  it("orders by score, threads, communities and the newest quote, and keeps ten", () => {
    const strong = { levels: { frequency: 5 } };
    const candidates = [
      proposed("older", [quote(1), quote(2), quote(3)]),
      proposed("newer", [
        quote(1),
        quote(2),
        // The newest, whoever wrote it.
        quote(3, { publishedAt: "2026-06-01", speaker: "customer" }),
      ]),
      proposed("two communities", [
        quote(1),
        quote(2),
        quote(3, { community: "askhotels" }),
      ]),
      proposed("more threads", [quote(1), quote(2), quote(3), quote(4)]),
      proposed("higher score", [
        quote(1, strong),
        quote(2, strong),
        quote(3, strong),
      ]),
    ];

    expect(
      rankCandidates(candidates).candidates.map((c) => [
        c.rank,
        c.problemStatement,
      ])
    ).toEqual([
      [1, "higher score"],
      [2, "more threads"],
      [3, "two communities"],
      [4, "newer"],
      [5, "older"],
    ]);

    const many = Array.from({ length: 11 }, (_, i) =>
      proposed(`problem ${i}`, [quote(1), quote(2), quote(3)])
    );
    const kept = rankCandidates(many);
    expect(kept.candidates).toHaveLength(10);
    expect(kept.thinReason).toBeNull();
  });
});
