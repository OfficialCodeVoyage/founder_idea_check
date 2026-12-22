import { describe, expect, it } from "vitest";
import { EXAMPLE_IDEAS } from "@/lib/example-ideas";
import { PICK_SENTENCE, PICK_TEXT } from "@/lib/idea-finding/pick-text";
import { PHASE_ONE } from "./definitions";
import {
  buildExtractionPrompt,
  extractFacts,
  type FactExtractor,
  MIN_FACT_CONFIDENCE,
  reconcileFacts,
  sanitizeFacts,
} from "./extract";
import { DOCUMENT_MARKER_NOTE } from "./gate";
import type { ExtractedFact, KnownFact } from "./types";

const ALLOWED = PHASE_ONE.factKeys;

function fact(
  key: string,
  value: string,
  confidence = 80,
  evidence = "they said so"
): ExtractedFact {
  return { key, value, confidence, evidence };
}

describe("sanitizeFacts — the vocabulary and evidence filter", () => {
  it("drops a key outside the phase vocabulary", () => {
    const kept = sanitizeFacts(
      [fact("target_user", "dog walkers"), fact("pricing_model", "$9/mo")],
      ALLOWED
    );

    expect(kept.map((f) => f.key)).toEqual(["target_user"]);
  });

  it("drops a fact with no evidence quote", () => {
    const kept = sanitizeFacts(
      [fact("target_user", "dog walkers", 90, "   ")],
      ALLOWED
    );

    expect(kept).toEqual([]);
  });

  it("drops a fact below the confidence floor", () => {
    const kept = sanitizeFacts(
      [fact("target_user", "dog walkers", MIN_FACT_CONFIDENCE - 1)],
      ALLOWED
    );

    expect(kept).toEqual([]);
  });

  it("keeps a fact exactly at the confidence floor", () => {
    const kept = sanitizeFacts(
      [fact("target_user", "dog walkers", MIN_FACT_CONFIDENCE)],
      ALLOWED
    );

    expect(kept).toHaveLength(1);
  });

  it("dedupes a repeated key, keeping the higher confidence", () => {
    const kept = sanitizeFacts(
      [
        fact("target_user", "dog walkers", 55),
        fact("target_user", "independent dog walkers in Berlin", 90),
      ],
      ALLOWED
    );

    expect(kept).toHaveLength(1);
    expect(kept[0].value).toBe("independent dog walkers in Berlin");
    expect(kept[0].confidence).toBe(90);
  });

  it("normalizes key casing and whitespace before matching the vocabulary", () => {
    const kept = sanitizeFacts([fact("  Target_User  ", "walkers")], ALLOWED);

    expect(kept.map((f) => f.key)).toEqual(["target_user"]);
  });

  it("drops a fact whose value is only whitespace", () => {
    expect(sanitizeFacts([fact("target_user", "   ")], ALLOWED)).toEqual([]);
  });
});

describe("reconcileFacts — insert vs update vs skip", () => {
  const existing: KnownFact[] = [
    { key: "target_user", value: "dog walkers", confidence: 70 },
  ];

  it("treats an unseen key as an insert", () => {
    const result = reconcileFacts(existing, [
      fact("problem_statement", "they lose keys"),
    ]);

    expect(result.inserts.map((f) => f.key)).toEqual(["problem_statement"]);
    expect(result.updates).toEqual([]);
  });

  it("skips an identical value at identical confidence as unchanged", () => {
    const result = reconcileFacts(existing, [
      fact("target_user", "dog walkers", 70),
    ]);

    expect(result.skipped).toEqual([{ key: "target_user", why: "unchanged" }]);
    expect(result.updates).toEqual([]);
    expect(result.inserts).toEqual([]);
  });

  it("skips a contradiction that is less well evidenced", () => {
    const result = reconcileFacts(existing, [
      fact("target_user", "everyone with a dog", 40),
    ]);

    expect(result.skipped).toEqual([
      { key: "target_user", why: "lower-confidence" },
    ]);
    expect(result.updates).toEqual([]);
  });

  it("updates when the new value is at least as well evidenced", () => {
    const result = reconcileFacts(existing, [
      fact("target_user", "independent dog walkers in Berlin", 70),
    ]);

    expect(result.updates.map((f) => f.value)).toEqual([
      "independent dog walkers in Berlin",
    ]);
    expect(result.skipped).toEqual([]);
  });
});

