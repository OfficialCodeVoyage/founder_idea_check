import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE ACTION: who may start a run, what is checked before anything is spent, and
 * what is charged. The run itself, the adapters, the sidecar client and the price
 * table are the real ones. The session, the model, the embeddings, the sidecar's
 * socket and the two writes to the database are not.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers()),
}));

const mocks = vi.hoisted(() => ({
  deductCredits: vi.fn(),
  embed: vi.fn(),
  env: { RESEARCH_ENABLED_SOURCES: undefined as string | undefined },
  getEmbeddingProvider: vi.fn(),
  getLanguageModel: vi.fn(),
  getSession: vi.fn(),
  saveIdeaFindingRun: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: mocks.env }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
// The live list needs Next's cache; its prices are the catalog's.
vi.mock("@/lib/ai/app-models", async () => {
  const { ANTHROPIC_MODELS } = await import(
    "@/lib/ai/gateways/anthropic-models"
  );
  return {
    getAppModelDefinition: (modelId: string) =>
      Promise.resolve(ANTHROPIC_MODELS.find(({ id }) => id === modelId)),
  };
});
vi.mock("@/lib/ai/providers", () => ({
  getLanguageModel: mocks.getLanguageModel,
}));
vi.mock("@/lib/embeddings/provider", () => ({
  getEmbeddingProvider: mocks.getEmbeddingProvider,
}));
vi.mock("@/lib/db/credits", () => ({ deductCredits: mocks.deductCredits }));
vi.mock("@/lib/db/idea-finding-queries", () => ({
  saveIdeaFindingRun: mocks.saveIdeaFindingRun,
}));
vi.mock("@/lib/phases/runtime", () => ({
  loadPrompt: (path: string) =>
    readFileSync(join(process.cwd(), "prompts", path), "utf8"),
}));

import { config } from "@/lib/config";
import { startIdeaFindingRun } from "./idea-finding";

/** What the sidecar answers when it runs, before it is asked for anything. */
function isHealthCheck(input: Parameters<typeof fetch>[0]) {
  return String(input).endsWith("/v1/health");
}

const RUN_ID = "5b1c7e0a-0000-4000-8000-000000000001";
const sidecar = vi.fn<typeof fetch>();

/** 100,000 tokens in and 8,000 out: 1 cent and 0.4 of one, so 2 are charged. */
function answers(body: unknown) {
  return new MockLanguageModelV3({
    doGenerate: () =>
      Promise.resolve({
        content: [{ type: "text" as const, text: JSON.stringify(body) }],
        finishReason: { unified: "stop" as const, raw: "stop" },
        usage: {
          inputTokens: {
            cacheRead: 0,
            cacheWrite: 0,
            noCache: 100_000,
            total: 100_000,
          },
          outputTokens: { reasoning: 0, text: 8000, total: 8000 },
        },
        warnings: [],
      }),
  });
}

const PLAN = {
  painQueries: ["night audit takes hours"],
  roles: ["night auditor"],
  subreddits: [],
};

/** Every test has a user of its own: the last answer is kept for a moment. */
let userCount = 0;
let userId = "";

beforeEach(() => {
  vi.resetAllMocks();
  userCount += 1;
  userId = `user-${userCount}`;
  mocks.getSession.mockResolvedValue({ user: { id: userId } });
  mocks.env.RESEARCH_ENABLED_SOURCES = undefined;
  mocks.getEmbeddingProvider.mockReturnValue({ embed: mocks.embed });
  mocks.getLanguageModel.mockResolvedValue(answers(PLAN));
  mocks.saveIdeaFindingRun.mockResolvedValue({ id: RUN_ID });
  sidecar.mockImplementation(() =>
    Promise.resolve(
      Response.json({ ok: true, signals: [], source_id: "hackernews" })
    )
  );
  vi.stubGlobal("fetch", sidecar);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  config.features.ideaFinding = true;
});

afterEach(() => {
  config.features.ideaFinding = false;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function expectNothingSpent() {
  expect(mocks.getLanguageModel).not.toHaveBeenCalled();
  expect(mocks.embed).not.toHaveBeenCalled();
  expect(sidecar).not.toHaveBeenCalled();
  expect(mocks.deductCredits).not.toHaveBeenCalled();
  expect(mocks.saveIdeaFindingRun).not.toHaveBeenCalled();
}

describe("startIdeaFindingRun, before anything is spent", () => {
  it("refuses while the flag is off", async () => {
    config.features.ideaFinding = false;
    expect(await startIdeaFindingRun({ market: "hotels" })).toEqual({
      status: "disabled",
    });
    expectNothingSpent();
  });

  it("refuses a visitor who is not signed in", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect(await startIdeaFindingRun({ market: "hotels" })).toEqual({
      status: "unauthorized",
    });
    expectNothingSpent();
  });

  it.each([
    "",
    "   ",
    "???",
    "x".repeat(201),
    "hot\u0000els",
  ])("refuses a market nobody can search for (%j)", async (market) => {
    const result = await startIdeaFindingRun({ market });
    expect(result.status).toBe("invalid");
    expectNothingSpent();
  });

  it("names the key that is missing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      detail: expect.stringContaining("ANTHROPIC_API_KEY"),
      status: "not-ready",
    });
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    mocks.getEmbeddingProvider.mockReturnValue(null);
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      detail: expect.stringContaining("OPENAI_API_KEY"),
      status: "not-ready",
    });
    expectNothingSpent();
  });

  it("refuses when no source is switched on, and says how to switch one on", async () => {
    mocks.env.RESEARCH_ENABLED_SOURCES = "github";
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      detail: expect.stringContaining(
        "RESEARCH_ENABLED_SOURCES=github,hackernews"
      ),
      status: "not-ready",
    });
    expectNothingSpent();
  });
});

