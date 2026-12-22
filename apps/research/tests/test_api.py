"""The wire contract, exercised through the real FastAPI app with no network.

These tests are the other half of `apps/chat/lib/signals/sidecar.test.ts`. The
two suites assert the same shapes from opposite sides, which is what stops the
sidecar and the app drifting apart silently.
"""

from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient

from app.errors import SourceBlocked, SourceRateLimited, SourceTimeout, SourceUnavailable
from app.sources import arctic_shift, hackernews


@pytest.fixture
def client(monkeypatch):
    """A hosted deployment with the default sources, built fresh per test."""
    monkeypatch.setenv("RESEARCH_HOSTED", "true")
    monkeypatch.delenv("RESEARCH_ENABLED_SOURCES", raising=False)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("RESEARCH_SIDECAR_TOKEN", raising=False)
    monkeypatch.delenv("RESEARCH_SIDECAR_ALLOW_UNAUTHENTICATED", raising=False)
    main = importlib.reload(importlib.import_module("app.main"))
    return local_client(main), main


def local_client(main) -> TestClient:
    """A caller on loopback, which is what the no-token default serves.

    TestClient's own default peer is the name "testclient", which
    `require_caller` rightly refuses: a name is not a loopback address. Its
    default Host, "testserver", is refused too (the DNS-rebinding guard), so
    the request is addressed to localhost as the app's own calls are.
    """
    return TestClient(main.app, base_url="http://localhost:8099", client=("127.0.0.1", 50000))


def body(source_id: str = "hackernews") -> dict:
    return {
        "query": "dog walking scheduling",
        "limit": 5,
        "date_from": "2026-07-01",
        "date_to": "2026-08-01",
    }


class TestHealth:
    def test_reports_the_gate_position_for_every_source(self, client):
        http, _ = client
        payload = http.get("/v1/health").json()
        assert payload["hosted"] is True
        ids = {source["id"] for source in payload["sources"]}
        assert ids == {
            "hackernews",
            "web-keyless",
            "github",
            "arctic-shift",
        }

    def test_never_leaks_a_credential_value(self, monkeypatch):
        monkeypatch.setenv("GITHUB_TOKEN", "ghp_supersecret")
        main = importlib.reload(importlib.import_module("app.main"))
        payload = TestClient(main.app).get("/v1/health").json()
        assert payload["credentials_present"] == ["GITHUB_TOKEN"]
        assert "ghp_supersecret" not in str(payload)

    def test_surfaces_an_unknown_source_id_rather_than_dropping_it(self, monkeypatch):
        # NOT "arctic-shift" any more — that is a real source id now, and a
        # test for unknown-id handling that names a known id proves nothing.
        monkeypatch.setenv("RESEARCH_ENABLED_SOURCES", "hackernews,no-such-source")
        main = importlib.reload(importlib.import_module("app.main"))
        payload = TestClient(main.app).get("/v1/health").json()
        assert payload["unknown_source_ids"] == ["no-such-source"]


