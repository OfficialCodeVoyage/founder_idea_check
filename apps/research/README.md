# `apps/research` — demand-signal and simulation sidecar

Python service behind two TypeScript clients:

- `apps/chat/lib/signals/sidecar.ts` — the demand-signal contract
- `apps/chat/lib/research/simulation.ts` — the Step 8 persona simulation

## Why it exists at all

Two reasons, and neither is "we like Python".

1. **The adapters already exist there.** `mvanhorn/last30days-skill` (MIT) has
   seventeen source adapters carrying years of accumulated knowledge about
   endpoints that fight back. Reimplementing them in TypeScript would mean
   owning an anti-bot maintenance treadmill forever, for no gain.
2. **OASIS is Python** (`>=3.10,<3.15` as of camel-oasis 0.2.6). Step 8 could not live in the
   Next.js app whatever we wanted.

## Python version

**3.11, the tested version.** It was pinned for OASIS: `camel-ai/oasis` @ `40bf1705`
(camel-oasis 0.2.5) declared `python = ">=3.10.0,<3.12"` in its own `pyproject.toml`
(line 25). camel-oasis 0.2.6 and camel-ai 0.2.90 now declare `>=3.10,<3.15` (PyPI
metadata, read 2026-11-13), so OASIS no longer forces `<3.12`; the sidecar stays on
3.11 as tested, and loosening it is a separate change. The reasoning is repeated in
`pyproject.toml` and in the `Dockerfile`, because this is the decision most
likely to be "cleaned up" by someone who did not know why it was there.

## Running it

```bash
uv venv --python 3.11 .venv
VIRTUAL_ENV="$PWD/.venv" uv pip install -e ".[dev]"
.venv/bin/python -m uvicorn app.main:app --port 8099
```

The `simulation` extra is **not** installed by default and should not be:
`import oasis` eagerly pulls torch, sentence-transformers and scikit-learn and
probes CUDA at import time. `/v1/simulate` reports `oasis-not-installed` as a
named condition until you install it:

```bash
VIRTUAL_ENV="$PWD/.venv" uv pip install -e ".[simulation]"
```

That extra installs `igraph` (GPL-2.0-or-later) through OASIS, on your machine,
from PyPI. This project ships no `igraph` and publishes no simulation image; if
you build one with `docker build --target simulation`, keep it to yourself or
meet the GPL's terms for it. Details are in `THIRD_PARTY-research.md`.

## Tests

Every test runs with **no network and no API key**. A test that needs either
belongs in a manual probe script, not here.

```bash
.venv/bin/python -m pytest
.venv/bin/python -m ruff check app tests
```

## The one thing you must not break

**An adapter never returns `[]` to mean "something went wrong."** Empty means
"we searched, and the topic genuinely has no coverage" — a legitimate finding
the phase gate acts on. Everything else raises a named error from
`app/errors.py`, which the route turns into `{"ok": false, "kind": ...}`.

The keyless adapters were only ever verified from a **residential IP**. From a
Vercel or AWS egress range, DuckDuckGo's HTML endpoint is expected to 403 or
serve a challenge page. If that came back as `[]`, the app would tell every
founder "nobody is discussing your idea" and the gate would BLOCK them on the
strength of it.

## Sources

| id | Default | Hosted | Credential |
|---|---|---|---|
| `hackernews` | on | allowed | none |
| `web-keyless` | on | allowed | none |
| `github` | off | allowed | `GITHUB_TOKEN` |
| `arctic-shift` | off | allowed | none |

`arctic-shift` is the only Reddit lane. It calls a third party's public archive
API and never Reddit's own servers. Read `app/sources/reddit_gate.py` before
changing it or adding another Reddit lane. The short version: a lane that reads
Reddit's own unauthenticated endpoints works *because* Reddit's `.json`
endpoints 403 while others do not, which is routing around an access control, so
none ships; and storing posts makes the operator a GDPR controller with no lawful
basis and no way to honour erasure, so the archive is asked for a field list
without the author and no username is ever received.

