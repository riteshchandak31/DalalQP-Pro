"""The desk pipeline: Price Feed, Stock Picker, News Reader, Chart Marker, Setup Hunter, Second Opinion, Risk Guard, Order Desk.

One Desk drives replay, delayed, live, paper and backtest. Each call to `process(day, t)` uses only
candles closed at or before t.
"""
from __future__ import annotations

import json
import logging
from dataclasses import replace
import threading
import time
import uuid

from ..clock import BAR, hhmm, minute_of_day, minutes
from ..data.base import INDEX, MarketDataProvider
from ..db import Database, Trade
from ..engine import momentum, scanner
from ..engine.strategy import analyze
from ..events import EventHub
from ..money import to_paise
from ..params import AppParams
from ..trade import risk
from ..trade.broker import LIVE_STATUSES, BrokerAdapter, BrokerOrder, OrderReq, PaperBroker
from ..trade.oms import ACTIVE, EntryBlocked, OrderManager, direction, split_quantity
from .news import NewsReader, adjustment
from .review import Reviewer

log = logging.getLogger("dalal.desk")
STALE_SECONDS = 15
STRATEGIES = ("sweep", "momentum")
DEMO_WAITING = 3  # demo slips or orders allowed to wait at once


def is_demo(trade: Trade) -> bool:
    return json.loads(trade.setup or "{}").get("level_kind") == "demo"


