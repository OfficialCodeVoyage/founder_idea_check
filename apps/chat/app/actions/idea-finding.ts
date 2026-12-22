"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { getLanguageModel } from "@/lib/ai/providers";
import { auth } from "@/lib/auth";
import { config } from "@/lib/config";
import {
  gatewayEnvRequirements,
  getMissingRequirement,
} from "@/lib/config-requirements";
import { chargeSpend } from "@/lib/credits/charge-spend";
import { CostAccumulator } from "@/lib/credits/cost-accumulator";
import { saveIdeaFindingRun } from "@/lib/db/idea-finding-queries";
import { getEmbeddingProvider } from "@/lib/embeddings/provider";
import { embeddingCostCents } from "@/lib/embeddings/text";
import { env } from "@/lib/env";
import { readRubricBands } from "@/lib/idea-finding/classify";
import { openSources } from "@/lib/idea-finding/harvest";
import {
  type FailedRun,
  forgetLastStart,
  getLastStart,
  type LastStart,
  noteLastStart,
} from "@/lib/idea-finding/last-start";
import {
  createIdeaFindingEmbed,
  createIdeaFindingModelCalls,
} from "@/lib/idea-finding/model-adapter";
import { type IdeaFindingInput, runIdeaFinding } from "@/lib/idea-finding/run";
import { MAX_MARKET_CHARS } from "@/lib/idea-finding/types";
import { createModuleLogger } from "@/lib/logger";
import { chargeUsageTo } from "@/lib/phases/model-adapters";
import { loadPrompt } from "@/lib/phases/runtime";
import {
  createSidecarCommunityCheck,
  createSidecarSignalFetcher,
  isSidecarRunning,
} from "@/lib/signals/sidecar";
import { currentDeployment } from "@/tools/platform/deep-research/deployment-mode";

/**
 * Runs market idea finding for one founder and stores what came of it.
 *
 * Every judgement lives in the pure `lib/idea-finding/run.ts::runIdeaFinding`.
 * This action supplies the session, the sockets, the models, the charge and the
 * row. The row is never evidence: nothing here writes a `ProjectFact`.
 */

const log = createModuleLogger("actions:idea-finding");

/**
 * This user's last start when the answer was given: for a run that was made, its
 * own. A page that later meets another id knows that something newer happened
 * (`components/idea-finding/run-outcome.ts::outcomeToShow`).
 */
type AsOf = { lastStartId: string | null };

export type StartIdeaFindingRunResult =
  | { status: "unauthorized" }
  /** `features.ideaFinding` is off. */
  | { status: "disabled" }
  /** The market cannot be used. A whole sentence for the founder. */
  | ({ status: "invalid"; detail: string } & AsOf)
  /**
   * A key, a prompt file or a source is missing, or the research service does not
   * run. Says what to do about it.
   */
  | ({ status: "not-ready"; detail: string } & AsOf)
  /** This user's run for another market has not ended yet. */
  | { status: "already-running"; market: string }
  /** The run ended early and nothing was stored. What it spent was charged. */
  | ({ status: "failed" } & FailedRun & AsOf)
  /** Stored, also when it found nothing: the stored run says why. */
  | ({ status: "finished"; runId: string; spentCents: number } & AsOf);

/** How `runChargeAndSave` ends, before `runAndNote` says which start it was. */
type RunEnd =
  | { status: "not-ready"; detail: string }
  | ({ status: "failed" } & FailedRun)
  | { status: "finished"; runId: string; spentCents: number };

const EMPTY_MARKET = "Name a market, such as hotels or dental practices.";
const HAS_LETTER = /\p{L}/u;

/** Every message is shown as it is, so each is a whole sentence. */
const MarketSchema = z
  .string(EMPTY_MARKET)
  .trim()
  .min(1, EMPTY_MARKET)
  .max(
    MAX_MARKET_CHARS,
    `The market is too long: at most ${MAX_MARKET_CHARS} characters. A few words are enough.`
  )
  // Postgres cannot store U+0000, so the run would be paid for and then lost.
  .refine(
    (text) => !text.includes("\u0000"),
    "The market contains a null character (U+0000). Remove it and try again."
  )
  .refine((text) => HAS_LETTER.test(text), EMPTY_MARKET);

