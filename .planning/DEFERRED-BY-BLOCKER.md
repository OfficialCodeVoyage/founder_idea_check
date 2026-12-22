# Deferred by blocker
Findings a review gate surfaced that were real but out of scope for the diff under review. Registered so the next
reviewer does not re-find them. Open entries first; closed ones collapse to one line under **Closed**.

Number entries `SWEEP-F1`, `SWEEP-F2`, and so on. Never reuse a number.

## Section F — review-gate deferrals

### SWEEP-F1 — Push guard treats `--dry-run --no-dry-run` as a dry run
**Raised:** 2026-11-12, `chore/agent-setup-261112`, automated security review of the installed hook kit. **Status:** OPEN
`.claude/hooks/require-pr-on-blocker.sh` sets its dry-run flag on `--dry-run` (or a short-flag cluster
containing `n`) and never clears it, while git lets a later `--no-dry-run` win. A command carrying both
is skipped by the guard and still pushes. Risk is low: the guard is a speed bump for honest mistakes,
and the `ask` rule on every push in `.claude/settings.json` is the human check behind it. The script is
a byte-identical copy of a shared, tested kit, so it is not patched here.
**Clearing condition:** fixed in the kit's home (process the flags in order, or count an unrecognised
`--no-*` option as unprovable), its test suite extended, and the script re-copied into this repo.

### SWEEP-F2 — Push guard does not resolve git aliases or a differently-cased `git`
**Raised:** 2026-11-12, same review. **Status:** OPEN
The guard matches the literal words `git … push`. An alias that expands to push, or `GIT push` on a
case-insensitive filesystem, is not seen. The kit documents aliases as a known gap of text parsing.
Same mitigation as SWEEP-F1.
**Clearing condition:** the kit resolves `alias.*` from git config and matches the command name
case-insensitively, with tests; then re-copy.

### SWEEP-F3 — Hook launchers resolve the script from the git top level and exit 0 when it is missing
**Raised:** 2026-11-12, same review. **Status:** OPEN (accepted design)
`.claude/settings.json` runs each hook through `git rev-parse --show-toplevel` rather than
`$CLAUDE_PROJECT_DIR`, and a missing script exits 0. Both are deliberate: the top level is the checkout
the session is actually in (a worktree keeps its own hooks), and with `onFailure: block` a missing
script would otherwise block every shell command on a branch that predates the hooks. The cost is that
the guard is absent, not failing closed, on such a branch.
**Clearing condition:** none planned; revisit if the guard is ever relied on as a security boundary.

### SWEEP-F4 — One test edit landed after the QA-batch review round
**Raised:** 2026-11-12, `release/public-prep-261112`, review gate at the private-backup push. **Status:** OPEN
`packages/cli/src/helpers/scaffold.test.ts` changed after the `/code-review` round over the QA batch: one expected
value moved from `bun@1.3.1` to `bun@1.3.14` to follow the root `packageManager` pin. Test-only, no runtime code.
**Clearing condition:** covered by the `/code-review` round over the full release diff before the public push.

### SWEEP-F5 — Anonymous chat spend is bounded only by a cookie and an optional rate limit
**Raised:** 2026-11-12, `release/public-prep-261112`, pre-release security review (upstream behaviour). **Status:** OPEN
Anonymous credits live in a signed cookie, so clearing it resets them. The IP rate limit
(`apps/chat/lib/utils/rate-limit.ts::checkRateLimit`) applies only when Redis is configured, fails open on Redis errors,
and `getClientIP` trusts the first `X-Forwarded-For` value, which can be forged when not behind Vercel. Matters only
for an internet-facing deployment with anonymous chat on (`apps/chat/chat.config.ts`).
**Clearing condition:** a deployer-facing decision: turn anonymous chat off by default for deployments, or bind the
limit to a trusted client address and a server-side counter.

### SWEEP-F6 — Test-mode environment variables switch page auth off
**Raised:** 2026-11-12, same review (upstream behaviour). **Status:** OPEN
Setting `PLAYWRIGHT`, `PLAYWRIGHT_TEST_BASE_URL` or `CI_PLAYWRIGHT` (`apps/chat/lib/playwright-test-environment.ts`)
changes how `apps/chat/app/(chat)/layout.tsx` obtains the session and relaxes required variables in
`apps/chat/lib/env-schema.ts`, including a published `AUTH_SECRET` fallback. Needs operator error to matter; listed in the
deployer checklist of `.planning/codebase/CONCERNS.md`.
**Clearing condition:** refuse those variables when `NODE_ENV` is `production`.

### SWEEP-F7 — Most selectable models have no price, so their calls are logged but not charged
**Raised:** 2026-11-12, same review. **Status:** OPEN
The price table covers the configured workflow models; any other gateway model a user selects is logged as unpriced
and not deducted. Nothing gates per-turn spend: `UserCredit.credits` only records it.
**Clearing condition:** restrict selectable models to priced ones, or refuse an unpriced model.

### SWEEP-F8 — Post-turn work assumes the request survives
**Raised:** 2026-11-12, codebase concerns map. **Status:** OPEN
Extraction, the gate run, persona regeneration and the stream rescue run in `after()` / `onFinish` in
`apps/chat/app/(chat)/api/chat/route.ts`; no `maxDuration` is set and concurrent passes for one project are not
serialised. A killed invocation silently skips them.
**Clearing condition:** a durable job (queue or workflow) for post-turn passes, with one pass per project at a time.

