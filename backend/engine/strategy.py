"""The 1992 Sweep: one pure implementation of the rules for every mode.

The rules are written for longs. A short is analysed by mirroring prices (multiply by -1, swap high
and low), running the same code, and mirroring the result back, so the two sides cannot drift apart.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np

from ..clock import BAR, minute_of_day, minutes, session_open_ts
from ..data.base import Series
from ..money import round_tick, tick_for
from ..params import StrategyParams
from .indicators import atr, closes_15m, day_numbers, ema, swing_points

import datetime as dt

RULES = [
    ("TIME", "Inside entry hours"),
    ("TREND", "15-minute trend agrees"),
    ("STRENGTH", "Moves at least as much as Nifty 50"),
    ("SWEEP", "Liquidity swept"),
    ("RECLAIM", "Level reclaimed"),
    ("DISPLACEMENT", "Displacement candle"),
    ("STRUCTURE", "Market structure shift"),
    ("FVG", "Fair value gap"),
    ("FIB", "Gap overlaps 0.50-0.786 retracement"),
    ("FRESH", "Entry still waiting"),
    ("STOP", "Stop distance acceptable"),
    ("SCORE", "Setup score high enough"),
]
RULE_INDEX = {code: i for i, (code, _) in enumerate(RULES)}


@dataclass
class Setup:
    side: str
    level_kind: str
    level_label: str
    level: float
    sweep_ts: int
    sweep_price: float
    reclaim_ts: int
    disp_ts: int
    mss_level: float
    mss_ts: int
    fvg_top: float
    fvg_bottom: float
    fvg_ts: int
    fib_low: float
    fib_high: float
    zone_top: float
    zone_bottom: float
    entry: float
    stop: float
    t1: float
    t2: float
    t3: float
    confirm_ts: int
    expiry_ts: int
    score: int
    parts: dict = field(default_factory=dict)
    orb: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class Analysis:
    side: str
    setup: Setup | None
    failed_rule: str | None
    reason: str
    checks: list[dict]
    levels: list[dict]
    opening_range: dict | None


def mirror(s: Series) -> Series:
    return Series(s.ts, -s.o, -s.l, -s.h, -s.c, s.v)


def _pct(a: float, b: float) -> float:
    return abs(a - b) / abs(b) * 100 if b else 0.0


def analyze(candles: Series, day: str, prev: tuple[float, float, float] | None, stock_change: float,
            nifty_change: float | None, side: str, p: StrategyParams, relvol: float = 1.0,
            tick: float | None = None) -> Analysis:
    """Evaluate one side using candles closed up to now. Nothing after the last candle is read."""
    short = side == "SHORT"
    s = mirror(candles) if short else candles
    sign = -1.0 if short else 1.0
    if short and prev:
        prev = (-prev[1], -prev[0], -prev[2])
    change = stock_change * sign
    index_change = None if nifty_change is None else nifty_change * sign
    res = _long(s, day, prev, change, index_change, p, relvol, tick, short)
    if short:
        if res.setup:
            u = res.setup
            for name in ("level", "sweep_price", "mss_level", "fib_low", "fib_high", "entry", "stop", "t1", "t2", "t3"):
                setattr(u, name, -getattr(u, name))
            u.fvg_top, u.fvg_bottom = -u.fvg_bottom, -u.fvg_top
            u.zone_top, u.zone_bottom = -u.zone_bottom, -u.zone_top
            u.side = "SHORT"
        for lv in res.levels:
            lv["price"] = -lv["price"]
        if res.opening_range:
            o = res.opening_range
            o["high"], o["low"] = -o["low"], -o["high"]
    res.side = side
    return res


def _labels(short: bool) -> dict:
    hi, lo = ("low", "high") if short else ("high", "low")
    word = lambda w: w
    return {
        "or_low": f"opening range {word(lo)}", "or_high": f"opening range {hi}",
        "pd_low": f"previous day {lo}", "pd_high": f"previous day {hi}",
        "swing_low": f"swing {lo}", "swing_high": f"swing {hi}",
        "eq_low": f"equal {lo}s", "eq_high": f"equal {hi}s",
    }


def _long(s: Series, day: str, prev, change: float, index_change, p: StrategyParams, relvol: float,
          tick: float | None, short: bool) -> Analysis:
    names = _labels(short)
    words = {"above": "below" if short else "above", "rising": "falling" if short else "rising",
             "bull": "bearish" if short else "bullish", "below": "above" if short else "below"}
    n = len(s)
    checks = {code: {"rule": code, "label": label, "passed": None, "detail": ""} for code, label in RULES}

    def result(setup, failed, reason, levels=(), orng=None):
        if failed:
            checks[failed]["passed"] = False
            checks[failed]["detail"] = reason
        return Analysis("LONG", setup, failed, reason, list(checks.values()), list(levels), orng)

    def ok(code, detail):
        checks[code]["passed"] = True
        checks[code]["detail"] = detail

    day_no = (session_open_ts(dt.date.fromisoformat(day)) + 19800) // 86400
    today = np.nonzero(day_numbers(s.ts) == day_no)[0]
    if not len(today):
        return result(None, "TIME", "No candles for this session yet")
    t0 = int(today[0])
    now = int(s.ts[-1]) + BAR
    or_end = session_open_ts(dt.date.fromisoformat(day)) + p.or_minutes * 60
    opening = [i for i in range(t0, n) if s.ts[i] < or_end]
    if now < or_end or not opening:
        return result(None, "TIME", "The opening range is still forming")
    or_hi, or_lo = float(s.h[opening].max()), float(s.l[opening].min())
    orng = {"high": or_hi, "low": or_lo, "from_ts": int(s.ts[t0]), "to_ts": int(or_end)}

    h, l, c, o = s.h, s.l, s.c, s.o
    lows = swing_points(l, p.swing_left, p.swing_right, True)
    highs = swing_points(h, p.swing_left, p.swing_right, False)
    prev_start = t0
    if t0:
        pd_no = day_numbers(s.ts[t0 - 1:t0])[0]
        prev_start = int(np.argmax(day_numbers(s.ts) == pd_no))

    # ---- levels: (kind, price, index from which it is known) ----
    def build(side_points, values, or_kind, or_price, pd_kind, pd_price, sw_kind, eq_kind, pick):
        out = []
        out.append((or_kind, or_price, opening[-1] + 1))
        if pd_price is not None:
            out.append((pd_kind, pd_price, t0))
        recent = [i for i in side_points if i >= prev_start]
        for j, i in enumerate(recent):
            price = float(values[i])
            out.append((sw_kind, price, i + p.swing_right + 1))
            for k in recent[:j]:
                if _pct(price, float(values[k])) <= p.equal_pct:
                    out.append((eq_kind, pick(price, float(values[k])), i + p.swing_right + 1))
                    break
        return out

    sell = build(lows, l, "or_low", or_lo, "pd_low", None if prev is None else float(prev[1]), "swing_low", "eq_low", min)
    buy = build(highs, h, "or_high", or_hi, "pd_high", None if prev is None else float(prev[0]), "swing_high", "eq_high", max)
    levels = [{"kind": k, "label": names[k], "price": price,
               "from_ts": int(s.ts[min(max(known - 1, t0), n - 1)])}
              for k, price, known in sell + buy if known <= n and not (k.startswith("swing") and known - 1 < t0)]

    # ---- time window (now) ----
    nm = minute_of_day(now)
    if not minutes(p.no_entry_before) <= nm <= minutes(p.no_entry_after):
        return result(None, "TIME", f"New entries are allowed only {p.no_entry_before} to {p.no_entry_after}", levels, orng)
    ok("TIME", f"{p.no_entry_before} to {p.no_entry_after}")

    ends15, c15 = closes_15m(s)
    e15 = ema(c15, p.ema_len)

    def trend_at(t: int) -> tuple[bool, str]:
        k = int(np.searchsorted(ends15, t, side="right")) - 1
        if k < p.ema_len:
            return False, "Not enough 15-minute history for the EMA"
        good = c15[k] > e15[k] and e15[k] > e15[k - 1]
        text = f"15-minute close is {'' if good else 'not '}{words['above']} a {words['rising']} EMA {p.ema_len}"
        return bool(good), text

    trend_now, trend_text = trend_at(now)
    strength = index_change is None or change >= index_change
    move = f"{-change if short else change:+.2f}% against Nifty {0 if index_change is None else (-index_change if short else index_change):+.2f}%"

    # ---- walk every first touch of every sell-side level today ----
    a = atr(s, p.atr_len)
    body = np.abs(c - o)
    best_fail: tuple[int, str] = (RULE_INDEX["SWEEP"], "No sweep of a marked level yet")
    candidates: list[dict] = []

    def fail(code: str, reason: str):
        nonlocal best_fail
        if RULE_INDEX[code] > best_fail[0]:
            best_fail = (RULE_INDEX[code], reason)

    first_sweep_bar = opening[-1] + 1
    for kind, level, known in sell:
        start = max(known, first_sweep_bar)
        if start >= n:
            continue
        # liquidity must still be resting: nothing traded below the level since it formed
        since = max(known - p.swing_right - 1, t0 if kind.startswith(("or", "pd")) else 0)
        if kind in ("or_low",):
            since = start
        if since < start and float(l[since:start].min()) < level:
            continue
        below = np.nonzero(l[start:] < level)[0]
        if not len(below):
            continue
        i = start + int(below[0])
        depth = _pct(float(l[i]), level)
        label = names[kind]
        if not p.sweep_min_pct <= depth <= p.sweep_max_pct:
            fail("SWEEP", f"Price moved {depth:.2f}% through the {label}; a sweep must be {p.sweep_min_pct}% to {p.sweep_max_pct}%")
            continue
        r = next((j for j in range(i, min(n, i + p.reclaim_candles + 1)) if c[j] > level), None)
        if r is None:
            fail("RECLAIM", f"Swept the {label} but did not close back {words['above']} it within {p.reclaim_candles} more candles")
            continue
        sweep_low = float(l[i:r + 1].min())
        if _pct(sweep_low, level) > p.sweep_max_pct:
            fail("SWEEP", f"Price went too far through the {label} to count as a sweep")
            continue
        found = _confirm(s, a, body, highs, i, r, sweep_low, p, fail, words, label)
        if found:
            found.update(kind=kind, level=level, label=label, i=i, r=r, sweep_low=sweep_low)
            candidates.append(found)

    ready: list[Setup] = []
    for cand in candidates:
        q = cand["q"]
        trend_ok, text = trend_at(int(s.ts[q]) + BAR)
        if not trend_ok:
            continue
        entry = (cand["ov_top"] + cand["ov_bot"]) / 2
        tk = tick or tick_for(abs(entry))
        entry = round_tick(entry, tk)
        later_low = float(l[q + 1:].min()) if q + 1 < n else None
        if (n - 1) - q >= p.entry_expiry:
            fail("FRESH", f"The setup expired: {p.entry_expiry} candles passed without an entry")
            continue
        if later_low is not None and later_low < cand["sweep_low"]:
            fail("FRESH", "The sweep extreme broke before entry, so the setup is void")
            continue
        if later_low is not None and later_low < entry:
            fail("FRESH", "Price already traded through the entry level")
            continue
        buffer = max(abs(cand["sweep_low"]) * p.stop_buffer_pct / 100, p.stop_buffer_atr * float(a[q]))
        stop = round_tick(cand["sweep_low"] - buffer, tk, "down")
        dist = _pct(stop, entry)
        if stop >= entry or not p.stop_min_pct <= dist <= p.stop_max_pct:
            fail("STOP", f"Stop distance {dist:.2f}% is outside {p.stop_min_pct}% to {p.stop_max_pct}%")
            continue
        risk = entry - stop
        t1 = round_tick(entry + p.t1_r * risk, tk)
        t2 = round_tick(entry + p.t2_r * risk, tk)
        beyond = [price for kind, price, known in buy if known <= q + 1 and price > entry + p.t2_r * risk]
        t3 = round_tick(min(beyond), tk) if beyond else round_tick(entry + p.t3_r * risk, tk)

        # ---- score ----
        vol_avg = lambda k: float(s.v[max(0, k - p.body_avg_len):k].mean()) if k else 0.0
        orb = any(c[k] > or_hi and s.v[k] >= 1.5 * vol_avg(k) for k in range(first_sweep_bar, q + 1))
        margin = 0.0 if index_change is None else max(0.0, change - index_change)
        sweep_base = {"pd_low": 16, "or_low": 15, "eq_low": 15, "swing_low": 12}[cand["kind"]]
        gap = cand["fvg_top"] - cand["fvg_bot"]
        parts = {
            "trend": round(12 + 8 * min(1.0, margin / 1.5)),
            "sweep": min(20, sweep_base + (4 if cand["r"] == cand["i"] else 0)),
            "displacement": round(10 + 10 * min(1.0, max(0.0, (cand["ratio"] - p.body_mult) / 1.2))),
            "overlap": round(10 + 10 * min(1.0, (cand["ov_top"] - cand["ov_bot"]) / gap if gap else 0)),
            "relvol": round(10 * min(1.0, relvol / 2.0)),
            "orb": 10 if orb else 0,
        }
        score = int(sum(parts.values()))
        if score < p.show_score:
            fail("SCORE", f"Setup score {score} is below {p.show_score}")
            continue
        c2 = cand["c2"]
        ready.append(Setup(
            side="LONG", level_kind=cand["kind"], level_label=cand["label"], level=cand["level"],
            sweep_ts=int(s.ts[cand["i"]]), sweep_price=cand["sweep_low"], reclaim_ts=int(s.ts[cand["r"]]),
            disp_ts=int(s.ts[cand["d"]]), mss_level=cand["mss"], mss_ts=int(s.ts[cand["k"]]),
            fvg_top=cand["fvg_top"], fvg_bottom=cand["fvg_bot"], fvg_ts=int(s.ts[c2 - 1]),
            fib_low=cand["sweep_low"], fib_high=cand["fib_high"], zone_top=cand["zone_top"], zone_bottom=cand["zone_bot"],
            entry=entry, stop=stop, t1=t1, t2=t2, t3=t3, confirm_ts=int(s.ts[q]) + BAR,
            expiry_ts=int(s.ts[q]) + BAR + p.entry_expiry * BAR, score=score, parts=parts, orb=orb))

    if not strength:
        # relative strength is a filter on today's move
        if trend_now:
            ok("TREND", trend_text)
            return result(None, "STRENGTH", f"Weaker than the index: {move}", levels, orng)
        return result(None, "TREND", trend_text, levels, orng)

    if ready:
        best = max(ready, key=lambda u: (u.score, u.confirm_ts))
        for code, _ in RULES:
            checks[code]["passed"] = True
        checks["TREND"]["detail"] = trend_at(best.confirm_ts)[1]
        checks["STRENGTH"]["detail"] = move
        checks["SWEEP"]["detail"] = f"Swept the {best.level_label} by {_pct(best.sweep_price, best.level):.2f}%"
        checks["RECLAIM"]["detail"] = f"Closed back {words['above']} {abs(best.level):.2f}"
        checks["DISPLACEMENT"]["detail"] = f"Strong {words['bull']} candle"
        checks["STRUCTURE"]["detail"] = f"Closed {words['above']} the last swing at {abs(best.mss_level):.2f}"
        checks["FVG"]["detail"] = f"Unfilled gap {abs(best.fvg_bottom):.2f} to {abs(best.fvg_top):.2f}"
        checks["FIB"]["detail"] = f"Entry {abs(best.entry):.2f} sits in the overlap"
        checks["FRESH"]["detail"] = "Not traded yet"
        checks["STOP"]["detail"] = f"{_pct(best.stop, best.entry):.2f}% away"
        checks["SCORE"]["detail"] = f"{best.score} of 100"
        return result(best, None, "Complete setup", levels, orng)

    if not trend_now:
        return result(None, "TREND", trend_text, levels, orng)
    ok("TREND", trend_text)
    ok("STRENGTH", move)
    index, reason = best_fail
    failed = RULES[index][0]
    for code, _ in RULES[RULE_INDEX["SWEEP"]:index]:
        checks[code]["passed"] = True
    return result(None, failed, reason, levels, orng)


def _confirm(s: Series, a, body, highs, i: int, r: int, sweep_low: float, p: StrategyParams, fail, words, label):
    """Earliest candle after a reclaimed sweep at which displacement, MSS, FVG and Fib all exist."""
    n = len(s)
    h, l, c, o = s.h, s.l, s.c, s.o
    last = min(n - 1, i + p.displacement_window)
    best = None
    saw_disp = saw_mss = saw_fvg = False
    for d in range(max(r, i + 1), last + 1):
        base = body[max(0, d - p.body_avg_len):d]
        avg = float(base.mean()) if len(base) else 0.0
        if not (c[d] > o[d] and avg > 0 and body[d] >= p.body_mult * avg):
            continue
        saw_disp = True
        known = [j for j in highs if j + p.swing_right < d]
        if not known:
            continue
        swing = float(h[known[-1]])
        k = next((j for j in range(d, last + 1) if c[j] > swing), None)
        if k is None:
            continue
        saw_mss = True
        for c2 in range(max(i + 1, d - 1), min(k + 1, n - 1)):
            c1, c3 = c2 - 1, c2 + 1
            gap_bot, gap_top = float(h[c1]), float(l[c3])
            if gap_top <= gap_bot or gap_top - gap_bot < p.fvg_min_atr * float(a[c2]):
                continue
            q = max(k, c3)
            if float(l[r + 1:q + 1].min(initial=np.inf)) < sweep_low:
                continue
            if q > c3 and float(l[c3 + 1:q + 1].min()) <= gap_bot:
                continue  # the gap was filled before the setup completed
            saw_fvg = True
            fib_high = float(h[i:q + 1].max())
            span = fib_high - sweep_low
            zone_top, zone_bot = fib_high - p.fib_low * span, fib_high - p.fib_high * span
            ov_top, ov_bot = min(gap_top, zone_top), max(gap_bot, zone_bot)
            if ov_top <= ov_bot:
                continue
            if q > c3 and float(l[c3 + 1:q + 1].min()) <= (ov_top + ov_bot) / 2:
                continue
            if best is None or q < best["q"]:
                best = {"q": q, "d": d, "k": k, "c2": c2, "mss": swing, "ratio": float(body[d]) / avg,
                        "fvg_top": gap_top, "fvg_bot": gap_bot, "fib_high": fib_high, "zone_top": zone_top,
                        "zone_bot": zone_bot, "ov_top": ov_top, "ov_bot": ov_bot}
    if best is None:
        if not saw_disp:
            fail("DISPLACEMENT", f"After sweeping the {label} there was no strong {words['bull']} candle within {p.displacement_window} candles")
        elif not saw_mss:
            fail("STRUCTURE", f"Price did not close {words['above']} the latest swing after sweeping the {label}")
        elif not saw_fvg:
            fail("FVG", "The move left no unfilled fair value gap")
        else:
            fail("FIB", "The gap does not overlap the 0.50 to 0.786 retracement zone")
    return best
