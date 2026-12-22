import { describe, expect, it, vi } from "vitest";
import { ARCTIC_SHIFT, HACKERNEWS, WEB_KEYLESS } from "./providers";
import {
  classifySidecarStatus,
  createSidecarCommunityCheck,
  createSidecarSignalFetcher,
  normalizeFailureKind,
  parseSignalResponse,
} from "./sidecar";
import type { SignalQuery } from "./types";

const QUERY: SignalQuery = {
  query: "dog walking apps",
  limit: 10,
  from: "2026-07-01",
  to: "2026-08-01",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("normalizeFailureKind", () => {
  it("passes a known kind through", () => {
    expect(normalizeFailureKind("blocked")).toBe("blocked");
    expect(normalizeFailureKind("rate-limited")).toBe("rate-limited");
  });

  it("maps an unknown kind to schema-drift, NOT to unavailable", () => {
    // These send an operator to different actions. Collapsing them tells
    // someone to wait out a problem that waiting cannot fix.
    expect(normalizeFailureKind("teapot")).toBe("schema-drift");
  });
});

describe("classifySidecarStatus", () => {
  it("maps the sidecar's own statuses", () => {
    expect(classifySidecarStatus(429)).toBe("rate-limited");
    expect(classifySidecarStatus(401)).toBe("missing-credential");
    expect(classifySidecarStatus(403)).toBe("missing-credential");
    expect(classifySidecarStatus(422)).toBe("schema-drift");
    expect(classifySidecarStatus(500)).toBe("unavailable");
    expect(classifySidecarStatus(502)).toBe("unavailable");
  });
});

describe("parseSignalResponse", () => {
  it("maps a successful body onto DemandSignals", () => {
    const outcome = parseSignalResponse(HACKERNEWS, {
      ok: true,
      source_id: "hackernews",
      signals: [
        {
          id: "HN1",
          title: "Ask HN: how do you manage dog walkers?",
          url: "https://news.ycombinator.com/item?id=1",
          snippet: "we use a spreadsheet",
          published_at: "2026-07-20",
          engagement: 42,
          relevance: 0.8,
        },
      ],
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.signals[0].sourceId).toBe("hackernews");
      expect(outcome.signals[0].publishedAt).toBe("2026-07-20");
    }
  });

  it("carries an upstream 403 through as `blocked` — the datacenter-IP case", () => {
    const outcome = parseSignalResponse(WEB_KEYLESS, {
      ok: false,
      source_id: "web-keyless",
      kind: "blocked",
      detail:
        "every rung of the keyless ladder returned 403 or a challenge page",
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("blocked");
      expect(outcome.failure.detail).toContain("403");
    }
  });

  it("REFUSES a body attributed to a different source rather than relabelling it", () => {
    const outcome = parseSignalResponse(HACKERNEWS, {
      ok: true,
      source_id: "arctic-shift",
      signals: [],
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("schema-drift");
      expect(outcome.failure.detail).toContain("arctic-shift");
    }
  });

  it("rejects a body that does not match the contract at all", () => {
    const outcome = parseSignalResponse(HACKERNEWS, { whatever: true });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("schema-drift");
    }
  });

  it("carries a null published_at through rather than inventing a date", () => {
    const outcome = parseSignalResponse(ARCTIC_SHIFT, {
      ok: true,
      source_id: "arctic-shift",
      signals: [
        {
          id: "R1",
          title: "t",
          url: "https://reddit.com/r/x/comments/1",
          snippet: "s",
          published_at: null,
          engagement: 0,
          relevance: 0.4,
        },
      ],
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.signals[0].publishedAt).toBeNull();
    }
  });
});

describe("createSidecarSignalFetcher", () => {
  it("posts to the per-source route with the query in snake_case", async () => {
    let seenUrl = "";
    let seenBody: unknown;
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099/",
      fetchImpl: (input, init) => {
        seenUrl = String(input);
        seenBody = JSON.parse(String(init?.body));
        return Promise.resolve(
          jsonResponse({ ok: true, source_id: "hackernews", signals: [] })
        );
      },
    });

    await fetcher(HACKERNEWS)(QUERY);

    expect(seenUrl).toBe("http://sidecar:8099/v1/signals/hackernews");
    expect(seenBody).toEqual({
      query: "dog walking apps",
      limit: 10,
      date_from: "2026-07-01",
      date_to: "2026-08-01",
    });
  });

  it("passes a source's options through to the sidecar", async () => {
    // THE ARCTIC SHIFT LANE COULD NOT RUN WITHOUT THIS. Its adapter refuses any
    // query with no subreddits — Arctic Shift's `query` parameter is documented
    // as working only alongside `subreddit` or `author` — so a lane that was
    // enabled, correct and reachable refused every single request because this
    // body never carried `options`.
    let seenBody: Record<string, unknown> = {};
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: (_input, init) => {
        seenBody = JSON.parse(String(init?.body));
        return Promise.resolve(
          jsonResponse({ ok: true, source_id: "arctic-shift", signals: [] })
        );
      },
    });

    await fetcher(ARCTIC_SHIFT)({
      ...QUERY,
      sourceOptions: {
        "arctic-shift": { subreddits: ["Parenting", "daddit"] },
      },
    });

    expect(seenBody.options).toEqual({ subreddits: ["Parenting", "daddit"] });
  });

  it("sends one source's options to that source only", async () => {
    // Options are adapter-specific hints. Sending Arctic Shift's subreddits to
    // Hacker News would be a request nobody made, and `SignalRequest.options`
    // is a free-form dict, so nothing downstream would reject it.
    let seenBody: Record<string, unknown> = {};
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: (_input, init) => {
        seenBody = JSON.parse(String(init?.body));
        return Promise.resolve(
          jsonResponse({ ok: true, source_id: "hackernews", signals: [] })
        );
      },
    });

    await fetcher(HACKERNEWS)({
      ...QUERY,
      sourceOptions: { "arctic-shift": { subreddits: ["Parenting"] } },
    });

    expect("options" in seenBody).toBe(false);
  });

  it("sends RESEARCH_SIDECAR_TOKEN as a bearer token, and no header without one", async () => {
    const seen: (string | null)[] = [];
    const fetchImpl: typeof fetch = (_input, init) => {
      seen.push(new Headers(init?.headers).get("authorization"));
      return Promise.resolve(
        jsonResponse({ ok: true, source_id: "hackernews", signals: [] })
      );
    };

    await createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl,
      token: "s3cret",
    })(HACKERNEWS)(QUERY);
    await createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl,
    })(HACKERNEWS)(QUERY);

    expect(seen).toEqual(["Bearer s3cret", null]);
  });

  it("names RESEARCH_SIDECAR_TOKEN when the sidecar refuses the app", async () => {
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: () => Promise.resolve(new Response("{}", { status: 401 })),
    });

    const outcome = await fetcher(HACKERNEWS)(QUERY);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("missing-credential");
      expect(outcome.failure.detail).toContain("RESEARCH_SIDECAR_TOKEN");
    }
  });

  it("returns unavailable rather than throwing when the sidecar is down", async () => {
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: () => Promise.reject(new Error("ECONNREFUSED")),
    });

    const outcome = await fetcher(HACKERNEWS)(QUERY);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("unavailable");
      expect(outcome.failure.detail).toContain("ECONNREFUSED");
    }
  });

  it("classifies a sidecar HTTP error without throwing", async () => {
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: () => Promise.resolve(new Response("nope", { status: 503 })),
    });

    const outcome = await fetcher(HACKERNEWS)(QUERY);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("unavailable");
      expect(outcome.failure.detail).toContain("503");
    }
  });

  it("reports a step-cap abort while the body is being read as a time-out, not schema-drift", async () => {
    // REGRESSION. `unreachable` only covered an abort during `fetch`; one that
    // landed during `response.json()` was reported as "non-JSON body".
    const stepCap = new AbortController();
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => {
            stepCap.abort();
            return Promise.reject(
              new DOMException("This operation was aborted", "AbortError")
            );
          },
        } as unknown as Response),
    });

    const outcome = await fetcher(HACKERNEWS)(QUERY, stepCap.signal);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("unavailable");
      expect(outcome.failure.detail).toContain("time ran out");
      expect(outcome.failure.detail).not.toContain("non-JSON");
    }
  });

  it("reports a non-JSON body as schema-drift rather than crashing", async () => {
    const fetcher = createSidecarSignalFetcher({
      baseUrl: "http://sidecar:8099",
      fetchImpl: () => Promise.resolve(new Response("<html>502</html>")),
    });

    const outcome = await fetcher(HACKERNEWS)(QUERY);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.failure.kind).toBe("schema-drift");
    }
  });
});

