"""The MarketDataProvider interface and the in-memory candle store most providers share."""
from __future__ import annotations

import datetime as dt
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

import numpy as np

from ..clock import BAR, BARS_PER_DAY, from_ts, session_open_ts

INDEX = "^NSEI"


@dataclass
class Series:
    """5-minute candles. ts is the candle START time in epoch seconds."""

    ts: np.ndarray
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray
    c: np.ndarray
    v: np.ndarray

    def __len__(self) -> int:
        return len(self.ts)

    def slice(self, a: int, b: int) -> "Series":
        return Series(self.ts[a:b], self.o[a:b], self.h[a:b], self.l[a:b], self.c[a:b], self.v[a:b])

    @staticmethod
    def empty() -> "Series":
        z = np.array([], dtype=float)
        return Series(np.array([], dtype=np.int64), z, z, z, z, z)

    @staticmethod
    def from_rows(rows: list[tuple]) -> "Series":
        if not rows:
            return Series.empty()
        a = np.array(rows, dtype=float)
        return Series(a[:, 0].astype(np.int64), a[:, 1], a[:, 2], a[:, 3], a[:, 4], a[:, 5])

    def merge(self, newer: "Series") -> "Series":
        """Combine two series; candles in `newer` replace older ones with the same start time."""
        if not len(newer):
            return self
        if not len(self):
            return newer
        keep = ~np.isin(self.ts, newer.ts)
        ts = np.concatenate([self.ts[keep], newer.ts])
        order = np.argsort(ts, kind="stable")
        cat = lambda a, b: np.concatenate([a[keep], b])[order]
        return Series(ts[order], cat(self.o, newer.o), cat(self.h, newer.h), cat(self.l, newer.l),
                      cat(self.c, newer.c), cat(self.v, newer.v))


@dataclass
class Quote:
    symbol: str
    price: float
    prev_close: float
    change: float  # percent from previous close
    open: float
    high: float
    low: float
    gap: float
    vwap: float
    volume: float
    turnover: float
    relvol: float
    relvol_sessions: int
    locked: bool = False
    missing: bool = False
    spark: list[float] = field(default_factory=list)


class MarketDataProvider(ABC):
    badge = "REPLAY"
    name = "provider"
    synthetic = False
    fixture = False

    @abstractmethod
    def sessions(self) -> list[str]:
        """Dates (ISO) that can be traded or replayed."""

    @abstractmethod
    def snapshot(self, symbols: list[str], day: str, t: int) -> list[Quote]:
        """Scanner input using only candles closed at or before time t."""

    @abstractmethod
    def candles(self, symbol: str, t: int, lookback: int = 400) -> Series:
        """Closed candles up to time t, oldest first."""

    @abstractmethod
    def prev_day(self, symbol: str, day: str) -> tuple[float, float, float] | None:
        """(high, low, close) of the previous session."""

    def index_change(self, day: str, t: int) -> float | None:
        q = self.snapshot([INDEX], day, t)
        return q[0].change if q else None

    def last_price(self, symbol: str, t: int) -> float | None:
        s = self.candles(symbol, t, 1)
        return float(s.c[-1]) if len(s) else None

    def candle_at(self, symbol: str, t: int) -> tuple[float, float, float, float] | None:
        """The candle that closed exactly at t, if the symbol traded then."""
        s = self.candles(symbol, t, 1)
        if len(s) and int(s.ts[-1]) == t - BAR:
            return float(s.o[-1]), float(s.h[-1]), float(s.l[-1]), float(s.c[-1])
        return None

    def data_age(self, t: int) -> float:
        """Seconds since the newest price; only meaningful for live data."""
        return 0.0

    def tick_size(self, symbol: str) -> float | None:
        return None


