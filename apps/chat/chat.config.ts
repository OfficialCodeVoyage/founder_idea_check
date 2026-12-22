import { defineConfig } from "@/lib/config-schema";

const isProd = process.env.NODE_ENV === "production";

/**
 * IdeaGate configuration
 *
 * Edit this file to customize your app. The schema and every default live in
 * `lib/config-schema.ts`.
 *
 * There is no `appUrl` here on purpose: the public URL is read at runtime from
 * `lib/url.ts::getBaseUrl` (APP_URL, then the Vercel URLs, then localhost).
 */
const config = defineConfig({
  // `appPrefix` is an identifier, not a display name: it prefixes the Redis
  // resumable-stream keys, the logger binding and the file-storage path
  // (`lib/constants.ts::FILE_STORAGE_PREFIX`). It stays "ideacheck" when the
  // product name changes, so keys and stored paths written earlier still match.
  appPrefix: "ideacheck",
  appName: "IdeaGate",
  appTitle: "IdeaGate - test your idea before you build it",
  appDescription:
    "Test a startup idea before you build it: an eight-phase conversation whose gates refuse to advance without evidence, backed by public demand research.",
  organization: {
    name: "IdeaGate",
    // No mailbox is published for this project: the privacy and terms pages
    // point to the issue tracker (`lib/project-links.ts`) until one is set.
    contact: {},
  },
  services: {
    // Shown on the privacy and terms pages as the providers that receive a
    // person's text, under the operator's own keys. Anthropic runs every text
    // model; OpenAI still serves the fact embeddings
    // (lib/embeddings/provider.ts) and the research sidecar.
    aiProviders: ["Anthropic", "OpenAI"],
  },
  features: {
    attachments: false, // needs Vercel Blob; re-enable when storage is wired
    parallelResponses: true,
    // Market idea finding, "Find a problem" in the menu. Off until its first paid
    // run is done (docs/specs/market-idea-finding.md, build order 7).
    ideaFinding: false,
  },
  legal: {
    minimumAge: 13,
  },
  policies: {
    privacy: {
      title: "Privacy Policy",
      lastUpdated: "December 21, 2026",
    },
    terms: {
      title: "Terms of Service",
      lastUpdated: "November 20, 2026",
    },
  },
  // AUTHENTICATION BLOCK ONLY — changed by the key-ready-devx pass.
  // github was `true` while .env.local held placeholder credentials, so the
  // login page advertised a "Continue with GitHub" button that redirected to
  // github.com with a bogus client_id and could never succeed. Local sign-in is
  // GET /api/dev-login (development only); see GETTING-STARTED.md.
  // Flip github back to true once you have a real OAuth app + AUTH_GITHUB_ID /
  // AUTH_GITHUB_SECRET.
  authentication: {
    google: false,
    github: false, // Requires a real OAuth app: AUTH_GITHUB_ID + AUTH_GITHUB_SECRET
    vercel: false,
  },
  desktopApp: {
    enabled: false, // Electron app removed from this fork
  },
  ai: {
    // Anthropic directly: put ANTHROPIC_API_KEY in .env.local. The model ids
    // below are Anthropic model ids, and they are typed per gateway
    // (lib/config-schema.ts), so changing `gateway` means changing them too.
    // OPENAI_API_KEY is still needed, for the fact embeddings and the research
    // sidecar, neither of which goes through this gateway.
    gateway: "anthropic",
    providerOrder: ["anthropic"],
    disabledModels: [],

    /**
     * THE CEILING ON ONE TURN'S OUTPUT, SET DELIBERATELY.
     *
     * There was none before 2026-08-22 — output length was whatever the
     * provider happened to default to, and nothing checked whether a cap had
     * been hit. That is the config gap behind Incident 6 (docs/INCIDENTS.md): a
     * `createTextDocument` whose input stopped mid-table-row at 26,731
     * characters, with no output, no error, and no `Document` row.
     *
     * READ AT lib/ai/core-chat-agent.ts, in the `streamText` call — this is
     * NOT another `maxInputTokensPerRun`. That knob has no reader at all, and
     * a second dead one would be worse than none; if you change this number,
     * that call site is where it lands.
     *
     * 32,000 is chosen against the incident, not plucked: the protocol that
     * was lost had ~26,300 characters of content, roughly 7,000 tokens, so
     * this leaves better than 4x headroom for the longest document this
     * product actually asks for. It is clamped at the call site to the
     * selected model's own `max_tokens` (Sonnet 5.5 allows 128,000), so it can only
     * ever lower a limit, never claim one the model will not honour.
     */
    maxOutputTokens: 32_000,
    anonymousModels: ["claude-haiku-5-5"],
    workflows: {
      // The interviewer, and the persona generator (lib/personas/runtime.ts).
      chat: "claude-sonnet-5-5",
      // THE GATE JUDGE, on the strongest model by decision. The gate IS the
      // product and a wrong verdict is user-visible and irreversible, so the
      // quality is bought deliberately; it runs at effort "high"
      // (lib/ai/anthropic-thinking.ts::CALL_EFFORT). `bun run eval:gate`
      // measures this model, and only this one.
      judge: "claude-opus-5-5",
      title: "claude-haiku-5-5",
      // Same model as `title` today, different knob on purpose — see the note
      // on `extract` in lib/config-schema.ts. Moving the fact extractor must
      // never be a side effect of changing how chats are named.
      extract: "claude-haiku-5-5",
      // Matches businesses for sale to an idea (lib/listings/match.ts).
      listings: "claude-haiku-5-5",
      // Finds problems in public posts about a market (lib/idea-finding/run.ts).
      ideaFinding: "claude-haiku-5-5",
      pdf: "claude-sonnet-5-5",
      chatImageCompatible: "claude-haiku-5-5",
    },
    tools: {
      webSearch: {
        enabled: false, // turned off: research goes through the Python research sidecar (Step 5)
      },
      urlRetrieval: {
        enabled: false, // turned off: research goes through the Python research sidecar (Step 5)
      },
      codeExecution: {
        enabled: false, // code sandbox turned off (the tool code remains behind this flag)
      },
      mcp: {
        enabled: false, // MCP connectors turned off (router, tools and settings page remain behind this flag)
      },
      followupSuggestions: {
        enabled: true,
      },
      text: {
        polish: "claude-haiku-5-5",
      },
      sheet: {
        format: "claude-haiku-5-5",
        analyze: "claude-haiku-5-5",
      },
      code: {
        edits: "claude-haiku-5-5",
      },
      image: {
        // Anthropic ships no image models, so `default` is not a valid key here.
        enabled: false, // image generation turned off (the tool code remains behind this flag)
      },
      deepResearch: {
        /**
         * Live on the sidecar arm. `getSearchApi` returns "sidecar" whenever
         * `researchSidecarUrl` is non-empty, so this no longer depends on a
         * Tavily or Firecrawl key. Turning it on without a reachable sidecar
         * yields named `unavailable` failures, not silent empty research.
         */
        enabled: true,
        /**
         * Five roles, assigned rather than defaulted.
         *
         * Haiku 5.5 runs the tool loop: a 1M context and strong sub-agent
         * behaviour is exactly the shape of a research loop, at $0.10/$0.50.
         *
         * Sonnet 5.5 runs summarization and compression because BOTH ARE LOSSY.
         * They decide what survives into the final report, and nothing
         * downstream can recover what they discard — the report model would
         * simply write confidently over a thinner evidence base. Paying
         * frontier prices at the two stages that throw information away is the
         * whole point; paying it at the stage that only rephrases what
         * survived would be the wrong place.
         *
         * Status updates are cosmetic progress lines, so Haiku is plenty.
         *
         * Every one of these calls runs at low effort, and a researcher step,
         * compression and the report with the least thinking the model takes
         * (lib/ai/call-paths.ts): their output caps are time budgets
         * (tools/platform/deep-research/configuration.ts).
         */
        researchModel: "claude-haiku-5-5",
        summarizationModel: "claude-sonnet-5-5",
        compressionModel: "claude-sonnet-5-5",
        finalReportModel: "claude-sonnet-5-5",
        statusUpdateModel: "claude-haiku-5-5",
        allowClarification: true,
        maxResearcherIterations: 1,
        maxConcurrentResearchUnits: 2,
        maxSearchQueries: 2,

        /**
         * Hard step ceiling for ONE researcher agent's tool loop, per topic.
         *
         * This must be set explicitly. `ToolLoopAgent` in ai@6.0.219 defaults
         * `stopWhen` to `stepCountIs(20)` (its `stopWhen` fallback when the
         * settings carry none), so omitting
         * it does not mean "one pass" — it means up to twenty model round trips
         * per topic, multiplied by `maxConcurrentResearchUnits` and again by the
         * supervisor's iterations. The supervisor has always been bounded
         * explicitly; the researcher inherited that 20 silently.
         *
         * 6 is deliberate: enough to search, read results, refine once and
         * answer, which is the loop the research prompt actually asks for, and
         * comfortably above `maxSearchQueries: 2`. Raise it only with a cost
         * projection in hand — this number multiplies.
         */
        maxResearcherSteps: 6,

        /**
         * Intended ceiling on PROJECTED input tokens for one research run,
         * across the whole fan-out. `null` is the "no cap" value.
         *
         * NOTHING READS THIS TODAY. It is parsed by
         * `lib/config-schema.ts::deepResearchConfigSchema` and typed, and that
         * is all: no code projects a run's input tokens or compares them with
         * this number, so no value here, `null` included, refuses or shortens a
         * run. (`lib/research/budget.ts::decideResearchBudget`, which was meant
         * to enforce it, was deleted in c98d30a8 because nothing ever called
         * it.) What actually bounds a research run is `maxResearcherIterations`,
         * `maxResearcherSteps`, `maxConcurrentResearchUnits` and
         * `maxSearchQueries` below, plus the wall-clock deadline in
         * `tools/platform/deep-research/research-clock.ts`. Raising or lowering
         * this number changes nothing until a reader is wired in.
         *
         * For sizing, if a reader is added: one full 4-researcher pass at
         * breadth 4 / depth 2 projects ~1.1M input tokens, so 1_500_000 would
         * leave headroom and 400_000 would force breadth 2 / depth 1.
         */
        maxInputTokensPerRun: 1_500_000,

        /**
         * True when one provider key serves users who are not the operator.
         * Under BYOK self-host this is false.
         *
         * Read by `currentDeployment` in
         * `tools/platform/deep-research/deployment-mode.ts`, which hands it to
         * `decideProviderGate` in `lib/signals/provider.ts`: when true, a
         * signal source whose descriptor has `enabledInHosted: false` is refused.
         * It does not gate spend and has no connection to
         * `maxInputTokensPerRun`.
         */
        hosted: false,

        /** Base URL of apps/research. Empty disables every sidecar source. */
        researchSidecarUrl: "http://localhost:8099",
      },
    },
  },
  paths: {
    tools: "@/tools/chatjs",
  },
  anonymous: {
    credits: isProd ? 10 : 1000,
    availableTools: [],
    rateLimit: {
      requestsPerMinute: isProd ? 5 : 60,
      requestsPerMonth: isProd ? 10 : 1000,
    },
  },
  attachments: {
    maxBytes: 1024 * 1024, // 1MB
    maxDimension: 2048,
    acceptedTypes: {
      "image/png": [".png"],
      "image/jpeg": [".jpg", ".jpeg"],
      "application/pdf": [".pdf"],
    },
  },
});

export default config;
