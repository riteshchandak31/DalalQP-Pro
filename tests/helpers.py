"""TEST FIXTURE candles: a hand-built long setup whose numbers can be checked on paper.

Sweep of the swing low 101.00 down to 100.85, displacement to 101.90, gap 101.18-101.55,
Fibonacci high 102.10, so the 0.50-0.786 zone is 101.1175-101.475 and the entry is 101.33.
"""
from __future__ import annotations

import datetime as dt

from backend.agents.desk import Desk
from backend.agents.review import Reviewer
from backend.clock import BAR, session_open_ts
from backend.data.base import INDEX, BarStore, Series
from backend.db import Database
from backend.events import NullHub
from backend.params import AppParams

DAYS = ["2026-11-16", "2026-11-17", "2026-11-18"]
TODAY = DAYS[-1]
SYM = "FIXTURE"

# open, high, low, close
TODAY_BARS = [
    (100.50, 100.90, 100.40, 100.80), (100.80, 101.10, 100.70, 101.00), (101.00, 101.30, 100.90, 101.20),
    (101.20, 101.40, 101.10, 101.30), (101.30, 101.50, 101.20, 101.40), (101.40, 101.45, 101.15, 101.20),
    (101.20, 101.25, 101.00, 101.10), (101.10, 101.35, 101.08, 101.30), (101.30, 101.60, 101.20, 101.45),
    (101.45, 101.50, 101.25, 101.35), (101.35, 101.40, 101.10, 101.20), (101.20, 101.22, 101.12, 101.15),
    (101.15, 101.18, 100.85, 101.10),  # 12: sweep and reclaim
    (101.10, 101.95, 101.08, 101.90),  # 13: displacement and structure shift
    (101.90, 102.10, 101.55, 102.05),  # 14: third candle of the gap, setup complete at 10:30
]
CONFIRM_BAR = 15  # candles closed when the setup is complete


def history(day: str, start: float, end: float) -> list[tuple]:
    t0 = session_open_ts(dt.date.fromisoformat(day))
    step = (end - start) / 75
    rows = []
    for i in range(75):
        o = start + step * i
        c = o + step
        rows.append((t0 + i * BAR, o, max(o, c) + 0.03, min(o, c) - 0.03, c, 1000))
    return rows


def bars(day: str, ohlc: list[tuple], volume: float = 1500) -> list[tuple]:
    t0 = session_open_ts(dt.date.fromisoformat(day))
    return [(t0 + i * BAR, o, h, l, c, volume) for i, (o, h, l, c) in enumerate(ohlc)]


def rows(extra: list[tuple] = (), today: list[tuple] | None = None, down: bool = False) -> list[tuple]:
    first = (112, 108) if down else (96, 98)
    second = (108, 104) if down else (98, 100)
    return history(DAYS[0], *first) + history(DAYS[1], *second) + bars(TODAY, list(today or TODAY_BARS) + list(extra))


def reflect(data: list[tuple], around: float = 200.0) -> list[tuple]:
    """Mirror image of the candles, for short tests."""
    return [(t, around - o, around - l, around - h, around - c, v) for t, o, h, l, c, v in data]


def series(data: list[tuple]) -> Series:
    return Series.from_rows(data)


def at(bar: int) -> int:
    """Timestamp after `bar` candles of the fixture day have closed."""
    return session_open_ts(dt.date.fromisoformat(TODAY)) + bar * BAR


class FixtureStore(BarStore):
    badge = "REPLAY"
    name = "TEST FIXTURE"
    fixture = True

    def __init__(self, data: dict[str, list[tuple]]):
        super().__init__()
        index = history(DAYS[0], 25000, 25010) + history(DAYS[1], 25010, 25020) + history(TODAY, 25020, 25030)
        self.put(INDEX, series(index))
        for symbol, values in data.items():
            self.put(symbol, series(values))


class StubUniverse:
    def __init__(self, symbols, sectors=None):
        self._symbols = list(symbols)
        self._sectors = sectors or {}
        self.source = {}

    def symbols(self, name):
        return list(self._symbols)

    def sector(self, symbol):
        return self._sectors.get(symbol, "Test")

    def members(self, name):
        return [{"symbol": s, "name": s, "sector": self.sector(s)} for s in self._symbols]

    def sector_map(self, name):
        return {s: self.sector(s) for s in self._symbols}


def params() -> AppParams:
    p = AppParams()
    p.scanner.min_turnover_cr = 0
    return p


def make_desk(data=None, db=None, live_broker=None, hub=None, p=None) -> Desk:
    data = data or {SYM: rows(AFTER)}
    db = db or Database(None)
    desk = Desk(db, FixtureStore(data), StubUniverse(data), p or params(), hub or NullHub(),
                Reviewer(db, use_ai=False), live_broker=live_broker)
    return desk


# candles after confirmation: fill the entry, then reach T1, T2 and T3
AFTER = [
    (102.05, 102.08, 101.25, 101.60),  # 15: trades through 101.33 -> entry fills
    (101.60, 102.00, 101.50, 101.95),  # 16: through T1 101.87
    (101.95, 102.60, 101.90, 102.50),  # 17: through T2 102.41
    (102.50, 103.20, 102.40, 103.10),  # 18: through T3 102.95
    (103.10, 103.20, 103.00, 103.10),
]


def step(desk: Desk, first: int, last: int) -> None:
    for bar in range(first, last + 1):
        desk.process(TODAY, at(bar))