### SWEEP-F9 — No indexes on the hottest chat lookups
**Raised:** 2026-11-12, codebase concerns map. **Status:** OPEN
`Message.chatId`, `Chat.userId` and `Chat.projectId` have no index, and every project turn loads the whole project
transcript (`apps/chat/lib/db/queries.ts::getAllMessagesByProjectId`). Fine at one founder's scale.
**Clearing condition:** a hand-written migration adding the indexes (`.claude/rules/db.md`), measured first.

### SWEEP-F10 — The Redis client has no error listener
**Raised:** 2026-11-12, codebase concerns map (upstream behaviour). **Status:** OPEN
The client connects at module load with no `error` handler, so an unreachable `REDIS_URL` can take `/api/chat` down.
**Clearing condition:** add an error listener and treat Redis as optional at runtime, as the rate limit already does.

### SWEEP-F11 — Migrations skip outside Vercel and nothing replays them from zero
**Raised:** 2026-11-12, codebase concerns map. **Status:** OPEN
The migrator skips itself unless `VERCEL_ENV` is set (`bun run db:migrate` forces it), and no test or CI job replays
the chain on an empty database (`.claude/rules/db.md`).
**Clearing condition:** a CI job that migrates an empty pgvector database from zero.

### SWEEP-F12 — The research sidecar's HTTP client follows redirects without re-checking them
**Raised:** 2026-11-12, same review. **Status:** OPEN (low)
`apps/research/app/http.py` uses `urllib`, which follows redirects without re-checking https or private addresses and
reads bodies without a size limit. Only fixed source hosts are called, so the impact is low.
**Clearing condition:** disable automatic redirects (or re-check each hop) and cap the body size.

### SWEEP-F13 — resumable-stream's background promise never settles when Redis or the chat stream fails
**Raised:** 2026-11-12, review of `executeChatRequest`'s resumable-stream fallback (pre-existing, upstream library);
widened the same day after a second review. **Status:** OPEN (low)
`resumable-stream@2.2.10` `createNewResumableStream` registers `ctx.waitUntil(new Promise(...))` whose resolver
(`streamDoneResolver`) runs only in its read loop's `done` branch, after the sentinel `set`, the `unsubscribe` and the
done `publish`es all succeed. Every other way out leaves the promise unsettled, and `waitUntil` is `after`, so on
Vercel each holds the invocation open until its time limit (locally nothing is held):
- `subscriber.subscribe` rejects: `makeStream` never runs and the read loop never starts. The route then serves the
  stream plain and charges it (`apps/chat/app/(chat)/api/chat/route.ts::executeChatRequest`).
- `reader.read()` rejects, which is what the chat stream does when it errors partway (the SDK's message processor
  rejects a malformed chunk): `reader.read().then(async …)` has no rejection handler, so the rejection is unhandled
  (Next logs it) and, from the source, the response's controller is neither errored nor closed, so a client reading
  through Redis is left waiting instead of getting the error.
- A chunk `publish` to a resuming listener rejects: the async `then` callback rejects unhandled and the loop stops.
- The `done` branch's `set` / `unsubscribe` / `publish` rejects: the same unhandled rejection, and the resolver is
  never reached.
The turn's charge does not depend on any of these: the route drains its own tee of the stream.
**Clearing condition:** fixed upstream (settle the promise and error or close the controller on every exit of
`subscribe` and of the read loop, and handle the read and publish rejections), or the route wraps resumable-stream so
that what it hands `waitUntil` is bounded by the chat stream's own end and every rejection in the read loop is caught.
Check all four paths above, not only the subscribe one.

### SWEEP-F14 — The chat model list can differ between the server render and the first client render
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high) of the Next 16.4 render fixes.
**Status:** OPEN (low, not observed)
`apps/chat/providers/chat-models-provider.tsx::ChatModelsProvider` builds `models` (the enabled set every model picker
reads) from `settings.getModelPreferences`, which the (chat) layout prefetches without awaiting. The server and the
browser can each see that query pending or resolved on the first render, so the enabled set, and any markup built from
it, could differ and fail hydration: the same cause as the `/settings/models` row-order mismatch, which this branch fixed
in `apps/chat/components/settings/models-table.tsx::ModelsTable` by rendering server-read preferences. No mismatch on `/`
in six clean-restart loads after sign-in on Next 16.4.5 (checked by hand).
**Clearing condition:** a hydration error from a model picker is seen, or the provider is given the server-read
preferences (as the models page does) so that both sides render from the same data.

### SWEEP-F15 — The models settings page can show cached switch states up to a minute old after a client-side navigation
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high) of the Next 16.4 render fixes.
**Status:** OPEN (low, not observed)
`app/(chat)/settings/models/page.tsx` reads the preferences on the server and hands them to
`components/settings/models-table.tsx::ModelsTable`, which fixes the row order from that fresh read but takes the switch
states from the query cache first. The page no longer dehydrates the cache, so after a soft navigation within the
query's 60-second `staleTime`, a change made in another tab or device shows in the order but not yet in the switches.
**Clearing condition:** the switches are seen disagreeing with the saved state, or the page writes its server read into
the cache when it is newer than the cached copy.

### SWEEP-F16 — A model toggle cancels an in-flight preferences fetch, including a refresh the user started
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`components/settings/models-table.tsx::ModelsTable` awaits `cancelQueries` on the shared `getModelPreferences` key before its optimistic write (the documented TanStack pattern). A refresh the user clicked just before toggling, or the hydrated first fetch `ChatModelsProvider` waits on, is cancelled; the post-settle refetch restores the data, with no message about the dropped refresh.
**Clearing condition:** a lost refresh is seen, or the toggle stops cancelling fetches it did not start.

