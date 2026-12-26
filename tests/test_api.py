"""API security, secrets, AI review failures, settings and the backtester."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend import main, settings
from backend.agents.review import Reviewer
from backend.db import Database
from backend.runtime import Runtime
from backend.trade.backtest import label_run, run_backtest

from .helpers import AFTER, CONFIRM_BAR, SYM, TODAY, FixtureStore, StubUniverse, params, rows, step

BASE = "http://127.0.0.1:8000"


@pytest.fixture
def env(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_text("# keep me\nDEEPSEEK_API_KEY=\nCUSTOM=stays\n", encoding="utf-8")
    monkeypatch.setattr(settings, "ENV_PATH", path)
    return path


@pytest.fixture
def client(env):
    rt = Runtime(db=Database(None), offline=True, provider=FixtureStore({SYM: rows(AFTER)}),
                 universe=StubUniverse([SYM]), background=False)
    rt.params.scanner.min_turnover_cr = 0
    with TestClient(main.create_app(rt), base_url=BASE) as c:
        c.rt = rt
        yield c


def post(client, url, body=None, token=None, **headers):
    return client.post(url, json=body or {}, headers={"x-session-token": token or main.TOKEN, **headers})


def test_host_origin_and_token_are_checked(client):
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400
    assert client.get("/api/state", headers={"origin": "http://evil.example"}).status_code == 403
    assert client.get("/api/session", headers={"sec-fetch-site": "cross-site"}).status_code == 403
    assert client.post("/api/kill", json={"action": "engage"}).status_code == 401
    assert post(client, "/api/kill", {"action": "engage"}, token="wrong").status_code == 401
    assert post(client, "/api/kill", {"action": "engage"}).status_code == 200
    assert client.rt.desk.killed


def test_websocket_needs_the_token(client):
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"host": "127.0.0.1"}) as ws:
            ws.receive_text()
    with client.websocket_connect(f"/ws?token={main.TOKEN}", headers={"host": "127.0.0.1"}) as ws:
        assert ws.receive_json()["type"] == "state"


def test_secrets_are_saved_to_env_and_never_returned(client, env):
    secret = "sk-test-1234567890WXYZ"
    assert post(client, "/api/connections", {"DEEPSEEK_API_KEY": secret}).status_code == 200
    text = env.read_text(encoding="utf-8")
    assert f"DEEPSEEK_API_KEY={secret}" in text and "# keep me" in text and "CUSTOM=stays" in text
    shown = client.get("/api/connections")
    assert shown.json()["secrets"]["DEEPSEEK_API_KEY"] == {"set": True, "last4": "WXYZ"}
    assert secret not in shown.text and secret not in client.get("/api/state").text
    assert post(client, "/api/connections", {"ANGEL_PIN": "1\nLIVE_TRADING_ENABLED=true"}).status_code == 409
    assert post(client, "/api/connections", {"LIVE_TRADING_ENABLED": "true"}).status_code == 422
    assert post(client, "/api/connections", {"clear": ["DEEPSEEK_API_KEY"]}).status_code == 200
    assert client.get("/api/connections").json()["secrets"]["DEEPSEEK_API_KEY"]["set"] is False


def test_live_destination_is_locked(client):
    out = post(client, "/api/destination", {"destination": "BROKER"})
    assert out.status_code == 409 and "Locked" in out.json()["detail"]
    assert post(client, "/api/locks", {"phrase": "yes"}).status_code == 409
    assert post(client, "/api/locks", {"phrase": "I UNDERSTAND THE RISK", "ip_confirmed": True}).status_code == 200
    assert post(client, "/api/destination", {"destination": "BROKER"}).status_code == 409


def test_automation_needs_confirmation_and_resets_on_restart(client):
    assert post(client, "/api/auto", {"on": True}).status_code == 409
    assert post(client, "/api/auto", {"on": True, "confirm": True}).status_code == 200
    assert client.rt.desk.auto
    client.rt.db.put("destination", "BROKER")
    again = Runtime(db=client.rt.db, offline=True, provider=client.rt.fixed_provider,
                    universe=StubUniverse([SYM]), background=False)
    assert not again.desk.auto and again.desk.destination == "PAPER"


def test_invalid_settings_are_refused(client):
    body = client.get("/api/settings").json()["params"]
    body["risk"]["risk_pct"] = 50
    out = client.put("/api/settings", json={"params": body}, headers={"x-session-token": main.TOKEN})
    assert out.status_code == 409 and "risk_pct" in out.json()["detail"]


def test_approve_flow_chart_and_khata_over_http(client):
    desk = client.rt.desk
    step(desk, CONFIRM_BAR, CONFIRM_BAR)
    state = client.get("/api/state").json()
    slip = state["trades"][0]
    assert slip["state"] == "PENDING" and state["fixture"] is True
    chart = client.get(f"/api/chart/{SYM}").json()
    assert chart["setup"]["entry"] == pytest.approx(101.33) and chart["candles"] and chart["checks"]
    assert post(client, f"/api/slips/{slip['id']}/approve").json()["state"] == "WORKING"
    assert post(client, f"/api/slips/{slip['id']}/approve").status_code == 409
    step(desk, 16, 19)
    khata = client.get("/api/khata").json()
    assert khata["history"][0]["state"] == "CLOSED" and khata["stats"]["trades"] == 0  # fixture excluded
    assert "FIXTURE" in client.get("/api/khata/export.csv").text
    assert client.get(f"/api/trades/{slip['id']}/replay").json()["fills"]


class FakeAI:
    def __init__(self, replies):
        self.replies, self.calls, self.kwargs = list(replies), 0, None
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    def create(self, **kwargs):
        self.calls, self.kwargs = self.calls + 1, kwargs
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=reply))])


def reviewer(ai, key="sk-x"):
    return Reviewer(Database(None), env=lambda: {"DEEPSEEK_API_KEY": key}, client_factory=lambda env: ai)


GOOD = json.dumps({"decision": "REJECT", "reasons": ["weak"], "main_risk": "x", "plain_english": "no"})


def test_ai_review_is_validated_cached_and_asks_for_json():
    ai = FakeAI([GOOD])
    r = reviewer(ai)
    assert r.review("k", {"score": 80})["source"] == "AI"
    assert r.review("k", {"score": 80})["decision"] == "REJECT" and ai.calls == 1
    assert ai.kwargs["model"] == "deepseek-flash" and ai.kwargs["response_format"] == {"type": "json_object"}
    assert ai.kwargs["extra_body"] == {"thinking": {"type": "disabled"}}
    assert "json" in ai.kwargs["messages"][0]["content"]


@pytest.mark.parametrize("bad", ["", "not json", '{"decision": "MAYBE"}', TimeoutError("slow"), RuntimeError("429")])
def test_ai_failures_retry_once_then_use_rules(bad):
    ai = FakeAI([bad, bad])
    out = reviewer(ai).review("k", {"score": 80, "side": "LONG"})
    assert out["source"] == "RULES" and ai.calls == 2 and out["ai_error"]
    ai = FakeAI([bad, GOOD])
    assert reviewer(ai).review("k", {})["source"] == "AI"


def test_no_ai_key_uses_rules():
    ai = FakeAI([])
    out = reviewer(ai, key="").review("k", {"score": 80, "side": "LONG", "relative_volume": 0.2})
    assert out["source"] == "RULES" and out["decision"] == "REJECT" and ai.calls == 0


def test_backtest_uses_the_same_engine_and_labels_runs():
    store = FixtureStore({SYM: rows(AFTER)})
    result = run_backtest(store, StubUniverse([SYM]), "NIFTY50", params(), TODAY, TODAY, 60)
    assert result["stats"]["trades"] == 0 and result["excluded"] is True  # fixtures never count
    assert len(result["trades"]) == 1 and result["trades"][0]["entry"] == pytest.approx(101.33)
    assert "too few" in result["warning"]
    history = [{"start": "2026-11-01", "end": "2026-11-20", "fingerprint": "a"}]
    assert label_run(history, "2026-11-10", "2026-11-25", "b")[0] == "IN-SAMPLE"
    assert label_run(history, "2026-11-10", "2026-11-25", "a")[0] == "OUT-OF-SAMPLE"
    assert label_run(history, "2026-11-21", "2026-11-25", "b")[0] == "OUT-OF-SAMPLE"


def test_env_parsing(env):
    env.write_text('DATA_SOURCE=replay            # replay | delayed | live\nANGEL_PIN="12#4"\n', encoding="utf-8")
    values = settings.read_env()
    assert values["DATA_SOURCE"] == "replay" and values["ANGEL_PIN"] == "12#4"
    assert values["DEEPSEEK_MODEL"] == "deepseek-flash"
    assert settings.mask("1234") == {"set": True, "last4": ""}  # short secrets are not echoed at all
