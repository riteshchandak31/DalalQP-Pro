"""HTTP and WebSocket API. Bound to 127.0.0.1, same-origin only, with a per-launch session token."""
from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import os
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, ValidationError

from . import settings
from .params import AppParams
from .runtime import EntryBlocked, Runtime
from .trade import metrics

log = logging.getLogger("dalal.api")
TOKEN = os.environ.get("DALAL_TOKEN") or secrets.token_urlsafe(32)
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}


def allowed_origins() -> set[str]:
    raw = os.environ.get("DALAL_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173")
    return {o.strip() for o in raw.split(",") if o.strip()}


def host_ok(host: str | None) -> bool:
    return bool(host) and host.rsplit(":", 1)[0] in ALLOWED_HOSTS


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Control(Body):
    action: str
    value: str | int | None = None


class Kill(Body):
    action: str


class Auto(Body):
    on: bool
    confirm: bool = False
    confirm_live: bool = False


class Destination(Body):
    destination: str


class Locks(Body):
    ip_confirmed: bool | None = None
    phrase: str | None = None


class SettingsIn(Body):
    params: dict | None = None
    universe: str | None = None
    source: str | None = None


class Connections(Body):
    DEEPSEEK_API_KEY: str | None = None
    ANGEL_API_KEY: str | None = None
    ANGEL_CLIENT_CODE: str | None = None
    ANGEL_PIN: str | None = None
    ANGEL_TOTP_SECRET: str | None = None
    clear: list[str] = []


class Intro(Body):
    opening: bool | None = None
    support: bool | None = None
    tour: bool | None = None


class BacktestIn(Body):
    start: str
    end: str
    universe: str = "NIFTY50"
    min_score: int = 75


class StrategyIn(Body):
    id: str