class TestSignalsContract:
    def test_an_unknown_source_id_is_a_200_with_ok_false(self, client):
        http, _ = client
        response = http.post("/v1/signals/no-such-source", json=body())
        assert response.status_code == 200
        payload = response.json()
        assert payload["ok"] is False
        assert payload["kind"] == "schema-drift"

    def test_a_gate_refusal_is_a_200_with_kind_disabled(self, client):
        # Not a 403. A 403 from the sidecar means "the sidecar refused you",
        # which classifySidecarStatus maps to missing-credential — sending an
        # operator to look for a key that was never needed.
        http, _ = client
        response = http.post("/v1/signals/arctic-shift", json=body())
        assert response.status_code == 200
        payload = response.json()
        assert payload["ok"] is False
        assert payload["kind"] == "disabled"
        assert "not enabled" in payload["detail"]

    def test_a_missing_credential_is_named_as_such(self, monkeypatch):
        monkeypatch.setenv("RESEARCH_ENABLED_SOURCES", "github")
        monkeypatch.delenv("GITHUB_TOKEN", raising=False)
        monkeypatch.delenv("RESEARCH_SIDECAR_TOKEN", raising=False)
        main = importlib.reload(importlib.import_module("app.main"))
        payload = local_client(main).post("/v1/signals/github", json=body()).json()
        assert payload["kind"] == "missing-credential"
        assert "GITHUB_TOKEN" in payload["detail"]

    def test_AN_UPSTREAM_403_IS_HTTP_200_WITH_KIND_BLOCKED(self, client, monkeypatch):
        # THE MOST IMPORTANT TEST IN THIS FILE. The sidecar succeeded at its job
        # — it tried the source and reported honestly. A 5xx here would be
        # indistinguishable from the sidecar itself being broken.
        http, main = client

        class Blocked:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, _query):
                raise SourceBlocked("HTTP 403 from a datacenter egress range")

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Blocked())

        response = http.post("/v1/signals/hackernews", json=body())
        assert response.status_code == 200
        payload = response.json()
        assert payload["ok"] is False
        assert payload["kind"] == "blocked"
        assert "403" in payload["detail"]

    def test_an_empty_result_is_ok_true_with_no_signals(self, client, monkeypatch):
        # Distinct from blocked, and that distinction is the whole point.
        http, main = client

        class Empty:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, _query):
                return []

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Empty())

        payload = http.post("/v1/signals/hackernews", json=body()).json()
        assert payload["ok"] is True
        assert payload["signals"] == []

    def test_an_adapter_that_breaks_its_contract_is_schema_drift_not_unavailable(
        self, client, monkeypatch
    ):
        # The fix is a code change, not a retry.
        http, main = client

        class Rogue:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, _query):
                raise RuntimeError("forgot to wrap this")

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Rogue())

        payload = http.post("/v1/signals/hackernews", json=body()).json()
        assert payload["kind"] == "schema-drift"
        assert "RuntimeError" in payload["detail"]

    def test_signals_carry_exactly_the_keys_the_typescript_side_parses(self, client, monkeypatch):
        http, main = client
        from app.schema import SourceItem

        class Fake:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, _query):
                return [
                    SourceItem(
                        item_id="HN1",
                        source="hackernews",
                        title="Coordinating dog walkers",
                        body="We use a spreadsheet.",
                        url="https://news.ycombinator.com/item?id=1",
                        author="realperson",
                        published_at="2026-07-20",
                        date_confidence="high",
                        engagement={"score": 40},
                        relevance_hint=0.8,
                        snippet="We use a spreadsheet.",
                    )
                ]

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Fake())

        payload = http.post("/v1/signals/hackernews", json=body()).json()
        assert payload["ok"] is True
        assert payload["source_id"] == "hackernews"
        signal = payload["signals"][0]
        assert sorted(signal) == [
            "engagement",
            "id",
            "published_at",
            "relevance",
            "snippet",
            "title",
            "url",
        ]
        # And the author never reaches the wire.
        assert "realperson" not in str(payload)

    def test_options_reach_the_adapter_verbatim(self, client, monkeypatch):
        """THE HALF OF THE ARCTIC SHIFT LANE THAT WAS NEVER CONNECTED.

        `arctic_shift.py` refuses any query with no subreddits — deliberately,
        because Arctic Shift's `query` parameter is documented as working only
        alongside `subreddit` or `author`, so it cannot search all of Reddit for
        a phrase and an unscoped answer would read as "we searched and found
        little" when no search happened.

        The lane was enabled, correct and reachable, and refused EVERY request,
        because `sidecarWebSearch` on the TypeScript side built its body as
        `{query, limit, from, to}` and never sent `options`. That end now sends
        them (see `sourceOptionsFor` in apps/chat/lib/signals/audience.ts); this
        pins the receiving end, so the contract cannot rot from either side.
        """
        http, main = client
        seen = {}

        class Recording:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, query):
                seen["options"] = query.options
                return []

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Recording())

        payload = http.post(
            "/v1/signals/hackernews",
            json={
                **body(),
                "options": {"subreddits": ["Parenting", "daddit"]},
            },
        ).json()
        assert payload["ok"] is True
        assert seen["options"] == {"subreddits": ["Parenting", "daddit"]}

    def test_an_omitted_options_key_is_an_empty_dict_not_a_missing_attribute(
        self, client, monkeypatch
    ):
        """An adapter reads `query.options.get(...)`; it must never see None.

        The TypeScript side omits the key entirely for a source with no options
        rather than sending `{}`, which is the honest encoding of "nothing was
        chosen" — so this default is what makes that safe.
        """
        http, main = client
        seen = {}

        class Recording:
            descriptor = main.find_descriptor("hackernews")

            def fetch(self, query):
                seen["options"] = query.options
                return []

        monkeypatch.setattr(main, "resolve_permitted_source", lambda *_: Recording())

        http.post("/v1/signals/hackernews", json=body())
        assert seen["options"] == {}


