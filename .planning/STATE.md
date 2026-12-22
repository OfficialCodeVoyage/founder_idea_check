# Project State
_Last updated: 2026-12-22 (`feat/idea-screens-261221`)_

<!-- This file is public. Nothing private goes here: no personal data, no local paths, no secrets. -->

## Current focus
- Branch: `main`. IdeaGate (formerly Founder Idea Check) was released publicly on 2026-11-12. Every change now lands through a
  squash-merged pull request with a green `ci-success`.
- In flight: market idea finding, `docs/specs/market-idea-finding.md`. Six of its seven pull requests are built: safeguards
  (#52), sidecar reads (#53), storage (#54), quote check and scoring (#55), engine (#56) and the screens. **It is off
  (`features.ideaFinding`) and has never run on a real model.** The seventh starts with a paid run that needs the owner's
  own yes, measures the cost and the two thresholds, and only then switches it on.
- The Reddit archive (Arctic Shift) answered HTTP 500 to every request on 2026-12-21 and 22. Its new reads have never been
  answered live, and for most markets a run without it is weak. Try it again before the paid run.
- Done 2026-12-21: businesses for sale (#51, rules in `docs/ADR/0006-businesses-for-sale-sources.md`). TrustMRR,
  Acquire.com and Flippa are built from their documentation and have not answered a real request yet: that needs a key
  for each. No security review has covered it (SWEEP-F56).
- Next: the open Dependabot updates.
- Waiting on owner: the yes for the paid idea-finding run, and what to do if the Reddit archive stays down; a TrustMRR key, to try that marketplace for real; TrustMRR's written permission before its listings
  may reach a model or a hosted copy.
- Setup progress and the mapping table: `.planning/agent-setup.md`.

## Roadmap (next 3–5 items)
- ~~First public release: clean history, green CI, a stranger can clone and boot it.~~ Done 2026-11-12.
- Idea finding for a market: a pre-project stage that returns ranked, evidence-backed problem
  candidates and hands the chosen one to phase 1. Starts with a one-page spec in `docs/specs/`.
- Diagnose what freezes a tool-input stream mid-document (today it is loud and recoverable, not explained).

## Decisions in flight
- 2026-12-21 — Marketplaces are read only through an interface they publish for it. Flippa, through a paid scraper on the
  operator's own account, is the one exception and is off by default (ADR-0006).
- 2026-12-21 — Idea finding has no daily run limit: it protected a balance the app no longer has.
- 2026-11-12 — Merges to `main` are squash-only (one commit per PR, one identity).
- 2026-11-12 — Release as Apache-2.0 open source. The public history starts with one commit holding the
  ChatJS code at the fork point, credited to ChatJS in its message, followed by a clean replay of our
  commits — keeps private material out; `NOTICE` and `LICENSE` carry the attribution.
- 2026-11-12 — The two keyless Reddit scraper lanes are removed; the Arctic Shift public-API lane stays
  — the scrapers route around an access control (see `.claude/rules/research-sources.md`).

### Blockers/Concerns
<!-- Push gates go here as top-level bullets. Clear with a RESOLVED: line inside the bullet; never delete. -->
- **Public-release push blocker (2026-11-12, from `release/public-prep-261112`): do NOT git push origin main
  until the release gate passes.** Why: the target repository is public, so the first push publishes
  every commit it carries. The gate proves the history holds no private material and that the tested
  tree is the one that ships.
  RESOLVED: 2026-11-12 — the release gate passed on the rebuilt public history (identities, blurred times,
  private strings, secrets, per-commit verification), and the tested tree is the tip.

## Session log (newest first, one line each, keep ≤20)
- 2026-12-21 — Businesses for sale: search, matching, storage and screens built on `feat/listings-261221`.
- 2026-11-12 — Public release: history rebuilt, release gate passed, pushed; rulesets and repo settings applied.
- 2026-11-12 — Agent-operating structure installed (hooks, rules, state, docs skeleton).
