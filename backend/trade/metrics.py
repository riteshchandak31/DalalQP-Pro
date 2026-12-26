"""Performance numbers for the Khata and the Record Room. Net of costs, computed from fills."""
from __future__ import annotations

from ..db import Trade


def counted(t: Trade) -> bool:
    """Synthetic data and test fixtures never enter statistics."""
    return t.state == "CLOSED" and not t.fixture and t.badge != "SYNTHETIC"


def summarise(trades: list[Trade], capital: float, demo: bool = False) -> dict:
    """`demo` summarises demo-strategy trades on their own; they are never mixed into real results."""
    keep = (lambda t: t.state == "CLOSED" and t.fixture) if demo else counted
    closed = sorted((t for t in trades if keep(t)), key=lambda t: (t.session_date, t.closed_ts, t.id))
    wins = [t for t in closed if t.net_paise > 0]
    losses = [t for t in closed if t.net_paise < 0]
    gain, pain = sum(t.net_paise for t in wins), -sum(t.net_paise for t in losses)
    equity, peak, worst = capital * 100, capital * 100, 0.0
    curve = []
    for t in closed:
        equity += t.net_paise
        peak = max(peak, equity)
        worst = max(worst, peak - equity)
        curve.append({"ts": t.closed_ts, "date": t.session_date, "equity": equity / 100, "net": t.net_paise / 100})
    n = len(closed)
    return {
        "trades": n, "wins": len(wins), "losses": len(losses),
        "win_rate": round(100 * len(wins) / n, 1) if n else None,
        "net": sum(t.net_paise for t in closed) / 100,
        "gross": sum(t.gross_paise for t in closed) / 100,
        "costs": sum(t.cost_paise for t in closed) / 100,
        "avg_r": round(sum(t.r_multiple for t in closed) / n, 3) if n else None,
        "profit_factor": round(gain / pain, 2) if pain else None,
        "max_drawdown": worst / 100,
        "curve": curve,
    }