describe("buildExtractionPrompt", () => {
  const input = {
    phase: PHASE_ONE,
    personaPrompt: "PERSONA",
    turn: [{ role: "user" as const, text: "dog walkers lose keys constantly" }],
    knownFacts: [] as KnownFact[],
    guarded: false,
  };

  it("names the permitted vocabulary so out-of-vocabulary keys are discouraged", () => {
    const { system } = buildExtractionPrompt(input);
    for (const key of PHASE_ONE.factKeys) {
      expect(system).toContain(key);
    }
  });

  it("renders an empty fact store explicitly rather than as a blank", () => {
    const { prompt } = buildExtractionPrompt(input);
    expect(prompt).toContain("(none established yet)");
    expect(prompt).toContain("dog walkers lose keys constantly");
  });

  it("tells the extractor a document marker is not founder evidence", () => {
    const { system } = buildExtractionPrompt(input);
    expect(system).toContain(DOCUMENT_MARKER_NOTE);
  });
});

describe("extractFacts — never breaks the stream", () => {
  const input = {
    phase: PHASE_ONE,
    personaPrompt: "PERSONA",
    turn: [{ role: "user" as const, text: "hi" }],
    knownFacts: [] as KnownFact[],
    guarded: false,
  };

  it("returns sanitized facts from a fake extractor", async () => {
    const extract: FactExtractor = () =>
      Promise.resolve({
        facts: [
          fact("target_user", "independent dog walkers"),
          fact("pricing_model", "$9/mo"),
        ],
      });

    const facts = await extractFacts({ extract }, input);
    expect(facts.map((f) => f.key)).toEqual(["target_user"]);
  });

  it("returns [] when the extractor throws", async () => {
    const extract: FactExtractor = () =>
      Promise.reject(new Error("no api key"));
    await expect(extractFacts({ extract }, input)).resolves.toEqual([]);
  });

  it("returns [] when the extractor returns an unrecognized shape", async () => {
    const extract: FactExtractor = () => Promise.resolve({ nope: true });
    await expect(extractFacts({ extract }, input)).resolves.toEqual([]);
  });
});

describe("reconcileFacts — a founder's correction is never overwritten", () => {
  it("SKIPS a key the founder corrected, even at higher confidence", () => {
    // The case that would otherwise win. A founder fixes a fact, the next
    // turn's extractor is more confident about the old wording, and the fix
    // silently disappears — which would make the correction feature a lie.
    const result = reconcileFacts(
      [
        {
          key: "buyer_role",
          value: "office manager",
          confidence: 40,
          origin: "founder",
        },
      ],
      [
        {
          key: "buyer_role",
          value: "restaurant owner",
          confidence: 95,
          evidence: "they said so",
        },
      ]
    );
    expect(result.updates).toEqual([]);
    expect(result.skipped).toEqual([
      { key: "buyer_role", why: "founder-asserted" },
    ]);
  });

  it("still overwrites an EXTRACTED fact at equal or higher confidence", () => {
    // The protection must be narrow. An ordinary extracted fact keeps the old
    // policy exactly.
    const result = reconcileFacts(
      [{ key: "buyer_role", value: "owner", confidence: 40 }],
      [
        {
          key: "buyer_role",
          value: "office manager",
          confidence: 60,
          evidence: "q",
        },
      ]
    );
    expect(result.updates).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });

  it("treats an absent origin as extracted, not as founder-asserted", () => {
    // Hand-written literals and pre-column rows omit it. Reading the omission
    // as "founder" would freeze the whole ledger against every future
    // extraction.
    const result = reconcileFacts(
      [{ key: "k", value: "old", confidence: 10 }],
      [{ key: "k", value: "new", confidence: 90, evidence: "q" }]
    );
    expect(result.updates).toHaveLength(1);
  });
});