class TestSimulateContract:
    def test_a_missing_oasis_is_a_200_with_a_named_kind(self, client):
        try:
            import oasis  # noqa: F401
        except ImportError:
            pass
        else:
            pytest.skip("OASIS is installed in this environment")

        http, _ = client
        response = http.post(
            "/v1/simulate",
            json={
                "personas": [
                    {
                        "username": "a",
                        "bio": "b",
                        "persona": "p",
                        "age": 30,
                        "gender": "f",
                        "mbti": "XXXX",
                        "country": "UK",
                    },
                    {
                        "username": "b",
                        "bio": "b",
                        "persona": "p",
                        "age": 40,
                        "gender": "m",
                        "mbti": "XXXX",
                        "country": "US",
                    },
                ],
                "pitch": "an app for coordinating dog walkers",
                "rounds": 1,
            },
        )
        assert response.status_code == 200
        payload = response.json()
        assert payload["ok"] is False
        assert payload["kind"] == "oasis-not-installed"

    def test_a_single_persona_is_refused_before_anything_heavy_loads(self, client):
        http, _ = client
        payload = http.post(
            "/v1/simulate",
            json={
                "personas": [
                    {
                        "username": "a",
                        "bio": "b",
                        "persona": "p",
                        "age": 30,
                        "gender": "f",
                        "mbti": "XXXX",
                        "country": "UK",
                    }
                ],
                "pitch": "a pitch",
                "rounds": 1,
            },
        ).json()
        assert payload["ok"] is False
        assert payload["kind"] == "invalid-personas"
        assert "only one persona" in payload["detail"]


def _persona(username: str) -> dict:
    return {
        "username": username,
        "bio": "b",
        "persona": "p",
        "age": 30,
        "gender": "f",
        "mbti": "XXXX",
        "country": "UK",
    }


class TestCallerAuth:
    """`require_caller`: the spending endpoints are not an open proxy."""

    @staticmethod
    def _reload(monkeypatch, *, token: str | None = None, allow: str | None = None):
        monkeypatch.setenv("RESEARCH_HOSTED", "true")
        monkeypatch.delenv("RESEARCH_ENABLED_SOURCES", raising=False)
        for name, value in (
            ("RESEARCH_SIDECAR_TOKEN", token),
            ("RESEARCH_SIDECAR_ALLOW_UNAUTHENTICATED", allow),
        ):
            if value is None:
                monkeypatch.delenv(name, raising=False)
            else:
                monkeypatch.setenv(name, value)
        return importlib.reload(importlib.import_module("app.main"))

    def test_with_no_token_a_non_loopback_caller_is_refused(self, monkeypatch):
        main = self._reload(monkeypatch)
        remote = TestClient(main.app, client=("203.0.113.7", 40000))
        response = remote.post("/v1/signals/hackernews", json=body())
        assert response.status_code == 403
        assert "RESEARCH_SIDECAR_TOKEN" in response.json()["detail"]
        simulate = remote.post("/v1/simulate", json={"personas": [], "pitch": "x"})
        assert simulate.status_code == 403

    def test_with_no_token_an_ipv4_mapped_loopback_caller_is_served(self, monkeypatch):
        main = self._reload(monkeypatch)
        mapped = TestClient(
            main.app, base_url="http://127.0.0.1:8099", client=("::ffff:127.0.0.1", 40000)
        )
        assert mapped.post("/v1/signals/no-such-source", json=body()).status_code == 200

    @pytest.mark.parametrize("allow", [None, "true"])
    def test_with_no_token_a_rebound_host_is_refused_even_from_loopback(self, monkeypatch, allow):
        # DNS REBINDING. A page at evil.example:8099 re-points its name at
        # 127.0.0.1: the peer is loopback and the browser calls it same-origin,
        # but the Host it sends is still evil.example. Both no-token modes.
        main = self._reload(monkeypatch, allow=allow)
        rebound = TestClient(
            main.app, base_url="http://evil.example:8099", client=("127.0.0.1", 40000)
        )
        assert rebound.post("/v1/signals/no-such-source", json=body()).status_code == 403
        simulate = rebound.post("/v1/simulate", json={"personas": [], "pitch": "x"})
        assert simulate.status_code == 403
        assert "localhost" in simulate.json()["detail"]
        for host in ("localhost:8099", "127.0.0.1:8099", "[::1]:8099", "LOCALHOST"):
            served = local_client(main).post(
                "/v1/signals/no-such-source", json=body(), headers={"host": host}
            )
            assert served.status_code == 200, host

    def test_a_set_token_does_not_depend_on_the_host(self, monkeypatch):
        main = self._reload(monkeypatch, token="s3cret-sidecar-token")
        named = TestClient(
            main.app,
            base_url="http://research:8099",
            client=("172.18.0.5", 40000),
            headers={"Authorization": "Bearer s3cret-sidecar-token"},
        )
        assert named.post("/v1/signals/no-such-source", json=body()).status_code == 200

    def test_a_set_token_is_required_even_from_loopback(self, monkeypatch):
        main = self._reload(monkeypatch, token="s3cret-sidecar-token")
        local = local_client(main)
        assert local.post("/v1/signals/no-such-source", json=body()).status_code == 401
        wrong = local.post(
            "/v1/signals/no-such-source",
            json=body(),
            headers={"Authorization": "Bearer not-the-token"},
        )
        assert wrong.status_code == 401
        right = local.post(
            "/v1/signals/no-such-source",
            json=body(),
            headers={"Authorization": "Bearer s3cret-sidecar-token"},
        )
        assert right.status_code == 200

    def test_a_set_token_lets_a_remote_caller_in(self, monkeypatch):
        main = self._reload(monkeypatch, token="s3cret-sidecar-token")
        remote = TestClient(
            main.app,
            client=("203.0.113.7", 40000),
            headers={"Authorization": "Bearer s3cret-sidecar-token"},
        )
        assert remote.post("/v1/signals/no-such-source", json=body()).status_code == 200

    def test_allow_unauthenticated_serves_a_non_loopback_caller_without_a_token(self, monkeypatch):
        main = self._reload(monkeypatch, allow="true")
        # The Compose path: the host app calls http://localhost:8099, Docker
        # forwards it, and it arrives from the bridge with Host unchanged.
        bridge = TestClient(
            main.app, base_url="http://localhost:8099", client=("172.17.0.1", 40000)
        )
        assert bridge.post("/v1/signals/no-such-source", json=body()).status_code == 200

    def test_health_stays_open_and_never_carries_the_token(self, monkeypatch):
        main = self._reload(monkeypatch, token="s3cret-sidecar-token")
        response = TestClient(main.app, client=("203.0.113.7", 40000)).get("/v1/health")
        assert response.status_code == 200
        assert response.json()["caller_auth"] == "token"
        assert "s3cret-sidecar-token" not in response.text


