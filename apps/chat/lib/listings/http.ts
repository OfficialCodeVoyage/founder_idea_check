import type { SignalFailureKind } from "@/lib/signals/types";

/**
 * THE ONE `fetch` every marketplace connection goes through, injected so a
 * caller never has to open a socket (the seam `lib/signals/sidecar.ts` has).
 *
 * Every `detail` here is shown to a founder as it is, so it is built from the
 * site's name only: never the URL (a query can carry the founder's words), the
 * key, the thrown error or the reply body.
 */

export type HttpFailure = { kind: SignalFailureKind; detail: string };

export type JsonReply =
  | { ok: true; body: unknown }
  | {
      ok: false;
      failure: HttpFailure;
      /** Null when no answer arrived at all. */
      status: number | null;
      /** The connection was never made, so the site did nothing. */
      neverSent: boolean;
    };

const DEFAULT_TIMEOUT_MS = 20_000;

/** PURE. What a non-2xx status means, for a site with nothing better to say. */
function describeStatus(status: number, site: string): HttpFailure {
  if (status === 401) {
    return {
      kind: "missing-credential",
      detail: `${site} refused the request because it was not signed in.`,
    };
  }
  if (status === 403) {
    return { kind: "blocked", detail: `${site} refused the request.` };
  }
  if (status === 429) {
    return {
      kind: "rate-limited",
      detail: `${site} says too many requests were made, so try again later.`,
    };
  }
  if (status === 400 || status === 422) {
    return {
      kind: "schema-drift",
      detail: `${site} did not accept the search, so its API may have changed.`,
    };
  }
  return {
    kind: "unavailable",
    detail: `${site} answered with an error (HTTP ${status}).`,
  };
}

/** Node's names for a connection that never opened. */
const NEVER_SENT_CODES: ReadonlySet<unknown> = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** PURE. `fetch` throws a bare TypeError and puts the reason in its cause. */
function wasNeverSent(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : null;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    NEVER_SENT_CODES.has(cause.code)
  );
}

/** NEVER THROWS. One JSON request: the parsed body, or why there is none. */
export async function fetchJson({
  site,
  url,
  init,
  fetchImpl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  abortSignal,
  statusFailures,
}: {
  /** The name a founder reads: "TrustMRR", "Apify". */
  site: string;
  url: string;
  init?: Pick<RequestInit, "method" | "headers" | "body">;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  /** Replaces the general sentence where a status means something particular. */
  statusFailures?: Readonly<Partial<Record<number, HttpFailure>>>;
}): Promise<JsonReply> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let status: number | null = null;
  try {
    const response = await fetchImpl(url, {
      ...init,
      // Some requests carry a key; it goes to the address written here only.
      redirect: "error",
      signal: abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout,
    });
    ({ status } = response);
    if (!response.ok) {
      return {
        ok: false,
        status,
        neverSent: false,
        failure:
          statusFailures?.[response.status] ??
          describeStatus(response.status, site),
      };
    }
    return { ok: true, body: await response.json() };
  } catch (error) {
    const neverSent = wasNeverSent(error);
    // The body is still arriving after `fetch` resolves, so a stop or the time
    // limit can land in `json()` too. Both are asked about before the error is.
    if (abortSignal?.aborted) {
      return {
        ok: false,
        status,
        neverSent,
        failure: {
          kind: "unavailable",
          detail: `The search was stopped before ${site} answered.`,
        },
      };
    }
    if (timeout.aborted) {
      return {
        ok: false,
        status,
        neverSent,
        failure: {
          kind: "unavailable",
          detail: `${site} did not answer in time.`,
        },
      };
    }
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        status,
        neverSent,
        failure: {
          kind: "schema-drift",
          detail: `${site} sent a reply that could not be read.`,
        },
      };
    }
    return {
      ok: false,
      status,
      neverSent,
      failure: {
        kind: "unavailable",
        detail: `${site} could not be reached.`,
      },
    };
  }
}
