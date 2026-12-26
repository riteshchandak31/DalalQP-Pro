"""The five live locks. A real entry order is possible only when every one is open."""
from __future__ import annotations

PHRASE = "I UNDERSTAND THE RISK"
MIN_PAPER_TRADES = 20


def live_locks(*, env_enabled: bool, broker_tested: bool, source_live: bool, paper_closed: int,
               results_viewed: bool, ip_confirmed: bool, phrase_typed: bool) -> list[dict]:
    return [
        {"id": "env", "open": bool(env_enabled), "label": "LIVE_TRADING_ENABLED=true in .env"},
        {"id": "broker", "open": bool(broker_tested and source_live),
         "label": "Broker connection test passed and data source is Live"},
        {"id": "paper", "open": paper_closed >= MIN_PAPER_TRADES and bool(results_viewed),
         "label": f"{MIN_PAPER_TRADES} closed paper trades and net results viewed ({paper_closed} so far)"},
        {"id": "ip", "open": bool(ip_confirmed), "label": "Static IP registered with the broker (you confirm)"},
        {"id": "phrase", "open": bool(phrase_typed), "label": f'"{PHRASE}" typed in this session'},
    ]


def closed_locks(locks: list[dict]) -> list[str]:
    return [lock["label"] for lock in locks if not lock["open"]]
