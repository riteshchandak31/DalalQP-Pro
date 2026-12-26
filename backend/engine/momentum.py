"""Demo Momentum: a deliberately simple strategy that trades often, for demonstrations only.

It buys a picked gainer whose last candle closed up, or shorts a picked loser whose last candle closed
down, with a tight stop. It is not a tested edge; its trades are marked DEMO and never enter the results.
"""
from __future__ import annotations

from ..clock import BAR
from ..data.base import Series
from ..money import round_tick, tick_for
from .strategy import Setup

STOP_PCT = 0.4
EXPIRY = 6  # candles a slip waits
BASE_SCORE = 80


def signal(candles: Series, side: str, tick: float | None = None) -> Setup | None:
    if len(candles) < 2:
        return None
    close, before = float(candles.c[-1]), float(candles.c[-2])
    sign = 1 if side == "LONG" else -1
    if (close - before) * sign <= 0:
        return None
    tk = tick or tick_for(close)
    entry = round_tick(close * (1 + sign * 0.0008), tk, "up" if sign > 0 else "down")  # marketable limit
    stop = round_tick(entry * (1 - sign * STOP_PCT / 100), tk, "down" if sign > 0 else "up")
    risk = abs(entry - stop)
    if risk <= 0:
        return None
    t1, t2, t3 = (round_tick(entry + sign * r * risk, tk) for r in (1, 2, 3))
    ts = int(candles.ts[-1])
    return Setup(
        side=side, level_kind="demo", level_label="demo momentum", level=close, sweep_ts=ts, sweep_price=stop,
        reclaim_ts=ts, disp_ts=ts, mss_level=close, mss_ts=ts, fvg_top=entry, fvg_bottom=entry, fvg_ts=ts,
        fib_low=stop, fib_high=t1, zone_top=entry, zone_bottom=entry, entry=entry, stop=stop, t1=t1, t2=t2, t3=t3,
        confirm_ts=ts + BAR, expiry_ts=ts + BAR + EXPIRY * BAR, score=BASE_SCORE, parts={"demo": BASE_SCORE})