class TestSimulationRequestCaps:
    def test_more_personas_than_the_cap_is_refused_before_any_run(self, client):
        http, main = client
        personas = [_persona(f"p{i}") for i in range(main.MAX_SIMULATION_PERSONAS + 1)]
        response = http.post("/v1/simulate", json={"personas": personas, "pitch": "a pitch"})
        assert response.status_code == 422

    def test_a_pitch_longer_than_the_cap_is_refused(self, client):
        http, main = client
        response = http.post(
            "/v1/simulate",
            json={
                "personas": [_persona("a"), _persona("b")],
                "pitch": "x" * (main.MAX_SIMULATION_PITCH_CHARS + 1),
            },
        )
        assert response.status_code == 422

    def test_a_persona_entry_larger_than_the_cap_is_refused(self, client):
        http, main = client
        oversized = {**_persona("b"), "persona": "p" * main.MAX_PERSONA_ENTRY_CHARS}
        response = http.post(
            "/v1/simulate",
            json={"personas": [_persona("a"), oversized], "pitch": "a pitch"},
        )
        assert response.status_code == 422
        assert "persona 1" in response.text


# ── THE MARKET READS: comments, a community's newest items, /v1/communities. ─


@pytest.fixture
def market(monkeypatch):
    """Self-host with both sources of the market reads on; no wait, no pause."""
    monkeypatch.setenv("RESEARCH_HOSTED", "false")
    monkeypatch.setenv("RESEARCH_ENABLED_SOURCES", "hackernews,arctic-shift")
    monkeypatch.delenv("RESEARCH_SIDECAR_TOKEN", raising=False)
    monkeypatch.delenv("RESEARCH_SIDECAR_ALLOW_UNAUTHENTICATED", raising=False)
    monkeypatch.setattr(arctic_shift.ARCTIC_SHIFT_COOLDOWN, "until", 0.0)
    monkeypatch.setattr(arctic_shift.ARCTIC_SHIFT_LIMITER, "acquire", lambda max_wait=None: True)
    main = importlib.reload(importlib.import_module("app.main"))
    return local_client(main), main


def _upstream(monkeypatch, module, answer) -> list[str]:
    """Replace one adapter's `get_json`; returns the urls it was asked for."""
    asked: list[str] = []

    def fake_get_json(url, timeout=None):
        asked.append(url)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(module, "get_json", fake_get_json)
    return asked


def _market_body(options: dict, limit: int = 100) -> dict:
    return {
        "query": "hotels",
        "limit": limit,
        "date_from": "2025-12-21",
        "date_to": "2026-12-21",
        "options": options,
    }