def create_app(runtime: Runtime | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        rt = app.state.runtime or Runtime()
        app.state.runtime = rt
        rt.hub.bind(asyncio.get_running_loop())
        pump = asyncio.create_task(rt.hub.pump())
        yield
        pump.cancel()
        rt.shutdown()

    app = FastAPI(title="Dalal Pilot '92", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.runtime = runtime

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if not host_ok(request.headers.get("host")):
            return JSONResponse({"detail": "bad host"}, status_code=400)
        origin = request.headers.get("origin")
        if origin and origin not in allowed_origins():
            return JSONResponse({"detail": "cross-origin request refused"}, status_code=403)
        if request.headers.get("sec-fetch-site") in ("cross-site",):
            return JSONResponse({"detail": "cross-site request refused"}, status_code=403)
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if not secrets.compare_digest(request.headers.get("x-session-token", "").encode(), TOKEN.encode()):
                return JSONResponse({"detail": "missing or wrong session token"}, status_code=401)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(EntryBlocked)
    async def blocked(_request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=409)

    def rt() -> Runtime:
        return app.state.runtime

    def done(extra: dict | None = None) -> dict:
        rt().push()
        return {"ok": True, **(extra or {})}

    @app.get("/api/health")
    def health():
        return {"ok": True, "booting": rt().booting, "db": rt().db.get("run_id") is not None,
                "database": os.environ.get("DALAL_DB_ID", "")}

    @app.get("/api/session")
    def session():
        links = json.loads((settings.CONFIG_DIR / "links.json").read_text(encoding="utf-8"))
        return {"token": TOKEN, "links": links}

    @app.get("/api/state")
    def state():
        return rt().state()

    @app.get("/api/events")
    def events():
        return {"events": list(rt().hub.history)[-80:]}

    @app.get("/api/chart/{symbol}")
    def chart(symbol: str):
        return rt().chart(symbol)

    @app.post("/api/replay")
    def replay(body: Control):
        return rt().control(body.action, body.value)

    @app.post("/api/slips/{trade_id}/approve")
    def approve(trade_id: int):
        trade = rt().desk.approve(trade_id)
        if trade.state == "REJECTED":
            raise EntryBlocked(trade.note or "Order rejected")
        return done({"state": trade.state})

    @app.post("/api/slips/{trade_id}/tear")
    def tear(trade_id: int):
        return done({"state": rt().desk.tear(trade_id).state})

    @app.post("/api/positions/{trade_id}/close")
    def close(trade_id: int):
        desk = rt().desk
        trade = desk.db.trade(trade_id)
        if trade is None or trade.state not in ("WORKING", "OPEN"):
            raise EntryBlocked("Nothing to close")
        price = desk.provider.last_price(trade.symbol, desk.t)
        ref = int(round(price * 100)) if price else trade.last_price_paise or trade.entry_paise
        with desk.lock:
            result = desk.oms.close(trade_id, ref, "closed by you", desk.t)
        return done({"result": result})

    @app.post("/api/kill")
    def kill(body: Kill):
        if body.action == "engage":
            return done({"results": rt().desk.kill()})
        if body.action == "release":
            rt().desk.release_kill()
            return done()
        raise EntryBlocked("Unknown action")

    @app.post("/api/auto")
    def auto(body: Auto):
        rt().set_auto(body.on, body.confirm, body.confirm_live)
        return done()

    @app.post("/api/destination")
    def destination(body: Destination):
        rt().set_destination(body.destination)
        return done()

    @app.post("/api/locks")
    def locks(body: Locks):
        rt().set_locks(body.ip_confirmed, body.phrase)
        return done()

    @app.get("/api/settings")
    def get_settings():
        r = rt()
        return {"params": r.params.model_dump(), "defaults": AppParams().model_dump(),
                "universe": r.universe_name, "source": r.source, "universes": r.ready,
                "list_source": r.universe.source.get(r.universe_name, "copy shipped with the app")}

    @app.put("/api/settings")
    def put_settings(body: SettingsIn):
        r = rt()
        if body.params is not None:
            try:
                params = AppParams.model_validate(body.params)
            except ValidationError as exc:
                first = exc.errors()[0]
                raise EntryBlocked(f"{first['loc'][-1]}: {first['msg']}") from None
            r.set_params(params)
        if body.source is not None:
            r.set_source(body.source)
        if body.universe is not None:
            r.set_universe(body.universe)
        return done()

    @app.get("/api/connections")
    def get_connections():
        env = settings.read_env()
        return {"secrets": {k: settings.mask(env.get(k, "")) for k in settings.SECRET_KEYS},
                "model": env["DEEPSEEK_MODEL"], "live_enabled": env["LIVE_TRADING_ENABLED"].lower() == "true",
                "broker_tested": rt().broker_tested}

    @app.post("/api/connections")
    def save_connections(body: Connections):
        updates = {k: v.strip() for k, v in body.model_dump(exclude={"clear"}).items() if v and v.strip()}
        updates.update({k: "" for k in body.clear if k in settings.SECRET_KEYS})
        if not updates:
            raise EntryBlocked("Nothing to save: type a value first")
        try:
            settings.write_env(updates)
        except ValueError as exc:
            raise EntryBlocked(str(exc)) from None
        if any(k.startswith("ANGEL") for k in updates):
            rt().broker_tested = False
            rt().session.reset()
        return done({"saved": sorted(updates)})

    @app.post("/api/connections/test/{which}")
    def test_connection(which: str):
        if which == "angel":
            return rt().test_angel()
        if which == "deepseek":
            return rt().test_deepseek()
        raise EntryBlocked("Unknown connection")

    @app.post("/api/intro")
    def intro(body: Intro):
        for key, value in body.model_dump(exclude_none=True).items():
            rt().db.put(f"intro_{key}", value)
        return done()

    @app.get("/api/khata")
    def khata():
        return rt().khata()

    @app.post("/api/khata/viewed")
    def viewed():
        rt().db.put("results_viewed", True)
        return done()

    @app.get("/api/khata/export.csv")
    def export():
        out = io.StringIO()
        columns = ["date", "symbol", "side", "state", "destination", "badge", "filled_qty", "entry", "stop", "fill",
                   "exit", "gross", "cost", "net", "r", "score", "reason", "fixture"]
        writer = csv.DictWriter(out, columns, extrasaction="ignore")
        writer.writeheader()
        for trade in rt().db.trades():
            writer.writerow(rt().trade_view(trade))
        return Response(out.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=dalal-khata.csv"})

    @app.get("/api/trades/{trade_id}/replay")
    def trade_replay(trade_id: int):
        return rt().trade_replay(trade_id)

    @app.get("/api/strategies")
    def strategies():
        return rt().strategies()

    @app.post("/api/strategies/activate")
    def strategy_activate(body: StrategyIn):
        rt().activate_strategy(body.id)
        return done()

    @app.post("/api/strategies/test")
    def strategy_test(body: StrategyIn):
        rt().test_strategy(body.id)
        return {"ok": True}

    @app.get("/api/backtest")
    def backtest_status():
        r = rt()
        sessions = (r.fixed_provider or r.synthetic or r.replay_store).sessions()
        return {**r.backtest, "sessions": sessions, "history": r.db.get("backtest_history") or []}

    @app.post("/api/backtest")
    def backtest(body: BacktestIn):
        rt().start_backtest(body.start, body.end, body.universe, max(60, min(100, body.min_score)))
        return {"ok": True}

    @app.post("/api/backtest/cancel")
    def backtest_cancel():
        rt().cancel_backtest()
        return {"ok": True}

    @app.websocket("/ws")
    async def ws(socket: WebSocket):
        origin = socket.headers.get("origin")
        token = socket.query_params.get("token", "")
        if (not host_ok(socket.headers.get("host")) or (origin and origin not in allowed_origins())
                or not secrets.compare_digest(token.encode(), TOKEN.encode())):
            await socket.close(code=4401)
            return
        await socket.accept()
        r = rt()
        try:
            await socket.send_text(json.dumps({"type": "state", "data": await asyncio.to_thread(r.state)}))
            r.hub.clients.add(socket)
            while True:
                await socket.receive_text()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            r.hub.clients.discard(socket)

    return app


app = create_app()
__all__ = ["app", "create_app", "TOKEN", "metrics"]
