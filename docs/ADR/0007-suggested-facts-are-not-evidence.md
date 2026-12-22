# ADR-0007 — A fact suggested from public posts is stored as a suggestion, and only the founder's own words turn it into a fact

## Status
Accepted — 2026-12-21. Extends ADR-0003. Enforced by: the CHECK `ProjectFact_origin_known`, the exhaustive `switch` in
`apps/chat/lib/phases/gate.ts::renderFacts`, and the tests `gate.test.ts` ("a suggestion never counts"), `extract.test.ts`
("only the founder's words replace a suggestion") and `runtime.test.ts` (the marker reaches the models) in
`apps/chat/lib/phases/`, `apps/chat/lib/db/fact-upsert.test.ts`, and `documents.test.ts` and `handoff.test.ts` in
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
  a suggestion can never be `met`: it drops to `partial`, which BLOCKs, and no tolerance setting lets it through.
- Only the founder's own words replace a suggestion. The extractor's evidence must be found word for word in the founder's
  message, not the assistant's, and the new value must share a word with it, so "yes" to a suggestion read out loud states
  nothing. The upsert then changes `idea-finding` to `extracted`. Correct on the facts screen makes the fact the founder's.
- What is built from facts leaves suggestions out: the persona, the simulation, and the count that decides whether a
  project can be exported. Where a suggestion is shown (facts screen, canvas, exported documents) it is marked, and it has
  no confidence band, because its number (40) is the system's.

## Consequences
- A project that starts from idea finding starts its gate from zero, as every other project does.
- A true restatement can be missed: the extractor answered in another language than the founder, or the text is in a script
  written without spaces. The suggestion then stays and the phase stays closed. The facts screen is the way through.
- The word check stops a bare agreement, not every one. "Yes, night audit is slow" states something, and the extractor may
  still write a fuller value than the founder said. That is true of every extracted fact, and the judge reads the transcript.
- Pressing Correct and saving the suggested wording unchanged makes it the founder's assertion. ADR-0003 already accepts
  this: it is marked as asserted and weighed as such.
- The origin value stays in the database once used, so turning the feature off does not remove it.
- A project with no such fact is unaffected: its prompts, verdicts and exports are byte for byte what they were.