class Desk:
    def __init__(self, db: Database, provider: MarketDataProvider, universe, params: AppParams, hub: EventHub,
                 reviewer: Reviewer, live_broker: BrokerAdapter | None = None, news: NewsReader | None = None):
        self.db, self.provider, self.universe, self.hub, self.reviewer = db, provider, universe, hub, reviewer
        self.params = params
        self.news = news or NewsReader()
        self.universe_name = "NIFTY50"
        self.lock = threading.RLock()
        self.paper = PaperBroker(lambda: self.params.risk.slippage_pct, lambda: self.params.risk.capital)
        self.live_broker = live_broker
        self.oms = OrderManager(db, self._broker, self._on_order)
        self.oms.entry_guard = self._entry_guard
        self.locks_fn = lambda: ["Live trading is not configured"]
        self.analyses: dict = {}
        self.vetoes: dict[str, str] = {}
        self.quotes: list = []
        self.lists: dict = {"gainers": [], "losers": [], "removed": {}}
        self.day = db.get("day") or ""
        self.t = db.get("t") or 0
        self.run_id = db.get("run_id") or self.new_run()
        self._previous = db.get("previous_lists") or {}
        self._restore_paper()

    # ------------------------------------------------------------------ state
    def new_run(self) -> str:
        self.run_id = uuid.uuid4().hex[:8]
        self.db.put("run_id", self.run_id)
        self.db.put("previous_lists", {})
        self._previous = {}
        return self.run_id

    def _restore_paper(self) -> None:
        for trade in self.db.trades(Trade.state.in_(("WORKING", "OPEN")), Trade.destination == "PAPER"):
            for r in self.db.orders(trade.id):
                req = OrderReq(r.tag, r.symbol, r.side, r.kind, r.qty, r.price_paise, r.trigger_paise, str(trade.id))
                status = "OPEN" if r.status == "NEW" else r.status
                self.paper.restore(req, BrokerOrder(r.tag, r.broker_id or f"P-{r.tag}", status, r.filled_qty, r.avg_paise))

    def _broker(self, destination: str) -> BrokerAdapter:
        if destination == "BROKER":
            if self.live_broker is None:
                raise RuntimeError("Broker is not connected")
            return self.live_broker
        return self.paper

    @property
    def killed(self) -> bool:
        return bool(self.db.get("kill", False))

    @property
    def auto(self) -> bool:
        return bool(self.db.get("auto", False))

    @property
    def destination(self) -> str:
        return self.db.get("destination", "PAPER")

    def set_auto(self, on: bool, why: str = "") -> None:
        if on and self.killed:
            raise EntryBlocked("Release the kill switch first")
        if self.auto != on:
            self.db.put("auto", on)
            self.hub.agent("Risk Guard", "info", f"Automation {'on' if on else 'off'}{': ' + why if why else ''}")

    @property
    def strategy(self) -> str:
        return self.db.get("strategy", "sweep")

    def halted(self) -> bool:
        return self.db.get("halted") == f"{self.run_id}|{self.day}"

    def day_trades(self) -> list[Trade]:
        return self.db.trades(Trade.run_id == self.run_id, Trade.session_date == self.day)

    def active_trades(self) -> list[Trade]:
        return self.db.trades(Trade.state.in_(ACTIVE))

    def stale(self) -> bool:
        return self.provider.badge == "LIVE" and self.provider.data_age(self.t) > STALE_SECONDS

    # ------------------------------------------------------------------ guards
    def _entry_guard(self, trade: Trade) -> str | None:
        """Last check before any entry order leaves the app."""
        if self.killed:
            return "The kill switch is on"
        if trade.destination == "BROKER" and is_demo(trade):
            return "Demo trades can never go to a real broker"
        if trade.destination == "BROKER":
            closed = self.locks_fn()
            if closed:
                return "Live trading is locked: " + "; ".join(closed)
            if self.provider.badge != "LIVE":
                return "Live trading needs the live data source"
        if self.stale():
            return "Price data is older than 15 seconds"
        return None

    def _on_order(self, kind: str, trade: Trade, message: str) -> None:
        self.hub.agent("Order Desk", kind, message, trade.symbol, {"trade_id": trade.id, "kind": kind})
        self.hub.push("trade", {"id": trade.id, "kind": kind, "symbol": trade.symbol, "message": message,
                                "fixture": trade.fixture})

    # ------------------------------------------------------------------ main step
    def process(self, day: str, t: int, allow_new: bool = True) -> None:
        with self.lock:
            if day != self.day:
                self.day = day
                self._previous = {}
                self.db.put("day", day)
            self.t = t
            self.db.put("t", t)
            self.manage(t)
            self.scan(day, t)
            if allow_new:
                self.hunt(day, t)
            self.hub.push("tick", {"day": day, "t": t})

    def look(self, day: str, t: int) -> None:
        """Refresh the screen (scan and analysis) without trading. Used after a restart or a settings change."""
        with self.lock:
            self.day, self.t = day, t
            self.db.put("day", day)
            self.db.put("t", t)
            self.scan(day, t)
            self.hunt(day, t, act=False)

    def manage(self, t: int) -> None:
        """The Order Desk: fills, expiry, the square-off time and the daily loss limit."""
        started = time.perf_counter()
        s = self.params.strategy
        for trade in self.active_trades():
            candle = self.provider.candle_at(trade.symbol, t)
            price = self.provider.last_price(trade.symbol, t)
            if price:
                trade.last_price_paise = to_paise(price)
                self.db.save(trade)
            sign = direction(trade)
            broke = candle is not None and ((candle[2] * 100 < trade.sweep_paise) if sign > 0
                                            else (candle[1] * 100 > trade.sweep_paise))
            if trade.state == "PENDING":
                touched = candle is not None and ((candle[2] * 100 < trade.entry_paise) if sign > 0
                                                  else (candle[1] * 100 > trade.entry_paise))
                if t >= trade.expiry_ts or t > trade.created_ts and (broke or touched and not is_demo(trade)):
                    why = "expired" if t >= trade.expiry_ts else "sweep level broke" if broke else "price passed the entry"
                    self.oms.drop(trade.id, "EXPIRED", why, t)
                continue
            if trade.destination == "PAPER" and candle is not None:
                if t > trade.opened_ts or trade.state == "WORKING":
                    self.paper.on_candle(trade.symbol, candle)
                trade = self.oms.on_candle(trade.id, candle, t)
            else:
                trade = self.oms.sync(trade.id, t, trade.last_price_paise or None)
            if trade.state == "WORKING" and (t >= trade.expiry_ts or broke):
                self.oms.drop(trade.id, "EXPIRED", "entry expired" if t >= trade.expiry_ts else "sweep level broke", t)
            elif trade.state == "OPEN" and trade.exit_reason:  # an exit is still unfilled: re-price it
                self.oms.close(trade.id, trade.last_price_paise or trade.entry_fill_paise, trade.exit_reason, t)

        if minute_of_day(t) >= minutes(s.square_off) and self.active_trades():
            self.close_all("time exit", t)
        demo = self.strategy == "momentum"
        if not self.halted() and risk.daily_loss_hit(self.risk_trades(demo), self.risk_params(demo)):
            self.db.put("halted", f"{self.run_id}|{self.day}")
            for trade in self.active_trades():
                if trade.state in ("PENDING", "WORKING"):
                    self.oms.drop(trade.id, "CANCELLED", "daily loss limit", t)
            self.set_auto(False, "daily loss limit")
            self.hub.agent("Risk Guard", "veto", f"Daily loss limit hit. No new trades until the next session.", started=started)

    def scan(self, day: str, t: int) -> None:
        """Price Feed fetches, Stock Picker ranks."""
        started = time.perf_counter()
        symbols = self.universe.symbols(self.universe_name)
        self.quotes = self.provider.snapshot(symbols, day, t)
        age = self.provider.data_age(t)
        self.hub.agent("Price Feed", "warn" if self.stale() else "done",
                       f"{len(self.quotes)} of {len(symbols)} prices at {hhmm(t)}" +
                       (f", stale by {age:.0f}s" if self.stale() else ""),
                       data={"count": len(self.quotes), "universe": self.universe_name}, started=started)
        started = time.perf_counter()
        self.lists = scanner.rank(self.quotes, self.params.scanner, self._previous)
        picking = minute_of_day(t) >= minutes(self.params.strategy.no_entry_before)
        names = {k: [q.symbol for q in self.lists[k]] for k in ("gainers", "losers")}
        if picking:
            self._previous = names
            self.db.put("previous_lists", names)
        summary = (f"Up: {', '.join(names['gainers']) or 'none'} | Down: {', '.join(names['losers']) or 'none'}"
                   if picking else f"Watching; picks begin at {self.params.strategy.no_entry_before}")
        self.hub.agent("Stock Picker", "done", summary, data=names | {"picking": picking}, started=started)

    def analyse_symbol(self, symbol: str, day: str, t: int, side: str):
        q = next((q for q in self.quotes if q.symbol == symbol), None)
        if q is None:
            found = self.provider.snapshot([symbol], day, t)
            if not found:
                return None
            q = found[0]
        return analyze(self.provider.candles(symbol, t), day, self.provider.prev_day(symbol, day), q.change,
                       self.provider.index_change(day, t), side, self.params.strategy, q.relvol,
                       self.provider.tick_size(symbol))

    def hunt(self, day: str, t: int, act: bool = True) -> None:
        """Chart Marker marks levels, Setup Hunter confirms setups, then review, risk and order."""
        if minute_of_day(t) < minutes(self.params.strategy.no_entry_before):
            self.analyses, self.vetoes = {}, {}
            return
        started = time.perf_counter()
        picks = [(q, "LONG") for q in self.lists["gainers"]] + [(q, "SHORT") for q in self.lists["losers"]]
        self.analyses = {}
        for q, side in picks:
            result = self.analyse_symbol(q.symbol, day, t, side)
            if result:
                self.analyses[q.symbol] = result
        if not picks:
            self.hub.agent("Setup Hunter", "idle", "No stock qualifies, so there is nothing to examine", started=started)
            return
        levels = sum(len(a.levels) for a in self.analyses.values())
        self.hub.agent("Chart Marker", "done", f"Marked {levels} levels on {len(self.analyses)} stocks",
                       data={"levels": levels}, started=started)
        ready = [(q, self.analyses[q.symbol]) for q, _ in picks
                 if q.symbol in self.analyses and self.analyses[q.symbol].setup]
        self.hub.agent("Setup Hunter", "done", f"{len(ready)} complete setup{'s' if len(ready) != 1 else ''}"
                       if ready else "No complete setup on this candle",
                       data={"symbols": [q.symbol for q, _ in ready]}, started=started)
        self.read_news([q for q, _ in picks], t)
        if not act:
            return
        if self.strategy == "momentum":
            self._hunt_demo(picks, day, t)
            return
        for q, result in sorted(ready, key=lambda x: -x[1].setup.score):
            self.consider(q, result, day, t)

    def read_news(self, quotes: list, t: int) -> None:
        """News Reader: headlines for the picked stocks, as of the clock on screen."""
        started = time.perf_counter()
        demo = self.strategy == "momentum"
        items = [self.news.read(q.symbol, t, demo) for q in quotes]
        found = [n for n in items if n["headlines"]]
        summary = (f"{'DEMO ' if demo and any(n['source'] == 'DEMO' for n in found) else ''}headlines on {len(found)} of {len(items)} stocks"
                   if found else "No headlines before this time")
        self.hub.agent("News Reader", "done", summary[0].upper() + summary[1:], data={"items": found}, started=started)

    def _hunt_demo(self, picks: list, day: str, t: int) -> None:
        """At most one new demo signal per candle, so slips arrive steadily rather than in a heap."""
        if self.destination != "PAPER" or self.provider.badge == "LIVE":
            return
        busy = self.active_trades()
        if sum(1 for x in busy if x.state in ("PENDING", "WORKING")) >= DEMO_WAITING:
            return
        held = {x.symbol for x in busy}
        start = (t // BAR) % len(picks)  # rotate, so longs and shorts both appear
        for q, side in picks[start:] + picks[:start]:
            if q.symbol in held:
                continue
            setup = momentum.signal(self.provider.candles(q.symbol, t), side, self.provider.tick_size(q.symbol))
            if setup is None:
                continue
            result = replace(self.analyses[q.symbol], setup=setup) if q.symbol in self.analyses else None
            if result and self.consider(q, result, day, t):
                return

    def consider(self, q, result, day: str, t: int) -> Trade | None:
        u = result.setup
        demo = u.level_kind == "demo"
        news = self.news.read(q.symbol, t, demo)
        adj = adjustment(news["sentiment"], u.side, self.params.strategy.news_weight)
        if adj:
            u = replace(u, score=max(0, min(100, u.score + adj)), parts={**u.parts, "news": adj})
        key = f"{self.run_id}|{day}|{q.symbol}|{u.side}|{u.sweep_ts}"
        if self.db.trades(Trade.key == key):
            return None
        if self.killed or self.halted():
            self.vetoes[q.symbol] = "The kill switch is on" if self.killed else "Daily loss limit reached"
            return None
        if not demo and u.score < self.params.strategy.show_score:
            why = f"News is against this trade ({adj:+d} points)"
            if self.vetoes.get(q.symbol) != why:
                self.vetoes[q.symbol] = why
                self.hub.agent("News Reader", "veto", f"{q.symbol}: {why}", q.symbol, {"items": [news]})
            return None
        sector = self.universe.sector(q.symbol)
        capital = None
        destination = self.destination
        if destination == "BROKER":
            try:
                capital = self.live_broker.funds() / 100
            except Exception as exc:
                self.vetoes[q.symbol] = f"Cannot read broker funds: {exc}"
                return None
        verdict = risk.evaluate(symbol=q.symbol, sector=sector, entry=u.entry, stop=u.stop, now=t,
                                day_trades=self.risk_trades(demo), p=self.risk_params(demo), s=self.params.strategy,
                                stale=self.stale(), capital=capital)
        auto = self.auto
        if auto and u.score < self.params.strategy.auto_score:
            auto = False  # below the automation bar: ask the user instead
        if not verdict.ok:
            if self.vetoes.get(q.symbol) != verdict.reason:
                self.vetoes[q.symbol] = verdict.reason
                self.hub.agent("Risk Guard", "veto", f"{q.symbol}: {verdict.reason}", q.symbol, {"reason": verdict.reason})
            return None
        self.vetoes.pop(q.symbol, None)

        started = time.perf_counter()
        facts = {"symbol": q.symbol, "side": u.side, "score": u.score, "score_parts": u.parts, "level": u.level_label,
                 "entry": u.entry, "stop": u.stop, "targets": [u.t1, u.t2, u.t3],
                 "stop_distance_pct": round(abs(u.entry - u.stop) / u.entry * 100, 3),
                 "change_pct": round(q.change, 2), "nifty_change_pct": round(self.provider.index_change(day, t) or 0, 2),
                 "relative_volume": round(q.relvol, 2), "news_sentiment": news["sentiment"], "gap_pct": round(q.gap, 2), "time_ist": hhmm(t)}
        review = self.reviewer.review(f"{day}|{q.symbol}|{u.side}|{u.sweep_ts}|{self.params.fingerprint()}", facts)
        self.hub.agent("Second Opinion", "done" if review["decision"] == "APPROVE" else "veto",
                       f"{q.symbol}: {review['decision']} ({review['source']})", q.symbol, review, started=started)

        split = split_quantity(verdict.qty)
        single = split[0] == 0
        trade = Trade(
            key=key, run_id=self.run_id, session_date=day, created_ts=t, symbol=q.symbol, sector=sector, side=u.side,
            destination=destination, badge=self.provider.badge, fixture=self.provider.fixture or demo,
            mode="AUTO" if auto else "APPROVAL", state="PENDING", qty=verdict.qty, split=json.dumps(split),
            entry_paise=to_paise(u.entry), stop_paise=to_paise(u.stop), live_stop_paise=to_paise(u.stop),
            t1_paise=to_paise(u.t1), t2_paise=to_paise(u.t2), t3_paise=to_paise(u.t2 if single else u.t3),
            sweep_paise=to_paise(u.sweep_price), expiry_ts=u.expiry_ts, score=u.score,
            setup=json.dumps(u.to_dict() | {"news": news, "news_points": adj}), review=json.dumps(review),
            risk_paise=abs(to_paise(u.entry) - to_paise(u.stop)) * verdict.qty, last_price_paise=to_paise(q.price))
        trade = self.db.save(trade)
        self.hub.agent("Risk Guard", "done", f"{q.symbol}: {verdict.qty} shares, risk Rs {trade.risk_paise / 100:,.0f}",
                       q.symbol, {"qty": verdict.qty, "why": verdict.reason})
        self.hub.push("setup", {"trade_id": trade.id, "symbol": q.symbol, "side": u.side, "score": u.score,
                                "auto": auto})
        if auto:
            if review["decision"] != "APPROVE":
                self.oms.drop(trade.id, "REJECTED", "the second opinion said no", t)
            else:
                try:
                    self.oms.submit_entry(trade.id, t)
                except EntryBlocked as exc:
                    self.oms.drop(trade.id, "REJECTED", str(exc), t)
        return self.db.trade(trade.id)

    def risk_params(self, demo: bool):
        """Demo trading gets roomier limits so that there is something to watch. Real rules are untouched."""
        if not demo:
            return self.params.risk
        return self.params.risk.model_copy(update={"max_open": 5, "max_per_sector": 5, "max_trades_day": 40,
                                                   "daily_loss_pct": 5.0, "cooldown_min": 0})

    def risk_trades(self, demo: bool) -> list[Trade]:
        """Demo trades never use up the limits of real paper trading."""
        trades = self.day_trades()
        return trades if demo or self.provider.fixture else [x for x in trades if not x.fixture]

    # ------------------------------------------------------------------ user actions
    def approve(self, trade_id: int) -> Trade:
        """Recheck price and risk at the moment of approval."""
        with self.lock:
            trade = self.db.trade(trade_id)
            if trade is None or trade.state != "PENDING":
                raise EntryBlocked("This slip is no longer waiting")
            if self.t >= trade.expiry_ts or trade.session_date != self.day:
                self.oms.drop(trade_id, "EXPIRED", "expired", self.t)
                raise EntryBlocked("The slip has expired")
            price = self.provider.last_price(trade.symbol, self.t)
            if price is None:
                raise EntryBlocked("No current price")
            if (price * 100 - trade.sweep_paise) * direction(trade) < 0:
                self.oms.drop(trade_id, "EXPIRED", "sweep level broke", self.t)
                raise EntryBlocked("Price has broken the sweep level, so the setup is void")
            capital = self.live_broker.funds() / 100 if trade.destination == "BROKER" and self.live_broker else None
            demo = is_demo(trade)
            verdict = risk.evaluate(symbol=trade.symbol, sector=trade.sector, entry=trade.entry_paise / 100,
                                    stop=trade.stop_paise / 100, now=self.t, day_trades=self.risk_trades(demo),
                                    p=self.risk_params(demo), s=self.params.strategy, killed=self.killed,
                                    halted=self.halted(), stale=self.stale(), exclude_id=trade.id, capital=capital)
            if not verdict.ok:
                raise EntryBlocked(verdict.reason)
            if verdict.qty < trade.qty:
                trade.qty, trade.split = verdict.qty, json.dumps(split_quantity(verdict.qty))
                trade.risk_paise = abs(trade.entry_paise - trade.stop_paise) * verdict.qty
                self.db.save(trade)
            return self.oms.submit_entry(trade_id, self.t)

    def tear(self, trade_id: int) -> Trade:
        with self.lock:
            trade = self.db.trade(trade_id)
            if trade is None or trade.state not in ("PENDING", "WORKING"):
                raise EntryBlocked("Nothing to tear up")
            return self.oms.drop(trade_id, "TORN", "torn up by you", self.t)

    def close_all(self, reason: str, t: int | None = None) -> list[dict]:
        with self.lock:
            t = t or self.t
            results = []
            for trade in self.active_trades():
                price = self.provider.last_price(trade.symbol, t)
                ref = to_paise(price) if price else (trade.last_price_paise or trade.entry_fill_paise or trade.entry_paise)
                try:
                    results.append(self.oms.close(trade.id, ref, reason, t))
                except Exception as exc:
                    log.exception("close failed for %s", trade.symbol)
                    results.append({"id": trade.id, "symbol": trade.symbol, "ok": False, "message": str(exc)[:200]})
            return results

    # ------------------------------------------------------------------ The Closing Bell
    def kill(self) -> list[dict]:
        self.db.put("kill", True)  # first, without waiting for the lock: new entries stop now
        self.db.put("auto", False)
        self.hub.push("kill", {"on": True})
        with self.lock:
            results = self.close_all("kill switch")
            self.db.put("kill_results", results)
        failed = [r for r in results if not r["ok"]]
        self.hub.agent("Order Desk", "veto" if failed else "done",
                       f"Closing Bell: {len(results) - len(failed)} closed or cancelled, {len(failed)} still being retried",
                       data={"results": results})
        self.hub.push("kill", {"on": True, "results": results})
        return results

    def retry_kill(self) -> None:
        """Keep trying until nothing is left open."""
        if not self.killed or not self.active_trades():
            return
        with self.lock:
            results = self.close_all("kill switch")
            merged = {r["id"]: r for r in (self.db.get("kill_results") or [])}
            merged.update({r["id"]: r for r in results})
            self.db.put("kill_results", list(merged.values()))
            self.hub.push("kill", {"on": True, "results": list(merged.values())})

    def release_kill(self) -> None:
        with self.lock:
            if any(t.state == "OPEN" for t in self.active_trades()):
                raise EntryBlocked("A position is still open; wait until it has closed")
            self.db.put("kill", False)
            self.db.put("kill_results", [])
        self.hub.push("kill", {"on": False})
        self.hub.agent("Risk Guard", "info", "Kill switch released. Automation stays off.")


__all__ = ["Desk", "EntryBlocked", "BAR", "INDEX", "LIVE_STATUSES"]