describe("createSidecarCommunityCheck", () => {
  const check = (reply: () => Promise<Response>) => {
    const fetchImpl = vi.fn((..._: Parameters<typeof fetch>) => reply());
    const run = createSidecarCommunityCheck({
      baseUrl: "http://sidecar.test/",
      fetchImpl,
      token: "secret",
    });
    return { fetchImpl, run };
  };

  it("sends the names with the token and hands the answers on", async () => {
    const communities = [
      {
        name: "hotels",
        reason: null,
        status: "kept",
        subreddit: "hotels",
        subscribers: 34_771,
      },
    ];
    const { fetchImpl, run } = check(() =>
      Promise.resolve(
        jsonResponse({ communities, ok: true, source_id: "arctic-shift" })
      )
    );
    expect(await run(["hotels"])).toEqual({ communities, ok: true });
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({
        communities,
        ok: true,
        retry_after_seconds: 20,
        source_id: "arctic-shift",
      })
    );
    expect(await run(["hotels"])).toEqual({
      communities,
      ok: true,
      retryAfterSeconds: 20,
    });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://sidecar.test/v1/communities");
    expect(init?.body).toBe(JSON.stringify({ names: ["hotels"] }));
    expect(init?.headers).toMatchObject({ authorization: "Bearer secret" });
  });

  it("never answers a fault with an empty list", async () => {
    const kindOf = async (reply: () => Promise<Response>) => {
      const outcome = await check(reply).run(["hotels"]);
      return outcome.ok ? "ok" : outcome.failure.kind;
    };
    expect(
      await kindOf(() =>
        Promise.resolve(
          jsonResponse({
            detail: "Reddit is not enabled for this deployment.",
            kind: "disabled",
            ok: false,
            source_id: "arctic-shift",
          })
        )
      )
    ).toBe("disabled");
    expect(
      await kindOf(() => Promise.resolve(jsonResponse({ ok: true })))
    ).toBe("schema-drift");
    expect(await kindOf(() => Promise.resolve(jsonResponse({}, 500)))).toBe(
      "unavailable"
    );
    expect(await kindOf(() => Promise.reject(new Error("refused")))).toBe(
      "unavailable"
    );
  });
});