def _reddit_comment(comment_id: str, text: str, link_id: str = "t3_abc") -> dict:
    return {
        "id": comment_id,
        "body": text,
        "score": 1,
        "created_utc": 1787245003,
        "subreddit": "hotels",
        "link_id": link_id,
        "author": "a_reddit_username",
    }


def _hn_comment(comment_id: str, text: str, author: str = "an_hn_username", story: int = 5) -> dict:
    return {
        "objectID": comment_id,
        "story_id": story,
        "story_title": "What a very long story title about something quite different looks like",
        "points": None,
        "comment_text": text,
        "author": author,
        "created_at": "2026-11-02T10:00:00Z",
    }


_REDDIT_READ = {"subreddits": ["hotels"], "kind": "comments", "recent": True}

#: (source, module, options, upstream answer): one of each new read.
_NEW_READS = [
    ("arctic-shift", arctic_shift, _REDDIT_READ, {"data": [_reddit_comment("c1", "Audit.")]}),
    (
        "arctic-shift",
        arctic_shift,
        {**_REDDIT_READ, "kind": "posts"},
        {"data": [{"id": "p1", "title": "Audit", "subreddit": "hotels"}]},
    ),
    ("hackernews", hackernews, {"tags": "comment"}, {"hits": [_hn_comment("9", "Audit.")]}),
    (
        "hackernews",
        hackernews,
        {"tags": "story"},
        {"hits": [{"objectID": "5", "title": "Hotels", "points": 9}]},
    ),
]
_NEW_READ_IDS = ["reddit-comments", "reddit-posts", "hn-comments", "hn-stories"]


