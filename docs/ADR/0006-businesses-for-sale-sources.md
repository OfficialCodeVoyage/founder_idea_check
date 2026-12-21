# ADR-0006 — Businesses for sale come from official APIs only, with one named exception, and TrustMRR's data never reaches a model

## Status
Accepted — 2026-12-21. Enforced by: `apps/chat/lib/listings/sources.ts` (the gate, `mayReachModel`, and the
`ModelSafeListing` brand that `match.ts` requires) and `apps/chat/lib/signals/provider.test.ts` (the shared gate rule).

## Context
A founder testing an idea should also see whether a business that does it is for sale. Marketplaces differ in what they
allow. Their terms and API docs were read on 2026-12-21:

| Marketplace | What it offers or forbids | Verdict |
|---|---|---|
| Empire Flippers | Open Marketplace API, no key; "Build a meta-marketplace"; at most 1 request a second | use |
| SideProjectors | Public read-only MCP server for AI agents, no account | use |
| TrustMRR | API with a personal key. Terms section 9 allows private acquisition research, and without written permission forbids showing the data in a customer-facing product or using it to "ground" an AI model. Tools that help people copy a listed startup are forbidden outright | use, with the limits below |
| Acquire.com | API and MCP with a personal key, included in the paid buyer plans, for "your own" tools | use, self-host only |
| Flippa | No open API found. Terms forbid robots and data mining without consent; the site challenges automated visitors | off; see the exception |
| Little Exits, Microns | Terms forbid bots, crawling and scraping; no API found | not used |
| BizBuySell | Refused an automated visitor; its terms were not read | not used |

This repository already refuses to route around an access control (the Reddit policy, `.claude/rules/research-sources.md`).

## Decision
We will:
- read a marketplace only through an interface it publishes for that purpose, behind the same permission gate as the
  demand-signal sources, and bar the personal-key ones (TrustMRR, Acquire.com) in hosted mode;
- never send TrustMRR's data to a model. Its listings are matched by search words in code. We show only its startups that
  are listed for sale, and offer no action that carries a TrustMRR listing into a chat;
- make one exception, by the owner's decision: Flippa through a paid third-party scraper (Apify). It is off unless the
  operator both names `flippa` in `LISTING_ENABLED_SOURCES` and sets their own `APIFY_TOKEN`, it is barred in hosted mode,
  and one scan can spend at most 10 US cents. It breaks Flippa's terms; the operator who switches it on takes that risk.
- treat a listing as an advertisement, never as evidence: it is not a fact, and the gate judge, the extractor and the
  interviewer never see it. The one exception is the founder's own act: "Test this business" puts a name or kind, the
  link and one sentence, marked as coming from an unchecked listing, in the idea box for the founder to send.

## Consequences
- With no key set, most results are small side projects and Amazon or content businesses: on 2026-12-21 Empire Flippers had
  155 businesses for sale, 5 of them marked SaaS. The page says which sites were not searched and why.
- TrustMRR results are less precise than the others, because no model judges them.
- The Flippa exception is not a precedent. Another marketplace that forbids automated reading needs its own ADR.
- Written permission from TrustMRR would lift the model limit: change `mayReachModel` and supersede this ADR.
