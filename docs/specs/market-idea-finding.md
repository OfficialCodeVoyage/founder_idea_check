# Spec — Market idea finding (2026-11-12, updated 2026-12-21)

Status: approved by the owner on 2026-12-21 and being built in the order at the end, with the flag off. Checked that day
against `main` at #51, which holds the businesses-for-sale work this reuses (`lib/listings/`, ADR-0006). Code name
`idea-finding`, never "discovery" (`lib/phases/definitions-discovery.ts` is customer discovery). Paths are under
`apps/chat/` unless they say otherwise.

**Goal:** a founder who knows a market but has no idea types it ("hotels"), gets 5–10 ranked problem candidates, each
backed by verbatim public quotes with links, picks one, and starts a new project at phase 1.
**Users / trigger:** a signed-in founder with no project yet, from a "Find a problem" sidebar entry beside "Businesses
for sale". **Not a phase:** `lib/phases/definitions.ts` refuses an intake phase, because a gate that cannot refuse
teaches that gates are decoration. Idea finding has no gate; the new project's gate starts from zero.

## User flow (hotels)
1. The founder types `hotels` (1–200 chars). The form says a run takes 2–5 minutes and costs a few cents on their own
   API keys. If Reddit is off (the default) it says so first, with the line that turns it on.
2. **Plan:** one model call names who works there (front-desk agent, night auditor), 8 pain queries ("night audit takes
   hours") and up to 10 subreddits, each checked in code before use (r/hotels: 34,771 members). `plan.ts::readPlan`
   keeps at most 6 roles and 8 queries (60 and 100 characters), each once whatever its case; an empty or longer entry is
   dropped, not cut. A community's name is taken out of "r/hotels/", "reddit.com/r/hotels" or a whole link, only names
   the sidecar reads are kept (2–21 characters, no `u_…` profile), and the limit of 10 comes after that.
3. **Harvest → analyse → synthesise** (below) in one server action, while the form shows a waiting state.
4. **Browse:** 5–10 ranked cards with statement, target user, F×I×W×P and band, thread and community counts, and 3–6
   quotes with source, date and link (fewer cards only with a written reason), then the lane report.
5. **Pick:** opens the home screen's idea box with a short text that contains neither the statement, the target user nor
   the market (`pick-text.ts::PICK_TEXT`). Start creates a Project named after the market and the rank ("Hotels,
   problem 3"), with facts `problem_statement` and `target_user` of origin `idea-finding`. Its first chat asks the founder
   to restate both in their own words and to plan interviews. The founder can add to the text. The pick holds only while
   the box still says "I picked a problem from public posts."; without that sentence Start makes an ordinary project, and
   the box says so.

## Scope
**In (v1):** one market per run; posts and comments from Arctic Shift and Hacker News; two tables; run and pick screens;
a third fact origin; flag `features.ideaFinding` (default false; `ai.tools` is for what the chat model can call).
**Out (v1):** a phase or gate; a run limit; changing `lib/signals/audience.ts::COMMUNITY_TABLE` (no row of 5 matches
hotels) or deep research's HN lane; `web-keyless` quotes (snippets from sites whose terms forbid scraping); Greenhouse
and BLS (v2); every "avoid" source; comparing markets; scheduled re-runs; quotes as gate evidence.

## Reuse, do not build a second one
| Need | Use |
|---|---|
| Engine shape: injected calls, a time limit per step, never throws | `lib/listings/scan.ts::runListingScan`, `lib/utils/time-limit.ts::withTimeLimit` |
| Untrusted text in a prompt, answers by reference number | `lib/ai/model-call.ts::asPromptData`, `lib/listings/match.ts::judgeListings` |
| Model calls, effort, model knob | `lib/ai/structured-call.ts::createStructuredCall`; call path `ideaFinding` (low effort) and `ai.workflows.ideaFinding`, added everywhere `listings` is (`CALL_EFFORT`, `CALL_PATH_OPTIONS`, `lib/config-schema.ts`, `lib/ai/gateway-model-defaults.ts`) |
| Spend | `CostAccumulator`, `chargeUsageTo`, `lib/credits/charge-spend.ts::chargeSpend` |
| Source gate, fetch, lane report | `tools/platform/deep-research/deployment-mode.ts::currentDeployment`, `runSignalHarvest`, `createSidecarSignalFetcher`, `describeLanes`, `ResearchLanes` |
| Why a source was not searched and what to set | the wording of `lib/listings/lane-notes.ts::offNote`, for `RESEARCH_ENABLED_SOURCES` |
| Stored result; "none" and "unreadable" kept apart | `lib/db/listing-queries.ts` (`UnreadableListingScanError`), `lib/db/storable-json.ts::toStorableJson`, `components/listings/latest-scan.ts` |
| Handing the pick to the idea box | `components/chat/idea-draft.ts::leaveIdeaDraft`, `components/chat/use-start-idea-test.ts::useStartIdeaTest` |

A helper private to a listings file moves to a shared file in the PR that first needs it; both features import it.

## How candidates are found (`lib/idea-finding/`; pure, with injected model and sidecar calls)
One awaited server action (`app/actions/idea-finding.ts::startIdeaFindingRun`) runs all of it, as for listings: no
stages, lease or polling, and nothing relies on `after()`. The steps are `run.ts::runIdeaFinding`, which never throws: a
step that fails ends the run with its name and a reason, and what part of a step missed is in the result.
- **Before anything is spent** the action checks the session, the flag, the market (1–200 characters, with a letter in
  it), the gateway's key, `OPENAI_API_KEY`, that a source is open and that the rubric file reads. The last check asks the
  sidecar's free `/v1/health` (`lib/signals/sidecar.ts::isSidecarRunning`, at most 5 s): when it does not answer, the run
  is `not-ready` and says how to start the service. Without it the plan would be paid for before that is known.
- **One run at a time for one user.** A second start for the same market gets the first one's answer, for another market
  "already running". The answer is kept for 3 s after the run ends, because Next.js sends a tab's server actions one after
  another: the second click of a double click arrives when the first run is over. This is held in the server's memory, so
  it does not cover two server processes or a restart.
- **Communities:** a new sidecar route `POST /v1/communities` (behind `require_caller` and the source gate) asks Arctic
  Shift's `/api/subreddits/search` about each proposed name (at most 10 a call); the app asks it with
  `lib/signals/sidecar.ts::createSidecarCommunityCheck`. One is kept only if it exists, is not
  `over18` and has ≥1,000 subscribers; dropped and unanswered ones are listed, and so is a user's `u_…` profile
  (dropped unasked).
- **Fetch:** per community, the newest posts and comments; HN per query; both from the last 12 months. It goes through
  `runSignalHarvest`, so the permission gate (`decideProviderGate`, `assert_permitted`) and url grounding
  (`ground_candidates`) apply unchanged. No new source id, only `options`:
  - `arctic-shift` `{subreddits: [one], kind: "posts"|"comments", recent: true}`: no keyword and one subreddit per call
    (the keyword search stops at two once one has found posts or failed, `_MAX_SUBREDDITS_PER_CALL`, so one list would
    not cover six). The window is the request's, cut to the 365 days before `date_to`. A comment gets the title
    "Comment in r/hotels", because `sanitizeSignals` drops a signal without one.
  - `hackernews` `{tags: "comment"}`: searches the comment text, takes `story_title` as title, and skips
    `matches_a_content_word` and the points floor (a comment has no points, so today's floor would drop every one).
  - `hackernews` `{tags: "story"}`: today's story search and rules. The engine sends it instead of no option, so that
    a story names its thread and counts as one with the comments under it, and its text comes without quoted lines.
  - those reads send a new optional `thread_id` (Reddit `link_id`, for a post its own id in the same `t3_` form; HN
    `story_id`; `DemandSignal.threadId`), and a request without these options sends none. An HN comment's link does not
    name its thread, so without it two comments in one thread would pass the two-thread rule.
  - near-duplicates of different threads or people are merged only when their words are the same, so that two people with
    one complaint are not counted once.
  - quotes are cut from comments, recent posts and HN story text read with `tags: "story"`, so a quoted complaint is
    not the quoter's. On HN a quote is a line that starts with ">"; on Reddit it goes on from such a line to the next
    blank line, and a spoiler line (">!text!<") is not one. Reddit's removal notices are not words either.
  - a request the archive rejects (400, 404, a 422 that is not a timeout) is `schema-drift` in the keyword-free reads
    and the community check, not `unavailable`: there is nothing to wait out.
- **Pace:** the archive is asked one call at a time, community by community in the plan's order, and nothing after 150 s,
  the check of the names included. A read that was sent is never repeated: after a failure the engine waits what
  `retry_after_seconds` says, or 60 s when a failure that may pass gives no number, and goes on with the next one. A
  rejected or unreadable answer (`schema-drift`) needs no wait. When a pause cut the check short, the names left
  unanswered are checked once more after it, the slow one last; without a pause none is asked again. A wait that would
  outlast the 150 s, or a refusal no wait can cure (403, disabled, no credential), ends the lane. HN is read beside it,
  also one call at a time, and given up after three failures in a row. Communities that were not reached are listed.
- **Time:** plan 20 s, reading 150 s, each use of the embeddings 20 s, classify 45 s, synthesise 40 s: 295 s, and at most
  5 s more for each step whose call does not stop when told. A call that is stopped is charged at the most it can have cost.
- **Caps (constants):** 6 communities, 100 signals per community and kind, 8 queries × 2 tags × 100 HN hits, so
  at most 2,800 signals, and all of them are compared with the queries: 2,808 texts took 2 s and 0.5¢. Of the relevant ones
  the 300 closest to a pain query are classified, the newest first only among equals. 15 themes are written up, 40 posts
  of each are shown, 10 candidates are listed. **Nothing is cut without a word:** `leftOut` counts the relevant signals
  that were not classified, and `gaps` names posts with a problem that no write-up was shown and candidates over the ten.
- **What can never be quoted is not read:** a bare headline or a signal without a thread is dropped before the embeddings
  (`verify-quote.ts::isQuotable`). Most HN stories are links and go here.
- **One complaint once:** before anything is classified, `score.ts::uniqueSignals` keeps one signal for each url and one
  for each run of words, without case or punctuation: a post's title and text together, a comment's text alone (its
  title says where it was said). Text with no words is nobody's copy. One person's post in three communities is one
  signal; four posts whose text is "Title says it all." under four titles stay four.
- **Relevance:** `text-embedding-3-small` via `lib/embeddings/provider.ts::getEmbeddingProvider`. A signal is kept when
  `max(cosineSimilarity(signal, query_i)) >= RELEVANCE_MIN` (0.35, measured: see "What the first runs showed"). Word
  overlap is not enough: of the first 10 HN comments for "hotel front desk software", 2 were on topic. A zero vector or
  one of another length is not kept. With no `OPENAI_API_KEY` the provider is null: the run refuses before it spends anything
  and names the variable.
- **Classify:** batches of 25. Per signal: `speaker` (`works-in-market`|`customer`|`vendor`|`unclear`), `pain` (one
  sentence), `span` (verbatim) and `levels` (1–5 per rubric dimension shown, using the bands in
  `prompts/persona/problem-validation-rubric.md`, read from that file). A signal with no pain is dropped. A batch that
  fails is counted in `gaps` as unread and the others carry on. A post the model named a problem for in an answer that is
  out of bounds (`span` not 20–300 characters, `pain` empty or over 300) is not used, and is counted in `gaps` too.
- **Cluster:** average-linkage clustering on each `pain` embedding: the two themes most alike on average become one while
  that average is `>= THEME_MIN` (0.45, measured). Largest first. Items are taken in the order of their signal's url, so
  the order they arrive in changes nothing; equal themes keep that order. The sidecar's `pipeline/cluster.py` is lexical,
  so it is not reused.
- **Synthesise:** one call for each theme of 3 or more signals; a smaller one can never have its three quotes. The model is
  shown at most 40 of them (number, speaker, pain, span) and answers with every problem that 3 or more share: for each up
  to 8 numbers, a statement (≤300 characters) and a target user (≤120). No post counts for two problems, and one problem
  that cannot be used does not lose the others. It writes no quote: the words are the `span` that classify copied from that signal, so a quote
  and the levels beside it come from the same reading. Fewer than 3 valid numbers mean "not a shared problem": that is an
  answer and not a failed call, and it is read before the texts.
- **Which quotes are kept:** at most 6 of the up to 8 that verified (`synthesise.ts::cutQuotes`). Every choice of them is
  put to `score.ts::rankCandidates`, so a problem is shown whenever some choice passes the rules for quotes, threads and
  speakers together. Of the choices that pass, the one with the most quotes is kept, then the one the model named first.
  When none passes, all 8 go on, so that the reason in `thinReason` is true of everything that was found.
- **No addresses** (`address.ts`): a statement or a target user with a web address, an e-mail address or a user's name
  (`u/name`, `@name`) is not used, and a quote with one is dropped.
  - A name, an ending of two or more letters and a slash is a link, whatever they are: "hotelfix.com/buy", "t.me/joe",
    "g.page/hotel", "wa.me/1555", "j.mp/x", "linktr.ee/joe". Without a slash a list of the plausible endings decides
    ("auditpro.io"), and "t.me", "m.me", "wa.me", "fb.me", "ig.me" and "g.page" always count, because "joe.t.me" is a
    whole address.
  - An ending that is also a word ("hours.so I left", "auditpro.shop") is refused in the two texts, which can become facts
    and which the model wrote, and in a quote only with a path after it.
  - Ordinary text stays: "e.g./i.e.", "11 p.m./midnight", "$3.50/night", "U.S./Canada", "24/7", and in a quote
    "Node.js/React". The price: a quote is lost when a slash follows a word that touches the full stop before it
    ("C.diff/MRSA", "St.Louis/Chicago").
  - Not seen: an address that is spelled out or broken up ("t dot me", "t[.]me", "t .me/joe"), a name on a messenger
    without "@", a telephone number, and a name of digits alone with an ending that is a word or on no list ("123.me/joe").
- **A site many people name can be quoted:** in a quote, and only there, a bare domain without a path is allowed when at
  least three threads of the run name it ("Booking.com" for hotels), because a name many people use is not one person's
  advert (`address.ts::findCommonDomains`). Threads are counted, not mentions, in the texts that `uniqueSignals` left,
  without case or "www."; a title, a link or an e-mail address names no site. The statement and the target user stay
  strict: the model is told to write "Booking". A quote is plain text and is never made a link.
- **What a run may say.** "No problem was found" needs 50 signals read (where Hacker News covers a market, about a third
  of them name a problem). With fewer, `thinReason` says how little was read and that this is no finding. It is also never said when the model saw a
  problem in an answer that could not be used: `thinReason` then says in how many posts. `gaps` names what neither a lane
  nor a community says: HN searches that failed beside others that answered, signals in a failed batch, answers that could
  not be used, problems that could not be written up.
- **When a source failed** (decided in `harvest.ts::Lane` alone): it was needed and did not answer, or not in time, so
  nobody knows what it holds. No post and such a failure end the run, and it is not stored.
  - A failure: a read or the check of the communities that failed or was not reached in time, and a check that left no
    community to read and at least one name without an answer (a 5xx, a timeout, a 403). The lane then says how many
    names that was, in the archive's own reason, and how many others are not worth reading.
  - No failure: the AI named no community, or every name was dropped, or the source is switched off. The lane report says
    so, and the run ends well and is stored with the dropped communities, also when no post came back.

## Scoring (code, never the model): `lib/idea-finding/score.ts::scoreCandidate`
```ts
// q = the candidate's verified quotes. A dimension counts only when ≥2 distinct threads show it; otherwise it is 1.
const level = (d: Dim) => { const qs = q.filter((x) => x.levels[d] !== undefined);
  return distinctThreads(qs) >= 2 ? Math.floor(median(qs.map((x) => x.levels[d]!))) : 1; };
const rubricScore = DIMS.reduce((p, d) => p * level(d), 1); // frequency·intensity·workarounds·wtp, 1..625
const band = rubricScore >= 250 ? "strong" : rubricScore >= 100 ? "promising" : "weak"; // the rubric's bands
const eligible = (c) => c.quotes.length >= 3 && c.distinctThreads >= 2 && worksInMarketQuotes(c) >= 2;
// order: rubricScore desc, distinctThreads desc, distinctCommunities desc, newest quote desc; keep 10
```
`q` holds one quote for each post or comment, and the same words once, whoever posted them, so "3 quotes" are three
items. Of two copies the one from somebody who works in the market is kept, then the one that shows the most levels, then
the newest. Communities are counted without case. `rankCandidates` applies the rule and the order; with fewer than 5 left,
`thinReason` says how many were proposed and how many each rule dropped (a candidate counts under the first it fails).
The band is worked out from the stored score and not stored.
Cards call it a "public-signal score", not a validation score; the gate never reads it.

## Verbatim quotes: `lib/idea-finding/verify-quote.ts::verifyQuote`
The model cites a reference number and some words (classify's `span`), never a url. **The founder always sees the whole
sentence:** the stored and shown quote is not the cited words but the sentence or sentences they stand in, as they stand
in the source.
"need a better tool" is shown as "We do not need a better tool.", and "5 hours" as part of "3–5 hours".

- **Finding them:** the signal must be one the model was given under that number, and the cited words (20–300 chars) must
  stand in `text` after `norm` (NFKC, straight quotes, collapsed whitespace, case kept), starting and ending at a word
  boundary as `Intl.Segmenter` sees words, so also in Japanese, Chinese and Thai. The first place they stand decides.
- **Whose words:** `text` is the title or the text of a post or story, each on its own, and the text alone for a comment.
  A title is its author's words only when the post has text of its own. Links (bare, `www.`, markdown, images, `<…>`),
  HTML entities and invisible characters are no text, nor is a line of up to 3 words beside a link ("Source: …"), nor
  the title again, with or without its links. Such a post may be a headline somebody else wrote: nothing in it can be
  quoted. Never quotable: a line that starts with ">" unless it is a spoiler (">!text!<", the author's own), a sentence
  that runs across such a line, the sidecar's "Post in r/…" title, and a signal with no thread, no web url or another
  source.
- **A title that runs on:** when the title ends in ":", ";", ",", a dash or "…", or the text starts with "…", or a
  capitalised title has no end mark and the text starts in lower case, neither the title nor the sentence that finishes
  it can be quoted.
- **Where a sentence ends:** THE RULE IS TO JOIN WHEN IT IS NOT CERTAIN. Showing more is harmless; showing less can drop
  a "not" and turn the meaning round. Only ".", "!", "?" and "。！？" end a sentence. A line break, a blank line, ";",
  ":" and a dash end nothing. For the Latin marks all of this must also hold:
  - a new sentence visibly starts: a capital, or a letter of a script without capitals. In a text typed wholly without
    capitals ("I" aside), any letter;
  - it is no pause ("..." or "…"), and stands outside brackets and quote marks; an odd number of straight double quotes
    joins everything from the first to the last;
  - it is in no list, and under no line that ends in ":" (both until a blank line followed by ordinary text);
  - what it ends is more than one word ("Do. Not. Ever."), and no "!" sits on a capitalised word in mid-sentence, which
    may be a name ("Yahoo!");
  - a full stop does not follow a listed abbreviation, a single letter, a short capitalised word ("Co", "Inc"), a word
    without a vowel ("Ltd", "hrs") or the number of a list item.
- **The 500-character cut:** in a snippet of 500 characters or more only what stands before the last certain sentence end
  is usable, and an unclosed bracket or quote mark holds everything after it.
- **Words:** an edge between a letter and "." or "_" also counts ("night.The", "_the audit_"); never one between two
  letters.
- **Length:** the sentences must be 20–300 chars as well. Longer is dropped, never cut.

A failing quote is dropped, never repaired; a candidate left with fewer than 3 is dropped and counted in `thinReason`.
Url, date and source come from the signal, so every link was fetched in this run; quoted signals stay on the run so the
check can be replayed.

**Where the rule cannot tell**, and a sentence can be shown without what came before it: in lower-case text, an unlisted
abbreviation with a vowel ("equip.") or a name ("yahoo!"); unmarked items under a colon, separated by blank lines; a
fragment after a full sentence ("We will not. Ever. Want that."); and a title with no end mark that the text's first
sentence, capitalised, goes on from.

## Data model (PR 3, migration `0057`; CHECKs hand-written per `.claude/rules/db.md`)
The stored shapes are zod schemas in `lib/idea-finding/types.ts`, parsed on read and before the write.
- `IdeaFindingRun`: `id`, `createdAt`, `userId` → User (cascade, indexed), `market` (CHECK 1–200 chars), `result` jsonb
  (plan, checked communities, lanes, quoted signals only, `leftOut` for the signals over the cap, `gaps`, `thinReason`);
  `spentCents` (CHECK ≥ 0). It is written once, when the run ends, so signals nobody quoted are never stored.
- `ProblemCandidate`: `id`, `runId` → run (cascade), `rank` (CHECK 1–10, unique per run; that index serves the cascade),
  `problemStatement`, `targetUser`, `quotes` jsonb `[{sourceId, threadId, community, url, publishedAt, text, speaker,
  levels}]` (CHECK a list of ≥ 3), `frequency`/`intensity`/`workarounds`/`wtp` (CHECK 1–5), `rubricScore` (CHECK = their
  product), `distinctThreads`, `distinctCommunities`, `pickedProjectId` → Project (set null, indexed). `threadId` is
  required, so a signal that names no thread cannot be quoted. The two texts are put on one line by the schema.
  `community` is what `distinctCommunities` counts (null on Hacker News, one community).
- `Project.startedFromSuggestion` (boolean, default false): this project came from a pick. See rule 4 below.
- `lib/db/idea-finding-queries.ts` puts the owner in the `WHERE` (join to `IdeaFindingRun.userId`, as
  `getAllMessagesByProjectId` does): not yours and missing are the same answer. `pickCandidate` is the only writer of
  the new origin: one transaction creates the project (named by `lib/idea-name.ts::pickedProjectName` from the market
  and the rank, because a name is printed without a marker), writes both facts (confidence `MIN_FACT_CONFIDENCE`, 40),
  sets the mark and sets `pickedProjectId`. It locks the candidate, so picking again, also at the same moment, returns
  that project, and `hasChat` says whether its first chat was held. With a chat the caller sends nothing: it opens the
  project, or leaves the founder at the box when they wrote something of their own in it. Without one (the answer to the
  first Start was lost) it sends the message as for a new project. If that project was deleted, a pick makes a new one.

## Keeping the new origin out of evidence (PR 1, before anything else)
The origin is a two-value union written out in `lib/phases/types.ts::KnownFactSchema`, `context.ts::StoredFact`,
`runtime.ts::toStoredFacts`, `lib/db/schema.ts::projectFact` and `components/project/fact-row.tsx`, and
`gate.ts::renderFacts` marks only `founder`: a third value would reach the judge looking extracted. Fix: one
`FACT_ORIGINS` const in `types.ts` that all of them derive from (`lib/export/grounding.ts::FactOrigin` already derives),
an exhaustive `switch` in `renderFacts`, and migration `0056` with the CHECK `ProjectFact_origin_known` (`DO` block;
`ProjectFact_origin_coherent` still holds). One function beside the const, `countsAsEstablished`, says which origins count.
Then:
1. `renderFacts` appends ", suggested by market idea finding from public posts; not stated by the founder; not
   evidence". It reaches the judge, the extractor and the per-turn block (`context.ts`), as Incident 5 requires, and
   `lib/phases/directive.ts` tells the interviewer to ask for both facts in the founder's own words. The value is printed on
   one line whatever is stored: a public post can steer the model into a statement with a line break and a forged fact.
2. `evaluateGate` leaves `idea-finding` facts out of `factCount`: a project holding only them BLOCKs `no-facts-yet`.
3. `decideGate` gains `suggestedOnlyCriteria`, ids that `evaluateGate` works out (`GateCriterionMeta` has no fact key):
   a criterion that names a fact (`artifact-exists`, or `metric-threshold` by its metric) which is `idea-finding` drops from
   `met` to `partial`, and a blocking partial BLOCKs. `tolerateBlockingPartials` never applies to it. Whatever label the
   judge gave, the gap is "the founder's own statement of <key>" and the question asks for the founder's own words: the
   judge's own question may be a yes/no one about the suggestion, whose answer never counts. In a project that started from
   a pick (PR 3) the same holds after the suggestion is deleted, because the transcript keeps the assistant saying it. The
   gate, the extractor and the interviewer all ask `types.ts::unstatedSuggestions`.
4. The founder's words take over, and only theirs. The project is **guarded**, and then:
   - `extract.ts::reconcileFacts` stores an extraction, under a guarded key, only when
     `founder-words.ts::founderWordsFor` finds the founder's own words behind it. Each part of the `evidence` (split at
     an ellipsis; compared after `norm`, without case, outer punctuation or a leading "USER:") must stand in the
     founder's own message. The extractor also reads the assistant's reply, so an interviewer repeating the suggestion
     would otherwise launder it, as that fact or as another. The words must also share a telling word with the value:
     agreement at any length ("yes, that is exactly the problem") is found in the founder's turn, but it states nothing.
     The idea-box text of a pick is not the founder's either (`founder-words.ts::typedPassages`, PR 6): its sentences are
     taken out first, a changed one is refused whole, no quote reaches across one, and what the founder adds counts.
   - The stored value is those words, never the extractor's rewrite, which can claim more than was said.
   - A fact the founder has already stated is extended, never replaced (PR 3, `founder-words.ts::extendStatement`): a
     later sentence that shares one word would otherwise wipe it out. The quoted words are added after the stored value,
     unless it says them already (the same words in the same order, and no "not" left out) or the result does not fit
     `MAX_EXTRACTED_VALUE`. The extractor's own joined sentence is never stored: it can drop a "not" or turn 20 into 20%,
     and comparing words does not show it. The fact keeps the higher of the two confidences, so a founder who takes
     something back is not skipped for being less sure.
   - An `idea-finding` fact is replaced before the "unchanged" and confidence tests. A refused fact is logged by key.
   - `buildExtractionPrompt` says "do not repeat unchanged". When such a fact is present, and only then, it adds: emit
     the founder's restatement even if the value is the same, quote every fact from the founder, and nothing for a bare
     agreement.
   - **How long it lasts (PR 3, with `pickCandidate`, the first code that can write the origin).** While a stored fact is
     a suggestion, every key is guarded. That ends when the last one is replaced or deleted, and the interviewer has read
     them all. So `pickCandidate` marks the project (`Project.startedFromSuggestion`), and a marked project guards **every
     key until both `problem_statement` and `target_user` are established, and those two keys for good**. Not every key
     for good: later phases store facts the extractor works out or the founder accepts ("yes, use that" to a drafted
     positioning), and those would be refused for ever. `extract.ts::guardedKeys` is the one answer, for `reconcileFacts`
     and for the extraction prompt. The mark is on the project and not read from `ProblemCandidate.pickedProjectId`,
     because deleting a run deletes the candidate and must not lift it. Tests: both deleted, every key is still guarded;
     both established, only the two are; an ordinary project has no guard. It is worked out from the facts as they stand:
     deleting one of the two in a later phase guards every key again, and that phase cannot write it back. The interviewer
     is therefore told there not to ask for it, and that a "yes" records nothing.
   - `lib/db/fact-upsert.ts::PROJECT_FACT_UPSERT_SET` never writes `origin`, so the row would stay `idea-finding` and
     BLOCK for ever. It must turn that value into `extracted` and leave the others alone.
   - Correct on the facts screen also works: `correctProjectFact` makes the fact the founder's.
5. Export: `originOf` carries it, no confidence band (the number is the system's), `FACTS.md`, the PRD and the exported
   `CLAUDE.md` mark it, it stays on the list of open questions, and `decideExportReadiness` does not count it, so a project
   holding only suggestions is refused like an empty one.
6. Other readers of the facts: the persona (`lib/personas/runtime.ts::toStoredFacts` drops the origin, so an unmarked
   suggestion would be an "established fact" there), its trigger, the simulation's agents and its default pitch leave
   suggestions out. The canvas marks them. The search text of "Businesses for sale" keeps them: it is a search, never
   evidence.

ADR-0007 records all this; it extends ADR-0003, which is not edited.

## Sources (terms and API docs read 2026-11-12, not re-read since; probes used generic queries only)
| Source | What we take | Terms verdict + URL | Limits |
|---|---|---|---|
| Arctic Shift (Reddit archive) | posts and comments: ≤500-char text, date, score, permalink; `fields` excludes author | **Use (v1)**, API only (repo has no licence). "this is a free service, so be considerate". https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md | keyless, but off until named in `RESEARCH_ENABLED_SOURCES`; dynamic 429; ours 1/s (`ARCTIC_SHIFT_LIMITER`) |
| Hacker News (Algolia) | stories and comments: text, date, points, permalink; the author stops at the sidecar's per-author cap | **Use (v1)**, API only: the YC terms forbid "data mining, robots, scraping" of the site (https://www.ycombinator.com/legal/). https://hn.algolia.com/api | keyless, on by default; 10,000 requests/hour per IP |

**Later (v2):** Greenhouse job boards (https://docs.greenhouse.io/job-board.html; cannot search across boards) and BLS
employment series (https://www.bls.gov/developers/termsOfService.htm; cite the access date and its "cannot vouch for the
data" sentence). **Care, not v1:** Stack Exchange (https://stackoverflow.com/legal/api-terms-of-use; CC BY-SA, must be
named as the source).

**Avoid** automated use of Apple's review RSS (https://itunes.apple.com/robots.txt disallows it), G2 (§8 of
https://legal.g2.com/terms-of-use), Google Play reviews (https://policies.google.com/terms), Skift
(https://skift.com/terms/; other trade press unchecked), HotelTechReport (§3.5, personal reading only:
https://help.hoteltechreport.com/legal/terms-conditions), Capterra (its terms page answered 403, so unread) and private
groups (behind a login).

## Cost per run
Prices per million tokens: `claude-haiku-5-5` $0.10 in / $0.50 out
(`lib/ai/gateways/anthropic-models.ts::ANTHROPIC_MODELS`), `text-embedding-3-small` $0.02
(`lib/embeddings/text.ts::embeddingCostCents`). Tokens of three runs on 2026-12-22 (DevOps teams, solo software founders,
web developers), Hacker News only. **The cents are worked out from the tokens, not read from a bill:** see "What the first
runs showed". Tokens in are counted with the app's own counter (o200k); Claude may count a quarter more, about 0.1¢ a run.

| Step | Calls | Tokens in / out, all calls together | Cents |
|---|---|---|---|
| Plan | 1 | 0.25k / 0.3–0.6k | 0.02–0.03 |
| Embed the signals, then the pains | 2 | about 75k | 0.15 |
| Classify | 11–12 | 38–43k / 27–50k | 1.75–2.93 |
| Synthesise | 8–14 | 5.1–9.3k / 5.6–12.4k | 0.33–0.71 |

About three quarters of what comes out is thinking, at `low` effort.

**A full run is about 2.3–3.8¢, recorded as 3–4¢** (`CostAccumulator.settle` rounds up); where little is on topic, about
1¢. Reddit's posts would add up to 0.4¢ of embeddings. With `maxOutputTokens` 8,000 on each of the 28 calls it cannot
pass about 13¢ (11.2 of output). Haiku 5.5 charges five times both rates for a prompt over 100,000 tokens; the largest
here is under 6,000. Keep the batches: 1,200 signals in one prompt (156k) would cost 7.8¢ for input alone.
`deductCredits` records the spend after the run, failed or not. The balance is a meter: nothing is reserved or refused.

## What the first runs showed (2026-12-22)
Thirteen runs on six markets with live Hacker News posts and real embeddings, while the limits and the grouping were being
set. `claude-haiku-5-5` at `low` effort was asked through Claude Code, with the app's prompts and schemas, because the app
had no working Anthropic key. So the app's own call to Anthropic, its spend record and the screens have not been seen with
a real run. Reddit's archive answered HTTP 500 throughout.

- **Relevance:** of 1,223 posts read, a problem was named by 23% or more in every band from 0.35 up, by 7% from 0.3 to
  0.35 and by 1% from 0.25 to 0.3. 0.35 stays.
- **Themes:** at 0.75 not one theme of three pains formed. The first rule, joining a post to the first one of a theme,
  gave the same problem up to three times. Average linkage gave none twice. On the same posts of three markets, with one
  problem for each theme, 0.4 and 0.45 gave 13 problems, 0.5 gave 9 and 0.55 gave 8. At 0.4 one theme took in 51 of 108
  pains. With every shared problem of a theme written up, 0.45 gave 15; two of them, both on flaky tests, are close.
- **Hits per search:** 100 instead of 25 brought 236 relevant posts instead of 80 for DevOps teams, for 0.1¢ more.
- **Quotes:** 155 were read against their posts (some came up in more than one run). All are there word for word and
  none had lost a "not". Some support their problem only loosely. Of 192 posts in a theme 27
  could not be quoted: 12 whose whole sentence is over 300 characters, 10 in a post that was cut at 500 characters, 4
  with an address and 1 that was not word for word.
- **Limits:** the longest of 267 classify and synthesise answers had 6,615 tokens (8,000 allowed). The slowest classify
  call took 27 s (45 s allowed), the slowest write-up 14 s (40 s allowed).
- **Hacker News alone does not serve a market outside software.** Hotels gave 7 to 17 problems and dental clinics 25,
  nearly all told by guests and patients; none became a candidate, and the run says so. Those markets need the archive.

## Risks / rollback
- **Arctic Shift is unreliable** ("No uptime or performance guarantees"): in the probes 3 of 3 keyword searches timed
  out, and 2 of 4 keyword-free fetches and 1 of 2 subreddit lookups answered; on 2026-12-21 all of 5 requests got a
  server error. Hence the window fetch, the pauses, a state per community, and a thin label on a run that finishes on HN
  alone. The sidecar's comment and subreddit reads (PR 2) were written from the archive's README while it was still
  down, so they are not verified live. Check that it answers, and that both parse, before the paid run in PR 7.
- **One long request:** if the page closes, the server still finishes and stores the run. A page loaded meanwhile says so
  and shows the result when it is there, and one loaded after a failure says what failed and what it cost
  (`last-start.ts`, in memory). What a page was told is replaced when a newer start has ended, told apart by the id the
  server gives each start. Until the page's own run ends its other server actions would wait behind it, so "Delete this
  run" is off meanwhile and says so. If the app stops mid-run, the run and the record of its spend are lost.
- **Guests drown out operators** in HN "hotel" stories; `speaker` and the eligibility rule keep candidates on people who
  work in the market. A real but unrepresentative quote can still be cited, so cards show thread counts.
- **Personal data:** public text, no author, ≤300 chars a quote and ≤500 a signal; Reddit's terms still govern it
  (`apps/research/app/sources/reddit_gate.py`). "Delete this run" deletes the ranking and the quotes, never a project
  started from it or its mark.
- **Rollback:** the flag hides the screens and the migrations only add; the origin value stays once used, hence an ADR.

## Done when
1. `hotels` gives a stored run with 5–10 candidates (or fewer with a `thinReason`); the report names every lane and
   community with its count or failure. With `arctic-shift` not enabled it says what to set, and the run carries on.
2. Every shown quote passes `verifyQuote` (a test drops a paraphrase, a quote from another run's signal and a quote
   found only in a comment's title), and tests for `scoreCandidate` pin the formula, the bands, the two-thread rule and
   the order.
3. A pick creates one project, named "Hotels, problem 3" for the third candidate of a `hotels` run, with exactly the two
   facts (`idea-finding`, confidence 40), marked on the facts screen. The name does not hold the statement.
4. `gate.test.ts`: with only those facts, a stub judge saying all `met` still BLOCKs (`no-facts-yet`); with one
   extracted fact added, `problem-statement` is `partial`. `extract.test.ts`: the founder's words replace an
   `idea-finding` fact, the assistant's do not. `fact-upsert.test.ts`: the origin changes with them. `runtime.test.ts`:
   the marker reaches the judge and the extractor, and beside a suggestion only the founder's words are stored. In a
   picked project with both suggestions deleted, a judge saying all `met` still BLOCKs, and a stated fact survives a
   later fragment.
5. Another user's run or candidate answers "not found"; `spentCents` equals the drop in `UserCredit.credits`.
6. `bun run verify`, `bun run test:unit` and the sidecar's pytest pass.

## Build order (seven small PRs; each leaves `main` working and passes `verify` and its tests)
1. **Origin safeguards:** rules 1–6, `norm` (`lib/utils/norm.ts`), fact row, migration `0056`, ADR-0007, `CONTEXT.md`,
   `docs/DATABASE.md`, `.claude/rules/phases-gate.md`. Nothing writes the origin yet. *Verify:* "Done when" 4 and the
   export tests; replay the chain on a throwaway database.
2. **Sidecar:** the options, `thread_id`, `/v1/communities`, `apps/research/README.md`, `THIRD_PARTY-research.md`, the
   route list in `docs/ARCHITECTURE.md`. Requests without the new options behave as today. *Verify:* pytest, no network.
3. **Storage:** the stored shapes (`types.ts`), both tables, migration `0057`, the queries, `docs/DATABASE.md`,
   `CONTEXT.md`, and the lasting guard (rules 1, 3 and 4). Apply `0057` to a database before this PR's code runs on it:
   every read of a project selects the new column. *Verify:* replay; there, another user's id finds nothing and a second
   pick adds no project; the guard's tests.
4. **Pure core:** plan schema, relevance, clustering, `verifyQuote`, `scoreCandidate`, the module's row in
   `docs/ARCHITECTURE.md`. *Verify:* "Done when" 2.
5. **Run engine:** steps, time limits, model calls, spend, lane report, the flag (off), and
   `app/actions/idea-finding.ts::startIdeaFindingRun`, which checks the session and the flag itself. *Verify:* whole
   runs with fake calls, failing at each step in turn; the action refuses while the flag is off.
6. **Screens and pick** (`app/(chat)/idea-finding/`, `frontend-design` skill): the idea-box draft carries the candidate
   id, and `useStartIdeaTest` then calls `pickProblemCandidate` instead of `project.create`; the "where this came from"
   panel on the project's facts screen; "Delete this run"; `app/privacy/page.tsx`. *Verify:* flag on locally, a hand-made
   run, desktop and phone screenshots looked at; no paid run (pressing Start costs one ordinary chat turn).
7. **First runs.** The owner said yes to up to 50¢ on 2026-12-22. Done: the two limits, the grouping rule and the cost
   ("What the first runs showed"). **Still open, and the flag stays off until then:** the hotels run below in the app
   itself, which needs an Anthropic key in `.env.local` and the archive to answer. *Verify:* "Done when" 1, 3 and 5 for
   real.

**The hotels run:** `0056` and `0057` applied to `ic-pg` with `psql` (never `db:migrate`); app and venv sidecar both
with `RESEARCH_ENABLED_SOURCES=hackernews,arctic-shift`; `PORT=3100 bun run dev:local`; sign in at `/api/dev-login`; run
`hotels`; compare credits; pick the top candidate; send one chat turn; read the phase-1 verdict, the facts screen and
the exported `FACTS.md`; record it on a local HTML compare page.

## Decisions (owner, 2026-12-21)
All eight recommendations of 2026-11-12 are accepted; the move to Claude and the end of the balance changed 2 and 7.
1. **Names:** "market idea finding", code and origin `idea-finding`, tables `IdeaFindingRun` / `ProblemCandidate`.
2. **Models:** `claude-haiku-5-5` for every text call, synthesis included; judge its quality after the hotels run.
   Embeddings stay on OpenAI.
3. **Greenhouse and BLS:** v2.
4. **Apple review RSS:** avoided for automated use.
5. **Community list:** shown after the run, which does not stop to confirm it; edit and re-run.
6. **Quotes in the project:** a read-only "where this came from" panel; never transcript, facts or judge.
7. **Runs per user:** no limit. "3 a day" protected a signed-in balance the app no longer has.
8. **Deep research's HN lane** (CONCERNS 11): a follow-up PR reuses this relevance function.
9. **Order:** the gate safeguards come first, with their tests; the paid hotels run waits for its own yes.