The archive matches every word it is sent, so the lane does not forward the
researcher's web-search string: `keyword_query` drops search operators
(`site:`, `-term`, `OR`), quotes, stopwords, web-search boilerplate and research
framing (perspectives, insights, strategies, challenges, and the kind of source
asked for: official, qualitative, evidence, findings, analysis, recent) and keeps
the first two content words (a framing word that is often the topic itself, such
as needs, behaviour or patterns, is kept), sent as the archive's `title` keyword
parameter, so the lane matches titles only. (On 2026-11-12 the archive answered the `query`
parameter, title and body together per its README, with HTTP 422 on four probes
out of four and `title` on two out of six; the 422 body reads "Timeout. Maybe
slow down a bit". That sample cannot separate the parameter from the moment each
request was made, so `title` is kept for being the README's own example, not
because it is proven better.) The archive's own timeouts and load-shedding are
the dominant failure, so the lane is polite and bounded:
- one request per second, a pause of two seconds between subreddits, and at most
  two subreddits per call (the best-fitting two; the app lists them best first)
  once one of them has found posts or any problem has been seen. While every
  subreddit asked so far answered cleanly with no posts, the rest are asked too
  (same pause, cool-down checked before each): the cap spares an overloaded
  archive, and one that answers fine is not overloaded;
- a 429 is not retried: it starts a cool-down of the lane (the pause the archive
  named, thirty seconds when it names none, at most sixty) during which no search
  asks the archive at all, and the rest of that call's subreddits are not asked;
- a timeout of the archive's search is either a 422 whose body (not its URL) says
  "Timeout" or a 200 whose body says the same words. It is the archive's search
  timing out on its side, not a rate limit and not a bad query, and it is not
  retried: a retry over the most recent thirty days timed out again five times
  out of five in a live run, so it only loaded an archive that was already
  struggling. Both forms are handled alike: the timeout ends the call (the
  remaining subreddits are not asked), starts a twenty-second cool-down of the
  lane under the same rule as a 429, and is reported as a timeout. A step whose
  archive is timing out therefore costs about one request per query, where it
  used to cost up to eight;
- the cool-down is checked again before every subreddit's request, because the
  two queries of a step run at the same time and the other one may have started
  it while this one waited;
- no request is ever repeated; in the keyword search any other 4xx is a rejected query;
- twenty-five seconds for the whole lane.

The lane report shows a plain sentence for each failure, and since it is shown to
the founder verbatim every line the lane raises is a whole sentence with a subject
(including the one a paused lane answers with). The request URL and the
start of the response body are written to the sidecar's log (`research.arctic_shift`)
and never returned, because the report is shown to the founder verbatim. When the
lane returns nothing because it was rate-limited, timed out, rejected the query or
ran out of time, it says so in those words instead of reporting an empty result.
The same holds when a problem made the two-subreddit cap apply and subreddits were
left out: that is a lane that was not searched in full, so it is reported as a
failure naming each subreddit. "Found nothing" (an empty result) is kept for a
lane in which every subreddit it was given answered cleanly with no posts.

Hacker News is searched with Algolia's `optionalWords`, restricted to the title
(`restrictSearchableAttributes=title`, which the upstream request does not set: the
relevance test below reads the title only, so a body-only hit would fill a slot of
the over-fetched page and then be dropped; the one word of the query Algolia still
requires is its first content word, so a query that opens with "official" or "best"
is not limited to titles that contain it), so a page of stories comes back
whatever the topic, and the lane keeps a story only when it is on
topic for the query (`app/sources/hackernews.py::matches_a_content_word`). Only the
**title** decides: one content word of the query in it is enough, or two
different weak ones ("code" and "review"). The story's text (the Show HN or Ask HN
body) is **not read**. Two live runs let off-topic stories in on their text, even
under a rule that wanted two different words in it ("read" plus any other word of a
long query: a notes app, a password-cracking write-up, a browser extension), so the
rule is title-only. The cost: an Ask HN or Show HN thread whose title does not name
the topic and whose text does is missed. "Different" means a different word family:
"read", "reader" and "reading" are one word (a plural comes off, and so do "-ing",
"-ed" and "-er", in turn, when four letters or more are left, so "ring" stays whole
and "engineer", "engineers" and "engineering" are one word).
Stopwords, numbers and years, countries, file types, research filler
(report, survey, official, qualitative), time and age words and broad tech words
(AI, app, tool) are never content words, and neither is a word one of them was
turned into with "-ing", "-ed" or "-er" ("tooling", "reporting", "researchers"):
a derived form that counted would match a title that has only the filler word. A query with no content word falls back to
any weak word, then any word, **in the title**, rather than returning nothing; a lane
with nothing titled for the query is an empty finding, not a failure.