/**
 * Everything a run needs that can be known without asking anybody. Looked at
 * before anything is spent: a missing key found by the second call would have
 * cost the first.
 */
function prepareRun():
  | {
      ok: true;
      embeddings: NonNullable<ReturnType<typeof getEmbeddingProvider>>;
      input: Omit<IdeaFindingInput, "market">;
    }
  | { ok: false; detail: string } {
  // The gateway and the embeddings read their keys from here too.
  const modelKey = getMissingRequirement(
    gatewayEnvRequirements[config.ai.gateway],
    process.env
  );
  const embeddings = getEmbeddingProvider();
  if (modelKey || !embeddings) {
    const missing = [modelKey, embeddings ? null : "OPENAI_API_KEY"].filter(
      (name) => name !== null
    );
    return {
      ok: false,
      detail: `Market idea finding needs ${missing.join(" and ")}. Put it in .env.local and restart the app.`,
    };
  }

  const { researchSidecarUrl } = config.ai.tools.deepResearch;
  if (!researchSidecarUrl) {
    return {
      ok: false,
      detail:
        "Market idea finding reads posts through the research sidecar, and researchSidecarUrl in chat.config.ts is empty.",
    };
  }
  const sources = currentDeployment();
  const { open, off } = openSources(sources);
  if (open.length === 0) {
    return {
      ok: false,
      detail: `There is no source to read. ${off.map(({ detail }) => detail).join(" ")}`,
    };
  }

  const rubric = readRubricBands(
    loadPrompt("persona/problem-validation-rubric.md")
  );
  if (!rubric) {
    return {
      ok: false,
      detail:
        "A file of IdeaGate is missing or changed: prompts/persona/problem-validation-rubric.md. Restore it and restart the app.",
    };
  }
  return { ok: true, embeddings, input: { rubric, sources } };
}

type ReadyRun = Extract<ReturnType<typeof prepareRun>, { ok: true }>;

/** One run with the real calls. What it spends is charged whatever becomes of it. */
async function runChargeAndSave(
  userId: string,
  market: string,
  { embeddings, input }: ReadyRun
): Promise<RunEnd> {
  const sidecar = {
    baseUrl: config.ai.tools.deepResearch.researchSidecarUrl,
    token: env.RESEARCH_SIDECAR_TOKEN,
  };
  // The last free check. The plan is paid for before the first post is read, so
  // without it a service that nobody started costs a cent to find out.
  if (!(await isSidecarRunning(sidecar))) {
    return {
      status: "not-ready",
      detail: `The research service is not running: nothing answered as it should at ${sidecar.baseUrl}. Start it with "docker compose up -d --wait research" and try again. To read Reddit it has to run outside the container: see "The research sidecar" in README-DEV.md. Nothing was spent.`,
    };
  }

  const cost = new CostAccumulator();
  const modelId = config.ai.workflows.ideaFinding;

  const outcome = await runIdeaFinding(
    {
      ...createIdeaFindingModelCalls({
        getModel: () => getLanguageModel(modelId, "ideaFinding"),
        onUsage: (usage) => chargeUsageTo(cost, modelId)?.(usage),
      }),
      checkCommunities: createSidecarCommunityCheck(sidecar),
      embed: createIdeaFindingEmbed({
        onTokens: (tokens) =>
          cost.addAPICost(
            "idea-finding-embeddings",
            embeddingCostCents(tokens)
          ),
        provider: embeddings,
      }),
      fetcherFor: createSidecarSignalFetcher(sidecar),
      now: Date.now,
      // `err`, the one key pino serialises an Error under: any other loses its
      // message.
      onProblem: (error, problem) =>
        log.warn(
          { err: error, ...problem, userId },
          "A step of an idea-finding run failed"
        ),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    },
    { ...input, market }
  );
  // Before anything else can fail: a call that was made is paid for.
  const spentCents = await chargeSpend({
    cost,
    log,
    userId,
    what: "idea-finding run",
  });
  if (!outcome.ok) {
    const { step, detail } = outcome;
    return { status: "failed", step, detail, spentCents };
  }

  try {
    const { id } = await saveIdeaFindingRun({
      candidates: outcome.candidates,
      market,
      result: outcome.result,
      spentCents,
      userId,
    });
    return { status: "finished", runId: id, spentCents };
  } catch (error) {
    log.error({ err: error, userId }, "An idea-finding run was lost");
    return {
      status: "failed",
      step: "save",
      detail:
        "The run finished, but its result could not be stored because of a fault in IdeaGate, so there is nothing new to show.",
      spentCents,
    };
  }
}

