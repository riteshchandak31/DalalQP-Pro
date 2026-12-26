"""IST time helpers and the NSE trading calendar."""
from __future__ import annotations

import datetime as dt
from functools import lru_cache
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
BAR = 300
BARS_PER_DAY = 75
OPEN_MIN = 9 * 60 + 15


def now_ist() -> dt.datetime:
    return dt.datetime.now(IST)


def session_open_ts(day: dt.date) -> int:
    return int(dt.datetime(day.year, day.month, day.day, 9, 15, tzinfo=IST).timestamp())


def from_ts(ts: float) -> dt.datetime:
    return dt.datetime.fromtimestamp(ts, IST)


def day_of(ts: float) -> str:
    return from_ts(ts).date().isoformat()


def hhmm(ts: float) -> str:
    return from_ts(ts).strftime("%H:%M")


def minutes(text: str) -> int:
    h, m = text.split(":")
    return int(h) * 60 + int(m)


def minute_of_day(ts: float) -> int:
    d = from_ts(ts)
    return d.hour * 60 + d.minute


@lru_cache(maxsize=8)
def _schedule(year: int) -> dict[str, tuple[int, int]]:
    import pandas_market_calendars as mcal

    cal = mcal.get_calendar("NSE")
    sched = cal.schedule(start_date=f"{year}-01-01", end_date=f"{year}-12-31")
    return {
        idx.date().isoformat(): (int(row["market_open"].timestamp()), int(row["market_close"].timestamp()))
        for idx, row in sched.iterrows()
    }


def is_trading_day(day: dt.date) -> bool:
    try:
        return day.isoformat() in _schedule(day.year)
    except Exception:  # calendar unavailable: fall back to weekdays
        return day.weekday() < 5


def market_status(at: dt.datetime | None = None) -> str:
    """OPEN, PRE-OPEN, CLOSED or HOLIDAY for the real clock."""
    at = at or now_ist()
    if not is_trading_day(at.date()):
        return "HOLIDAY" if at.weekday() < 5 else "WEEKEND"
    m = at.hour * 60 + at.minute
    if 9 * 60 <= m < OPEN_MIN:
        return "PRE-OPEN"
    if OPEN_MIN <= m < 15 * 60 + 30:
        return "OPEN"
    return "CLOSED"
