"""Ties everything together: data source, replay clock, live loop, locks and the screen snapshot."""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import threading
import time

from . import settings
from .agents.desk import Desk, EntryBlocked
from .agents.desk import STRATEGIES
from .agents.news import NewsReader, yahoo_headlines
from .agents.review import Reviewer
from .clock import BAR, BARS_PER_DAY, IST, from_ts, market_status, now_ist, session_open_ts
from .data.angel import AngelProvider, AngelSession, Instruments
from .data.base import INDEX
from .data.synthetic import SyntheticStore
from .data.universe import FILES, Universe
from .data.yahoo import DelayedStore, YahooStore
from .db import Database, Trade
from .engine import scanner
from .engine.indicators import closes_15m, ema, vwap
from .events import EventHub
from .params import AppParams
from .trade import costs, gates, metrics
from .trade.angel_broker import AngelOneBroker
from .trade.backtest import label_run, run_backtest
from .trade.oms import ACTIVE, direction

log = logging.getLogger("dalal.runtime")
SPEEDS = (1, 10, 60, 300)
SOURCES = ("replay", "delayed", "live")
UNIVERSES = ("NIFTY50", "NIFTY100", "NIFTY500")


class Runtime:
    def __init__(self, hub: EventHub | None = None, db: Database | None = None, offline: bool | None = None,
                 provider=None, universe: Universe | None = None, background: bool = True):
        env = settings.read_env()
        self.offline = bool(os.environ.get("DALAL_OFFLINE")) if offline is None else offline
        self.hub = hub or EventHub()
        self.db = db or Database(settings.DB_PATH)
        self.universe = universe or Universe(offline=self.offline)
        self.params = self._load_params(env)
        self.universe_name = self.db.get("universe") or (env["UNIVERSE"] if env["UNIVERSE"] in UNIVERSES else "NIFTY50")
        source = self.db.get("source") or env["DATA_SOURCE"]
        self.source = source if source in SOURCES else "replay"
        self.replay_store = YahooStore(offline=self.offline)
        self.delayed_store = DelayedStore(offline=self.offline)
        self.synthetic: SyntheticStore | None = None
        self.fixed_provider = provider  # tests inject their own
        self.session = AngelSession(settings.read_env)
        self.instruments = Instruments()
        self.live_provider: AngelProvider | None = None
        self.broker_tested = False
        self.phrase_typed = False
        self.ready = {n: {"ready": False, "done": 0, "total": int(n[5:]), "error": ""} for n in UNIVERSES}
        self.booting = True
        self.message = "Loading market data"
        self.playing = False
        self.speed = self.db.get("speed") or 60
        self.search: threading.Event | None = None
        self.backtest = {"running": False, "done": 0, "total": 0, "trades": 0, "result": self.db.get("last_backtest"),
                         "error": ""}
        self._cancel_backtest = threading.Event()
        self._stop = threading.Event()
        self._pushed = 0.0
        self.lock = threading.RLock()

        # automation and the live destination never survive a restart
        self.db.put("auto", False)
        self.db.put("destination", "PAPER")

        self.reviewer = Reviewer(self.db, env=settings.read_env)
        self.news = NewsReader(None if self.offline or provider is not None else yahoo_headlines)
        self.market = {"running": "", "done": 0, "total": 0, "results": self.db.get("market_results") or {}, "error": ""}
        self.broker = AngelOneBroker(self.session, self.instruments, self._closed_locks)
        self.desk = self._make_desk(provider or self.replay_store)
        self.broker.tag_prefix = self.desk.oms.tag_prefix
        if background:
            for target in (self._boot, self._loop):
                threading.Thread(target=target, daemon=True, name=target.__name__).start()

    # ------------------------------------------------------------------ setup
    def _load_params(self, env: dict) -> AppParams:
        saved = self.db.get("params")
        if saved:
            try:
                return AppParams.model_validate(saved)
            except ValueError:
                log.warning("saved settings are invalid; using defaults")
        params = AppParams()
        try:
            params.risk.capital = max(1000.0, float(env["PAPER_CAPITAL"]))
        except ValueError:
            pass
        return params

    def _make_desk(self, provider) -> Desk:
        desk = Desk(self.db, provider, self.universe, self.params, self.hub, self.reviewer, live_broker=self.broker, news=self.news)
        desk.universe_name = self.universe_name
        desk.locks_fn = self._closed_locks
        return desk

    def _progress(self, name):
        def update(done, total):
            self.ready[name].update(done=done, total=total)
            self.push(throttle=True)

        return update

    def _load_universe(self, store, name: str) -> None:
        symbols = self.universe.symbols(name)
        store.fetch([INDEX, *symbols], self._progress(name))
        have = sum(1 for s in symbols if s in store.series)
        self.ready[name].update(done=have, total=len(symbols), ready=have >= 0.9 * len(symbols),
                                error="" if have >= 0.9 * len(symbols) else f"only {have} of {len(symbols)} available")
        self.push()

    def _boot(self) -> None:
        try:
            if self.fixed_provider is not None:
                for n in UNIVERSES:
                    self.ready[n].update(ready=True, done=self.ready[n]["total"])
                self._open_replay()
                return
            self.universe.members("NIFTY50")
            self._load_universe(self.replay_store, "NIFTY50")
            if not self.replay_store.sessions():
                self._use_synthetic()
            self._apply_source(self.source, startup=True)
            self.booting = False
            self.message = ""
            self.push()
            if not self.desk.provider.synthetic:
                for name in ("NIFTY100", "NIFTY500"):
                    if self._stop.is_set():
                        return
                    self._load_universe(self.replay_store, name)
        except Exception as exc:
            log.exception("boot failed")
            self.message = f"Could not load data: {exc}"
        finally:
            self.booting = False
            self.push()

    def _use_synthetic(self) -> None:
        names = self.universe.symbols("NIFTY50")
        self.synthetic = SyntheticStore(names)
        self.universe_name = "NIFTY50"
        self.ready["NIFTY50"].update(ready=True, done=len(names), error="synthetic data")

    def _apply_source(self, source: str, startup: bool = False) -> None:
        with self.lock:
            self.playing = False
            if source == "live":
                if not self.session.configured():
                    if not startup:
                        raise EntryBlocked("Add your Angel One keys in The Trunk Call first")
                    source = "replay"
                else:
                    try:
                        self.session.login()
                        self.instruments.load()
                    except Exception as exc:
                        if not startup:
                            raise EntryBlocked(str(exc)) from None
                        self.hub.agent("Price Feed", "warn", f"Live data unavailable: {exc}")
                        source = "replay"
            if source == "delayed" and (self.offline or not self.replay_store.sessions()):
                if not startup:
                    raise EntryBlocked("Delayed data needs an internet connection")
                source = "replay"
            if source == "replay" and not self.replay_store.sessions() and self.synthetic is None:
                self._use_synthetic()
            if source == "live":
                self.live_provider = self.live_provider or AngelProvider(self.session, self.instruments, self.replay_store)
                provider = self.live_provider
            elif source == "delayed":
                for s, series in self.replay_store.series.items():
                    if s not in self.delayed_store.series:
                        self.delayed_store.put(s, series, self.replay_store.daily.get(s))
                provider = self.delayed_store
            else:
                provider = self.synthetic or self.replay_store
            changed = source != self.source
            self.source = source
            self.db.put("source", source)
            self.desk = self._make_desk(provider)
            if changed and not startup:
                self.desk.new_run()
            if source == "replay":
                self._open_replay()
            else:
                self.message = "Waiting for the first prices"
                self.desk.day, self.desk.t = "", 0

    def _open_replay(self) -> None:
        provider = self.desk.provider
        sessions = provider.sessions()
        if not sessions:
            self.message = "No replayable sessions yet"
            return
        saved = self.db.get("replay") or {}
        date = saved.get("date") if saved.get("date") in sessions else None
        bar = saved.get("bar", 0) if date else 0
        if date is None:
            date, bar = sessions[-1], 6  # 09:45, when picking starts
            self.db.put("replay", {"date": date, "bar": bar})
        self.message = ""
        self.desk.look(date, self._time(date, bar))

    @staticmethod
    def _time(date: str, bar: int) -> int:
        return session_open_ts(dt.date.fromisoformat(date)) + bar * BAR

    def position(self) -> tuple[str, int]:
        saved = self.db.get("replay") or {}
        return saved.get("date", self.desk.day), saved.get("bar", 0)

    # ------------------------------------------------------------------ replay controls
    def _require_replay(self) -> None:
        if self.desk.provider.badge not in ("REPLAY", "SYNTHETIC"):
            raise EntryBlocked("Replay controls work only with replay data")

    def step(self) -> bool:
        with self.lock:
            self._require_replay()
            date, bar = self.position()
            if bar >= BARS_PER_DAY:
                self.playing = False
                return False
            bar += 1
            self.db.put("replay", {"date": date, "bar": bar})
            self.desk.process(date, self._time(date, bar))
        return True

    def set_date(self, date: str) -> None:
        with self.lock:
            self._require_replay()
            if date not in self.desk.provider.sessions():
                raise EntryBlocked("That session is not available")
            if any(t.state in ("OPEN", "WORKING") for t in self.desk.active_trades()):
                raise EntryBlocked("Close your open positions before changing the date")
            self.playing = False
            for trade in self.desk.active_trades():
                self.desk.oms.drop(trade.id, "CANCELLED", "session changed", self.desk.t)
            self.desk.new_run()
            self.db.put("replay", {"date": date, "bar": 6})
            self.desk.look(date, self._time(date, 6))

    def control(self, action: str, value=None) -> dict:
        self._require_replay()
        if action == "play":
            date, bar = self.position()
            if bar >= BARS_PER_DAY:
                sessions = self.desk.provider.sessions()
                i = sessions.index(date)
                if i + 1 >= len(sessions):
                    raise EntryBlocked("That was the last session. Pick an earlier date")
                self.set_date(sessions[i + 1])
            self.playing = True
        elif action == "pause":
            self.playing = False
            self._stop_search()
        elif action == "step":
            self.playing = False
            if not self.step():
                raise EntryBlocked("The session is over. Pick another date")
        elif action == "speed":
            if int(value) not in SPEEDS:
                raise EntryBlocked("Unknown speed")
            self.speed = int(value)
            self.db.put("speed", self.speed)
        elif action == "date":
            self.set_date(str(value))
        elif action == "jump":
            self.jump()
        else:
            raise EntryBlocked("Unknown control")
        self.push()
        return {"ok": True}

    def jump(self) -> None:
        """Play forward at full speed until the next setup, crossing into later sessions if needed."""
        if self.search is not None:
            return
        self.playing = False
        self.search = stop = threading.Event()

        def run():
            try:
                known = max((t.id for t in self.db.trades()), default=0)
                while not stop.is_set() and not self._stop.is_set():
                    if not self.step():
                        date, _ = self.position()
                        sessions = self.desk.provider.sessions()
                        later = sessions[sessions.index(date) + 1:]
                        if not later:
                            self.hub.push("notice", {"text": "No further setup in the available sessions"})
                            break
                        self.set_date(later[0])
                        continue
                    if any(t.id > known for t in self.db.trades()):
                        break
                    self.push(throttle=True)
            except Exception as exc:
                log.warning("jump stopped: %s", exc)
                self.hub.push("notice", {"text": str(exc)})
            finally:
                self.search = None
                self.push()

        threading.Thread(target=run, daemon=True, name="jump").start()

    def _stop_search(self) -> None:
        if self.search is not None:
            self.search.set()

    # ------------------------------------------------------------------ background loop
    def _loop(self) -> None:
        next_bar_at = 0.0
        last_kill = last_live = 0.0
        while not self._stop.wait(0.1):
            try:
                now = time.time()
                if now - last_kill > 2:
                    last_kill = now
                    if self.desk.killed and self.desk.active_trades():
                        self.desk.retry_kill()
                        self.push()
                if self.booting:
                    continue
                if self.playing and self.source == "replay":
                    if now >= next_bar_at:
                        next_bar_at = now + BAR / self.speed
                        if not self.step():
                            self.playing = False
                        self.push()
                else:
                    next_bar_at = 0.0
                if self.source != "replay" and now - last_live > (3 if self.source == "live" else 10):
                    last_live = now
                    self._tick_market()
                elif now - last_live > 5 and any(t.destination == "BROKER" for t in self.desk.active_trades()):
                    last_live = now
                    self._reconcile(int(now))
            except Exception as exc:
                log.exception("loop error")
                self.message = str(exc)[:160]
                if self.desk.auto:
                    self.desk.set_auto(False, "data failure")
                self.push()
                self._stop.wait(5)

    def _reconcile(self, now: int) -> None:
        for trade in self.desk.active_trades():
            if trade.destination == "BROKER" and trade.state != "PENDING":
                price = self.desk.provider.last_price(trade.symbol, now)
                updated = self.desk.oms.sync(trade.id, now, int(price * 100) if price else None)
                if updated.state == "OPEN" and updated.exit_reason and price:
                    self.desk.oms.close(trade.id, int(price * 100), updated.exit_reason, now)

    def _tick_market(self) -> None:
        with self.lock:
            provider = self.desk.provider
            symbols = self.universe.symbols(self.universe_name)
            now = int(time.time())
            if self.source == "delayed":
                wanted = sorted({*symbols, *(t.symbol for t in self.desk.active_trades())})
                provider.poll([INDEX, *wanted])
                day = provider.sessions()[0]
                start = session_open_ts(dt.date.fromisoformat(day))
                series = provider.series[INDEX]
                closed = [int(x) + BAR for x in series.ts[-80:] if int(x) + BAR <= now]
                t = max([c for c in closed if c > start], default=0)
            else:
                day = now_ist().date().isoformat()
                if market_status() != "OPEN" and provider.quotes:
                    self.message = "Market is closed"
                    return
                extra = [t.symbol for t in self.desk.active_trades()]
                provider.refresh_quotes(sorted({*symbols, *extra}))
                watch = [q.symbol for k in ("gainers", "losers") for q in self.desk.lists[k]] + extra
                if market_status() == "OPEN":
                    provider.subscribe(sorted(set(watch)))
                    for symbol in [INDEX, *sorted(set(watch))]:
                        provider.backfill(symbol, now)
                    self._reconcile(now)
                t = min(now - now % BAR, self._time(day, BARS_PER_DAY))
            if t <= self._time(day, 0):
                self.message = "Waiting for the first candle of the session"
                return
            self.message = ""
            if t != self.desk.t or day != self.desk.day:
                fresh = self.source == "live" or day == now_ist().date().isoformat()
                if self.source == "live":
                    for q in (*self.desk.lists["gainers"], *self.desk.lists["losers"]):
                        provider.backfill(q.symbol, now)
                self.desk.process(day, t, allow_new=fresh and market_status() == "OPEN")
            self.push()

    def shutdown(self) -> None:
        self._stop.set()
        self._stop_search()
        self._cancel_backtest.set()
        if self.live_provider:
            self.live_provider.close()

    # ------------------------------------------------------------------ locks and modes
    def paper_closed(self) -> int:
        return sum(1 for t in self.db.trades(Trade.destination == "PAPER", Trade.state == "CLOSED") if metrics.counted(t))

    def locks(self) -> list[dict]:
        return gates.live_locks(
            env_enabled=settings.read_env()["LIVE_TRADING_ENABLED"].strip().lower() == "true",
            broker_tested=self.broker_tested, source_live=self.source == "live", paper_closed=self.paper_closed(),
            results_viewed=self.db.get("results_viewed", False), ip_confirmed=self.db.get("ip_confirmed", False),
            phrase_typed=self.phrase_typed)

    def _closed_locks(self) -> list[str]:
        return gates.closed_locks(self.locks())

    def set_locks(self, ip_confirmed: bool | None = None, phrase: str | None = None) -> None:
        if ip_confirmed is not None:
            self.db.put("ip_confirmed", bool(ip_confirmed))
        if phrase is not None:
            if phrase.strip() != gates.PHRASE:
                raise EntryBlocked(f'Type exactly: {gates.PHRASE}')
            self.phrase_typed = True
        if self._closed_locks() and self.desk.destination == "BROKER":
            self.db.put("destination", "PAPER")
            self.desk.set_auto(False, "a live lock closed")
        self.push()

    def set_destination(self, destination: str) -> None:
        if destination == "BROKER":
            if self.desk.strategy != "sweep":
                raise EntryBlocked("Switch off the demo strategy first")
            closed = self._closed_locks()
            if closed:
                raise EntryBlocked("Locked: " + "; ".join(closed))
        elif destination != "PAPER":
            raise EntryBlocked("Unknown destination")
        with self.desk.lock:
            for trade in self.desk.active_trades():
                if trade.state == "PENDING":
                    self.desk.oms.drop(trade.id, "CANCELLED", "destination changed", self.desk.t)
            self.desk.set_auto(False, "destination changed")
            self.db.put("destination", destination)
        self.push()

    def set_auto(self, on: bool, confirm: bool, confirm_live: bool) -> None:
        if on and not confirm:
            raise EntryBlocked("Confirm the limits to switch automation on")
        if on and self.desk.destination == "BROKER" and not confirm_live:
            raise EntryBlocked("Live automation needs its own second confirmation")
        self.desk.set_auto(on, "switched by you")
        self.push()

    def set_source(self, source: str) -> None:
        if source not in SOURCES:
            raise EntryBlocked("Unknown data source")
        if source == self.source:
            return
        if any(t.state in ("OPEN", "WORKING") for t in self.desk.active_trades()):
            raise EntryBlocked("Close your open positions before changing the data source")
        for trade in self.desk.active_trades():
            self.desk.oms.drop(trade.id, "CANCELLED", "data source changed", self.desk.t)
        self.db.put("destination", "PAPER")
        self.db.put("auto", False)
        self._apply_source(source)
        self.push()

    def set_universe(self, name: str) -> None:
        if name not in UNIVERSES:
            raise EntryBlocked("Unknown universe")
        if not self.ready[name]["ready"] and self.source != "live":
            raise EntryBlocked(f"{name} is still downloading")
        with self.lock:
            self.universe_name = self.desk.universe_name = name
            self.db.put("universe", name)
            if self.desk.day:
                self.desk._previous = {}
                self.desk.look(self.desk.day, self.desk.t)
        self.push()

    def set_params(self, params: AppParams) -> None:
        with self.lock, self.desk.lock:
            self.params = self.desk.params = params
            self.db.put("params", params.model_dump())
            if self.desk.day:
                self.desk.look(self.desk.day, self.desk.t)
        self.push()

    # ------------------------------------------------------------------ connections
    def test_angel(self) -> dict:
        self.session.reset()
        ok, message = self.broker.test()
        self.broker_tested = ok
        self.push()
        return {"ok": ok, "message": message}

    def test_deepseek(self) -> dict:
        env = settings.read_env()
        if not env["DEEPSEEK_API_KEY"]:
            return {"ok": False, "message": "No DeepSeek key saved. The app is using the rule-based review."}
        try:
            out = self.reviewer._ask(env, {"test": True, "score": 80, "side": "LONG", "symbol": "CONNECTIONTEST"})
            return {"ok": True, "message": f"Connected. The model answered {out.decision}."}
        except Exception as exc:
            status = getattr(exc, "status_code", None)
            hint = {401: "the key was rejected", 402: "the account has no balance", 429: "rate limited"}.get(status)
            return {"ok": False, "message": f"Failed: {hint or type(exc).__name__}"}

    # ------------------------------------------------------------------ backtest
    def start_backtest(self, start: str, end: str, universe: str, min_score: int) -> None:
        if self.backtest["running"]:
            raise EntryBlocked("A backtest is already running")
        if universe not in UNIVERSES or (not self.ready[universe]["ready"] and self.source != "live"):
            raise EntryBlocked(f"{universe} is not ready yet")
        provider = self.synthetic or self.replay_store if self.fixed_provider is None else self.fixed_provider
        if not [d for d in provider.sessions() if start <= d <= end]:
            raise EntryBlocked("No sessions in that date range")
        params = self.params.model_copy(deep=True)
        self._cancel_backtest.clear()
        self.backtest.update(running=True, done=0, total=0, trades=0, error="")

        def progress(done, total, trades):
            self.backtest.update(done=done, total=total, trades=trades)
            self.hub.push("backtest", {"done": done, "total": total, "trades": trades})

        def run():
            try:
                result = run_backtest(provider, self.universe, universe, params, start, end, min_score,
                                      progress, self._cancel_backtest.is_set)
                history = self.db.get("backtest_history") or []
                result["label"], result["label_why"] = label_run(history, result["start"], result["end"],
                                                                 result["fingerprint"])
                result["cancelled"] = self._cancel_backtest.is_set()
                history.append({k: result[k] for k in ("start", "end", "fingerprint")})
                self.db.put("backtest_history", history[-200:])
                self.db.put("last_backtest", result)
                self.backtest["result"] = result
            except Exception as exc:
                log.exception("backtest failed")
                self.backtest["error"] = str(exc)[:200]
            finally:
                self.backtest["running"] = False
                self.hub.push("backtest", {"finished": True})

        threading.Thread(target=run, daemon=True, name="backtest").start()

    def cancel_backtest(self) -> None:
        self._cancel_backtest.set()

    # ------------------------------------------------------------------ strategy market place
    def activate_strategy(self, name: str) -> None:
        if name not in STRATEGIES:
            raise EntryBlocked("Unknown strategy")
        if name != "sweep" and (self.desk.destination != "PAPER" or self.source == "live"):
            raise EntryBlocked("The demo strategy works only with paper trading on replay or delayed data")
        with self.lock, self.desk.lock:
            if name == self.desk.strategy:
                return
            for trade in self.desk.active_trades():
                if trade.state in ("PENDING", "WORKING"):
                    self.desk.oms.drop(trade.id, "CANCELLED", "strategy changed", self.desk.t)
            self.desk.set_auto(False, "strategy changed")
            self.db.put("strategy", name)
            if self.desk.day:
                self.desk.look(self.desk.day, self.desk.t)
        self.push()

    def strategies(self) -> dict:
        trades = self.db.trades()
        capital = self.params.risk.capital
        cards = []
        for name in STRATEGIES:
            mine = [t for t in trades if (t.fixture if name == "momentum" else not t.fixture)]
            cards.append({
                "id": name,
                "stats": metrics.summarise(mine, capital, demo=name == "momentum"),
                "open": [self.trade_view(t) for t in mine if t.state in ("WORKING", "OPEN")],
                "recent": [self.trade_view(t) for t in reversed(mine) if t.state == "CLOSED"][:12],
                "replay": self.market["results"].get(name),
            })
        return {"active": self.desk.strategy, "cards": cards, "running": self.market["running"],
                "done": self.market["done"], "total": self.market["total"], "error": self.market["error"]}

    def test_strategy(self, name: str) -> None:
        """Run one strategy over the latest replay sessions, in a scratch database."""
        if name not in STRATEGIES:
            raise EntryBlocked("Unknown strategy")
        if self.market["running"]:
            raise EntryBlocked("A strategy test is already running")
        provider = self.fixed_provider or self.synthetic or self.replay_store
        days = provider.sessions()
        universe = self.universe_name
        if not days or (not self.ready[universe]["ready"] and self.source != "live"):
            raise EntryBlocked("Price data is still loading")
        days = sorted(days)[-5:]
        params = self.params.model_copy(deep=True)
        self.market.update(running=name, done=0, total=len(days), error="")

        def progress(done, total, trades):
            self.market.update(done=done, total=total)

        def run():
            try:
                result = run_backtest(provider, self.universe, universe, params, days[0], days[-1],
                                      params.strategy.auto_score, progress, self._stop.is_set, strategy=name)
                self.market["results"][name] = result
                self.db.put("market_results", self.market["results"])
            except Exception as exc:
                log.exception("strategy test failed")
                self.market["error"] = str(exc)[:200]
            finally:
                self.market["running"] = ""

        threading.Thread(target=run, daemon=True, name="strategy-test").start()

    # ------------------------------------------------------------------ views
    def trade_view(self, t: Trade) -> dict:
        setup, review = json.loads(t.setup or "{}"), json.loads(t.review or "{}")
        qty = t.filled_qty or t.qty
        est = costs.round_trip(t.side, qty, t.entry_paise, t.stop_paise) if qty else 0
        unrealised = (direction(t) * (t.last_price_paise - t.entry_fill_paise) * t.open_qty) if t.state == "OPEN" else 0
        return {
            "id": t.id, "symbol": t.symbol, "sector": t.sector, "side": t.side, "state": t.state, "mode": t.mode,
            "destination": t.destination, "badge": t.badge, "fixture": t.fixture, "demo": setup.get("level_kind") == "demo",
            "news": setup.get("news"), "news_points": setup.get("news_points", 0), "date": t.session_date,
            "qty": t.qty, "filled_qty": t.filled_qty, "open_qty": t.open_qty,
            "entry": t.entry_paise / 100, "stop": t.stop_paise / 100, "live_stop": t.live_stop_paise / 100,
            "t1": t.t1_paise / 100, "t2": t.t2_paise / 100, "t3": t.t3_paise / 100, "split": json.loads(t.split or "[]"),
            "risk": t.risk_paise / 100, "costs_estimate": est / 100, "score": t.score, "parts": setup.get("parts", {}),
            "level": setup.get("level_label", ""), "review": review, "created_ts": t.created_ts,
            "expiry_ts": t.expiry_ts, "seconds_left": max(0, t.expiry_ts - self.desk.t),
            "fill": t.entry_fill_paise / 100, "exit": t.exit_avg_paise / 100, "gross": t.gross_paise / 100,
            "cost": t.cost_paise / 100, "net": t.net_paise / 100, "r": t.r_multiple, "unrealised": unrealised / 100,
            "last": t.last_price_paise / 100, "opened_ts": t.opened_ts, "closed_ts": t.closed_ts,
            "reason": t.exit_reason or t.note,
        }

    def state(self) -> dict:
        desk = self.desk
        provider = desk.provider
        quotes = desk.quotes
        shares = scanner.flow_shares(quotes)
        names = {m["symbol"]: m["name"] for m in self.universe.members(desk.universe_name)} if quotes else {}
        sectors = self.universe.sector_map(desk.universe_name) if quotes else {}
        trades = desk.active_trades()
        by_symbol = {t.symbol: t for t in trades}

        def status(symbol):
            t = by_symbol.get(symbol)
            if t:
                return {"PENDING": "slip", "WORKING": "order", "OPEN": "position"}[t.state], f"{t.side} {t.state.lower()}"
            if symbol in desk.vetoes:
                return "veto", desk.vetoes[symbol]
            a = desk.analyses.get(symbol)
            if a is None:
                return "watching", "Picking starts at " + self.params.strategy.no_entry_before
            return ("setup", "Complete setup") if a.setup else ("none", a.reason)

        def row(q):
            code, text = status(q.symbol)
            a = desk.analyses.get(q.symbol)
            return {"symbol": q.symbol, "name": names.get(q.symbol, q.symbol), "sector": sectors.get(q.symbol, "Other"),
                    "price": q.price, "change": round(q.change, 2), "relvol": round(q.relvol, 2),
                    "relvol_sessions": q.relvol_sessions, "gap": round(q.gap, 2), "high": q.high, "low": q.low,
                    "vwap": round(q.vwap, 2), "turnover_cr": round(q.turnover / 1e7, 1), "spark": q.spark,
                    "share": shares.get(q.symbol, 0), "status": code, "status_text": text,
                    "score": a.setup.score if a and a.setup else None}

        sessions = provider.sessions() if provider.badge in ("REPLAY", "SYNTHETIC") else []
        date, bar = self.position() if sessions else (desk.day, 0)
        nifty = provider.index_change(desk.day, desk.t) if desk.day else None
        kill_results = self.db.get("kill_results") or []
        return {
            "badge": provider.badge, "strategy": desk.strategy, "source": self.source, "fixture": provider.fixture,
            "data_ts": desk.t, "market_status": market_status(), "stale": desk.stale(),
            "booting": self.booting, "message": self.message, "nifty_change": nifty,
            "universe": desk.universe_name, "universes": self.ready,
            "replay": {"date": date, "bar": bar, "bars": BARS_PER_DAY, "playing": self.playing, "speed": self.speed,
                       "searching": self.search is not None, "sessions": sessions},
            "kill": {"on": desk.killed, "results": kill_results},
            "auto": desk.auto, "auto_score": self.params.strategy.auto_score, "destination": desk.destination,
            "halted": desk.halted(), "locks": self.locks(),
            "lists": {k: [row(q) for q in desk.lists[k]] for k in ("gainers", "losers")},
            "removed": len(desk.lists.get("removed", {})),
            "river": [{"symbol": q.symbol, "sector": sectors.get(q.symbol, "Other"), "share": shares.get(q.symbol, 0),
                       "change": round(q.change, 2), "price": q.price} for q in quotes],
            "trades": [self.trade_view(t) for t in trades],
            "recent": [self.trade_view(t) for t in desk.day_trades() if t.state not in ACTIVE][-8:] if desk.day else [],
            "day_pnl": sum(t.net_paise for t in desk.day_trades() if t.state == "CLOSED") / 100 if desk.day else 0,
            "agents": self.hub.latest,
            "intro": {k: bool(self.db.get(f"intro_{k}", False)) for k in ("opening", "support", "tour")},
            "limits": self.params.risk.model_dump(),
        }

    def push(self, throttle: bool = False) -> None:
        if not self.hub.clients:
            return
        if throttle and time.time() - self._pushed < 0.5:
            return
        self._pushed = time.time()
        try:
            self.hub.push("state", self.state())
        except Exception:
            log.exception("state push failed")

    def chart(self, symbol: str) -> dict:
        desk = self.desk
        day, t = desk.day, desk.t
        if not day:
            raise EntryBlocked("No data yet")
        if self.source == "live":
            desk.provider.backfill(symbol, int(time.time()))
        series = desk.provider.candles(symbol, t, 300)
        if not len(series):
            raise EntryBlocked(f"No candles for {symbol}")
        trade = next((x for x in reversed(desk.day_trades()) if x.symbol == symbol), None)
        q = desk.provider.snapshot([symbol], day, t)
        change = q[0].change if q else 0.0
        side = next((("LONG" if k == "gainers" else "SHORT") for k in ("gainers", "losers")
                     if any(x.symbol == symbol for x in desk.lists[k])), "LONG" if change >= 0 else "SHORT")
        analysis = desk.analyses.get(symbol) or desk.analyse_symbol(symbol, day, t, side)
        setup = None
        if trade is not None and trade.state not in ("TORN",):
            setup = json.loads(trade.setup or "{}") or None
        if setup is None and analysis and analysis.setup:
            setup = analysis.setup.to_dict()
        view = self._candle_view(series)
        view.update(
            symbol=symbol, name=next((m["name"] for m in self.universe.members(desk.universe_name)
                                      if m["symbol"] == symbol), symbol),
            sector=self.universe.sector(symbol), day=day, t=t, side=side, change=round(change, 2),
            price=float(series.c[-1]), setup=setup,
            levels=analysis.levels if analysis else [], opening_range=analysis.opening_range if analysis else None,
            checks=analysis.checks if analysis else [], failed_rule=analysis.failed_rule if analysis else None,
            reason=analysis.reason if analysis else "", veto=desk.vetoes.get(symbol),
            trade=self.trade_view(trade) if trade else None, fills=self._fills(trade.id) if trade else [])
        return view

    def _fills(self, trade_id: int) -> list[dict]:
        return [{"role": o.role, "side": o.side, "price": o.avg_paise / 100, "qty": o.filled_qty, "ts": o.updated_ts}
                for o in self.db.orders(trade_id) if o.filled_qty > 0]

    def _candle_view(self, s) -> dict:
        # lightweight-charts shows UTC, so shift to IST for display
        shift = 19800
        ends, closes = closes_15m(s)
        line = ema(closes, self.params.strategy.ema_len)
        ema_points = []
        for x in s.ts.tolist():
            k = int(ends.searchsorted(x + BAR, side="right")) - 1
            if k >= 0:
                ema_points.append({"time": x + shift, "value": round(float(line[k]), 2)})
        return {
            "shift": shift,
            "candles": [{"time": int(a) + shift, "open": float(b), "high": float(c), "low": float(d), "close": float(e)}
                        for a, b, c, d, e in zip(s.ts, s.o, s.h, s.l, s.c)],
            "volume": [{"time": int(a) + shift, "value": float(v), "up": bool(c >= o)}
                       for a, v, o, c in zip(s.ts, s.v, s.o, s.c)],
            "vwap": [{"time": int(a) + shift, "value": round(float(v), 2)} for a, v in zip(s.ts, vwap(s))],
            "ema": ema_points,
        }

    def trade_replay(self, trade_id: int) -> dict:
        trade = self.db.trade(trade_id)
        if trade is None:
            raise EntryBlocked("No such trade")
        store = {"DELAYED": self.delayed_store, "LIVE": self.live_provider, "SYNTHETIC": self.synthetic}.get(trade.badge)
        store = self.fixed_provider or store or self.replay_store
        end = max(trade.closed_ts or 0, trade.created_ts) + 12 * BAR
        end = min(end, self._time(trade.session_date, BARS_PER_DAY))
        series = store.candles(trade.symbol, end, 200)
        if not len(series):
            raise EntryBlocked("Candles for that session are no longer cached")
        view = self._candle_view(series)
        view.update(symbol=trade.symbol, day=trade.session_date, trade=self.trade_view(trade),
                    setup=json.loads(trade.setup or "{}") or None, fills=self._fills(trade_id))
        return view

    def khata(self) -> dict:
        trades = self.db.trades()
        done = [t for t in trades if t.state not in ACTIVE]
        return {
            "stats": metrics.summarise(trades, self.params.risk.capital),
            "open": [self.trade_view(t) for t in trades if t.state in ("WORKING", "OPEN")],
            "history": [self.trade_view(t) for t in reversed(done)][:300],
            "results_viewed": self.db.get("results_viewed", False),
            "paper_closed": self.paper_closed(),
        }


__all__ = ["Runtime", "EntryBlocked", "FILES", "IST", "from_ts"]
