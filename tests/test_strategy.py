import dataclasses

import numpy as np
import pytest

from backend.data.base import Quote, Series
from backend.data.synthetic import SyntheticStore
from backend.engine import scanner
from backend.engine.indicators import closes_15m, swing_points
from backend.engine.strategy import analyze
from backend.params import AppParams, ScannerParams, StrategyParams

from .helpers import CONFIRM_BAR, TODAY, TODAY_BARS, at, history, reflect, rows, series

PREV = (100.03, 97.97, 100.0)
P = StrategyParams()


def run(today=None, extra=(), side="LONG", params=P, change=2.0, nifty=0.1, down=False, bar=None, relvol=1.5):
    data = rows(extra, today, down)
    prev = PREV
    if side == "SHORT":
        data = reflect(data)
        prev = (200 - PREV[1], 200 - PREV[0], 200 - PREV[2])
        change, nifty = -change, -nifty
    s = series(data)
    if bar is not None:
        s = s.slice(0, int(np.searchsorted(s.ts, at(bar) - 300, side="right")))
    return analyze(s, TODAY, prev, change, nifty, side, params, relvol)


def changed(**bars):
    out = list(TODAY_BARS)
    for key, value in bars.items():
        out[int(key[1:])] = value
    return out


def test_complete_long_setup_matches_hand_calculation():
    u = run().setup
    assert u is not None
    assert u.level_kind == "swing_low" and u.level == pytest.approx(101.00)
    assert u.sweep_price == pytest.approx(100.85)
    assert (u.fvg_bottom, u.fvg_top) == (pytest.approx(101.18), pytest.approx(101.55))
    assert u.fib_low == pytest.approx(100.85) and u.fib_high == pytest.approx(102.10)
    assert u.zone_top == pytest.approx(102.10 - 0.5 * 1.25)      # 101.475
    assert u.zone_bottom == pytest.approx(102.10 - 0.786 * 1.25)  # 101.1175
    assert u.entry == pytest.approx(101.33)                       # midpoint of 101.18..101.475
    assert u.stop == pytest.approx(100.79)                        # 100.85 - 0.05%, rounded down
    risk = u.entry - u.stop
    assert u.t1 == pytest.approx(u.entry + risk) and u.t2 == pytest.approx(u.entry + 2 * risk)
    assert u.t3 == pytest.approx(u.entry + 3 * risk)
    assert u.confirm_ts == at(CONFIRM_BAR) and u.expiry_ts == at(CONFIRM_BAR + 12)
    assert 60 <= u.score <= 100 and u.score == sum(u.parts.values())


def test_short_is_the_exact_mirror():
    long, short = run().setup, run(side="SHORT").setup
    assert short is not None and short.side == "SHORT" and short.level_kind == "swing_low"
    assert "swing high" == short.level_label
    for name in ("level", "sweep_price", "entry", "fib_low", "fib_high", "mss_level"):
        assert getattr(short, name) == pytest.approx(200 - getattr(long, name), abs=0.011), name
    assert short.fvg_top == pytest.approx(200 - long.fvg_bottom) and short.fvg_bottom == pytest.approx(200 - long.fvg_top)
    assert short.stop > short.entry > short.t1 > short.t2 > short.t3
    assert short.score == long.score


@pytest.mark.parametrize("side", ["LONG", "SHORT"])
@pytest.mark.parametrize("today,extra,rule", [
    (changed(b12=(101.15, 101.18, 100.98, 101.10)), (), "SWEEP"),          # only 0.02% through
    (changed(b12=(101.15, 101.18, 100.50, 101.10)), (), "SWEEP"),          # 0.50% through: too deep
    (changed(b12=(101.15, 101.18, 100.85, 100.90), b13=(100.90, 100.97, 100.86, 100.92),
             b14=(100.92, 100.99, 100.88, 100.95)), (), "RECLAIM"),        # never closes back above
    (changed(b13=(101.10, 101.22, 101.08, 101.20), b14=(101.20, 101.30, 101.19, 101.26)), (), "DISPLACEMENT"),
    (changed(b13=(101.10, 101.58, 101.08, 101.55), b14=(101.55, 101.59, 101.50, 101.56)), (), "STRUCTURE"),
    (changed(b14=(101.90, 102.10, 101.15, 102.05)), (), "FVG"),            # candle 3 overlaps candle 1
    (changed(b14=(101.90, 102.10, 101.19, 102.05)), (), "FVG"),            # gap smaller than 0.10 ATR
    (changed(b14=(101.90, 105.00, 101.55, 104.90)), (), "FIB"),            # zone moves above the gap
])
def test_near_misses(side, today, extra, rule):
    result = run(today, extra, side)
    assert result.setup is None
    assert result.failed_rule == rule, result.reason
    assert result.reason
    failed = next(c for c in result.checks if c["rule"] == rule)
    assert failed["passed"] is False


@pytest.mark.parametrize("side", ["LONG", "SHORT"])
def test_trend_filter(side):
    assert run(down=True, side=side).failed_rule == "TREND"


@pytest.mark.parametrize("side", ["LONG", "SHORT"])
def test_relative_strength_filter(side):
    assert run(change=0.4, nifty=0.9, side=side).failed_rule == "STRENGTH"


def test_time_window():
    assert run(bar=5).failed_rule == "TIME"  # 09:40
    late = [(102.05, 102.08, 101.90, 102.00)] * 60
    assert run(extra=late).failed_rule == "TIME"  # after 14:30


@pytest.mark.parametrize("side", ["LONG", "SHORT"])
def test_entry_expires_after_twelve_candles(side):
    quiet = [(102.05, 102.08, 101.90, 102.00)]
    assert run(extra=quiet * 11, side=side).setup is not None
    expired = run(extra=quiet * 12, side=side)
    assert expired.setup is None and expired.failed_rule == "FRESH" and "expired" in expired.reason


