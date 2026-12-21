---
paths:
  - "apps/chat/lib/listings/**"
  - "apps/chat/app/actions/scan-listings.ts"
  - "apps/chat/components/listings/**"
  - "apps/chat/lib/db/listing-queries.ts"
---
# Businesses for sale — landmines

- **A listing is never evidence.** Nothing from `lib/listings/` is written to `ProjectFact` or reaches the gate judge, the
  extractor or the interviewer. "Test this business" is the one way listing text enters a chat, when the
  founder sends it (`business-test-text.ts`): a plain name or kind, the link, and the match model's sentence marked as
  coming from an unchecked listing. No figure and no seller's sentence.
- **TrustMRR's data never reaches a model** (ADR-0006). `match.ts` takes only `ModelSafeListing`, got through
  `sources.ts::isModelSafe`; never write an assertion to that type. Guard: the compiler, no test.
- **Official access only.** A new marketplace needs an interface it publishes for this purpose. Flippa is the one named
  exception and stays out of `DEFAULT_LISTING_SOURCE_IDS`.
- **TrustMRR's API answers in cents; its public snapshot and every other marketplace answer in dollars.**
- **An adapter never throws and never answers `[]` for a fault.** An empty list means "searched, nothing there". A list
  that was cut short or partly unreadable says so in its `note` (`adapters/shared.ts::searchInTurn`, `readItems`).
- **Unknown is `null`, never 0** (price, revenue, profit). The screen says "Not stated".
- **Empire Flippers asks for at most one request a second**, and its `q` search is poor: the whole list is fetched and
  matched here.
- Listing text is written by strangers. The match call has no tools and returns only reference numbers, a fit and one
  sentence; code does the ordering.
- Marketplace or policy change → a new ADR, `README-DEV.md` and the privacy page in the same commit.
