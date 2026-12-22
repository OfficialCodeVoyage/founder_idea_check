# ADR-0007 — A fact suggested from public posts is stored as a suggestion, and only the founder's own words turn it into a fact

## Status
Accepted — 2026-12-21. Extends ADR-0003. Enforced by: the CHECK `ProjectFact_origin_known`, the exhaustive `switch` in
`apps/chat/lib/phases/gate.ts::renderFacts`, and the tests `gate.test.ts` ("a suggestion never counts"), `extract.test.ts`
("only the founder's words replace a suggestion") and `runtime.test.ts` (the marker reaches the models, only the
founder's words are stored, and the guard of a picked project lasts) in `apps/chat/lib/phases/`, `apps/chat/lib/db/fact-upsert.test.ts`, and `documents.test.ts` and `handoff.test.ts` in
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
  founder; not evidence". A suggestion is one line in every such list and in every exported document, whatever was stored: a
  public post can talk a model into a line break and a second, unmarked "fact". A candidate's texts are put on one line
  before they are stored as well (`apps/chat/lib/idea-finding/types.ts::ProblemCandidateSchema`).
- The gate does not rely on the judge obeying that. Suggestions are not in `factCount`, and a criterion whose fact is
  only a suggestion can never be `met`: it drops to `partial`, which BLOCKs, and no tolerance setting lets it through.
  Its question is always "in your own words", never the judge's, whose yes/no question could not be answered in a way
  that counts. In a project that started from a pick this holds for a deleted suggestion too, until the founder has
  stated the fact: the transcript still has the assistant saying it
  (`apps/chat/lib/phases/types.ts::unstatedSuggestions`).
- The interviewer is told, for as long as one of them is not stated, to ask openly and that a "yes" does not count. In a
  later phase, which cannot record the two facts, it is told not to ask for them.
- A project that started from a suggestion is guarded: an extraction under a guarded key is stored only when the founder
  said it. At first that is every key, because the interviewer repeats the suggestion and it would otherwise come back
  as another fact (`apps/chat/lib/phases/founder-words.ts`). The quoted evidence must stand in the founder's own
  message, not the assistant's (case, outer punctuation and an ellipsis aside), and share a telling word with the
  extractor's value. Words of agreement, quantity and filler are not telling, so "yes, that is exactly the problem"
  states nothing.
- The first message of a picked project is a text the app wrote (`apps/chat/lib/idea-finding/pick-text.ts::PICK_TEXT`) and
  the founder only sent. Its sentences are taken out before the founder's words are looked for, whatever their case and
  line breaks, and no quote may reach across one (`founder-words.ts::typedPassages`). A sentence of it the founder changed
  is refused whole, because which of its words are theirs cannot be told. What they add around it counts.
- A message the founder sends with one click is not their words either: a follow-up question is a model's and can repeat
  the suggestion, and the request to finish a document quotes the assistant. Such a message is recognised by its text
  (`apps/chat/lib/clicked-messages.ts`, and the follow-up questions stored with the chat), so no column says it. A founder
  who types one word for word is asked again.
- What is stored under a guarded key is the founder's quoted words, not the extractor's rewrite, so a fact never claims
  more than was said. A fact the founder has already stated is never replaced by a later sentence, only extended: by the
  extractor's sentence when it loses no telling word of the old statement and every other word in it is the founder's
  (small joining words aside), and otherwise by adding the quoted words after it. The upsert then changes `idea-finding`
  to `extracted`. Correct on the facts screen makes the fact the founder's.
- The guard lasts. It covers every key until the problem and the target user are both established, and those two keys for
  good (`apps/chat/lib/phases/extract.ts::guardedKeys`, asked by the extraction prompt and by the code that stores). The
  stored facts cannot carry it: when the founder deletes both suggestions, the interviewer has read them all the same.
- What says that a project is guarded is a column on the project, `Project.startedFromSuggestion`. The pick, the only
  writer of the origin, sets it in the transaction that writes the two suggestions, and nothing sets it back. It is not
  worked out from `ProblemCandidate.pickedProjectId`: deleting a run deletes its candidates, and must not lift the guard. A
  project whose mark cannot be read counts as guarded. Whatever copies a project one day must copy the mark.
- A picked project is named after the market the founder typed and the candidate's rank ("Hotels, problem 3"), never after
  the statement. A name is printed as a title, a heading and a folder, and none of those can carry a marker.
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
- A founder who deletes one of those two in a later phase guards every key again, and that phase cannot write it back:
  extraction and "add a fact" both take only the current phase's keys. The founder's own words are still stored there; what
  the extractor works out is not. The stricter mistake is the one we accept.
- Facts in a guarded project read as quotes, not as tidy sentences, also in the export. One the founder came back to reads
  as several, and a correction made in the chat stands after what it corrects. Correct on the facts screen replaces it.
- The check on the extractor's joined sentence compares words, not meaning. One that puts the founder's own words into
  another order can still say something they did not.
- A founder who writes a sentence of their own that is mostly one of the app's ("I plan interviews with people who might
  never come") is refused as well, and has to say it in other words or on the facts screen.
- Two other buttons send a text the app or a model wrote as the founder's message: a follow-up suggestion under a reply, and
  "Plan how to find out" on the gate card. The check still takes those for the founder's words (SWEEP-F63).
- Some agreement still passes: one that repeats a word of the suggestion ("yes, for most hotels"), or one in another
  language than English. What is stored is that sentence and nothing more, and the judge reads it as it stands. A quote cut
  out of a denial would pass too; the judge also reads the transcript.
- Pressing Correct and saving the suggested wording unchanged makes it the founder's assertion. ADR-0003 already accepts
  this: it is marked as asserted and weighed as such.
- The origin value stays in the database once used, so turning the feature off does not remove it.
- A project that did not start from a pick is unaffected: its prompts, verdicts and exports are byte for byte what they
  were.