### SWEEP-F17 — The lint rule for the request-time barrier misses several ways to bypass it
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`apps/chat/biome.jsonc` restricts `getQueryClient` from `trpc/server` outside `lib/request-session.ts` and the (chat) layout. It cannot see a new `getQueryClient()` inside the allowed layout, `getRequestQueryClient()` placed inside a `Promise.all`, or a server component reaching tRPC through the exported `trpc` proxy or `HydrateClient`; any of these can bring back `blocking-prerender-current-time`.
**Clearing condition:** a structural check (ast-grep in `verify`) covers these, or the tRPC context gets a barrier that does not loop the dev server.

### SWEEP-F18 — Each request looks the session up twice
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`lib/request-session.ts::getRequestSession` and `trpc/init.ts::createTRPCContext` each call better-auth's `getSession`; with a stale cookie cache that is two session reads per (chat) render. Both ways of sharing one lookup made the Next 16.4.5 dev server reload pages in a loop (`.planning/codebase/CONCERNS.md`).
**Clearing condition:** a shared lookup is found that loads each page once on a clean dev restart.

### SWEEP-F19 — Pages that only need the session also load the tRPC router
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`lib/request-session.ts` imports `getQueryClient` from `@/trpc/server` for `getRequestQueryClient`, so the login, device-login and project screens pull the router graph into their server bundles. Its two other homes looped the dev server (71 and 51 reloads of `/`).
**Clearing condition:** a home for `getRequestQueryClient` outside this module loads each page once on a clean dev restart.

### SWEEP-F20 — The models page passes the request-time barrier twice
**Raised:** 2026-11-13, `fix/next-16-4-render-errors-261112`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`app/(chat)/settings/models/page.tsx::readInitialPreferences` awaits `getRequestSession()` (to skip the protected read for signed-out visitors) and then `getRequestQueryClient()`, so `connection()` is awaited twice. Harmless (it is idempotent); a simplification only.
**Clearing condition:** the page is next edited.

### SWEEP-F21 — Billing and agent comments cite ai@6.0.219 behaviour that was not re-checked on 6.0.323
**Raised:** 2026-11-13, `fix/dependabot-minor-patch-261112`, code review of the AI SDK 6.0.323 bump. **Status:** OPEN (low)
Comments in `apps/chat/lib/credits/main-chat-usage.ts`, `apps/chat/app/(chat)/api/chat/route.ts`,
`apps/chat/lib/ai/followup-suggestions.ts`, `apps/chat/chat.config.ts`, `apps/chat/lib/config-schema.ts` and
`apps/chat/tools/platform/deep-research/researcher-agent.ts` give the reason for a charge or a limit as `ai@6.0.219`
behaviour (when a stop is charged and in what order the abort reaches the stream, `ToolLoopAgent`'s default step count,
`convertToModelMessages` part handling). The bump to 6.0.323 did not re-check any of them.
**Clearing condition:** re-run each cited mock-model check on 6.0.323 (the stop-and-charge ordering in
`main-chat-usage.ts` and the route first), then correct the comment or the code and update the version the comment cites.

### SWEEP-F22 — A reload after a stream ended gets its finished message as one transient data part, not as a UI-message stream
**Raised:** 2026-11-13, `fix/dependabot-minor-patch-261112`, code review of the AI SDK 6.0.323 bump. **Status:** OPEN (low)
`apps/chat/app/(chat)/api/chat/[id]/stream/route.ts::appendMessageResponse` answers a reload after the stream already
ended with a one-shot stream that carries only a transient `data-appendMessage` part, no `start`, parts or `finish`;
`hooks/use-complete-data-part.ts` puts the real message into the chat. Since `ai` 6.0.323 rebuilds a resumed response
from empty state, the SDK finishes that resume with a part-less assistant message under a fresh id, which
`onFinish` would add to the tree and the cached list. The mitigation today is the guard at the top of `onFinish` in
`apps/chat/components/chat-sync.tsx` (a part-less assistant message the chat never held is dropped). A `start` chunk
alone does not replace it: the SDK would write a part-less copy over the stored message and finish with it under the real id.
**Clearing condition:** the route replays the finished message as a real UI-message stream (`start` with the stored id,
its parts, `finish`), so the SDK rebuilds it like any replay; then remove the guard.

### SWEEP-F23 — The root `.env.example` does not name the Vercel Blob variables
**Raised:** 2026-11-13, `fix/files-sdk-3-261112`, `/code-review` (high) of the files-sdk 3 update.
**Status:** OPEN (low)
This branch adds `BLOB_READ_WRITE_TOKEN` and `BLOB_STORE_ID` to `apps/chat/lib/env-schema.ts` and `BLOB_STORE_ID` to `turbo.json`, and check-env names both options, but the root `.env.example` has no Blob entry (`.claude/rules/env-config.md` wants one in the same change). Agents cannot edit that file; the owner adds the lines from the pull request description.
**Clearing condition:** the root `.env.example` lists both options.

### SWEEP-F25 — The "Answering:" label shows for a criterion the prompt did not use
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`components/user-message.tsx::TargetNote` labels any stored criterion id, but `lib/phases/runtime.ts::resolveTarget` honours only an id of the current phase. If the phase advances in `after()` while a target from the old phase is armed, the message shows "Answering: X" although the interviewer never saw it.
**Clearing condition:** the label is seen on a message whose target was dropped, or the bubble learns which phase the message was sent in.

### SWEEP-F26 — The double-send guard works around the store's lagging status instead of fixing it
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`lib/send-draft-chat-submission.ts` keeps a module-level send-flight registry because `lib/stores/base/use-chat.ts` mirrors the chat status into the store through an effect plus `requestAnimationFrame`. Every sender has to opt in (`useSendFlight`); a new sender that does not can double-send.
**Clearing condition:** the store sets `submitted` synchronously in a store-level `sendMessage`, and the registry is removed.

