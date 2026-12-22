import { z } from "zod";
import { ARCTIC_SHIFT } from "./providers";
import type {
  ProviderDescriptor,
  SignalFailure,
  SignalFailureKind,
  SignalFetchOutcome,
  SignalQuery,
  SignalSourceId,
} from "./types";

/**
 * THE SEAM to `apps/research`, the Python sidecar.
 *
 * Every adapter — Hacker News, the keyless web ladder, GitHub, Reddit — lives
 * in Python, because that is where `mvanhorn/last30days-skill`'s seventeen
 * hard-won adapters already exist and where re-implementing them in TypeScript
 * would mean owning an anti-bot maintenance treadmill forever.
 *
 * This file is the ONLY place in `lib/signals/` that touches the network. Its
 * pure half — status classification and response parsing — is unit-tested; the
 * impure half is one `fetch` call (`postToSidecar`) injected through
 * `SidecarConfig.fetchImpl`.
 */

// ─────────────────────────────────────────────────────────────────────────────
// (a) THE WIRE FORMAT. Parsed defensively; the sidecar is a separate process
//     with its own deploy cadence, so its response is untrusted input.
// ─────────────────────────────────────────────────────────────────────────────

const SidecarSignalSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  snippet: z.string(),
  published_at: z.string().nullable(),
  engagement: z.number(),
  relevance: z.number(),
  thread_id: z.string().optional(),
});

const SidecarOkSchema = z.object({
  ok: z.literal(true),
  source_id: z.string(),
  signals: z.array(SidecarSignalSchema),
});

const SidecarFailureSchema = z.object({
  ok: z.literal(false),
  source_id: z.string(),
  /** Mirrors `SignalFailureKind`. Validated against it below, not trusted. */
  kind: z.string(),
  detail: z.string(),
  retry_after_seconds: z.number().optional(),
});

const SidecarResponseSchema = z.union([SidecarOkSchema, SidecarFailureSchema]);

/** `POST /v1/communities`: `apps/research/app/main.py::communities`. */
const CommunityAnswerSchema = z.object({
  /** As it was sent. */
  name: z.string(),
  status: z.enum(["kept", "dropped", "unanswered"]),
  /** Half a sentence ("it has fewer than 1,000 subscribers"), null when kept. */
  reason: z.string().nullable(),
  /** As Reddit writes it, null when the archive did not name it. */
  subreddit: z.string().nullable(),
  subscribers: z.number().nullable(),
});

const CommunitiesResponseSchema = z.union([
  z.object({
    ok: z.literal(true),
    source_id: z.string(),
    communities: z.array(CommunityAnswerSchema),
    /** Sent while the lane is paused, as on a failed read. */
    retry_after_seconds: z.number().optional(),
  }),
  SidecarFailureSchema,
]);

export type CommunityAnswer = z.infer<typeof CommunityAnswerSchema>;

/** The answers, or why nothing was checked. Never an empty list for a fault. */
export type CommunityCheckOutcome =
  | {
      ok: true;
      communities: CommunityAnswer[];
      /** How long the archive is to be left alone before anything else is asked. */
      retryAfterSeconds?: number;
    }
  | { ok: false; failure: SignalFailure };

const KNOWN_FAILURE_KINDS: readonly SignalFailureKind[] = [
  "blocked",
  "unavailable",
  "rate-limited",
  "disabled",
  "missing-credential",
  "schema-drift",
];

/**
 * PURE. Maps a sidecar-reported kind onto our enum.
 *
 * An unrecognised kind becomes `schema-drift`, NOT `unavailable`. The two lead
 * an operator to different actions — one says "the source is down, wait", the
 * other says "the sidecar and the app disagree about the contract, redeploy" —
 * and collapsing them sends people to retry a problem that retrying cannot fix.
 */
export function normalizeFailureKind(raw: string): SignalFailureKind {
  return KNOWN_FAILURE_KINDS.includes(raw as SignalFailureKind)
    ? (raw as SignalFailureKind)
    : "schema-drift";
}

/**
 * PURE. Maps the SIDECAR'S OWN transport status onto a failure kind.
 *
 * Note whose status this is: a 403 here means the sidecar refused US, not that
 * an upstream source refused the sidecar. Upstream 403s are reported inside a
 * 200 body as `{ ok: false, kind: "blocked" }`, because the adapter caught them
 * — which is the whole point of the sidecar owning the adapters.
 */
export function classifySidecarStatus(status: number): SignalFailureKind {
  if (status === 429) {
    return "rate-limited";
  }
  if (status === 401 || status === 403) {
    return "missing-credential";
  }
  if (status === 422 || status === 400) {
    return "schema-drift";
  }
  return "unavailable";
}

type FailedOutcome = { ok: false; failure: SignalFailure };

