# Domain glossary

Use these words in code, UI and docs. Definitions come from the code named in each row.

| Term | Meaning | Not to be confused with / forbidden synonyms |
|---|---|---|
| Project | One idea a founder is validating; owns its chats, facts, phases and tasks (`Project` table). | not "workspace", not "idea" in code |
| Phase | One of `PHASE_COUNT` (8) ordered validation stages with its own prompt, fact keys and exit criteria (`lib/phases/types.ts::PhaseDefinitionSchema`). | not "step" (steps are inside the AI agent loop) |
| Exit criterion | A typed condition a phase must meet before it advances: `artifact-exists`, `requirement-satisfied` or `metric-threshold`. | not "requirement" alone, not "check" |
| Severity | `blocking` (unmet ⇒ BLOCK) or `advisory` (unmet ⇒ WARN only). | not "priority" |
| Closure | How a criterion can be closed: `in-conversation` (founder can answer now) or `offline-only` (needs fieldwork). | not severity |
| Criterion status | The judge's label per criterion: `met`, `partial`, `unmet`, `not-evaluable` (could not tell; never treated as met). | "not-evaluable" is not "unmet" |
| Criterion target | The exit criterion a founder says one of their messages answers, set from the gate card and shown on the message as "Answering: X" (`Message.targetCriterionId`). It is the founder's intent, never evidence: the judge and the extractor never see it, and it only tells the interviewer what the message is for. | not a "mark", "tag" or "claim"; not the "target user" criterion |
| Judge | The LLM call that labels each criterion with evidence, gap and next question (`JudgeOutputSchema`). | the judge does not decide; the gate does |
| Gate | Code that turns the judge's labels into a verdict and fails closed (`lib/phases/gate.ts::decideGate`). | not "validator", not "check" |
| Verdict | `PASS`, `WARN` or `BLOCK`, plus the missing items, the next question and the rule that fired (`GateVerdictSchema`). | not "score", not "result" |
| Obstacle | What stands in the way of a non-PASS verdict, as data: `evidence-missing`, `fieldwork-required`, `not-evaluable`, `no-facts-yet`, `judge-incomplete`, `phase-misconfigured`, `advisory-only`. | not the same as the missing list |
| Attempt | One stored gate run for a phase, kept as the refusal ledger (`ProjectPhaseAttempt`). | `ProjectPhase` is current state, not history |
| Fact | A `key = value` the project has established, with a 0–100 confidence (`ProjectFact`). Keys are snake_case and belong to exactly one phase. | not "memory", not "note" |
| Origin | Who asserted a fact: `extracted` (by the extractor), `founder` (typed or corrected by hand) or `idea-finding` (nobody yet: a suggestion). The list is `lib/phases/types.ts::FACT_ORIGINS`. | not the source of a signal |
| Suggestion | A fact of origin `idea-finding`: market idea finding proposed it from public posts, and the founder has not said it. It is stored and shown, marked, but never counts as established (`countsAsEstablished`, ADR-0007) until the founder states it in their own words or corrects it. | never "evidence", not a "low-confidence fact" |
| Idea-finding run | One search of public posts about a market, with the problem candidates it found (`IdeaFindingRun` table, `lib/idea-finding/types.ts`). It happens before a project exists and is never evidence. | not a phase, not "discovery" (that is customer discovery), not a research run |
| Pain | One sentence, written by the model, on the problem that one post describes; it comes with the words of the post that show it (`lib/idea-finding/classify.ts::PainPoint`). | not a "problem candidate", not a quote |
| Theme | Pains of one run that are close enough in meaning to be one problem (`lib/idea-finding/cluster.ts::clusterThemes`). Three or more can become a problem candidate. | not a market, not a lane |
| Gap | A sentence on what a run missed and neither its lanes nor its communities say, such as posts whose AI call failed (`IdeaFindingResult.gaps`). | not the "gap" of an exit criterion |
| Problem candidate | One ranked problem of a run: a statement, a target user, at least three verbatim public quotes and a public-signal score worked out in code (`ProblemCandidate` table). | not a "fact", not an "idea"; its score is not a validation score |
| Pick | The founder's choice of a problem candidate. It creates one project, named after the market and the rank ("Hotels, problem 3"), that holds the candidate's statement and target user as suggestions (`lib/db/idea-finding-queries.ts::pickCandidate`). | not an answer to a criterion |
| Guarded project | A project that started from a pick (`Project.startedFromSuggestion`). The extractor may write a guarded fact only in the founder's own words: every key until the problem and the target user are both established, then those two for good (`lib/phases/extract.ts::guardedKeys`). Until then the gate holds both criteria open, also when the suggestions were deleted. | not a locked phase |
| Extraction | The post-turn LLM pass that proposes facts from the conversation, with a quote as evidence (`lib/phases/extract.ts`). | not research |
| Unblocking task | A founder to-do derived from a BLOCK verdict, id `phaseKey::criterionId::kind` (`ProjectTask`, `lib/ultraplan/`). | not a chat "task" from ChatJS |
| Persona | An evidence-backed description of a target customer; every attribute carries a source (`lib/personas/types.ts`). | never an invented customer |
| Simulation | Synthetic persona reactions to a pitch (OASIS in the sidecar). A hypothesis generator; `usableAsEvidence` is always false. | never "validation", never "evidence" |
| Demand signal | One public item showing someone has the problem: title, url, snippet, date, engagement, relevance; no author (`DemandSignal`). | not a "lead", not a "review" |
| Source | A sidecar adapter that fetches signals, with a stable id (`hackernews`, `github`, `arctic-shift`…). | not a citation |
| Lane | One source's stream of signals as shown, weighted and ordered in a research report; a narrow developer lane also has a per-search limit for a buyer who is not a developer, reported when it leaves results out (`lib/signals/audience.ts`). | not a phase |
| Sidecar | The Python service in `apps/research` the chat app calls over HTTP for signals and simulation. | not "backend" |
| Hosted mode | The deployment setting (`RESEARCH_HOSTED`, default true) under which risky sources are barred. | not "production" |
| Deep research | The multi-step web research tool inherited from ChatJS (`tools/platform/deep-research/`). | not the signal harvest |
| Listing | One business for sale on a marketplace, in whole US dollars a year, with no seller name (`lib/listings/types.ts::ListingSchema`). A seller's advertisement, never evidence. | not a "demand signal", not a "competitor" |
| Marketplace | A site that lists businesses for sale and lets us read it (`lib/listings/sources.ts::LISTING_SOURCES`). | not a "source" (those give demand signals) |
| Listing scan | One search of the marketplaces for businesses close to an idea, stored with its site report (`ListingScan` table). | not a research run, not a simulation |
| Fit | How a listing relates to the idea: `same-problem` or `same-market` (a model read it), or `mentions` (a search word is in it, no model saw it). | not a score |
| Handoff | The exported project folder (PRD, planning, persona files, `CLAUDE.md`) built by `lib/export/handoff.ts`. | not a "report" |
| Credits | Spend per user in cents (`UserCredit.credits`), settled per turn by `lib/credits/`. | not tokens |
