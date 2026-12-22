# ADR-0007 — A fact suggested from public posts is stored as a suggestion, and only the founder's own words turn it into a fact

## Status
Accepted — 2026-12-21. Extends ADR-0003. Enforced by: the CHECK `ProjectFact_origin_known`, the exhaustive `switch` in
`apps/chat/lib/phases/gate.ts::renderFacts`, and the tests `gate.test.ts` ("a suggestion never counts"), `extract.test.ts`
("only the founder's words replace a suggestion") and `runtime.test.ts` (the marker reaches the models, and only the
founder's words are stored) in `apps/chat/lib/phases/`, `apps/chat/lib/db/fact-upsert.test.ts`, and `documents.test.ts` and `handoff.test.ts` in
`apps/chat/lib/export/`.

## Context
Market idea finding (`docs/specs/market-idea-finding.md`) reads public posts, proposes a problem and a target user, and
starts a project with both. Those are the two facts phase 1 asks for first. ADR-0003 knows two origins, `extracted` and
`founder`, and a suggestion is neither: a model wrote it from strangers' posts, and nobody on the project has said it or
found it out. Stored under either origin it would let a founder pass part of a gate on a claim they never made.

Leaving it out of the store was the alternative. Then the interviewer could not ask about it, and the founder could not
see what their project started from.

## Decision
We will store a suggestion as a fact with a third origin, `idea-finding`, and never count it as established.

- One list, `apps/chat/lib/phases/types.ts::FACT_ORIGINS`, defines the origins, and one function, `countsAsEstablished`,
  says which of them count. The column, its CHECK and every reader derive from them. An origin nobody knows does not count.
- Every model that reads the fact list is told: "suggested by market idea finding from public posts; not stated by the
  founder; not evidence".
- The gate does not rely on the judge obeying that. Suggestions are not in `factCount`, and a criterion whose fact is only
  a suggestion can never be `met`: it drops to `partial`, which BLOCKs, and no tolerance setting lets it through. Its
  question is always "in your own words", never the judge's, whose yes/no question could not be answered in a way that counts.
- A project that started from a suggestion is guarded: an extraction is stored only when the founder said it, under any
  key, because the interviewer repeats the suggestion and it would otherwise come back as another fact
  (`apps/chat/lib/phases/founder-words.ts`). The quoted evidence must stand in the founder's own message, not the
  assistant's (case, outer punctuation and an ellipsis aside), and share a telling word with the extractor's value. Words
  of agreement, quantity and filler are not telling, so "yes, that is exactly the problem" states nothing.
  A question states nothing either ("does it hit other hotels?"). When the extractor returns a fact twice, the one in
  the founder's words is kept, whatever its confidence.
- What a guarded project stores is the founder's quoted words, not the extractor's rewrite, so a fact never claims more
  than was said. The upsert then changes `idea-finding` to `extracted`. Correct on the facts screen makes the fact the
  founder's.
- Guarded is true today while any stored fact is a suggestion. The pull request that adds the pick makes it last, from
  `ProblemCandidate.pickedProjectId`: every key until the problem and the target user are both established, and those two
  keys for good. Nothing can write the origin before that.
- What is built from facts leaves suggestions out: the persona, the simulation, and the count that decides whether a
  project can be exported. Where a suggestion is shown (facts screen, canvas, exported documents) it is marked, and it has
  no confidence band, because its number (40) is the system's.

## Consequences
- A project that starts from idea finding starts its gate from zero, as every other project does.
- A true statement can be missed: the extractor's value shares no telling word with the quote (another language, a synonym,
  a script written without spaces), or the answer is only "IT" or "US", which read as "it" and "us". The phase then stays
  closed. The facts screen is the way through.
- In a guarded project, a fact the extractor works out instead of quoting is refused (a validation score it multiplied, a
  type of evidence it named). The founder says it or enters it. This is why the other keys are released once the problem
  and the target user are established.
- Facts in a guarded project read as quotes, not as tidy sentences, also in the export.
- Some agreement still passes: one that repeats a word of the suggestion ("yes, for most hotels"), or one in another
  language than English. What is stored is that sentence and nothing more, and the judge reads it as it stands. A quote cut
  out of a denial would pass too; the judge also reads the transcript.
- Pressing Correct and saving the suggested wording unchanged makes it the founder's assertion. ADR-0003 already accepts
  this: it is marked as asserted and weighed as such.
- The origin value stays in the database once used, so turning the feature off does not remove it.
- A project with no such fact is unaffected: its prompts, verdicts and exports are byte for byte what they were.
