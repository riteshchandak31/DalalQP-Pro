"""Seeded random market, used only when there is no internet and no cache.

Everything from this provider is labelled SYNTHETIC and excluded from performance statistics.
"""
from __future__ import annotations

import datetime as dt
import zlib

import numpy as np

from ..clock import BAR, BARS_PER_DAY, is_trading_day, now_ist, session_open_ts
from .base import INDEX, BarStore, Series


class SyntheticStore(BarStore):
    badge = "SYNTHETIC"
    name = "Synthetic (not real prices)"
    synthetic = True

    def __init__(self, symbols: list[str], seed: int = 92, days: int = 14):
        super().__init__()
        self.seed = seed
        day = now_ist().date() - dt.timedelta(days=31)
        self.dates: list[dt.date] = []
        while len(self.dates) < days:
            if is_trading_day(day):
                self.dates.append(day)
            day -= dt.timedelta(days=1)
        self.dates.reverse()
        for s in [INDEX, *symbols]:
            self.put(s, self._generate(s))

    def _generate(self, symbol: str) -> Series:
        rng = np.random.default_rng([self.seed, zlib.crc32(symbol.encode())])
        price = float(rng.uniform(120, 4000))
        vol = float(rng.uniform(0.0012, 0.0032))
        rows = []
        for day in self.dates:
            start = session_open_ts(day)
            price *= 1 + rng.normal(0, 0.008)
            drift = rng.normal(0, vol * 0.18)
            base_volume = rng.uniform(2e4, 4e5)
            for i in range(BARS_PER_DAY):
                o = price
                c = o * (1 + drift + rng.standard_t(4) * vol)
                h = max(o, c) * (1 + abs(rng.normal(0, vol * 0.6)))
                l = min(o, c) * (1 - abs(rng.normal(0, vol * 0.6)))
                shape = 1 + 2 * ((i - 37) / 37) ** 2
                v = base_volume * shape * rng.lognormal(0, 0.5)
                rows.append((start + i * BAR, round(o, 2), round(h, 2), round(l, 2), round(c, 2), round(v)))
                price = c
        return Series.from_rows(rows)

    def sessions(self) -> list[str]:
        return [d.isoformat() for d in self.dates[2:]]
