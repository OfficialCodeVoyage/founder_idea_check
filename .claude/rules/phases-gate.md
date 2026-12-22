---
paths:
  - "apps/chat/lib/phases/**"
  - "apps/chat/prompts/**"
  - "apps/chat/app/actions/correct-fact.ts"
  - "apps/chat/evals/**"
---
# Phase engine and gate — landmines

- **The gate fails closed.** In `lib/phases/gate.ts::decideGate` every rule returns early, and the only PASS
  without evidence is an explicit `gate.enabled === false`. A judge error or a malformed judge reply becomes a
  BLOCK (`failClosedVerdict`). `not-evaluable` is never treated as met. Guard: `lib/phases/gate.test.ts`.
- **A blocking criterion at `partial` BLOCKS** (`tolerateBlockingPartials` defaults to 0). Raising it needs a
  per-phase reason, and it can only ever yield WARN.
- **Every BLOCK branch reports the whole open set**, ordered by the phase definition, never only the group that
  decided (Incident 3). Which judge label a criterion got must not change how many gaps the founder is told about.
  Guard: `lib/phases/gate.test.ts` ("the headline may not move on one label").
- **A gap that only fieldwork can close is never asked for as a value** (Incident 2). Each criterion has a `closure`
  (`in-conversation` or `offline-only`); when every open blocking criterion is `offline-only` the obstacle is
  `fieldwork-required` and the next question asks for the instrument, not the data. A closure never reaches PASS.
  Guard: `lib/phases/gate.test.ts` ("a gap that needs fieldwork"), `definitions.test.ts` (every criterion states one).
- **Phase definitions are pinned by `lib/phases/definitions.test.ts`:** exactly `PHASE_COUNT` (8) phases ordered
  1..8; fact keys disjoint across phases (`UNIQUE (projectId, key)`); every criterion `factKey`/`metric` belongs
  to its phase's `factKeys`; no `phase-completed` or `custom` criteria; at least one blocking criterion per phase.
- **No intake/brainstorm phase.** `definitions.ts` explains why phase 1 opens instead; idea finding for a market
  is planned as a stage before a project exists, not as a phase.
- **Extraction never overwrites a founder's fact.** `extract.ts::reconcileFacts` skips keys whose stored
  `origin` is `founder`; a founder assertion gets the fixed `MIN_FACT_CONFIDENCE` (40), never a typed value (ADR-0003).
  Guards: `lib/phases/extract.test.ts`, `lib/db/fact-assertion.test.ts`.
- **A suggestion (`origin` `idea-finding`) never counts** (ADR-0007). Anything that counts facts or builds on them asks
  `types.ts::countsAsEstablished`. `evaluateGate` leaves suggestions out of `factCount`, and `decideGate` drops a
  criterion that rests on one from `met` to `partial`, never tolerated, and asks for the founder's own words whatever
  the judge asked. In a project that started from a pick a DELETED suggestion is treated the same: ask
  `types.ts::unstatedSuggestions`, as the gate, the extractor and `directive.ts::suggestedFactLines` do. A new origin
  goes in `types.ts::FACT_ORIGINS` and needs a migration for `ProjectFact_origin_known`. Guards: `gate.test.ts` ("a
  suggestion never counts"), `lib/db/fact-upsert.test.ts`.
- **A guarded project stores only the founder's own words** (ADR-0007): under every key until `problem_statement` and
  `target_user` are both established, then under those two for good. `extract.ts::guardedKeys` decides which, for the
  prompt and for `reconcileFacts`, which checks each such write with `founder-words.ts::founderWordsFor`, because the
  extractor also reads the assistant repeating the suggestion, and stores the quote, not the extractor's value. The text
  the app puts in the idea box (`lib/idea-finding/pick-text.ts::PICK_TEXT`) is sent as a user message and is not the
  founder's words: `founder-words.ts::typedPassages` takes it out first, and a changed sentence of it is refused whole. A
  message sent with one click (a follow-up question, "Plan how to find out", a document's buttons) is not either:
  `runtime.ts::toTranscript` marks it. Every such wording stands in `lib/clicked-messages.ts`, a new button's too. An
  established fact is only ever extended (`founder-words.ts::extendStatement`), never replaced by a later sentence.
  Guarded is `Project.startedFromSuggestion`, never worked out from the facts or from
  `ProblemCandidate.pickedProjectId`: both can be deleted. An unguarded project must never reach the check. Guards:
  `extract.test.ts` ("only the founder's words replace a suggestion"), `runtime.test.ts` ("the lasting guard of a picked
  project", "a message the founder only clicked").
- **A suggestion's text comes from strangers: print it on one line, with its marker, or not at all** (ADR-0007). A line
  break in it forges an unmarked fact in a list where a line is a fact. `ProblemCandidateSchema` cleans it before it is
  stored, and `gate.ts::renderFacts` and `lib/export/grounding.ts::groundFact` again when it is printed. It is never a
  project's name (`lib/idea-name.ts::pickedProjectName`). Guards: `gate.test.ts` ("keeps a suggestion on one line"),
  `lib/export/documents.test.ts`, `lib/export/handoff.test.ts`. Ordinary facts still have the weakness (SWEEP-F62).
- **`origin` must survive every mapping from a fact row to a model prompt** (Incident 5): `runPostTurnPhasePass`
  feeds the judge and the extractor, `toStoredFacts` the per-turn block, `toExportFacts` the export. A marker the
  judge never receives is decoration. Guards: `lib/phases/runtime.test.ts` ("provenance reaches the models"), `gate.test.ts`.
- **Every gate run is appended to `ProjectPhaseAttempt`** and never overwrites the last verdict (ADR-0004,
  Incident 4). Guard: `lib/db/phase-attempt.test.ts`.
- **The gate runs in `after()` and must be awaited there** (`app/(chat)/api/chat/route.ts`, phase pass then
  persona pass). Turn N's verdict reaches turn N+1's system prompt, not turn N.
- **Prompt files are read from disk at request time.** `next.config.ts` traces `./prompts/**/*`; a prompt outside
  that folder is missing in a deployed build.
- **`bun run eval:gate` spends money** (about 24 judge calls on `workflows.judge`). Run it only when asked.
- Gate or phase change → update `apps/chat/lib/phases/REFERENCES.md` if a borrowed idea changes.