**Known limit: Hacker News relevance is lexical.** One generic word of a long query in
a title still passes ("Career at home vs. Simple life abroad?" for "home", "Tailscale-rs:
Official Rust library" for "library", a legislation story for "parent"), so for a buyer
who is not a developer some off-topic stories remain. Today that is bounded by the
per-search lane limit below (3 for such a buyer, the rest reported as left out) and
the 0.25 audience weight. The real fix is semantic relevance (embedding similarity
between the title and the founder's question); it is not built.
`.planning/codebase/CONCERNS.md` (rank 11) carries the entry.

The permission gate (`app/sources/base.py::assert_permitted`) still supports a
source that is barred in hosted mode or needs a credential beyond the operator
toggle; no registered source uses either today.

## Ranking sources against the founder's buyer

**The sidecar does not decide this, and the decision is deliberate rather than
inherited.** Take a founder whose buyer is parents of 3-8 year olds, validating
a bedtime-routine app. A report for them that leads with Hacker News answers in
the wrong room: Hacker News is a developer forum. Nothing prioritised it on
purpose: every project got the same lanes in the same order, and that order was
the order they happen to be written in a registry, which put Hacker News first
(and made it the only lane left whenever the others were switched off).

The ranking now lives in **`apps/chat/lib/signals/audience.ts`**, on the app
side, and the reasoning for that placement is in the file. The short version is
that it could not live here: `POST /v1/signals/{source_id}` runs **exactly one
source per request** and builds its plan with `source_weights={id: 1.0}`, so a
per-source weight in `app/pipeline/fusion.py` multiplies every item in the one
stream by the same number and reorders nothing. Cross-lane ordering only exists
where several lanes meet, which is `runSignalHarvest`, on the other side of the
wire. A weight added here would have looked like a ranking and changed nothing.

What that module decides, given the project's `target_user` segment:

| buyer | order |
|---|---|
| not a developer (parents, teachers, bookkeepers, dog walkers) | Reddit → general web → GitHub → **Hacker News last** |
| a developer | Hacker News → GitHub → Reddit → general web |
| **not established** | general web → Reddit → Hacker News, GitHub |

The neutral row is a named, defended ordering and not a fall-through: the
general web is the only lane that commits to no audience, and Hacker News and
GitHub are narrow single-population corpora that must not lead when the buyer is
unknown. "Unknown" is its own arm carrying no weight — never a `0`, never a
silent default to the developer ordering.

**A weight is a multiplier on the relevance this sidecar already computed, and
it never reaches zero.** Every lane still runs, still appears in the per-lane
report, and can still lead on merit: a Hacker News thread roughly four times more
relevant than the Reddit alternative still comes first for a parent buyer.
Deprioritised is not disabled.

**A weight orders; it does not bound.** Three live runs in a row still filled
about half of a parents-of-readers run's sources with Hacker News stories (49 of
93 in the third, 27 of them AI-tool and government stories), because the
researcher's long queries carry framing words that match any story and word lists
alone did not converge. So the two narrow developer lanes also have a **per-search
limit** (`SourceRanking.laneLimits`, applied per query by `limitLanes` after the
weighted order, keeping the lane's top-ranked results):

| buyer | Hacker News | GitHub |
|---|---|---|
| not a developer | at most 3 per search | at most 3 per search |
| **not established** | at most 5 per search | at most 5 per search |
| a developer | no limit | no limit |

The limit is never silent. The researcher model's tool result says how many
results of which lane were left out and why (`omittedByLaneLimit`,
`laneLimitNote`: "this buyer is not a developer" or "the buyer is not known"), the
app log records it, and the per-lane report the founder sees reads, for example,
"3 signals kept, 2 left out (this buyer is not a developer)". The run header's
source count and the Sources chip both count what was kept. Note that the limit
only bites when a lane returns more than it, and a search asks each lane for
`maxResults` (5 by default), so the unknown-buyer limit of 5 is inert until a
researcher asks for more.

### `options`, and why the Arctic Shift lane used to refuse everything

`SignalRequest.options` is a free-form dict passed straight to
`SourceQuery.options`. Two adapters read it:

| source | options | what is read | `thread_id` |
|---|---|---|---|
| `hackernews` | none | stories whose title matches, as above | no |
| `hackernews` | `{"tags": "story"}` | the same search and the same rules | the story's own id |
| `hackernews` | `{"tags": "comment"}` | comments whose **text** matches; no title-word test, no points floor | `story_id` |
| `arctic-shift` | `{"subreddits": [...]}` | the keyword search of post titles | no |
| `arctic-shift` | `{"subreddits": [one], "kind": "posts", "recent": true}` | the newest posts of one community, no keyword | `t3_` + the post's id |
| `arctic-shift` | the same with `"kind": "comments"` | its newest comments | the comment's `link_id` (`t3_…`) |

A wrong value is **refused**, never ignored: `ok: false`, kind `schema-drift`, naming
the option, and nothing is asked upstream (`tags` other than the two; `recent` that is
not a boolean; `kind` without `recent: true`, or the reverse; anything but exactly one
subreddit name in a keyword-free read; dates it cannot bound a window with).

`thread_id` is what tells two comments of one conversation from two conversations: an
HN comment's link does not name its story. It reaches the app as
`DemandSignal.threadId` and is absent, not null, everywhere else.

**Quotes** are cut from a comment, from a recent post's text and from a Hacker News
story's text read with `tags: "story"`, so a complaint quoted to be answered is not
counted as the quoter's; a comment with nothing else is left out. A quote starts at a
line that starts with ">"; a line that only contains ">" stays. On Reddit it goes on to
the next blank line, as its markdown reads it, and a spoiler line (">!text!<") is the
author's own and stays. On Hacker News it is the one line, since a single line break
separates paragraphs there.

**Removal notices** ("[removed]", "[deleted]", "[deleted by user]", "[ Removed by
moderator ]", "[ Removed by Reddit ]" and its longer forms, whatever the case or
spacing) are not words in these reads. A recent post whose title is one and whose text is empty or one is dropped; if
its text survived, it is titled "Post in r/name".

**Usernames and moderators.** The keyword-free read takes every `u/name` out of a text
("[user]" stands there) and leaves out what a moderator, AutoModerator or Reddit posted
as such (`distinguished`).

The keyword search still carries quoted lines and notices as they come, and the story
search without `tags` still carries quoted lines (`.planning/DEFERRED-BY-BLOCKER.md`,
SWEEP-F60 and F61).

**Comments** (both sources) carry the words of the comment alone in `snippet`. The
`title` is the story's on Hacker News and "Comment in r/name" on Reddit, so it is not
the author's words, and near-duplicates are compared on the text alone. Hacker News
still keeps at most three items per author in a call, so 25 hits can return fewer.

**Near-duplicates** in a read that carries `thread_id` (`app/main.py::_dedupe`): two
items from different threads, or from two known and different authors, are merged only
when their words are the same once case and punctuation are ignored. Alike is enough
only within one thread and, where authors are known, one author. A read without
`thread_id` is compared as before.

**The keyword-free read** (`recent: true`) asks once for at most `limit` (up to 100)
items, newest first, within the request's `date_from`/`date_to` cut to the 365 days
before `date_to`. It runs under the lane's limiter and pause, is never repeated, and a
failure names the community: an empty list from it means the archive answered and there
was nothing.

For this read and the community check, **every way of running out of time** ends the
asking and starts the twenty-second pause: the archive's two wordings ("Timeout. Maybe
slow down a bit" and "Query timed out", under any status or inside a 200), a timeout
status (408, 504, 522, 524) and a request it never answered. A request that this service
cut off after less than ten seconds, because its own time ran out, starts no pause. A failure of the keyword-free read while the lane is paused carries
**`retry_after_seconds`** (whole seconds, at most sixty), read by the app as
`SignalFailure.retryAfterSeconds`. A community check that ended because of a 429 or a
timeout, or that a pause already running stopped, carries the same key beside
`ok: true`. The keyword search still pauses only for the first wording, as a 422 or
inside a 200 (`.planning/DEFERRED-BY-BLOCKER.md`, SWEEP-F58 and F59).

In the same two, **a request the archive rejects** (HTTP 400, 404, or a 422 that is not
a timeout) is not an outage: it is `schema-drift`, it starts no pause, and asking again
will not help. In a community check the rejected name is unanswered; when every request
the check sent was rejected, the reply is `ok: false`, kind `schema-drift`. The keyword
search still calls these a rejected query, `unavailable`.

The keyword search **refuses** a query with no subreddits, on purpose: Arctic Shift's
keyword parameters are documented as working only alongside `subreddit` or
`author`, so there is no global keyword search and an unscoped answer would read
as "we searched and found little" when no search happened. The app never sent
`options`, so the lane could be enabled, reachable and correct and still refuse
every single request. `sourceOptionsFor` now chooses the subreddits from the
same segment decision as the weights — r/Parenting, r/daddit, r/Mommit,
r/kindergarten for a parent buyer — because choosing subreddits for a
project *is* the segment question.

With no segment, no subreddits are sent and this lane answers with its own
written refusal naming the parameter it needs. That is the intended outcome: it
tells the founder that naming their buyer is what unlocks the Reddit lane.
`tests/test_api.py` pins both halves of the `options` contract from this side.

## `POST /v1/communities`: which proposed subreddits are real

For a caller that proposed subreddit names (a model, for market idea finding) and must
check them before reading them. The app calls it
through `apps/chat/lib/signals/sidecar.ts::createSidecarCommunityCheck`. It sits behind
`require_caller` and the `arctic-shift` gate.

```
<- {"names": ["hotels", "r/nightaudit"]}              1 to 10 names
-> {"ok": true, "source_id": "arctic-shift", "communities": [
     {"name": "hotels", "status": "kept", "reason": null,
      "subreddit": "hotels", "subscribers": 34771},
     {"name": "r/nightaudit", "status": "dropped", "reason": "it has fewer than 1,000 subscribers",
      "subreddit": "nightaudit", "subscribers": 120}]}
-> {"ok": true, "source_id": "arctic-shift", "communities": [...], "retry_after_seconds": 20}
-> {"ok": false, "source_id": "arctic-shift", "kind": "disabled", "detail": "..."}
```

(The counts are illustrations.) One answer per name, in order, under the name as sent.
**Kept** only if the archive knows the community, marks it not `over18` and counts at
least 1,000 subscribers. **Dropped** says which rule failed, or that the name is not a
subreddit name (a `u_…` profile included). **Unanswered** means nothing is known: the
archive failed, did not say, or was not asked because of a 429, a timeout, a 403 or the
forty-second limit of one call. An unanswered name is neither real nor false.

The archive says it updates subreddit data infrequently. This endpoint and the comment
search were written from its API README and are **not verified live**: it answered
HTTP 500 to every request on 2026-12-21.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `RESEARCH_HOSTED` | `true` | Fail-closed. Unset means hosted, which bars any source that is barred in hosted mode (none is today). |
| `RESEARCH_ENABLED_SOURCES` | `hackernews,web-keyless` | Comma-separated ids. Unknown ids are reported at `/v1/health`, not ignored. **Read by the app too** — `parseOperatorEnabledSources` in `apps/chat/lib/signals/providers.ts` parses it the same way, because the app also declines to ask for a source the operator did not enable. |
| `RESEARCH_SIDECAR_TOKEN` | — | Shared secret for `/v1/signals`, `/v1/communities` and `/v1/simulate` (sent by the app as `Authorization: Bearer …`; `/v1/health` stays open and reports only the mode). **Set, it is required from every caller.** Unset, the sidecar serves loopback callers only, and only requests whose `Host` is `localhost`, `127.0.0.1` or `[::1]` (the DNS-rebinding guard: a hostile web page cannot change the Host its browser sends), and logs one warning at startup — zero setup when the app and the sidecar run on the same machine, no protection from other local processes. **Read by the app too** (`apps/chat/lib/env-schema.ts`): set the same value on both sides whenever the app reaches the sidecar over a network, which includes any Vercel deployment. |
| `RESEARCH_SIDECAR_ALLOW_UNAUTHENTICATED` | `false` | With no token, serve any caller instead of loopback only. Only for the containerised dev sidecar in `docker-compose.yml`, which sees the host's calls arrive from the Docker bridge and is protected by its 127.0.0.1 port binding instead. Never in a deployed environment. |
| `GITHUB_TOKEN` | — | Required by the `github` source. |
| `RESEARCH_SEARXNG_URL` | — | **Set it for usable web search.** First rung of the keyless ladder, and on a residential connection the only rung that answers: DuckDuckGo serves the sidecar a challenge page, so with this unset `web-keyless` reports `blocked` and Hacker News becomes the only working source, which is a poor room for a consumer idea. SearXNG is AGPL-3.0, so the default compose stack does not run it: start the opt-in overlay with `docker compose -f docker-compose.yml -f docker-compose.searxng.yml up -d searxng` and set this to `http://127.0.0.1:8888`, or point it at an instance you already run. Stays a URL because the sidecar runs on the host in dev, where a compose service name would not resolve. |
| `OPENAI_API_KEY` | — | **Required by the simulation lane, in THIS process's own environment.** The Next.js app having it is irrelevant — `/v1/simulate` calls the model from here. Without it every agent fails at call time and the run returns zero reactions. Cost one failed run to discover, which is why it is now first in this table. In dev, start the sidecar through `bunx dotenv-cli -e <repo>/.env.local -- …` so it inherits the repo-root key. |
| `RESEARCH_SIM_MODEL` | `gpt-5.6-luna` | CAMEL model type for the simulation. Moved off `gpt-4o-mini` on 2026-08-21: TAU-Bench measures agentic tool use in multi-turn conversation, which is exactly what an OASIS agent does, and 4o-mini scores 26.7% against luna's 70.7% for about +0.1¢ per run. Checked against `GET {base}/models/{id}` before a run starts: a typo is refused as `unknown-simulation-model` instead of failing per-agent at call time. CAMEL itself accepts any string, so this check is the only thing standing between a misspelling and a silent empty run. |
| `RESEARCH_SIM_REASONING_EFFORT` | derived from the model | Sent as `model_config_dict={"reasoning_effort": …}`. **Leave it unset.** Unset means "derive it": `none` for the `gpt-5.6-*` family, omitted for everything else. That split is not cosmetic — every OASIS action is a function tool call, CAMEL posts to `chat/completions`, and that family refuses tools there at any effort above `none`, while `gpt-4o-mini` refuses the key itself. Setting it to the **empty string** is different from leaving it unset: empty means "never send this", and it overrides the derived default. |
| `RESEARCH_SIM_BASE_URL` | — | OpenAI-compatible gateway for the simulation. Also the base for the model-id check above. |
| `RESEARCH_SIM_CONCURRENCY` | `8` | OASIS `semaphore=`. Its own default is 128, which will 429 a shared gateway. |

## Provenance

Every vendored file carries a banner naming its upstream path, licence and
commit SHA. The ledger is `THIRD_PARTY-research.md` at the repository root, and
the full licence texts are in `LICENSES/`.