@pytest.mark.parametrize("side", ["LONG", "SHORT"])
def test_setup_void_when_sweep_breaks_or_entry_trades(side):
    broke = run(extra=[(102.0, 102.05, 100.70, 101.0)], side=side)
    assert broke.failed_rule == "FRESH" and "broke" in broke.reason
    traded = run(extra=[(102.0, 102.05, 101.20, 101.6)], side=side)
    assert traded.failed_rule == "FRESH" and "already traded" in traded.reason


def test_stop_distance_and_score_bars():
    assert run(params=StrategyParams(stop_max_pct=0.4)).failed_rule == "STOP"
    assert run(params=StrategyParams(stop_min_pct=0.9)).failed_rule == "STOP"
    assert run(params=StrategyParams(show_score=100)).failed_rule == "SCORE"


def test_no_look_ahead_on_the_fixture():
    """Adding future candles never changes the answer computed for an earlier candle."""
    later = [(102.05, 102.08, 101.25, 101.60), (101.60, 104.0, 99.0, 99.5)]
    full = series(rows(later))
    for bar in range(4, CONFIRM_BAR + 1):
        cut = int(np.searchsorted(full.ts, at(bar) - 300, side="right"))
        a = analyze(full.slice(0, cut), TODAY, PREV, 2.0, 0.1, "LONG", P, 1.5)
        b = run(bar=bar)
        assert dataclasses.asdict(a) == dataclasses.asdict(b)


def test_no_look_ahead_through_the_data_provider():
    full = SyntheticStore(["AAA", "BBB"], days=8)
    cut = SyntheticStore(["AAA", "BBB"], days=8)
    day = full.sessions()[-2]
    from backend.clock import session_open_ts
    import datetime as dt

    start = session_open_ts(dt.date.fromisoformat(day))
    for bar in (7, 20, 41, 60):
        t = start + bar * 300
        for symbol, s in list(full.series.items()):
            keep = int(np.searchsorted(s.ts, t - 300, side="right"))
            cut.put(symbol, s.slice(0, keep))
        assert full.snapshot(["AAA", "BBB"], day, t) == cut.snapshot(["AAA", "BBB"], day, t)
        for symbol in ("AAA", "BBB"):
            for side in ("LONG", "SHORT"):
                x = analyze(full.candles(symbol, t), day, full.prev_day(symbol, day), 1.0, 0.0, side, P)
                y = analyze(cut.candles(symbol, t), day, cut.prev_day(symbol, day), 1.0, 0.0, side, P)
                assert dataclasses.asdict(x) == dataclasses.asdict(y)


def test_swing_is_known_only_after_right_hand_candles():
    lows = np.array([5.0, 4.0, 3.0, 4.0, 5.0])
    assert swing_points(lows, 2, 2, True) == [2]
    assert swing_points(lows[:4], 2, 2, True) == []


def test_fifteen_minute_candles_only_when_closed():
    s = series(history(TODAY, 100, 101)[:5])  # 09:15..09:35 closed
    ends, closes = closes_15m(s)
    assert len(ends) == 1 and closes[0] == pytest.approx(s.c[2])


def q(symbol, change, price=500.0, vwap=None, turnover=1e9, **kw):
    vwap = vwap if vwap is not None else price * (0.99 if change > 0 else 1.01)
    return Quote(symbol, price, price / (1 + change / 100), change, price, price, price, 0.0, vwap, 1e6, turnover, 1.0, 5, **kw)


def test_scanner_filters_and_ranks():
    quotes = [q(f"U{i}", 6 - i * 0.5) for i in range(7)] + [q(f"D{i}", -6 + i * 0.5) for i in range(7)]
    quotes += [q("PENNY", 9, price=20), q("THIN", 9, turnover=1e6), q("LOCKED", 9, locked=True), q("GONE", 9, missing=True),
               q("UNDERVWAP", 9, vwap=600)]
    out = scanner.rank(quotes, ScannerParams())
    assert [x.symbol for x in out["gainers"]] == ["U0", "U1", "U2", "U3", "U4"]
    assert [x.symbol for x in out["losers"]] == ["D0", "D1", "D2", "D3", "D4"]
    assert set(out["removed"]) == {"PENNY", "THIN", "LOCKED", "GONE"}


def test_scanner_hysteresis_keeps_names_inside_top_eight():
    order = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"]
    quotes = [q(s, 10 - i) for i, s in enumerate(order)]
    kept = scanner.rank(quotes, ScannerParams(), {"gainers": ["F", "H", "J"]})["gainers"]
    names = [x.symbol for x in kept]
    assert "F" in names and "H" in names and "J" not in names and len(names) == 5


def test_scanner_shows_fewer_when_few_qualify():
    assert [x.symbol for x in scanner.rank([q("A", 1)], ScannerParams())["gainers"]] == ["A"]
    assert scanner.rank([], ScannerParams())["losers"] == []


def test_flow_share_is_capped_and_normalised():
    quotes = [q("BIG", 9, turnover=1e12)] + [q(f"S{i}", 1) for i in range(30)]
    shares = scanner.flow_shares(quotes)
    assert sum(shares.values()) == pytest.approx(1.0)
    assert shares["BIG"] < 0.9


def test_default_parameters_match_the_specification():
    p = AppParams()
    assert (p.strategy.body_mult, p.strategy.fib_low, p.strategy.fib_high, p.strategy.entry_expiry) == (1.3, 0.5, 0.786, 12)
    assert (p.risk.capital, p.risk.risk_pct, p.risk.max_open, p.risk.max_trades_day) == (100000, 0.5, 3, 5)
