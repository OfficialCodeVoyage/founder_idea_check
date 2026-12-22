import { z } from "zod";
import { fetchJson } from "../http";
import type { ListingAdapter } from "../types";
import { withSpellings } from "../words";
import {
  type ItemReading,
  readItems,
  searchInTurn,
  type TermResult,
  toListing,
  unanswered,
  unreadableReply,
} from "./shared";

/**
 * SideProjectors' public MCP server: one plain JSON-RPC `tools/call` per
 * keyword. It gives no revenue or profit.
 */

const SOURCE_ID = "sideprojectors";
const MCP_URL = "https://www.sideprojectors.com/mcp";
const MAX_KEYWORDS = 5;
/** The most its tool gives at once. */
const RESULTS_PER_KEYWORD = 20;
const PAUSE_MS = 500;
/** "$75,000 USD". A bare "$" could be any dollar, so the code is required. */
const USD_PRICE = /^\$\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s?USD$/;

const ReplySchema = z.object({
  error: z.unknown().optional(),
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ text: z.string().optional() })),
    })
    .optional(),
});

/** The tool's answer, itself JSON inside the first content part's text. */
const AnswerSchema = z.object({
  projects: z.array(z.unknown()),
  has_more: z.boolean().nullish(),
});

/** `maker` is left out on purpose: no seller is ever read. */
const ProjectSchema = z.object({
  id: z.union([z.number(), z.string().min(1)]),
  name: z.string(),
  pitch: z.string().nullish(),
  post_type: z.string().nullish(),
  project_type: z.string().nullish(),
  status: z.string().nullish(),
  asking_price: z.string().nullish(),
  url: z.string(),
});

function usdPrice(raw: string | null | undefined): number | null {
  const amount = raw?.trim().match(USD_PRICE)?.[1];
  return amount ? Number(amount.replaceAll(",", "")) : null;
}

function readItem(item: unknown): ItemReading {
  const parsed = ProjectSchema.safeParse(item);
  if (!parsed.success) {
    return null;
  }
  const project = parsed.data;
  const notSelling = project.post_type && project.post_type !== "sell";
  if (notSelling || project.status?.toLowerCase() === "sold") {
    return "not-for-sale";
  }
  return toListing(SOURCE_ID, {
    ownId: String(project.id),
    title: project.name,
    url: project.url,
    summary: project.pitch,
    kind: project.project_type,
    askingPriceUsd: usdPrice(project.asking_price),
    annualRevenueUsd: null,
    annualProfitUsd: null,
    revenueVerified: false,
    figuresAnnualised: false,
    listedAt: null,
  });
}

function parseAnswer(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return null;
  }
}

/** PURE. The JSON-RPC body into one keyword's result. */
function readReply(body: unknown): TermResult {
  const reply = ReplySchema.safeParse(body);
  if (reply.success && (reply.data.error || reply.data.result?.isError)) {
    return unanswered({
      kind: "unavailable",
      detail: "SideProjectors reported an error instead of results.",
    });
  }
  const answer = AnswerSchema.safeParse(
    parseAnswer(reply.data?.result?.content[0]?.text)
  );
  const read = answer.success
    ? readItems(answer.data.projects, readItem)
    : null;
  if (!(answer.success && read)) {
    return unanswered(unreadableReply(SOURCE_ID));
  }
  const { has_more, projects } = answer.data;
  return {
    read,
    // Not said: a full page is taken as a cut one.
    hasMore: has_more ?? projects.length >= RESULTS_PER_KEYWORD,
    failure: null,
  };
}

export function createSideProjectorsAdapter({
  fetchImpl,
}: {
  fetchImpl: typeof fetch;
}): ListingAdapter {
  return ({ plan, abortSignal }) =>
    searchInTurn({
      sourceId: SOURCE_ID,
      terms: withSpellings(plan.keywords.slice(0, MAX_KEYWORDS)),
      label: (keyword) => `"${keyword}"`,
      pauseMs: PAUSE_MS,
      abortSignal,
      search: async (keyword) => {
        const reply = await fetchJson({
          site: "SideProjectors",
          url: MCP_URL,
          init: {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              "MCP-Protocol-Version": "2025-06-18",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "search_projects",
                arguments: {
                  query: keyword,
                  post_type: "sell",
                  limit: RESULTS_PER_KEYWORD,
                },
              },
            }),
          },
          fetchImpl,
          abortSignal,
        });
        return reply.ok ? readReply(reply.body) : unanswered(reply.failure);
      },
    });
}