function failure(
  sourceId: SignalSourceId,
  kind: SignalFailureKind,
  detail: string,
  retryAfterSeconds?: number
): FailedOutcome {
  const value: SignalFailure = {
    kind,
    sourceId,
    detail,
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
  };
  return { ok: false, failure: value };
}

/**
 * PURE. Turns a parsed sidecar body into an outcome.
 *
 * The `source_id` on the wire is checked against the descriptor we asked for.
 * A mismatch is `schema-drift` rather than a silent relabel: attributing one
 * source's signals to another would put Reddit-sourced quotes under a "Hacker
 * News" heading in a report a founder is about to act on, and nothing
 * downstream could detect it.
 */
export function parseSignalResponse(
  descriptor: ProviderDescriptor,
  raw: unknown
): SignalFetchOutcome {
  const parsed = SidecarResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return failure(
      descriptor.id,
      "schema-drift",
      `The research sidecar returned a body that did not match the signal contract for ${descriptor.label}.`
    );
  }

  const body = parsed.data;
  if (body.source_id !== descriptor.id) {
    return failure(
      descriptor.id,
      "schema-drift",
      `Asked the research sidecar for "${descriptor.id}" and it answered for "${body.source_id}".`
    );
  }

  if (!body.ok) {
    return failure(
      descriptor.id,
      normalizeFailureKind(body.kind),
      body.detail,
      body.retry_after_seconds
    );
  }

  return {
    ok: true,
    sourceId: descriptor.id,
    signals: body.signals.map((s) => ({
      id: s.id,
      sourceId: descriptor.id,
      title: s.title,
      url: s.url,
      snippet: s.snippet,
      publishedAt: s.published_at,
      engagement: s.engagement,
      relevance: s.relevance,
      ...(s.thread_id ? { threadId: s.thread_id } : {}),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// (b) THE IMPURE PART.
// ─────────────────────────────────────────────────────────────────────────────

export type SidecarConfig = {
  /** e.g. `http://localhost:8099`. No trailing slash required. */
  baseUrl: string;
  /** Injected so tests never open a socket. Defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Hard ceiling per source. The sidecar has its own, lower, internal budget. */
  timeoutMs?: number;
  /**
   * `RESEARCH_SIDECAR_TOKEN`, sent as a bearer token. Empty or absent sends no
   * header, which a sidecar with no token of its own accepts from loopback
   * only — see `apps/research/app/main.py::require_caller`.
   */
  token?: string;
};

const DEFAULT_TIMEOUT_MS = 45_000;
const TRAILING_SLASHES = /\/+$/;

/**
 * PURE. The request headers for any sidecar call. Shared with
 * lib/research/sidecar-simulation.ts so both endpoints authenticate the same
 * way, and a change to the scheme cannot reach only one of them.
 */
export function sidecarHeaders(
  token: string | undefined
): Record<string, string> {
  const trimmed = token?.trim();
  return trimmed
    ? { "content-type": "application/json", authorization: `Bearer ${trimmed}` }
    : { "content-type": "application/json" };
}

/**
 * PURE. What to tell an operator when the sidecar refused the APP (401/403),
 * as opposed to a source refusing the sidecar. Names the variable, because
 * "HTTP 401" alone sends people to check the upstream source's credentials.
 */
export function describeSidecarRefusal(status: 401 | 403): string {
  return status === 401
    ? "The research sidecar requires RESEARCH_SIDECAR_TOKEN and this app sent no matching token. Set the same value in the app's and the sidecar's environment."
    : "The research sidecar has no RESEARCH_SIDECAR_TOKEN, so it serves only callers on its own machine that address it as localhost, 127.0.0.1 or [::1]. Point researchSidecarUrl at one of those, or set the same token in the app's and the sidecar's environment.";
}

/** PURE. The failure detail for a non-2xx answer from the sidecar itself. */
function describeSidecarStatus(status: number, label: string): string {
  return status === 401 || status === 403
    ? `${describeSidecarRefusal(status)} (HTTP ${status} for ${label}.)`
    : `The research sidecar answered HTTP ${status} for ${label}.`;
}

/**
 * PURE. The `SignalRequest` body for one source.
 *
 * `options` IS ADDRESSED TO THIS SOURCE ONLY, and the key is omitted entirely
 * when this source has none rather than sent as `{}`. `SignalRequest` declares
 * `options` with a default factory, so both mean the same thing to the sidecar
 * — but the absent key is the one that does not assert a choice nobody made,
 * which matters for `arctic-shift`: an empty subreddit list would look like a
 * decision to search no subreddits, and its refusal would name the wrong cause.
 */
function requestBody(
  sourceId: SignalSourceId,
  query: SignalQuery
): Record<string, unknown> {
  const options = query.sourceOptions?.[sourceId];
  return {
    query: query.query,
    limit: query.limit,
    date_from: query.from,
    date_to: query.to,
    ...(options ? { options } : {}),
  };
}

/**
 * The failure for a fetch that threw. Stopped by the caller (a research
 * step's time cap) is told apart from unreachable, or a slow lane would read
 * as a sidecar outage.
 */
function unreachable(
  descriptor: ProviderDescriptor,
  base: string,
  error: unknown,
  abortSignal?: AbortSignal
): FailedOutcome {
  if (abortSignal?.aborted) {
    return failure(
      descriptor.id,
      "unavailable",
      `${descriptor.label} did not answer before this search step's time ran out, so it was stopped. This is not a finding that the topic has no evidence.`
    );
  }
  return failure(
    descriptor.id,
    "unavailable",
    `Could not reach the research sidecar at ${base} for ${descriptor.label}: ${error instanceof Error ? error.message : String(error)}`
  );
}

/**
 * One POST to the sidecar. NEVER THROWS: the parsed JSON body, or the failure of
 * the source it was asked about.
 */
async function postToSidecar({
  config,
  path,
  body,
  descriptor,
  abortSignal,
}: {
  config: SidecarConfig;
  path: string;
  body: unknown;
  descriptor: ProviderDescriptor;
  abortSignal?: AbortSignal;
}): Promise<{ ok: true; body: unknown } | FailedOutcome> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const base = config.baseUrl.replace(TRAILING_SLASHES, "");
  const timeout = AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = abortSignal
    ? AbortSignal.any([abortSignal, timeout])
    : timeout;

  let response: Response;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: sidecarHeaders(config.token),
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    return unreachable(descriptor, base, error, abortSignal);
  }

  if (!response.ok) {
    return failure(
      descriptor.id,
      classifySidecarStatus(response.status),
      describeSidecarStatus(response.status, descriptor.label)
    );
  }

  try {
    return { ok: true, body: await response.json() };
  } catch (error) {
    // The same abort that `unreachable` handles around `fetch` can land
    // while the body is still streaming in, and `json()` then rejects with
    // the abort reason. That is the step's time running out (or the lane's
    // own ceiling), not a sidecar that sent something that is not JSON.
    if (signal.aborted) {
      return unreachable(descriptor, base, error, abortSignal);
    }
    return failure(
      descriptor.id,
      "schema-drift",
      `The research sidecar returned a non-JSON body for ${descriptor.label}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Builds the fetcher for one source. NEVER THROWS — every path returns a
 * `SignalFetchOutcome`, because `runSignalHarvest` runs these concurrently and
 * a throw would be the one bad source taking down the good ones.
 */
export function createSidecarSignalFetcher(config: SidecarConfig) {
  return (descriptor: ProviderDescriptor) =>
    async (
      query: SignalQuery,
      abortSignal?: AbortSignal
    ): Promise<SignalFetchOutcome> => {
      const reply = await postToSidecar({
        abortSignal,
        body: requestBody(descriptor.id, query),
        config,
        descriptor,
        path: `/v1/signals/${descriptor.id}`,
      });
      return reply.ok ? parseSignalResponse(descriptor, reply.body) : reply;
    };
}

/**
 * Builds the check of proposed subreddit names (at most 10 a call, as
 * `apps/research/app/sources/arctic_shift.py::MAX_COMMUNITY_NAMES`). It asks the
 * Reddit archive, so a refusal is that source's. NEVER THROWS.
 */
export function createSidecarCommunityCheck(config: SidecarConfig) {
  return async (
    names: readonly string[],
    abortSignal?: AbortSignal
  ): Promise<CommunityCheckOutcome> => {
    const reply = await postToSidecar({
      abortSignal,
      body: { names },
      config,
      descriptor: ARCTIC_SHIFT,
      path: "/v1/communities",
    });
    if (!reply.ok) {
      return reply;
    }
    const parsed = CommunitiesResponseSchema.safeParse(reply.body);
    if (!parsed.success) {
      return failure(
        ARCTIC_SHIFT.id,
        "schema-drift",
        "The research sidecar answered the community check with a body that did not match the contract."
      );
    }
    const { retry_after_seconds: retryAfterSeconds } = parsed.data;
    if (!parsed.data.ok) {
      return failure(
        ARCTIC_SHIFT.id,
        normalizeFailureKind(parsed.data.kind),
        parsed.data.detail,
        retryAfterSeconds
      );
    }
    return {
      ok: true,
      communities: parsed.data.communities,
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    };
  };
}

const HEALTH_TIMEOUT_MS = 5000;
const HealthSchema = z.object({ ok: z.literal(true) });

/**
 * Whether the sidecar answers at its address, for a caller about to spend money
 * on something it needs. `GET /v1/health` is open and asks no source. The body is
 * read, because a port where something listens is no proof. NEVER THROWS.
 */
export async function isSidecarRunning(
  config: Pick<SidecarConfig, "baseUrl" | "fetchImpl">
): Promise<boolean> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const base = config.baseUrl.replace(TRAILING_SLASHES, "");
  try {
    const response = await fetchImpl(`${base}/v1/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return response.ok && HealthSchema.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}
