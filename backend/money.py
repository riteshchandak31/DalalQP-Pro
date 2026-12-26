"""Money is integer paise. Prices are rounded to the exchange tick before they are used."""
from __future__ import annotations

import math


def to_paise(rupees: float) -> int:
    return int(math.floor(rupees * 100 + 0.5))


def rupees(paise: int | None) -> float | None:
    return None if paise is None else paise / 100.0


def tick_for(price: float) -> float:
    """NSE cash-market price bands for tick size. The broker instrument file overrides this when connected."""
    if price < 250:
        return 0.01
    if price <= 1000:
        return 0.05
    if price <= 5000:
        return 0.10
    if price <= 10000:
        return 0.50
    if price <= 20000:
        return 1.00
    return 5.00


def round_tick(price: float, tick: float | None = None, mode: str = "nearest") -> float:
    tick = tick or tick_for(price)
    n = price / tick
    if mode == "down":
        n = math.floor(n + 1e-7)
    elif mode == "up":
        n = math.ceil(n - 1e-7)
    else:
        n = math.floor(n + 0.5)
    return round(n * tick, 2)
