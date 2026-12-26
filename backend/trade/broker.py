"""BrokerAdapter interface and the conservative PaperBroker."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, replace

from ..money import round_tick

LIVE_STATUSES = ("NEW", "OPEN", "PARTIAL", "UNKNOWN")


@dataclass
class OrderReq:
    tag: str
    symbol: str
    side: str  # BUY | SELL
    kind: str  # LIMIT | SL_LIMIT
    qty: int
    price_paise: int
    trigger_paise: int = 0
    group: str = ""  # trade id: a filled stop suppresses that trade's targets on the same candle


@dataclass
class BrokerOrder:
    tag: str
    broker_id: str = ""
    status: str = "OPEN"  # OPEN | PARTIAL | FILLED | CANCELLED | REJECTED
    filled_qty: int = 0
    avg_paise: int = 0
    message: str = ""


class BrokerAdapter(ABC):
    name = "broker"

    def connect(self) -> None: ...

    def test(self) -> tuple[bool, str]:
        return True, "ok"

    @abstractmethod
    def funds(self) -> int:
        """Available cash in paise."""

    @abstractmethod
    def place(self, req: OrderReq) -> BrokerOrder: ...

    @abstractmethod
    def modify(self, tag: str, qty: int, price_paise: int, trigger_paise: int = 0) -> BrokerOrder: ...

    @abstractmethod
    def cancel(self, tag: str) -> BrokerOrder: ...

    @abstractmethod
    def orders(self) -> dict[str, BrokerOrder]:
        """Order book keyed by client tag. The broker's record wins."""

    @abstractmethod
    def positions(self) -> dict[str, int]:
        """Net quantity per symbol."""

    @abstractmethod
    def close(self, req: OrderReq, ref_paise: int) -> BrokerOrder:
        """Exit now: an immediately marketable LIMIT order (market orders are not allowed for algos)."""


class PaperBroker(BrokerAdapter):
    """Fills are deliberately pessimistic:

    * a limit order fills only when price trades THROUGH it, never merely at it;
    * a stop fills at the worse of trigger and candle open, minus slippage;
    * if one candle reaches both stop and target, only the stop fills.
    """

    name = "paper"

    def __init__(self, slippage_pct=lambda: 0.05, capital=lambda: 100000.0):
        self._slip = slippage_pct
        self._capital = capital
        self.book: dict[str, tuple[OrderReq, BrokerOrder]] = {}

    def restore(self, req: OrderReq, order: BrokerOrder) -> None:
        self.book[req.tag] = (req, order)

    def funds(self) -> int:
        return int(self._capital() * 100)

    def place(self, req: OrderReq) -> BrokerOrder:
        if req.tag in self.book:  # idempotent on the client tag
            return replace(self.book[req.tag][1])
        order = BrokerOrder(req.tag, broker_id=f"P-{req.tag}", status="OPEN")
        if req.qty <= 0 or req.price_paise <= 0:
            order.status, order.message = "REJECTED", "invalid quantity or price"
        self.book[req.tag] = (req, order)
        return replace(order)

    def modify(self, tag: str, qty: int, price_paise: int, trigger_paise: int = 0) -> BrokerOrder:
        req, order = self.book[tag]
        if order.status in ("OPEN", "PARTIAL"):
            self.book[tag] = (replace(req, qty=qty, price_paise=price_paise, trigger_paise=trigger_paise), order)
        return replace(order)

    def cancel(self, tag: str) -> BrokerOrder:
        if tag not in self.book:
            return BrokerOrder(tag, status="CANCELLED")
        order = self.book[tag][1]
        if order.status in ("OPEN", "PARTIAL"):
            order.status = "CANCELLED"
        return replace(order)

    def orders(self) -> dict[str, BrokerOrder]:
        return {k: replace(v[1]) for k, v in self.book.items()}

    def positions(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for req, order in self.book.values():
            sign = 1 if req.side == "BUY" else -1
            out[req.symbol] = out.get(req.symbol, 0) + sign * order.filled_qty
        return out

    def _fill(self, req: OrderReq, order: BrokerOrder, price_paise: int) -> None:
        order.status, order.filled_qty, order.avg_paise = "FILLED", req.qty, price_paise

    def _slipped(self, price_paise: float, side: str) -> int:
        slip = self._slip() / 100
        worse = price_paise * (1 + slip if side == "BUY" else 1 - slip)
        return int(round(round_tick(worse / 100, mode="up" if side == "BUY" else "down") * 100))

    def check_stop(self, tag: str, candle: tuple[float, float, float, float]) -> bool:
        req, order = self.book.get(tag, (None, None))
        if not req or req.kind != "SL_LIMIT" or order.status != "OPEN":
            return False
        o, h, l, _ = (int(round(x * 100)) for x in candle)
        hit = l <= req.trigger_paise if req.side == "SELL" else h >= req.trigger_paise
        if hit:
            worst = min(req.trigger_paise, o) if req.side == "SELL" else max(req.trigger_paise, o)
            self._fill(req, order, self._slipped(worst, req.side))
        return hit

    def on_candle(self, symbol: str, candle: tuple[float, float, float, float]) -> None:
        """Fill resting orders against one closed candle. Stops are always evaluated first."""
        _, h, l, _ = (int(round(x * 100)) for x in candle)
        live = [(r, o) for r, o in list(self.book.values()) if r.symbol == symbol and o.status == "OPEN"]
        stopped = {r.group for r, _ in live if r.kind == "SL_LIMIT" and self.check_stop(r.tag, candle)}
        for req, order in live:
            if req.kind != "LIMIT" or order.status != "OPEN" or req.group in stopped:
                continue
            through = l < req.price_paise if req.side == "BUY" else h > req.price_paise
            if through:
                self._fill(req, order, req.price_paise)

    def close(self, req: OrderReq, ref_paise: int) -> BrokerOrder:
        if req.tag not in self.book:
            price = self._slipped(ref_paise, req.side)
            stored = replace(req, price_paise=price)
            order = BrokerOrder(req.tag, broker_id=f"P-{req.tag}", status="FILLED", filled_qty=req.qty, avg_paise=price)
            self.book[req.tag] = (stored, order)
        return replace(self.book[req.tag][1])