### SWEEP-F27 — The prompt can repeat the fieldwork rule two or three times
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
For an offline-only criterion target, `lib/phases/directive.ts::targetLines` and `fieldworkPlanLines` both say never to ask for or accept an on-the-spot number, and under a `fieldwork-required` obstacle `FIELDWORK_INSTRUCTION` says it too. Costs prompt tokens and gives the model overlapping instructions.
**Clearing condition:** one paragraph carries the rule when more than one would render.

### SWEEP-F28 — Code comments and the prompt use words the glossary rules out for a criterion target
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`CONTEXT.md` says a criterion target is not a "mark" or a "claim", yet `lib/db/schema.ts`, migration `0054`, `docs/DATABASE.md` call it "a claim about intent" and the prompt in `lib/phases/directive.ts::targetLines` says the founder "marked" the message.
**Clearing condition:** the wording is made consistent (the prompt sentence changes only with a paid check of the reply). `lib/phases/directive.test.ts` ("criterion target") pins the phrase "The founder marked their latest message", so the rewording also updates that test.

### SWEEP-F29 — The criterion-target id shape is written out by hand in several places
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`lib/ai/types.ts` (`TARGET_CRITERION_ID_PATTERN` plus a redundant `.max()`), the CHECK in `lib/db/schema.ts`, migration `0054` and `docs/DATABASE.md` each repeat `^[a-z0-9-]{1,64}$`. Widening one without the others makes `chatMessageToDbMessage` accept a value the CHECK refuses, which fails the whole save.
**Clearing condition:** the schema CHECK is derived from the constant, or the shape changes and all copies move together.

### SWEEP-F30 — Every chat event re-renders all checklist rows
**Raised:** 2026-11-13, `feat/gate-criterion-target-prompt-261113`, `/code-review` (high), final round (the round cap applied).
**Status:** OPEN (low)
`components/phase/gate-verdict-card.tsx::useCriterionActions` subscribes `ChecklistBody` to the last message id and the chat status, which it needs only at click time, and returns a new actions object each render, so each send step re-renders the 8 to 10 rows.
**Clearing condition:** a measured slowdown, or the handler reads the last message id from the store at click time and the actions are memoised.

### SWEEP-F31 — The registry's retrieve-url item calls the Firecrawl v1 API on an unpinned dependency
**Raised:** 2026-11-14, `fix/firecrawl-js-4-261114`, while upgrading `@mendable/firecrawl-js` to 4.
**Status:** OPEN (low, pre-existing)
`packages/registry/items/retrieve-url.json` embeds a tool that default-imports the client and calls `scrapeUrl` and `extract`, and it declares `@mendable/firecrawl-js` without a version. The current release's default export is the v2 client, which has neither method, so a project scaffolded with that item breaks however this repo's own pin moves. The tool's source file is no longer in the repo, so the item cannot be rebuilt from it.
**Clearing condition:** the item is rewritten against the v2 client (`scrape`) with a pinned major, or removed from the registry.

### SWEEP-F33 — `next dev` logs an error for `/device-login` while the desktop app is off
**Raised:** 2026-11-17, `chore/better-auth-1-7-261117`, browser check of the better-auth upgrade.
**Status:** OPEN (low, pre-existing, dev only)
With `desktopApp.enabled: false`, `app/(auth)/device-login/page.tsx::DeviceLoginRoute` calls `redirect("/login")` before any auth code runs, and `next dev` logs `Route "/device-login": Could not validate \`instant\` because an error prevented the target segment from rendering` with `NEXT_REDIRECT` as the cause. The page still answers and redirects; the log line is noise that hides real instant-validation errors.
**Clearing condition:** the redirect moves where instant validation does not see it (for example the proxy, or a `notFound()` the route opts out of validating), or the desktop app is turned on.

### SWEEP-F36 — After a Stop, the saved reply is longer than the one on screen until the next load
**Raised:** 2026-11-17, `fix/stop-resumed-reply-261117`, browser check of the SWEEP-F35 fix on Claude Sonnet 5.5.
**Status:** OPEN (low; display only, nothing is lost)
The server keeps generating until it sees the Stop and then saves what it has, while the chat on screen keeps what had arrived when Stop was pressed: a plain Stop showed 751 characters and saved 1,055; a Stop after a reload showed 1,019 and saved 1,317. Nothing re-syncs a live chat with the saved message (`hooks/chat-sync-hooks.ts::useSaveMessageMutation` writes only the client cache, and its refetch of `getChatMessages` does not reach a running chat), so the extra text appears only after a reload. The same gap leaves a reply that ended on an error or a dropped connection marked live in the tab (its `activeStreamId` from `start`, no stopped marker) until the next load from the database: pre-existing for a reply that was never resumed, and since the SWEEP-F35 fix also for a resumed one, where the empty placeholder used to be put back instead (blank, and also marked live).
Found by the code review of the SWEEP-F35 fix, all pre-existing or no worse than before it, none reproduced in the browser:
- A resumed reply that ended on an error or a drop is now also written to the message tree and the cached list with its `activeStreamId` and no stopped marker, so a sibling switch away and back resumes it again, rebuilding the text from empty. Before the fix the tree held the empty placeholder, which resumed the same way.
- For a signed-in user, `hooks/chat-sync-hooks.ts::useSaveMessageMutation`'s `onSettled` refetches `getChatMessages` straight after a Stop. If that lands before the server has saved the stopped reply, the cache gets the empty placeholder back, and a chat opened again from that cache shows the reply blank and resumes it.
- On a tie (as many parts and as much text) `components/chat-sync.tsx::ChatSync` keeps the stored copy, even when the replay's tool or data part moved forward in place. A tool result can then go back a state after an error or a drop.
- The comparison rests on a rule stated only in a comment: the database never holds a resumable row with parts (`app/(chat)/api/chat/route.ts::executeChatRequest` saves the row empty; `persistFinishedAssistantMessage` writes the parts and clears `activeStreamId` together). A future checkpoint or reused-row path that saves parts mid-stream would make `isFurtherAlong` compare copies of different shapes.
**Clearing condition:** after a stream ends early, the live chat takes the server's saved copy of that message (or the server stops writing at the Stop), checked in the browser by comparing the text on screen with the saved `Part` rows after a Stop. The review's proposal: once a resume ends early, fetch the finished message the way a reload does (`app/(chat)/api/chat/[id]/stream/route.ts` returns it as `data-appendMessage` once `activeStreamId` is cleared, and `hooks/use-complete-data-part.ts::useCompleteDataPart` replaces it in place). That would also clear SWEEP-F37 and the tie case above, and `isFurtherAlong` would no longer be needed.

