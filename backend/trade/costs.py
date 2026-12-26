"""Brokerage and statutory charges, per executed order, from config/charges.json. Integer paise."""
from __future__ import annotations

import json
from functools import lru_cache

from ..settings import CONFIG_DIR


@lru_cache
def charges() -> dict:
    return json.loads((CONFIG_DIR / "charges.json").read_text(encoding="utf-8"))


def order_costs(side: str, value_paise: int, cfg: dict | None = None) -> dict[str, int]:
    """Charges for one executed order of the given traded value. side is BUY or SELL."""
    c = cfg or charges()
    if value_paise <= 0:
        return {k: 0 for k in ("brokerage", "stt", "exchange", "sebi", "ipft", "stamp", "gst", "total")}
    brokerage = min(c["brokerage_cap_rupees"] * 100, value_paise * c["brokerage_pct"] / 100)
    brokerage = max(c["brokerage_min_rupees"] * 100, brokerage)
    parts = {
        "brokerage": brokerage,
        "stt": value_paise * c["stt_sell_pct"] / 100 if side == "SELL" else 0,
        "exchange": value_paise * c["exchange_txn_pct"] / 100,
        "sebi": value_paise * c["sebi_per_crore_rupees"] / 1e7,
        "ipft": value_paise * c["ipft_pct"] / 100,
        "stamp": value_paise * c["stamp_buy_pct"] / 100 if side == "BUY" else 0,
    }
    parts["gst"] = sum(parts[k] for k in c["gst_applies_to"]) * c["gst_pct"] / 100
    out = {k: int(v + 0.5) for k, v in parts.items()}
    out["total"] = sum(out.values())
    return out


def round_trip(side: str, qty: int, entry_paise: int, exit_paise: int) -> int:
    """Estimated total charges to open and close a position (side is LONG or SHORT)."""
    first, second = ("BUY", "SELL") if side == "LONG" else ("SELL", "BUY")
    return order_costs(first, qty * entry_paise)["total"] + order_costs(second, qty * exit_paise)["total"]