/** Notes how the run stands, for a page that did not start it. */
async function runAndNote(
  userId: string,
  market: string,
  ready: ReadyRun
): Promise<StartIdeaFindingRunResult> {
  const before = getLastStart(userId);
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  const note = (state: LastStart["state"]) =>
    noteLastStart(userId, { id, market, startedAt, state });
  // Nobody may be told for ever that it still runs. What was known before comes
  // back, because it may be a failure that cost money.
  const takeBack = () =>
    before ? noteLastStart(userId, before) : forgetLastStart(userId);

  note({ kind: "running" });
  try {
    const end = await runChargeAndSave(userId, market, ready);
    if (end.status === "not-ready") {
      // Refused before it began, so it was no start. Who pressed is told why.
      takeBack();
      return { ...end, lastStartId: before?.id ?? null };
    }
    if (end.status === "failed") {
      const { detail, spentCents, step } = end;
      note({ failure: { detail, spentCents, step }, kind: "failed" });
    } else {
      note({ kind: "finished", runId: end.runId });
    }
    return { ...end, lastStartId: id };
  } catch (error) {
    takeBack();
    throw error;
  }
}

/**
 * ONE RUN AT A TIME FOR ONE USER, so that a double click or a second tab does not
 * pay twice.
 *
 * The answer is kept for a moment after the run ends, because Next.js sends one
 * server action at a time from a tab: the second click of a double click arrives
 * when the first run is over, minutes later, and would otherwise start another.
 *
 * It holds in one server process, which is what "runs on its owner's computer"
 * means. It does not cover two processes, or a restart while a run goes on.
 */
const ANSWER_KEPT_MS = 3000;

const runs = new Map<
  string,
  {
    market: string;
    answer: Promise<StartIdeaFindingRunResult>;
    /** Null while it runs. */
    endedAt: number | null;
  }
>();

/** NO `await` BETWEEN THE LOOK AND THE SET, or two starts could both look first. */
function runOnce(
  userId: string,
  market: string,
  start: () => Promise<StartIdeaFindingRunResult>
): Promise<StartIdeaFindingRunResult> {
  const last = runs.get(userId);
  const isRunning = last?.endedAt === null;
  const hasJustEnded =
    typeof last?.endedAt === "number" &&
    Date.now() - last.endedAt < ANSWER_KEPT_MS;
  if (last && (isRunning || hasJustEnded)) {
    if (last.market.toLowerCase() === market.toLowerCase()) {
      return last.answer;
    }
    if (isRunning) {
      return Promise.resolve({
        status: "already-running",
        market: last.market,
      });
    }
  }

  const run = { answer: start(), endedAt: null as number | null, market };
  runs.set(userId, run);
  const end = () => {
    run.endedAt = Date.now();
  };
  run.answer.then(end, end);
  return run.answer;
}

export async function startIdeaFindingRun({
  market,
}: {
  market: string;
}): Promise<StartIdeaFindingRunResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return { status: "unauthorized" };
  }
  if (!config.features.ideaFinding) {
    return { status: "disabled" };
  }

  const userId = session.user.id;
  const lastStartId = getLastStart(userId)?.id ?? null;
  const parsed = MarketSchema.safeParse(market);
  if (!parsed.success) {
    return {
      status: "invalid",
      detail: parsed.error.issues[0]?.message ?? EMPTY_MARKET,
      lastStartId,
    };
  }
  const ready = prepareRun();
  if (!ready.ok) {
    return { status: "not-ready", detail: ready.detail, lastStartId };
  }
  return await runOnce(userId, parsed.data, () =>
    runAndNote(userId, parsed.data, ready)
  );
}
