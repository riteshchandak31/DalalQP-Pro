"""EMA, ATR, 15-minute resampling, VWAP and confirmed swing points. All use closed candles only."""
from __future__ import annotations

import numpy as np

from ..clock import BAR, IST
from ..data.base import Series


def ema(values: np.ndarray, length: int) -> np.ndarray:
    out = np.empty(len(values))
    if not len(values):
        return out
    k = 2.0 / (length + 1)
    acc = float(values[0])
    for i, v in enumerate(values.tolist()):
        acc += k * (v - acc)
        out[i] = acc
    return out


def atr(s: Series, length: int) -> np.ndarray:
    """Wilder's ATR."""
    n = len(s)
    out = np.zeros(n)
    if not n:
        return out
    prev = np.concatenate([[s.c[0]], s.c[:-1]])
    tr = np.maximum(s.h - s.l, np.maximum(np.abs(s.h - prev), np.abs(s.l - prev))).tolist()
    acc = tr[0]
    for i in range(n):
        acc += (tr[i] - acc) / min(i + 1, length)
        out[i] = acc
    return out


def day_numbers(ts: np.ndarray) -> np.ndarray:
    """IST calendar day number for each timestamp."""
    return (ts + 19800) // 86400


def closes_15m(s: Series) -> tuple[np.ndarray, np.ndarray]:
    """(bucket end times, closes) of fully closed 15-minute candles aligned to 09:15 IST."""
    if not len(s):
        return np.array([], dtype=np.int64), np.array([])
    open_ts = day_numbers(s.ts) * 86400 - 19800 + 9 * 3600 + 15 * 60
    ends = open_ts + ((s.ts - open_ts) // 900 + 1) * 900
    last_of_bucket = np.append(ends[1:] != ends[:-1], True)
    now = int(s.ts[-1]) + BAR
    keep = last_of_bucket & (ends <= now)
    return ends[keep], s.c[keep]


def vwap(s: Series) -> np.ndarray:
    """Session VWAP, restarting each day."""
    out = np.zeros(len(s))
    days = day_numbers(s.ts)
    pv = vol = 0.0
    day = None
    for i in range(len(s)):
        if days[i] != day:
            day, pv, vol = days[i], 0.0, 0.0
        typical = (s.h[i] + s.l[i] + s.c[i]) / 3
        pv += typical * s.v[i]
        vol += s.v[i]
        out[i] = pv / vol if vol else typical
    return out


def swing_points(values: np.ndarray, left: int, right: int, lows: bool) -> list[int]:
    """Indexes of swing lows (or highs). A swing at i is known only after candle i+right has closed."""
    sign = 1.0 if lows else -1.0
    v = (values * sign).tolist()
    out = []
    for i in range(left, len(v) - right):
        x = v[i]
        if all(x < v[j] for j in range(i - left, i)) and all(x <= v[j] for j in range(i + 1, i + right + 1)):
            out.append(i)
    return out


__all__ = ["ema", "atr", "closes_15m", "vwap", "swing_points", "day_numbers", "IST"]