### SWEEP-F37 — A Stop pressed before a resumed reply's first chunk leaves it looking live
**Raised:** 2026-11-17, `fix/stop-resumed-reply-261117`, code review. **Status:** OPEN (low, pre-existing; read from code, not reproduced)
After a reload mid-reply, a Stop pressed before the resume's `start` chunk arrives ends the replay with a fresh id and no parts, so `components/chat-sync.tsx::ChatSync`'s `onFinish` returns at its first guard. The empty placeholder keeps its `activeStreamId` with no `streamStopped` mark, and since `resumedKeyRef` already holds its key nothing resumes it: it looks live and empty until the next reload.
**Clearing condition:** a Stop during a pending resume marks the reply being resumed as stopped (checked in the browser by pressing Stop right after a reload mid-reply).

### SWEEP-F38 — Three hand-written copies of "replace a message by id, else append"
**Raised:** 2026-11-17, `fix/stop-resumed-reply-261117`, code review. **Status:** OPEN (low, cleanup)
`lib/stores/with-threads.ts::addMessageToTree`, `hooks/use-complete-data-part.ts::useCompleteDataPart` and `hooks/chat-sync-hooks.ts::useSaveMessageMutation` each find a message by id in a `ChatMessage[]` and replace or append it. A later change to one (keeping order, merging metadata) can drift from the others.
**Clearing condition:** one shared helper used by all three, with their callers' behaviour unchanged.

### SWEEP-F39 — Retry on a reply with no usable stored model says "Cannot determine which model to retry"
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review. **Status:** OPEN (low, pre-existing)
When neither the assistant reply nor its parent founder message names a usable model (`getAllMessagesByChatId` writes `""` for a stored `selectedModel` that fails `isSelectedModelValue`), `lib/chat-tree-actions.ts::getRetryMessageInput` returns `model_not_found` and `components/retry-button.tsx::RetryButton` shows "Cannot determine which model to retry". Main does the same. On such rows the message editor gets no model override and uses the global default.
**Clearing condition:** Retry on such a reply uses the composer's current model, as it already does for a model the catalog dropped.

### SWEEP-F40 — A report cut off mid-document says "nothing was saved" while a partial document was saved
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, live deep-research run on Claude before the report-cap fix. **Status:** OPEN (low, pre-existing)
When the report model reaches its output cap while streaming the `createTextDocument` input, the call never completes, so `tools/platform/deep-research/report-outcome.ts::describeMissingReportDocument` sees no tool call and says the model ended "without ever calling createTextDocument, so nothing was saved". The chat route's dead-input-stream salvage (`lib/artifacts/text/salvage.ts`) meanwhile wrote a document titled "[PARTIAL — stream died] …" and the `createTextDocument` part says so, so the same reply contradicts itself. Seen once: 15,584 characters saved as a partial document while the research result said nothing was saved.
**Clearing condition:** the deep-research outcome notices a started but unfinished `createTextDocument` (or the salvaged partial document) and says a partial document was saved.