describe("reconcileFacts — only the founder's words replace a suggestion", () => {
  const SUGGESTION = "The problem is that night audits take most people hours";
  const suggested: KnownFact[] = [
    {
      key: "problem_statement",
      value: SUGGESTION,
      confidence: 40,
      origin: "idea-finding",
    },
  ];
  const ASSISTANT = "So front desk staff reconcile every folio by hand?";
  const turnOf = (text: string) => [
    { role: "user" as const, text },
    { role: "assistant" as const, text: ASSISTANT },
  ];

  it.each([
    {
      // Same value and same confidence: the "unchanged" test would skip it, and
      // the phase would stay closed on a fact the founder has now stated.
      what: "the suggestion's own wording",
      founder: SUGGESTION,
      evidence: SUGGESTION,
      value: SUGGESTION,
      stored: SUGGESTION,
    },
    {
      what: "a statement the extractor made longer",
      founder: "yes, night audit is slow",
      evidence: "yes, night audit is slow",
      value: "Night audit takes two to three hours of manual matching",
      stored: "yes, night audit is slow",
    },
    {
      what: "a quote with a capital letter and a full stop",
      founder: "well, night audit takes hours at “our” hotel",
      evidence: 'Night audit takes hours  at "our" hotel.',
      value: "Night audit takes hours",
      stored: 'night audit takes hours at "our" hotel',
    },
    {
      what: "a shortened quote with the speaker in front",
      founder: "Night audit, which I did for years, takes me three hours.",
      evidence: 'USER: "Night audit … takes me three hours"',
      value: "Night audit takes three hours",
      stored: "Night audit ... takes me three hours",
    },
    {
      what: "a two-letter answer",
      founder: "It's HR",
      evidence: "It's HR",
      value: "HR managers",
      stored: "It's HR",
    },
    {
      what: "a singular for the extractor's plural",
      founder: "The night manager",
      evidence: "The night manager",
      value: "Hotel managers",
      stored: "The night manager",
    },
    {
      what: "a quote that ends in a bracket",
      founder: "Night audit takes hours (all manual).",
      evidence: "Night audit takes hours (all manual).",
      value: "Night audit takes hours of manual work",
      stored: "Night audit takes hours (all manual)",
    },
    {
      what: "a number with its sign",
      founder: "The night audit budget moved: -20% this year",
      evidence: "-20% this year",
      value: "The budget fell 20% this year",
      stored: "-20% this year",
    },
    {
      what: "a statement with a question after it",
      founder: "Night audit takes me three hours, is that normal?",
      evidence: "Night audit takes me three hours",
      value: "Night audit takes three hours",
      stored: "Night audit takes me three hours",
    },
  ])("takes $what, in the founder's words", (c) => {
    const said = fact("problem_statement", c.value, 40, c.evidence);
    const result = reconcileFacts(suggested, [said], {
      guarded: true,
      turn: turnOf(c.founder),
    });

    expect(result.updates).toEqual([{ ...said, value: c.stored }]);
    expect(result.skipped).toEqual([]);
  });

  it.each([
    { what: "a bare yes", founder: "Yes.", evidence: "Yes." },
    {
      what: "agreement that names the problem",
      founder: "Yes, that is exactly the problem",
      evidence: "Yes, that is exactly the problem",
    },
    {
      what: "agreement about how many",
      founder: "Yes, most of them do",
      evidence: "most of them do",
    },
    {
      what: "the assistant's words",
      founder: "Tell me more",
      evidence: "front desk staff reconcile every folio by hand",
      value: "Front desk staff reconcile every folio by hand",
    },
    {
      what: "a quote found only inside another word",
      founder: "It takes three nights",
      evidence: "HR",
      value: "HR",
    },
    { what: "no quote at all", founder: SUGGESTION, evidence: " " },
    {
      what: "a question",
      founder: "Our lobby is small. Does it hit other hotels?",
      evidence: "Does it hit other hotels?",
      value: "Other hotels are hit",
    },
    {
      what: "a piece of a question",
      founder: "Is it true that night audits take hours, or is that a myth?",
      evidence: "night audits take hours",
    },
  ])("does not take $what for a statement", (c) => {
    const result = reconcileFacts(
      suggested,
      [fact("problem_statement", c.value ?? SUGGESTION, 95, c.evidence)],
      { guarded: true, turn: turnOf(c.founder) }
    );

    expect(result.updates).toEqual([]);
    expect(result.skipped).toEqual([
      { key: "problem_statement", why: "not-stated-by-founder" },
    ]);
  });

  it("does not take the text the app put in the idea box for the founder's", () => {
    // "Pick this problem" writes the first message and the founder only sends it.
    const store = (value: string, evidence: string, founder: string) =>
      reconcileFacts(
        suggested,
        [fact("problem_statement", value, 95, evidence)],
        { guarded: true, turn: turnOf(founder) }
      ).updates.map((update) => update.value);
    const POSTS = "Social media managers lose hours scheduling posts";
    const INTERVIEWS = "Recruiters lose hours on interviews";
    const PICKED = "I picked a problem from public posts";

    for (const [value, evidence, founder] of [
      [POSTS, PICKED, PICK_TEXT],
      [INTERVIEWS, "help me plan interviews", PICK_TEXT],
      ["Writers look for words", "I say both in my own words", PICK_TEXT],
      [POSTS, PICKED, PICK_TEXT.replaceAll("\n", " ").toUpperCase()],
      // A quote may not reach across a sentence of ours.
      [POSTS, `${PICKED} … I run a shop`, `${PICK_TEXT} I run a shop.`],
      [
        "Shops lose hours on posts",
        "I run a shop … It takes hours",
        `I run a shop. ${PICK_TEXT} It takes hours.`,
      ],
      // Changed by the founder, and still mostly ours.
      [
        POSTS,
        "I picked a problem from public Reddit posts",
        PICK_TEXT.replace("public posts", "public Reddit posts"),
      ],
      [
        INTERVIEWS,
        "help me plan some interviews",
        PICK_TEXT.replace("plan interviews", "plan some interviews"),
      ],
    ]) {
      expect(store(value, evidence, founder)).toEqual([]);
    }

    // A question that runs on into a sentence of ours, which takes its "?" along.
    const MATCH = "night auditors match card totals by hand";
    const HELP = "help me plan interviews with people who might have it?";
    for (const founder of [
      `${PICK_SENTENCE} Do ${MATCH}, and can you then ${HELP}`,
      `Do ${MATCH}\nand ${HELP.replace("interviews", "some interviews")}`,
    ]) {
      expect(store("Night auditors match totals", MATCH, founder)).toEqual([]);
    }
    expect(
      store(
        "Night auditors match totals",
        MATCH,
        `Our ${MATCH}, can you then ${HELP}`
      )
    ).toEqual([MATCH]);

    // An example idea beside the pick, as it was and with a word changed.
    for (const { text } of EXAMPLE_IDEAS) {
      const [first] = text.split(". ");
      const changed = text.replace(" a ", " a very ");
      for (const example of [text, changed]) {
        expect(store(first, first, `${PICK_SENTENCE} ${example}`)).toEqual([]);
      }
    }

    // What the founder adds counts, also in words the text uses.
    for (const [value, said, founder] of [
      [POSTS, "scheduling posts takes me hours", `${PICK_TEXT}\n%`],
      [INTERVIEWS, "Interviews are the problem", `${PICK_TEXT} %.`],
      [
        INTERVIEWS,
        "Rescheduling interviews eats my mornings",
        `%. ${PICK_TEXT}`,
      ],
    ]) {
      expect(store(value, said, founder.replace("%", said))).toEqual([said]);
    }
  });

  it("refuses the assistant's words under ANOTHER key while the project is guarded", () => {
    // How a suggestion comes back: under a key that was never suggested, or
    // under its own once the suggested row is deleted.
    const repeated = [
      fact(
        "existing_workarounds",
        "Front desk staff reconcile every folio by hand",
        95,
        "front desk staff reconcile every folio by hand"
      ),
    ];
    const turn = turnOf("Tell me more");

    for (const existing of [suggested, []]) {
      const result = reconcileFacts(existing, repeated, {
        guarded: true,
        turn,
      });
      expect(result.inserts).toEqual([]);
      expect(result.skipped).toEqual([
        { key: "existing_workarounds", why: "not-stated-by-founder" },
      ]);
    }
    expect(
      reconcileFacts([], repeated, { guarded: false, turn }).inserts
    ).toEqual(repeated);
  });

  describe("a fact the founder has already stated", () => {
    const STORED =
      "Night audit takes me three hours a night matching receipts by hand";
    const SAID = "the night audit is done by a temp at weekends";
    const stated: KnownFact[] = [
      { key: "problem_statement", value: STORED, confidence: 80 },
      { key: "target_user", value: "Night auditors", confidence: 80 },
    ];
    const reconcile = (
      value: string,
      said = SAID,
      existing = stated,
      confidence = 80
    ) =>
      reconcileFacts(
        existing,
        [fact("problem_statement", value, confidence, said)],
        { guarded: true, turn: turnOf(said) }
      );

    it.each([
      {
        what: "adds the new words when the extractor kept only those",
        value: "The night audit is done by a temp at weekends",
        stored: `${STORED}. ${SAID}`,
      },
      {
        what: "adds the words when the extractor joined the two itself",
        value: `${STORED}, and is done by a temp at weekends`,
        stored: `${STORED}. ${SAID}`,
      },
      {
        what: "adds the words when the sentence says something nobody said",
        value: `${STORED}, and a temp at weekends loses receipts`,
        stored: `${STORED}. ${SAID}`,
      },
      {
        what: "adds the words when the sentence turns the statement round",
        value: `${STORED}, but never with a temp at weekends`,
        stored: `${STORED}. ${SAID}`,
      },
    ])("$what", ({ value, stored }) => {
      const result = reconcile(value);

      expect(result.updates.map((f) => f.value)).toEqual([stored]);
    });

    it.each([
      ["The totals are not trusted", "they check the PMS totals twice"],
      ["Auditors do not trust PMS totals", "auditors trust the PMS totals"],
      ["Auditors can trust PMS totals", "auditors can't trust the PMS totals"],
      ["Managers trust auditors", "auditors trust managers"],
      [
        "Night audit takes three hours",
        "night audit is not a problem any more",
      ],
      ["Night audit is a problem", "the night audit was a problem"],
      ["Some hotels lose receipts", "sometimes hotels lose receipts"],
      ["The audit gets 20 receipts wrong", "the audit gets 20% receipts wrong"],
      ["The audit costs up to 300", "the audit costs up to $300"],
    ])("keeps %j and adds %j, however sure the extractor is", (old, said) => {
      const result = reconcile(
        "The auditors trust the audit, the hotels and their PMS totals",
        said,
        [{ ...stated[0], value: old }, stated[1]],
        50
      );

      expect(result.updates).toMatchObject([
        { value: `${old}. ${said}`, confidence: 80 },
      ]);
    });

    it("is left as it is when the new words add nothing, or do not fit", () => {
      const nothingNew = "yes, the night audit takes hours";
      const full = `Night audit ${"x".repeat(1960)}`;

      for (const result of [
        reconcile("Night audit takes hours", nothingNew),
        reconcile(SAID, SAID, [{ ...stated[0], value: full }, stated[1]]),
      ]) {
        expect(result.updates).toEqual([]);
        expect(result.skipped).toEqual([
          { key: "problem_statement", why: "unchanged" },
        ]);
      }
    });
  });

  it("keeps the founder's statement when the extractor also quotes the assistant", async () => {
    const theirs = fact(
      "problem_statement",
      "Night audit takes two hours",
      80,
      "Our night audit eats two hours"
    );
    const facts = [fact("problem_statement", ASSISTANT, 90, ASSISTANT), theirs];
    const read = (knownFacts: KnownFact[], guarded = false) =>
      extractFacts(
        { extract: () => Promise.resolve({ facts }) },
        {
          guarded,
          knownFacts,
          personaPrompt: "PERSONA",
          phase: PHASE_ONE,
          turn: turnOf("Our night audit eats two hours."),
        }
      );

    expect(await read(suggested)).toEqual([theirs]);
    // Both suggestions deleted: only the project's own mark is left.
    expect(await read([], true)).toEqual([theirs]);
    expect(await read([])).toEqual([facts[0]]);
  });

  it("guards a project that holds a suggestion even when the caller does not", () => {
    const result = reconcileFacts(suggested, [
      fact("problem_statement", SUGGESTION, 95, SUGGESTION),
    ]);

    expect(result.updates).toEqual([]);
  });
});
