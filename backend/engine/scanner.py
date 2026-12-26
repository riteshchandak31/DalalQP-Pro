"""The Stock Picker's ranking rules, as pure functions."""
from __future__ import annotations

from ..data.base import Quote
from ..params import ScannerParams


def removal_reason(q: Quote, p: ScannerParams) -> str | None:
    if q.missing:
        return "missing data"
    if q.price < p.min_price:
        return f"priced below Rs {p.min_price:g}"
    if q.turnover < p.min_turnover_cr * 1e7:
        return f"turnover below Rs {p.min_turnover_cr:g} crore"
    if q.locked:
        return "locked at a circuit limit"
    return None


def _pick(ranked: list[Quote], qualifies, previous: list[str], p: ScannerParams) -> list[Quote]:
    """Keep existing names while they stay inside the top `keep_rank`; fill the rest from the top."""
    pool = [q for q in ranked if qualifies(q)]
    kept = [q for i, q in enumerate(pool) if q.symbol in previous and i < p.keep_rank][:p.top_n]
    for q in pool:
        if len(kept) >= p.top_n:
            break
        if q not in kept:
            kept.append(q)
    return sorted(kept, key=pool.index)


def rank(quotes: list[Quote], p: ScannerParams, previous: dict | None = None) -> dict:
    previous = previous or {}
    removed: dict[str, str] = {}
    usable = []
    for q in quotes:
        reason = removal_reason(q, p)
        if reason:
            removed[q.symbol] = reason
        else:
            usable.append(q)
    up = sorted(usable, key=lambda q: (-q.change, q.symbol))
    down = sorted(usable, key=lambda q: (q.change, q.symbol))
    return {
        "gainers": _pick(up, lambda q: q.change > 0 and q.price > q.vwap, previous.get("gainers", []), p),
        "losers": _pick(down, lambda q: q.change < 0 and q.price < q.vwap, previous.get("losers", []), p),
        "removed": removed,
    }


def flow_shares(quotes: list[Quote]) -> dict[str, float]:
    """Share of 'activity' per stock: turnover x relative volume x absolute % change, capped at the 95th percentile."""
    raw = {q.symbol: q.turnover * max(q.relvol, 0.1) * max(abs(q.change), 0.05) for q in quotes}
    if not raw:
        return {}
    ordered = sorted(raw.values())
    cap = ordered[min(len(ordered) - 1, int(len(ordered) * 0.95))] or 1.0
    capped = {k: min(v, cap) for k, v in raw.items()}
    total = sum(capped.values()) or 1.0
    return {k: v / total for k, v in capped.items()}