class TestMarketReadsOnTheWire:
    @pytest.mark.parametrize(("source", "module", "options", "answer"), _NEW_READS, ids=_NEW_READ_IDS)
    def test_the_gate_refuses_a_new_read_before_anything_is_asked(
        self, client, monkeypatch, source, module, options, answer
    ):
        monkeypatch.setenv("RESEARCH_ENABLED_SOURCES", "web-keyless")
        main = importlib.reload(importlib.import_module("app.main"))
        asked = _upstream(monkeypatch, module, answer)
        payload = local_client(main).post(f"/v1/signals/{source}", json=_market_body(options)).json()
        assert (payload["ok"], payload["kind"]) == (False, "disabled")
        assert asked == []

    @pytest.mark.parametrize(("source", "module", "options", "answer"), _NEW_READS, ids=_NEW_READ_IDS)
    def test_a_new_read_is_grounded_like_any_other(
        self, market, monkeypatch, source, module, options, answer
    ):
        http, main = market
        _upstream(monkeypatch, module, answer)
        real = main.grounding.ground_candidates
        seen: list[tuple[list, set]] = []

        def spy(candidates, fetched_urls):
            seen.append((candidates, fetched_urls))
            return real(candidates, fetched_urls)

        monkeypatch.setattr(main.grounding, "ground_candidates", spy)
        signals = http.post(f"/v1/signals/{source}", json=_market_body(options)).json()["signals"]
        [(candidates, fetched)] = seen
        assert [signal["url"] for signal in signals] == [c.url for c in candidates]
        assert {signal["url"] for signal in signals} <= fetched
        assert all(signal["url"].startswith("https://") for signal in signals)

        # And what grounding rejects does not leave.
        monkeypatch.setattr(main.grounding, "ground_candidates", lambda c, _f: real(c, set()))
        refused = http.post(f"/v1/signals/{source}", json=_market_body(options)).json()
        assert refused["signals"] == []

    @pytest.mark.parametrize(("source", "module", "options", "answer"), _NEW_READS, ids=_NEW_READ_IDS)
    def test_a_new_read_names_the_thread_and_never_the_author(
        self, market, monkeypatch, source, module, options, answer
    ):
        http, _ = market
        _upstream(monkeypatch, module, answer)
        response = http.post(f"/v1/signals/{source}", json=_market_body(options))
        [signal] = response.json()["signals"]
        assert sorted(signal) == [
            "engagement",
            "id",
            "published_at",
            "relevance",
            "snippet",
            "thread_id",
            "title",
            "url",
        ]
        if source == "hackernews":
            assert signal["thread_id"] == "5"
        else:
            assert signal["thread_id"] == ("t3_abc" if options["kind"] == "comments" else "t3_p1")
        assert "username" not in response.text

    @pytest.mark.parametrize(
        ("source", "module", "options"),
        [
            ("hackernews", hackernews, {}),
            ("arctic-shift", arctic_shift, {"subreddits": ["hotels"]}),
        ],
        ids=["hn-search", "reddit-search"],
    )
    def test_a_request_without_the_new_options_carries_no_thread_id(
        self, market, monkeypatch, source, module, options
    ):
        http, _ = market
        answer = (
            {"hits": [{"objectID": "5", "title": "Hotels", "points": 9}]}
            if source == "hackernews"
            else {"data": [{"id": "p1", "title": "Hotels", "subreddit": "hotels"}]}
        )
        _upstream(monkeypatch, module, answer)
        [signal] = http.post(f"/v1/signals/{source}", json=_market_body(options)).json()["signals"]
        assert "thread_id" not in signal

    @pytest.mark.parametrize(
        ("source", "module", "options"),
        [
            ("hackernews", hackernews, {"tags": "comments"}),
            ("arctic-shift", arctic_shift, {**_REDDIT_READ, "kind": "replies"}),
        ],
        ids=["tags", "kind"],
    )
    def test_a_wrong_option_is_a_named_refusal_not_a_result(
        self, market, monkeypatch, source, module, options
    ):
        http, _ = market
        asked = _upstream(monkeypatch, module, AssertionError("must not be asked"))
        response = http.post(f"/v1/signals/{source}", json=_market_body(options))
        assert response.status_code == 200
        payload = response.json()
        assert (payload["ok"], payload["kind"]) == (False, "schema-drift")
        assert "must be" in payload["detail"]
        assert "signals" not in payload
        assert asked == []

    def test_short_comments_under_one_title_are_not_merged_as_near_duplicates(
        self, market, monkeypatch
    ):
        # Title and container are the same for every comment here; compared whole,
        # two one-line comments are near-duplicates and one person's would vanish.
        http, main = market
        texts = ["Night audit is a nightmare here.", "Night audit is a disaster here."]
        rows = [_reddit_comment(f"c{i}", text) for i, text in enumerate(texts)]
        rows.append(_reddit_comment("c9", texts[0], link_id="t3_other"))  # a real repeat
        items = arctic_shift.parse_comments({"data": rows}, hackernews.PreparedQuery("hotels"), "u")
        assert len(main.dedupe.dedupe_items(items)) < len(main._dedupe(items))
        _upstream(monkeypatch, arctic_shift, {"data": rows})
        signals = http.post("/v1/signals/arctic-shift", json=_market_body(_REDDIT_READ)).json()
        assert sorted(signal["snippet"] for signal in signals["signals"]) == sorted(texts)

        hits = [_hn_comment(str(i), text, author=f"user{i}") for i, text in enumerate(texts)]
        _upstream(monkeypatch, hackernews, {"hits": hits})
        payload = http.post("/v1/signals/hackernews", json=_market_body({"tags": "comment"})).json()
        assert len(payload["signals"]) == 2

    def test_the_per_author_cap_still_holds_for_comments(self, market, monkeypatch):
        http, _ = market
        texts = [
            "The night audit takes hours.",
            "Housekeeping boards are still on paper.",
            "Group bookings get retyped by hand.",
            "Rate changes never reach the channel manager.",
            "Deposits are chased over the phone.",
        ]
        hits = [_hn_comment(str(i), text) for i, text in enumerate(texts)]
        _upstream(monkeypatch, hackernews, {"hits": hits})
        payload = http.post("/v1/signals/hackernews", json=_market_body({"tags": "comment"})).json()
        assert len(payload["signals"]) == 3