describe("startIdeaFindingRun, when the research service does not run", () => {
  it.each([
    ["nothing listens", () => Promise.reject(new Error("refused"))],
    [
      "it fails",
      () => Promise.resolve(Response.json({ ok: true }, { status: 500 })),
    ],
    ["something else listens", () => Promise.resolve(new Response("hello"))],
  ])("spends nothing and says how to start it: %s", async (_, answer) => {
    sidecar.mockImplementation(answer);
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      detail: expect.stringContaining("docker compose up -d --wait research"),
      status: "not-ready",
    });
    expect(sidecar.mock.calls.map(([input]) => isHealthCheck(input))).toEqual([
      true,
    ]);
    expect(mocks.getLanguageModel).not.toHaveBeenCalled();
    expect(mocks.deductCredits).not.toHaveBeenCalled();
  });
});

describe("startIdeaFindingRun, once money is spent", () => {
  it("charges, and stores the same number of cents", async () => {
    const model = answers(PLAN);
    mocks.getLanguageModel.mockResolvedValue(model);
    expect(await startIdeaFindingRun({ market: " hotels " })).toEqual({
      lastStartId: expect.any(String),
      runId: RUN_ID,
      spentCents: 2,
      status: "finished",
    });
    expect(mocks.deductCredits.mock.calls).toEqual([[userId, 2]]);
    expect(mocks.saveIdeaFindingRun).toHaveBeenCalledWith(
      expect.objectContaining({ market: "hotels", spentCents: 2, userId })
    );
    expect(mocks.getLanguageModel).toHaveBeenCalledWith(
      config.ai.workflows.ideaFinding,
      "ideaFinding"
    );
    // The cap is what bounds the cost of a run.
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(8000);
  });

  it("charges the embeddings and every call before the step that failed", async () => {
    sidecar.mockImplementation(() =>
      Promise.resolve(
        Response.json({
          ok: true,
          signals: [1, 2, 3].map((n) => ({
            engagement: 0,
            id: `c${n}`,
            published_at: "2026-11-03",
            relevance: 0.5,
            snippet: `The night audit takes me ${n} hours every night.`,
            thread_id: `${n}`,
            title: "Ask HN: hotel software?",
            url: `https://news.ycombinator.com/item?id=${n}`,
          })),
          source_id: "hackernews",
        })
      )
    );
    mocks.embed.mockImplementation((texts: string[]) =>
      Promise.resolve({ tokens: 2_000_000, vectors: texts.map(() => [1]) })
    );
    // The second call gets the plan again, which is no reading of posts.
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      // Two calls of 1.4 cents each, and 4 for the embeddings.
      spentCents: 7,
      status: "failed",
      step: "classify",
    });
    expect(mocks.deductCredits.mock.calls).toEqual([[userId, 7]]);
  });

  it("charges a run that a later step ended, and stores nothing", async () => {
    sidecar.mockImplementation((input) =>
      isHealthCheck(input)
        ? Promise.resolve(Response.json({ ok: true }))
        : Promise.reject(new Error("connection refused"))
    );
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      spentCents: 2,
      status: "failed",
      step: "fetch",
    });
    expect(mocks.deductCredits.mock.calls).toEqual([[userId, 2]]);
    expect(mocks.saveIdeaFindingRun).not.toHaveBeenCalled();
  });

  it("charges a run that could not be stored", async () => {
    mocks.saveIdeaFindingRun.mockRejectedValue(new Error("no database"));
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      spentCents: 2,
      status: "failed",
      step: "save",
    });
    expect(mocks.deductCredits.mock.calls).toEqual([[userId, 2]]);
  });

  it("charges an answer that could not be read", async () => {
    mocks.getLanguageModel.mockResolvedValue(answers("not a plan"));
    expect(await startIdeaFindingRun({ market: "hotels" })).toMatchObject({
      spentCents: 2,
      status: "failed",
      step: "plan",
    });
  });

  it("charges a call that the time limit stopped", async () => {
    vi.useFakeTimers();
    mocks.getLanguageModel.mockResolvedValue(
      new MockLanguageModelV3({
        doGenerate: ({ abortSignal }) =>
          new Promise((_, reject) => {
            abortSignal?.addEventListener("abort", () =>
              reject(abortSignal.reason)
            );
          }),
      })
    );
    const run = startIdeaFindingRun({ market: "hotels" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await run).toMatchObject({
      spentCents: 1,
      status: "failed",
      step: "plan",
    });
    expect(mocks.deductCredits.mock.calls).toEqual([[userId, 1]]);
  });
});

