"""The Risk Guard: position sizing and every risk limit, as pure functions over the day's trades."""
from __future__ import annotations

import math
from dataclasses import dataclass

from ..clock import minute_of_day, minutes
from ..db import Trade
from ..params import RiskParams, StrategyParams


@dataclass
class Verdict:
    ok: bool
    qty: int
    reason: str


def position_size(entry: float, stop: float, p: RiskParams, capital: float, used: float) -> tuple[int, str]:
    """floor(risk amount / stop distance), capped by margin and by 25% of capital per position."""
    distance = abs(entry - stop)
    if distance <= 0 or entry <= 0:
        return 0, "stop distance is zero"
    by_risk = math.floor(capital * p.risk_pct / 100 / distance + 1e-9)
    by_cap = math.floor(capital * p.max_position_pct / 100 * p.leverage / entry + 1e-9)
    by_margin = math.floor(max(0.0, capital * p.leverage - used) / entry + 1e-9)
    qty = max(0, min(by_risk, by_cap, by_margin))
    if qty == 0:
        limit = "risk amount" if by_risk == 0 else "available margin" if by_margin == 0 else "position cap"
        return 0, f"one share would exceed the {limit}"
    limit = "risk per trade" if qty == by_risk else "position cap" if qty == by_cap else "available margin"
    return qty, f"size set by {limit}"


def day_pnl_paise(trades: list[Trade]) -> int:
    total = 0
    for t in trades:
        if t.state == "CLOSED":
            total += t.net_paise
        elif t.state == "OPEN" and t.last_price_paise:
            sign = 1 if t.side == "LONG" else -1
            total += sign * (t.last_price_paise - t.entry_fill_paise) * t.open_qty
    return total


def daily_loss_hit(trades: list[Trade], p: RiskParams) -> bool:
    return day_pnl_paise(trades) <= -int(p.capital * p.daily_loss_pct)


def cooldown_until(trades: list[Trade], p: RiskParams) -> int:
    """Timestamp until which entries pause after consecutive losses (0 when not paused)."""
    closed = sorted((t for t in trades if t.state == "CLOSED"), key=lambda t: (t.closed_ts, t.id))
    streak = 0
    for t in reversed(closed):
        if t.net_paise >= 0:
            break
        streak += 1
    return closed[-1].closed_ts + p.cooldown_min * 60 if streak >= p.loss_streak else 0


def evaluate(*, symbol: str, sector: str, entry: float, stop: float, now: int, day_trades: list[Trade],
             p: RiskParams, s: StrategyParams, killed: bool = False, halted: bool = False,
             stale: bool = False, exclude_id: int | None = None, capital: float | None = None) -> Verdict:
    """`day_trades` are this session's trades; `exclude_id` is the slip being approved."""
    capital = p.capital if capital is None else min(p.capital, capital)
    others = [t for t in day_trades if exclude_id is None or t.id != exclude_id]
    live = [t for t in others if t.state in ("WORKING", "OPEN")]
    veto = lambda why: Verdict(False, 0, why)
    if killed:
        return veto("The kill switch is on")
    if stale:
        return veto("Price data is stale")
    nm = minute_of_day(now)
    if not minutes(s.no_entry_before) <= nm <= minutes(s.no_entry_after):
        return veto(f"New entries are allowed only {s.no_entry_before} to {s.no_entry_after} IST")
    if halted or daily_loss_hit(others, p):
        return veto(f"Daily loss limit of {p.daily_loss_pct}% reached")
    if now < cooldown_until(others, p):
        return veto(f"Paused {p.cooldown_min} minutes after {p.loss_streak} losses in a row")
    if any(t.symbol == symbol for t in live):
        return veto(f"Already holding {symbol}")
    if len(live) >= p.max_open:
        return veto(f"Maximum {p.max_open} open positions")
    if sum(1 for t in live if t.sector == sector) >= p.max_per_sector:
        return veto(f"Maximum {p.max_per_sector} positions in {sector}")
    taken = sum(1 for t in others if t.state in ("WORKING", "OPEN") or t.filled_qty > 0)
    if taken >= p.max_trades_day:
        return veto(f"Maximum {p.max_trades_day} trades a day")
    used = sum((t.filled_qty or t.qty) * (t.entry_fill_paise or t.entry_paise) / 100 for t in live)
    qty, why = position_size(entry, stop, p, capital, used)
    return Verdict(qty > 0, qty, why)
