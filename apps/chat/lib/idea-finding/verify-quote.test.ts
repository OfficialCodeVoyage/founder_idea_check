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

/** What is shown for `quote`, cited from a comment that says `snippet`. */
function quoted(snippet: string, quote: string): string | null {
  const comment: RunSignal = {
    ...nightAudit,
    kind: "comment",
    signal: { ...nightAudit.signal, snippet },
  };
  return verifyQuote({ quote, ref: 1 }, new Map([[1, comment]]))?.text ?? null;
}

describe("verifyQuote", () => {
  it("drops a paraphrase", () => {
    expect(
      verifyQuote(
        { quote: "I spend three hours each night matching charges", ref: 1 },
        thisRun
      )
    ).toBeNull();
    // The words as written, with the line break the model did not copy. What
    // comes back is the sentence they stand in.
    expect(
      verifyQuote(
        { quote: "I spend three hours reconciling the room charges", ref: 1 },
        thisRun
      )
    ).toEqual({
      community: "hotels",
      publishedAt: "2026-05-01",
      sourceId: "arctic-shift",
      text: "Every night I spend three hours\nreconciling the room charges by hand.",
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
    // The kind decides: a story with text of its own has its author's title.
    expect(
      verifyQuote(cited, new Map([[1, { ...comment, kind: "post" }]]))
    ).not.toBeNull();
  });

  it.each([
    [
      "a negation",
      "We open at six. We do not need a better audit tool here. Honestly.",
      "need a better audit tool",
      "We do not need a better audit tool here.",
    ],
    [
      "a negation on the line above",
      "We really do not\nneed another audit tool.",
      "need another audit tool",
      "We really do not\nneed another audit tool.",
    ],
    [
      "a negation before an abbreviation",
      "We would never pay for the U.S. Army version of this tool.",
      "Army version of this tool",
      "We would never pay for the U.S. Army version of this tool.",
    ],
    [
      "an abbreviation in lower case",
      "we never agree with mr. smith about the night audit.",
      "smith about the night audit",
      "we never agree with mr. smith about the night audit.",
    ],
    [
      "a range",
      "The audit takes 3–5 hours of the night shift.",
      "5 hours of the night shift",
      "The audit takes 3–5 hours of the night shift.",
    ],
    [
      "a time",
      "Nobody leaves before 11:30 when the audit is due.",
      "30 when the audit is due",
      "Nobody leaves before 11:30 when the audit is due.",
    ],
    [
      "a percentage",
      "Every month we lose roughly 10% of it.",
      "Every month we lose roughly 10",
      "Every month we lose roughly 10% of it.",
    ],
  ])("shows the whole sentence around %s", (_, snippet, quote, shown) => {
    expect(quoted(snippet, quote)).toBe(shown);
  });

  it("ends a sentence at a full stop before a lower-case letter", () => {
    // Typed with no capitals, as many posts are.
    const post = `we do not need a better audit tool. it works. night audit takes me three hours. ${"i do it alone and nobody helps. ".repeat(10)}`;

    expect(quoted(post, "need a better audit tool")).toBe(
      "we do not need a better audit tool."
    );
    expect(quoted(post, "night audit takes me three hours")).toBe(
      "night audit takes me three hours."
    );
  });

  it("drops what cuts a word, or stands in too long a sentence", () => {
    expect(
      quoted(
        "We are unhappy with the night audit.",
        "happy with the night audit"
      )
    ).toBeNull();
    const long = `We reconcile the room charges ${"and again ".repeat(30)}daily.`;
    expect(quoted(long, "We reconcile the room charges")).toBeNull();
  });

  it("finds words and sentences in Japanese, Chinese and Thai", () => {
    const japanese =
      "毎晩フロントの担当者が三時間かけて客室料金を手作業で照合しています。";
    expect(
      quoted(
        `夜勤の監査は本当に大変です。${japanese}`,
        "フロントの担当者が三時間かけて客室料金を手作業で照合"
      )
    ).toBe(japanese);
    // From the middle of "フロント".
    expect(
      quoted(japanese, "ロントの担当者が三時間かけて客室料金を手作業で照合")
    ).toBeNull();

    const chinese =
      "每天晚上前台员工都要花整整三个小时手工核对所有房间的账单。";
    expect(
      quoted(
        `我们的夜班审计非常麻烦。${chinese}`,
        "前台员工都要花整整三个小时手工核对所有房间的账单"
      )
    ).toBe(chinese);

    // The negation is on the second line, and no case says it goes on.
    const wrapped =
      "私たちのホテルの夜勤の監査にこのようなツールは\n必要ではありません。";
    expect(
      quoted(wrapped, "私たちのホテルの夜勤の監査にこのようなツール")
    ).toBe(wrapped);

    const thai = "เราใช้เวลาสามชั่วโมงทุกคืนในการตรวจสอบบัญชีห้องพักด้วยมือ";
    expect(quoted(thai, "สามชั่วโมงทุกคืนในการตรวจสอบบัญชี")).toBe(thai);
  });

  it("loses only the unfinished last sentence of a cut snippet", () => {
    const first = "The night audit takes three hours.";
    const english = `${first} ${"It is slow. ".repeat(36)}The rooms are not notable`;
    // No spaces anywhere, as Japanese and Chinese are written.
    const kept = "毎晩フロントの担当者が三時間かけて客室料金を照合しています。";
    const japanese = kept.repeat(20);

    expect(quoted(english.slice(0, 500), first)).toBe(first);
    expect(quoted(english.slice(0, 500), "The rooms are not nota")).toBeNull();
    expect(quoted(japanese.slice(0, 500), kept)).toBe(kept);
    expect(
      quoted(
        japanese.slice(0, 500),
        "毎晩フロントの担当者が三時間かけて客室料金"
      )
    ).toBe(kept);
    // Only the cut half of a sentence holds these words.
    const half = `${"これは短い文です。".repeat(53)}フロントの担当者が三時間かけて客室料金を照合しています。`;
    expect(
      quoted(half.slice(0, 500), "フロントの担当者が三時間かけて客室料金を照合")
    ).toBeNull();
  });

  it("quotes nothing from a post without text of its own", () => {
    const headline = "Night audits are breaking hotel front desks";
    const link = (snippet: string) =>
      verifyQuote(
        { quote: headline, ref: 1 },
        new Map([
          [
            1,
            {
              ...nightAudit,
              signal: { ...nightAudit.signal, snippet, title: headline },
            },
          ],
        ])
      );

    // The sidecar repeats the title as the text of such a post.
    expect(link(headline)).toBeNull();
    expect(link("")).toBeNull();
    expect(link("https://news.example.com/night-audits")).toBeNull();
    expect(link("This is exactly my week.")?.text).toBe(headline);
  });
});