class TestCommunitiesRoute:
    def test_answers_every_name(self, market, monkeypatch):
        http, _ = market
        _upstream(
            monkeypatch,
            arctic_shift,
            {"data": [{"display_name": "hotels", "subscribers": 34771, "over18": False}]},
        )
        response = http.post("/v1/communities", json={"names": ["hotels", "u_somebody"]})
        assert response.status_code == 200
        assert response.json() == {
            "ok": True,
            "source_id": "arctic-shift",
            "communities": [
                {
                    "name": "hotels",
                    "status": "kept",
                    "reason": None,
                    "subreddit": "hotels",
                    "subscribers": 34771,
                },
                {
                    "name": "u_somebody",
                    "status": "dropped",
                    "reason": "it is not a subreddit name",
                    "subreddit": None,
                    "subscribers": None,
                },
            ],
        }

    def test_an_archive_that_is_down_leaves_names_unanswered_never_dropped(
        self, market, monkeypatch
    ):
        http, _ = market
        _upstream(monkeypatch, arctic_shift, SourceUnavailable("HTTP 500 from the archive"))
        payload = http.post("/v1/communities", json={"names": ["hotels", "travel"]}).json()
        assert payload["ok"] is True
        assert [entry["status"] for entry in payload["communities"]] == ["unanswered"] * 2
        assert all(entry["reason"] for entry in payload["communities"])

    def test_the_gate_refuses_it_as_it_refuses_the_lane(self, client, monkeypatch):
        http, _ = client  # hosted, default sources: arctic-shift is not enabled
        asked = _upstream(monkeypatch, arctic_shift, AssertionError("must not be asked"))
        response = http.post("/v1/communities", json={"names": ["hotels"]})
        assert response.status_code == 200
        payload = response.json()
        assert (payload["ok"], payload["kind"]) == (False, "disabled")
        assert payload["source_id"] == "arctic-shift"
        assert "communities" not in payload
        assert asked == []

    @pytest.mark.parametrize(
        "request_body",
        [{}, {"names": []}, {"names": "hotels"}, {"names": [1]}, {"names": ["hotels"] * 11}],
        ids=["no-names", "empty", "not-a-list", "not-text", "eleven"],
    )
    def test_a_malformed_request_is_refused(self, market, monkeypatch, request_body):
        http, _ = market
        asked = _upstream(monkeypatch, arctic_shift, AssertionError("must not be asked"))
        response = http.post("/v1/communities", json=request_body)
        assert response.status_code == 422
        assert "names" in response.text
        assert asked == []

    def test_it_requires_a_caller_like_the_other_spending_routes(self, market, monkeypatch):
        _, main = market
        asked = _upstream(monkeypatch, arctic_shift, AssertionError("must not be asked"))
        remote = TestClient(main.app, client=("203.0.113.7", 40000))
        assert remote.post("/v1/communities", json={"names": ["hotels"]}).status_code == 403
        rebound = TestClient(
            main.app, base_url="http://evil.example:8099", client=("127.0.0.1", 40000)
        )
        assert rebound.post("/v1/communities", json={"names": ["hotels"]}).status_code == 403
        monkeypatch.setenv("RESEARCH_SIDECAR_TOKEN", "s3cret-sidecar-token")
        with_token = importlib.reload(importlib.import_module("app.main"))
        response = local_client(with_token).post("/v1/communities", json={"names": ["hotels"]})
        assert response.status_code == 401
        assert asked == []


# ── WHOSE WORDS ARE MERGED AS NEAR-DUPLICATES. ───────────────────────────────

#: Alike enough to be merged by similarity alone, and not the same words.
_THREE_HOURS = "The night audit takes three hours every single shift."
_TWO_HOURS = "The night audit takes two hours every single shift."


def _reddit_post(post_id: str, title: str, text: str) -> dict:
    return {"id": post_id, "title": title, "selftext": text, "subreddit": "hotels"}


def _hn_story(story_id: str, title: str, author: str) -> dict:
    return {"objectID": story_id, "title": title, "points": 9, "author": author}


def _snippets(http, monkeypatch, source: str, options: dict, rows: list) -> list[str]:
    module = arctic_shift if source == "arctic-shift" else hackernews
    _upstream(monkeypatch, module, {"data" if source == "arctic-shift" else "hits": rows})
    body = {**_market_body(options), "query": "night audit"}
    return sorted(s["snippet"] for s in http.post(f"/v1/signals/{source}", json=body).json()["signals"])


_APART = [
    (
        "arctic-shift",
        _REDDIT_READ,
        [_reddit_comment("a", _THREE_HOURS, "t3_one"), _reddit_comment("b", _TWO_HOURS, "t3_two")],
    ),
    (
        "hackernews",
        {"tags": "comment"},
        [_hn_comment("1", _THREE_HOURS, "ann"), _hn_comment("2", _TWO_HOURS, "bob")],
    ),
    (
        "hackernews",
        {"tags": "comment"},
        [_hn_comment("1", _THREE_HOURS, "ann", 5), _hn_comment("2", _TWO_HOURS, "ann", 6)],
    ),
    (
        "arctic-shift",
        {**_REDDIT_READ, "kind": "posts"},
        [
            _reddit_post("p1", "Night audit", _THREE_HOURS),
            _reddit_post("p2", "Night audit", _TWO_HOURS),
        ],
    ),
    (
        "hackernews",
        {"tags": "story"},
        [_hn_story("1", _THREE_HOURS, "ann"), _hn_story("2", _TWO_HOURS, "bob")],
    ),
]
_APART_IDS = ["reddit-two-threads", "hn-two-people", "hn-two-threads", "reddit-posts", "hn-stories"]


