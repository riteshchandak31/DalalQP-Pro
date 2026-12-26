"""The Record Room. Replays sessions through the same Desk used everywhere else, in a scratch database."""
from __future__ import annotations

import datetime as dt
import time

from ..agents.desk import Desk
from ..agents.review import Reviewer
from ..clock import BAR, BARS_PER_DAY, session_open_ts
from ..data.base import MarketDataProvider
from ..db import Database, Trade
from ..events import NullHub
from ..params import AppParams
from .metrics import summarise


def label_run(history: list[dict], start: str, end: str, fingerprint: str) -> tuple[str, str]:
    """IN-SAMPLE when these dates were already examined with different settings: they may have shaped them."""
    seen = [h for h in history if h["fingerprint"] != fingerprint and h["start"] <= end and start <= h["end"]]
    if seen:
        return "IN-SAMPLE", "You already tested overlapping dates with other settings, so these results may be fitted to them."
    return "OUT-OF-SAMPLE", "No earlier run with different settings touched these dates."


def run_backtest(provider: MarketDataProvider, universe, universe_name: str, params: AppParams, start: str, end: str,
                 min_score: int, progress=None, should_stop=lambda: False, strategy: str = "sweep") -> dict:
    started = time.time()
    days = [d for d in provider.sessions() if start <= d <= end]
    db = Database(None)
    db.put("strategy", strategy)
    params = params.model_copy(deep=True)
    params.strategy.auto_score = min_score
    params.strategy.show_score = min(params.strategy.show_score, min_score)
    desk = Desk(db, provider, universe, params, NullHub(), Reviewer(db, use_ai=False))
    desk.universe_name = universe_name
    done = 0
    for i, day in enumerate(days):
        if should_stop():
            break
        desk.new_run()
        db.put("auto", True)
        first = session_open_ts(dt.date.fromisoformat(day))
        for bar in range(3, BARS_PER_DAY + 1):
            desk.process(day, first + bar * BAR)
            if not desk.auto and not desk.halted():
                db.put("auto", True)
            # below the automation bar nothing is left waiting for a click
            for trade in db.trades(Trade.state == "PENDING"):
                desk.oms.drop(trade.id, "REJECTED", "below the backtest score bar", desk.t)
        desk.close_all("end of data", first + BARS_PER_DAY * BAR)
        done = i + 1
        if progress:
            progress(i + 1, len(days), len(db.trades(Trade.state == "CLOSED")))
    trades = db.trades(Trade.state == "CLOSED")
    demo = strategy == "momentum"
    stats = summarise(trades, params.risk.capital, demo)
    return {
        "start": days[0] if days else start, "end": days[max(done - 1, 0)] if days else end, "sessions": done,
        "universe": universe_name, "min_score": min_score, "fingerprint": params.fingerprint(),
        "strategy": strategy, "demo": demo, "stats": stats, "elapsed_s": round(time.time() - started, 1),
        "badge": provider.badge,
        "excluded": bool(provider.synthetic or provider.fixture),
        "warning": (f"Only {stats['trades']} trades. Fewer than 100 is too few to judge any strategy."
                    if stats["trades"] < 100 else ""),
        "survivorship": "Uses today's index members on past data, which creates survivorship bias.",
        "trades": [{"date": t.session_date, "symbol": t.symbol, "side": t.side, "score": t.score, "qty": t.filled_qty,
                    "entry": t.entry_fill_paise / 100, "exit": t.exit_avg_paise / 100, "reason": t.exit_reason,
                    "gross": t.gross_paise / 100, "costs": t.cost_paise / 100, "net": t.net_paise / 100,
                    "r": t.r_multiple} for t in trades],
    }