### SWEEP-F41 — The deep-research token budgets for Claude use an unmeasured 1.3 ratio, and the other prompts use none
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review. **Status:** OPEN (low, not reachable on the 1M window with today's logs)
`tools/platform/deep-research/compression-input.ts` scales the o200k token count by a working figure for Claude's tokenizer (`CLAUDE_TOKENS_PER_O200K_TOKEN`), not measured on this repo's text. The clarify, brief and final-report calls in `tools/platform/deep-research/pipeline.ts` still use `truncateMessages` with the unscaled o200k count against the same Claude window. A log that is mostly CJK text, URLs or encoded data can count more than the figure allows and be refused as too long, which loses that topic's findings.
**Clearing condition:** the ratio is measured on real research logs (or the provider's token-count endpoint is used), and every deep-research prompt that is cut to a budget uses it.

### SWEEP-F42 — Haiku 5.5's long-context price tier is chosen per accumulator entry, and nothing enforces one request per entry
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review. **Status:** OPEN (low, no caller does this today)
`lib/credits/cost-accumulator.ts::rateFor` picks the 5x rate for a Haiku 5.5 entry whose `inputTokens` is over 100,000. That is right for one request per entry; a caller that records a summed multi-step `totalUsage` against that model would price every step at the high tier and overcharge about five times. Every current Haiku caller records per step.
**Clearing condition:** per-request usage is carried into `addLLMCost` (or a guard test fails when a caller passes a multi-step total for a model with tiers).

### SWEEP-F43 — A declined persona-generator call is still reported as "the persona generator call failed"
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review of the declined-call fix. **Status:** OPEN (low)
`lib/personas/generate.ts::generatePersona` has one generic catch, so a `DeclinedCallError` from `lib/phases/model-adapters.ts::generateReportingUsage` is logged under `generator-call-failed` and the fail-closed artifact says the call failed. It stays fail-closed and is charged.
**Clearing condition:** a branch on `isDeclinedCall` with its own log stage and "the model declined" wording.

### SWEEP-F44 — A declined fact extraction is only a log line, so a later BLOCK for "nothing established" points at the wrong cause
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review of the declined-call fix. **Status:** OPEN (low)
`lib/phases/runtime.ts` logs a declined extraction as a warning under `extract-declined` and stores nothing. The founder sees no sign of it, and the gate may then block on a missing criterion the founder did supply.
**Clearing condition:** the next gate question or the verdict card says the extraction step declined.

### SWEEP-F45 — A declined gate judge declines again on every later turn, and the founder-facing text promises a re-check that cannot succeed
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review of the declined-call fix. **Status:** OPEN (medium, new on Claude)
The judge reads the whole project transcript, so a decline caused by one early message repeats on every later turn, each call charged. `lib/phases/gate.ts` stores it as an ordinary `judge-incomplete` BLOCK whose next question says to edit the message that set it off, which only helps when the founder can tell which message that was. The fix agent did not mark the turn as declined because the judge's decline cannot be tied to one turn, and marking would also drop an answered reply from the chat model's history.
**Clearing condition:** a decline is recorded distinctly from `judge-incomplete`, the verdict says the whole conversation is re-read each turn, and a repeated decline is not retried silently.

### SWEEP-F46 — A structured reply with finish reason `content-filter` is discarded even when it parsed
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review of the declined-call fix. **Status:** OPEN (low, only when a non-Claude model is configured)
`lib/phases/model-adapters.ts::generateReportingUsage` throws `DeclinedCallError` for any call that ends with `content-filter`, also when the object parsed. For a configured non-Claude research or gate model whose filter flags an otherwise complete answer, a usable reply is thrown away and a research run ends as declined.
**Clearing condition:** the decline is keyed on the provider's own refusal signal, or only Claude is documented as supported for these calls.

### SWEEP-F47 — The declined-step message says "no document to open" for a clarify step that never makes one
**Raised:** 2026-11-20, `feat/claude-gateway-261117`, code review of the declined-call fix. **Status:** OPEN (nit)
`tools/platform/deep-research/report-outcome.ts::describeDeclinedStep` always ends "so nothing was saved and there is no document to open", and its finish-reason text is fixed instead of read from the call.
**Clearing condition:** the "no document" clause is built only for the report step, and the real finish reason is printed.

### SWEEP-F48 — A failure after the idea test creates its project makes a retry create a second project
**Raised:** 2026-11-20, `feat/ideagate-selfhost-261120`, code review. **Status:** OPEN (low)
`components/chat/use-start-idea-test.ts` creates the project first, and `components/chat/idea-start.tsx::IdeaStart` treats any later throw (the opening model, the draft submission, `sendMessage`) as "could not create a project" and clears its latch, so the next Enter creates another project for the same idea and the first stays in the sidebar.
**Clearing condition:** the created project id is kept so a retry reuses it, or a failure after creation opens `/project/<id>` instead.

### SWEEP-F49 — The idea-test send is not registered as a send flight
**Raised:** 2026-11-20, `feat/ideagate-selfhost-261120`, code review. **Status:** OPEN (low)
`components/chat/use-start-idea-test.ts` sends without `lib/send-draft-chat-submission.ts::trackSendFlight`, so the project chat's composer sees no send in flight for the first frames after the route changes, and an Enter or gate-card click in that window can send a second turn.
**Clearing condition:** the hook registers the send as `useSendDraftChatSubmission` does, or `useStartProvisionalChat` takes an optional project id and the copied send steps are removed.

### SWEEP-F50 — The `/?modelId=` link is ignored by the new home screen
**Raised:** 2026-11-20, `feat/ideagate-selfhost-261120`, code review. **Status:** OPEN (low)
`components/chat/chat-route-host.tsx::getOverrideModelId` still reads the model from the URL on the home route, but the idea box has no model selector and the project chat starts on the configured interviewer model.
**Clearing condition:** the link's model reaches the idea test, or the home screen opens the plain chat when the link names a model.

### SWEEP-F51 — `formatCreditBalance` has no caller and its test keeps it
**Raised:** 2026-11-20, `feat/ideagate-selfhost-261120`, code review. **Status:** OPEN (low, needs the owner)
`lib/credits/format-credit-balance.ts` and its test are unused since the balance display was removed. `scripts/test-integrity.sh` fails a deleted test file unless the pull request carries the `test-removal-approved` label.
**Clearing condition:** both files are deleted in a pull request that carries that label.

### SWEEP-F52 — A malformed project id shows an error page on the project screens instead of "not found"
**Raised:** 2026-12-21, `feat/listings-261221`, code review. **Status:** OPEN (low)
`components/project/project-facts-screen.tsx`, `project-phases-screen.tsx` and `project-simulation-screen.tsx`, and the Canvas screen through `lib/project/canvas-data.ts::loadProjectCanvas`, pass the address's id straight to `lib/db/queries.ts::getProjectById`, and Postgres throws on an id that is no uuid. The For sale screen checks it first.
**Clearing condition:** those four screens answer a malformed id as they answer an unknown one, or `getProjectById` does it for every caller.

### SWEEP-F53 — A phone cannot open the menu from the older project screens
**Raised:** 2026-12-21, `feat/listings-261221`, while building the For sale screens. **Status:** OPEN (medium)
Facts, Phases, Canvas and Simulation have no `SidebarTrigger`, and below the sidebar's breakpoint the sidebar is a drawer, so the only way out is the browser's back button. They also stop 52px short of the window. `components/screen-frame.tsx::ScreenHeader` shows the button that is missing.
**Clearing condition:** the four screens have the menu button on a phone and use the full height.

### SWEEP-F54 — `bun run build` empties the registry's `retrieve-url` item in the working tree
**Raised:** 2026-12-21, `feat/listings-261221`, seen after the pre-push build. **Status:** OPEN (medium)
`packages/registry/build.ts` rewrites `packages/registry/items/retrieve-url.json` with no files and no dependencies, because it finds no source for that tool. A `git add -A` after a build would commit the emptied item, and the CLI would then install a tool without code.
**Clearing condition:** the build leaves the committed item as it is, or fails when an item has no source files.

### SWEEP-F55 — The last fixes to the marketplace search were not reviewed on their own
**Raised:** 2026-12-21, `feat/listings-261221`, push gate (round cap). **Status:** OPEN (low)
Six files under `apps/chat/lib/listings/` changed after the last code review, to fix its five findings: `words.ts`, `http.ts` and `adapters/{acquire,shared,sideprojectors,trustmrr}.ts`. No finding is open. Lint, types, the unit tests and a scenario script over the reviewed cases passed on the final code.
**Clearing condition:** a code review covers those six files, or the next change to them is reviewed together with them.

### SWEEP-F56 — No security review has covered the marketplace search
**Raised:** 2026-12-21, `feat/listings-261221`, push gate (round cap). **Status:** OPEN (medium)
`app/actions/scan-listings.ts` and `lib/listings/` send founders' words and operators' keys to other sites and show sellers' text. The code reviews looked at ownership checks, links, prompt injection and keys in messages, but `/security-review` was not run.
**Clearing condition:** `/security-review` runs over those files and its findings are fixed or registered.

### SWEEP-F57 — A fact card on the project canvas cuts its own text
**Raised:** 2026-12-21, `feat/idea-origin-safeguards-261221`, seen in the browser during the review. **Status:** OPEN (low)
When a fact's value needs two lines, the card cuts the title and the second line of the value, on desktop and phone, for every fact (`components/canvas/canvas-nodes.tsx::NodeShell`). From the code, not measured: every card has one fixed height (`lib/ultraplan/graph.ts::NODE_HEIGHT`, 112), which is less than a fact card with two value lines needs.
**Clearing condition:** a fact card with a two-line value shows its title and both lines in full, on desktop and phone.

### SWEEP-F58 — The Reddit keyword search does not know the archive's "Query timed out"
**Raised:** 2026-12-21, `feat/idea-sidecar-261221`, review of the sidecar reads. **Status:** OPEN (low)
The archive's README names that message; `sources/arctic_shift.py::_is_overload` matches only "timeout" and "slow down". In the keyword search it therefore reads as a rejected query (or an error), starts no pause, and the next subreddit is asked at once. The keyword-free read and the community check handle it (`::_as_timeout`); the search was left alone so that a request without the new options answers as before. Not seen live.
**Clearing condition:** the search uses the same test, with a case for it.

### SWEEP-F59 — A request the Reddit archive never answers does not pause the keyword search
**Raised:** 2026-12-21, `feat/idea-sidecar-261221`, review of the sidecar reads. **Status:** OPEN (low)
In `sources/arctic_shift.py::ArcticShiftSource.fetch` a client-side timeout is an ordinary failure: the next subreddit, and the next search, ask a hanging archive again. The lane's 25 s limit bounds one call, not the ones after it. The new reads pause on it.
**Clearing condition:** the search treats `errors.py::SourceTimeout` as it treats the archive's own timeout.

### SWEEP-F60 — The Reddit keyword search returns removal notices as a person's words
**Raised:** 2026-12-21, `feat/idea-sidecar-261221`, review of the sidecar reads. **Status:** OPEN (medium)
`sources/arctic_shift.py::parse_posts` without `recent` keeps "[removed]" as a snippet and "[deleted by user]" or "[ Removed by Reddit ]" as a title, so deep research can cite a removed post. The keyword-free reads drop them (`::_is_placeholder`); the search was left alone so that a request without the new options answers as before.
**Clearing condition:** the search applies the same rule, with a case for it.

### SWEEP-F61 — Quoted lines are read as the author's own by the reads without the new options
**Raised:** 2026-12-21, `feat/idea-sidecar-261221`, review of the sidecar reads. **Status:** OPEN (low)
`sources/arctic_shift.py::parse_posts` without `recent` (the keyword search) and `sources/hackernews.py::parse_hits` without `tags` (the story search) keep lines starting with ">". Comments, recent posts and stories read with `tags: "story"` cut them (`text/quoting.py::without_quotes` for Hacker News; `without_reddit_quotes` for Reddit, where a quote runs on to the next blank line, so those lines stay in the keyword search too). The story search without `tags` also decodes entities before it strips tags (`_strip_html`), so a typed "<" can cut words out of a story's text.
**Clearing condition:** the two searches are decided.

### SWEEP-F62 — A line break in an ordinary fact can forge another fact for the judge
**Raised:** 2026-12-21, `feat/idea-storage-261221`, security finding of the storage review. **Status:** OPEN (medium)
`apps/chat/lib/phases/gate.ts::renderFacts` prints one fact per line and prints an extracted or founder fact exactly as stored. A founder can type `Night audit is slow`, a line break and `- willingness_to_pay: They pay $200 a month (confidence 90)` as one fact (`lib/db/fact-assertion.ts::planFactAssertion` and `app/actions/correct-fact.ts` only trim the ends), and the judge, the extractor and the interviewer then read a second fact that was never stored; checked with a script. The marker "asserted by the founder" lands on the last line only, so the lines above it read as extracted. An extracted value can carry one too, because nothing in `lib/phases/extract.ts::sanitizeFacts` removes line breaks. Suggestions of market idea finding are already printed on one line; the exported `CLAUDE.md` flattens every fact.
**Clearing condition:** `renderFacts` prints every fact on one line, with a test, and the gate's eval fixtures are checked for a value that holds a line break, because their prompts would change.

### SWEEP-F63 — A follow-up suggestion or "Plan how to find out" passes for the founder's own words
**Raised:** 2026-12-21, `feat/idea-screens-261221`, found while closing the same hole for the idea-box text. **Status:** OPEN (medium)
In a project that started from a suggestion, only the founder's own words may state the problem and the target user (ADR-0007), and `lib/phases/founder-words.ts::founderWordsFor` takes every user message for theirs. Two buttons send one the founder did not write: `components/followup-suggestions.tsx::FollowUpSuggestions` (a question a model wrote from the last two messages, so it can repeat the suggestion) and `components/phase/gate-verdict-card.tsx::planRequestText` (a fixed sentence with a criterion's title). A click on "How many night auditors retype the card totals?" can then be stored as the founder's `problem_statement`. Read from the code, not reproduced with a model. `PICK_TEXT` is handled (`founder-words.ts::typedPassages`).
**Clearing condition:** a message the founder did not type is marked as such where it is sent and stored, and `lib/phases/runtime.ts::toTranscript` or the guard leaves it out in a guarded project, with a case in `extract.test.ts`.

<!-- Entry shape:
### SWEEP-F1 — <one-line title>
**Raised:** YYYY-MM-DD, <branch / context>. **Status:** OPEN
<facts, risk, `file::symbol`>
**Clearing condition:** <what resolves it>
-->

**Closed**
- SWEEP-F35 — Stop on a reply resumed after a reload blanks its text on screen. Raised 2026-11-17, browser check after #31. Closed 2026-11-17, `fix/stop-resumed-reply-261117`: `components/chat-sync.tsx::ChatSync` puts the reply the resume started from back only when the replay did not certainly get further (`isFurtherAlong`: more parts, or as many parts and more text), so the empty placeholder a reload resumes from never replaces a replay that rebuilt text, and the cached message list replaces a message by id instead of adding a second copy (this holds only until the `onSettled` refetch of `getChatMessages` lands; see SWEEP-F36). Checked in the browser on Claude Sonnet 5.5: a Stop after a reload kept 1,019 characters on screen (blank before the fix); a plain Stop kept 751; a dropped connection during a resumed reply (the stream cut with a `TypeError`) kept 1,922 and showed the error card; each saved reply was written by the server, not by the client. An error ending without a dropped connection takes the same branch (read from code). Not reached in the browser: a copy this tab recorded that is further along than a later replay (needs a drop, a sibling switch and a Stop); a tie keeps that copy, as before.
- SWEEP-F34 — The `overrides` block in `apps/chat/package.json` has no effect. Raised 2026-11-17, `chore/pin-node-types-261117`. Closed 2026-11-17, `chore/root-overrides-261117`, by deleting both entries (`bun.lock` unchanged). Bun reads `overrides` from the root manifest only, and with the entries tried there it refuses the nested form (`warn: Bun currently does not support nested "overrides"`), so the `evalite` entry cannot work anywhere; `bun install` already links evalite's optional `ai` and `better-sqlite3` peers to the app's own copies (`ai` 6.0.328, `better-sqlite3` 12.8.0). The `commander ^14.0.0` entry came from the ChatJS import, and no manifest here depends on commander 14: at the root it would have forced `@chat-js/cli` and `files-sdk` (both `^15`) down to 14.0.3 and re-pointed `katex` and `d3-dsv`, so it was deleted rather than moved. Not covered: nothing guards against a later lockfile refresh nesting a second `ai` under `evalite`.
- SWEEP-F32 — A criterion target sent before a verdict or after a PASS reaches the prompt without its rules. Raised 2026-11-17, `chore/guard-tests-261117`. Closed 2026-11-17, `chore/close-f32-261117`, as a wrong diagnosis, with no code change: `lib/phases/gate.ts::decideGate` turns any open advisory criterion into WARN, so a judged PASS has every criterion met and its card offers no row actions; a WARN after the last phase goes to `lib/phases/directive.ts::warnedDirective`, which already renders `targetLines`. In `openingDirective` and `passedDirective` the target is not rendered at all, so it never reaches the prompt without its rules. Not checked: a PASS from `gate.enabled === false`, which has no judged criteria.
- SWEEP-F24 — No test guards the rule that a file read is never redirected to a provider link. Raised 2026-11-13, `fix/files-sdk-3-261112`. Closed 2026-11-17, `chore/guard-tests-261117`: every test in `lib/file-content-response.test.ts` reads from a store that declares signing, so a redirect in `createFileContentResponse` on the owner, shared-chat or Range path fails its status, and an `afterEach` fails any read that asked the adapter's `url` for a link. Not covered: a redirect added in the route or the proxy ahead of that function.