class TestWhoseWordsAreMerged:
    @pytest.mark.parametrize(("source", "options", "rows"), _APART, ids=_APART_IDS)
    def test_alike_is_not_enough_across_threads_or_people(
        self, market, monkeypatch, source, options, rows
    ):
        http, _ = market
        assert len(_snippets(http, monkeypatch, source, options, rows)) == 2

    def test_the_same_words_are_still_one_item_wherever_they_were_said(self, market, monkeypatch):
        http, _ = market
        repeats = [
            _reddit_comment("a", _THREE_HOURS, "t3_one"),
            _reddit_comment("b", _THREE_HOURS.upper(), "t3_two"),
        ]
        assert _snippets(http, monkeypatch, "arctic-shift", _REDDIT_READ, repeats) == [_THREE_HOURS]

    @pytest.mark.parametrize(
        ("source", "options", "rows"),
        [
            (  # one thread, authors never received
                "arctic-shift",
                _REDDIT_READ,
                [_reddit_comment("a", _THREE_HOURS), _reddit_comment("b", _TWO_HOURS)],
            ),
            (  # one thread, one person
                "hackernews",
                {"tags": "comment"},
                [_hn_comment("1", _THREE_HOURS, "ann"), _hn_comment("2", _TWO_HOURS, "ann")],
            ),
            (  # a read that names no thread is compared as before
                "arctic-shift",
                {"subreddits": ["hotels"]},
                [
                    _reddit_post("p1", "Night audit", _THREE_HOURS),
                    _reddit_post("p2", "Night audit", _TWO_HOURS),
                ],
            ),
        ],
        ids=["same-thread-reddit", "same-thread-same-person", "no-thread-id"],
    )
    def test_alike_is_still_enough_otherwise(self, market, monkeypatch, source, options, rows):
        http, _ = market
        assert len(_snippets(http, monkeypatch, source, options, rows)) == 1


# ── HOW LONG A PAUSED LANE IS PAUSED: `retry_after_seconds`. ─────────────────


def _rate_limited(seconds: float) -> SourceRateLimited:
    error = SourceRateLimited("HTTP 429")
    error.status, error.retry_after = 429, seconds
    return error


class TestCommunitiesPause:
    @pytest.mark.parametrize(
        ("answer", "seconds"),
        [(_rate_limited(45.0), 45), (SourceTimeout("hung"), 20)],
        ids=["429", "timeout"],
    )
    def test_a_check_cut_short_by_a_pause_says_how_long_it_lasts(
        self, market, monkeypatch, answer, seconds
    ):
        http, _ = market
        asked = _upstream(monkeypatch, arctic_shift, answer)
        body = {"names": ["hotels", "travel"]}
        first = http.post("/v1/communities", json=body).json()
        assert (first["ok"], first["retry_after_seconds"]) == (True, seconds)
        # The next check is stopped by the pause already running, and asks nothing.
        second = http.post("/v1/communities", json=body).json()
        assert 0 < second["retry_after_seconds"] <= seconds
        assert len(asked) == 1


class TestRetryAfterSeconds:
    @staticmethod
    def _post(http, options):
        return http.post("/v1/signals/arctic-shift", json=_market_body(options)).json()

    @pytest.mark.parametrize(
        ("answer", "seconds"),
        [(_rate_limited(45.0), 45), (_rate_limited(900.0), 60), (SourceTimeout("hung"), 20)],
        ids=["429", "429-capped", "timeout"],
    )
    def test_says_how_long_the_lane_stays_paused(self, market, monkeypatch, answer, seconds):
        http, _ = market
        asked = _upstream(monkeypatch, arctic_shift, answer)
        first = self._post(http, _REDDIT_READ)
        assert (first["ok"], first["retry_after_seconds"]) == (False, seconds)
        # The next read is refused without asking, and says what is left of it.
        second = self._post(http, _REDDIT_READ)
        assert 0 < second["retry_after_seconds"] <= seconds
        assert len(asked) == 1

    def test_is_absent_from_a_failure_with_no_pause(self, market, monkeypatch):
        http, _ = market
        _upstream(monkeypatch, arctic_shift, SourceUnavailable("HTTP 500"))
        payload = self._post(http, _REDDIT_READ)
        assert payload["ok"] is False
        assert "retry_after_seconds" not in payload

    def test_is_absent_from_a_keyword_search_and_a_refusal_even_while_paused(
        self, market, monkeypatch
    ):
        http, _ = market
        _upstream(monkeypatch, arctic_shift, _rate_limited(45.0))
        assert self._post(http, _REDDIT_READ)["retry_after_seconds"] == 45
        search = self._post(http, {"subreddits": ["hotels"]})
        refused = self._post(http, {**_REDDIT_READ, "kind": "replies"})
        assert search["ok"] is False and refused["ok"] is False
        assert "retry_after_seconds" not in search
        assert "retry_after_seconds" not in refused