class BarStore(MarketDataProvider):
    """Holds candles in memory and answers snapshot questions from pre-computed day panels."""

    def __init__(self) -> None:
        self.series: dict[str, Series] = {}
        self.daily: dict[str, dict[str, tuple[float, float, float]]] = {}
        self._panels: dict[tuple[str, str], dict | None] = {}
        self.relvol_sessions_max = 20
        self.version = 0

    def put(self, symbol: str, series: Series, daily: dict | None = None) -> None:
        self.series[symbol] = series
        if daily:
            self.daily.setdefault(symbol, {}).update(daily)
        self._panels = {k: v for k, v in self._panels.items() if k[0] != symbol}
        self.version += 1

    def sessions(self) -> list[str]:
        s = self.series.get(INDEX)
        if s is None:
            return []
        days: dict[str, int] = {}
        for ts in s.ts:
            d = from_ts(int(ts)).date().isoformat()
            days[d] = days.get(d, 0) + 1
        return sorted(d for d, n in days.items() if n >= BARS_PER_DAY - 1)

    def candles(self, symbol: str, t: int, lookback: int = 400) -> Series:
        s = self.series.get(symbol)
        if s is None:
            return Series.empty()
        end = int(np.searchsorted(s.ts, t - BAR, side="right"))
        return s.slice(max(0, end - lookback), end)

    def prev_day(self, symbol: str, day: str):
        p = self._panel(symbol, day)
        return None if p is None else p["prev"]

    def _panel(self, symbol: str, day: str) -> dict | None:
        key = (symbol, day)
        if key not in self._panels:
            self._panels[key] = self._build_panel(symbol, day)
        return self._panels[key]

    def _build_panel(self, symbol: str, day: str) -> dict | None:
        s = self.series.get(symbol)
        if s is None or not len(s):
            return None
        d = dt.date.fromisoformat(day)
        start = session_open_ts(d)
        a = int(np.searchsorted(s.ts, start))
        b = int(np.searchsorted(s.ts, start + BARS_PER_DAY * BAR))
        if a == b or a == 0:
            return None
        # previous session
        pday = from_ts(int(s.ts[a - 1])).date().isoformat()
        pa = int(np.searchsorted(s.ts, session_open_ts(dt.date.fromisoformat(pday))))
        derived = (float(s.h[pa:a].max()), float(s.l[pa:a].min()), float(s.c[a - 1]))
        prev = self.daily.get(symbol, {}).get(pday) or derived

        n = BARS_PER_DAY
        slot = ((s.ts[a:b] - start) // BAR).astype(int)
        ok = (slot >= 0) & (slot < n)
        slot = slot[ok]
        arr = {k: np.full(n, np.nan) for k in ("o", "h", "l", "c", "v")}
        for k in arr:
            arr[k][slot] = getattr(s, k)[a:b][ok]
        have = ~np.isnan(arr["c"])
        vol = np.where(have, np.nan_to_num(arr["v"]), 0.0)
        typical = np.where(have, (np.nan_to_num(arr["h"]) + np.nan_to_num(arr["l"]) + np.nan_to_num(arr["c"])) / 3, 0.0)
        cum_v = np.cumsum(vol)
        cum_pv = np.cumsum(typical * vol)

        # relative volume baseline: cumulative volume at the same time over earlier sessions
        history: list[np.ndarray] = []
        i = a
        while i > 0 and len(history) < self.relvol_sessions_max:
            hd = from_ts(int(s.ts[i - 1])).date()
            hstart = session_open_ts(hd)
            j = int(np.searchsorted(s.ts, hstart))
            hslot = ((s.ts[j:i] - hstart) // BAR).astype(int)
            hok = (hslot >= 0) & (hslot < n)
            hv = np.zeros(n)
            hv[hslot[hok]] = np.nan_to_num(s.v[j:i][hok])
            history.append(np.cumsum(hv))
            i = j
        base = np.mean(history, axis=0) if history else np.zeros(n)

        idx = np.where(have, np.arange(n), -1)
        last = np.maximum.accumulate(idx)  # index of the latest real candle at each slot
        return {"start": start, "prev": prev, "arr": arr, "have": have, "last": last,
                "count": np.cumsum(have), "cum_v": cum_v, "cum_pv": cum_pv, "base": base, "history": len(history),
                "hi": np.fmax.accumulate(arr["h"]), "lo": np.fmin.accumulate(arr["l"])}

    def snapshot(self, symbols: list[str], day: str, t: int) -> list[Quote]:
        out: list[Quote] = []
        for symbol in symbols:
            p = self._panel(symbol, day)
            if p is None:
                continue
            k = min(BARS_PER_DAY, (t - p["start"]) // BAR) - 1
            if k < 0 or p["last"][k] < 0:
                continue
            j = int(p["last"][k])
            arr = p["arr"]
            price = float(arr["c"][j])
            prev_close = float(p["prev"][2])
            first = int(np.argmax(p["have"]))
            day_open = float(arr["o"][first])
            volume = float(p["cum_v"][k])
            vwap = float(p["cum_pv"][k] / volume) if volume else price
            base = float(p["base"][k])
            change = (price / prev_close - 1) * 100 if prev_close else 0.0
            recent = [i for i in range(max(0, j - 2), j + 1) if p["have"][i]]
            locked = (len(recent) == 3 and abs(change) >= 1.9
                      and all(arr["h"][i] == arr["l"][i] == price for i in recent))
            gap = (day_open / prev_close - 1) * 100 if prev_close else 0.0
            step = max(1, (k + 1) // 24)
            spark = [round(float(arr["c"][int(p["last"][i])]), 2) for i in range(0, k + 1, step) if p["last"][i] >= 0]
            out.append(Quote(
                symbol=symbol, price=price, prev_close=prev_close, change=change, open=day_open,
                high=float(p["hi"][k]), low=float(p["lo"][k]), gap=gap, vwap=vwap, volume=volume,
                turnover=float(p["cum_pv"][k]), relvol=volume / base if base else 0.0,
                relvol_sessions=p["history"], locked=locked,
                # missing data: under 80% of candles, or a split-sized jump from yesterday
                missing=bool(p["count"][k] < 0.8 * (k + 1) or abs(gap) > 35),
                spark=spark + [round(price, 2)],
            ))
        return out