describe("two starts by one user", () => {
  it("run once and pay once, whether together or one queued behind the other", async () => {
    const together = await Promise.all([
      startIdeaFindingRun({ market: "hotels" }),
      startIdeaFindingRun({ market: "Hotels" }),
    ]);
    // Next.js sends a tab's second click when the first has been answered.
    const queued = await startIdeaFindingRun({ market: "hotels" });

    expect(together[1]).toEqual(together[0]);
    expect(queued).toEqual(together[0]);
    expect(mocks.getLanguageModel).toHaveBeenCalledTimes(1);
    expect(mocks.deductCredits).toHaveBeenCalledTimes(1);
    expect(mocks.saveIdeaFindingRun).toHaveBeenCalledTimes(1);
  });

  it("refuse another market while one is read, and only then", async () => {
    const [first, second] = await Promise.all([
      startIdeaFindingRun({ market: "hotels" }),
      startIdeaFindingRun({ market: "bakeries" }),
    ]);
    expect(first.status).toBe("finished");
    expect(second).toEqual({ market: "hotels", status: "already-running" });
    expect(mocks.deductCredits).toHaveBeenCalledTimes(1);

    const later = await startIdeaFindingRun({ market: "bakeries" });
    expect(later.status).toBe("finished");
    expect(mocks.deductCredits).toHaveBeenCalledTimes(2);
  });

  it("run again when the founder asks again later, or is somebody else", async () => {
    vi.useFakeTimers();
    await startIdeaFindingRun({ market: "hotels" });
    await vi.advanceTimersByTimeAsync(3000);
    await startIdeaFindingRun({ market: "hotels" });
    expect(mocks.deductCredits).toHaveBeenCalledTimes(2);

    mocks.getSession.mockResolvedValue({ user: { id: `${userId}-other` } });
    await startIdeaFindingRun({ market: "hotels" });
    expect(mocks.deductCredits).toHaveBeenCalledTimes(3);
  });
});
