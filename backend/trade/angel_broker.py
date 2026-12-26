"""AngelOneBroker: LIMIT and STOPLOSS_LIMIT intraday orders only, under 10 per second.

Defence in depth: any order that could open or enlarge a position is refused unless every live lock
is open. Orders that only reduce a position the broker already holds are never blocked.
"""
from __future__ import annotations

import logging

from ..data.angel import AngelSession, Instruments, RateLimiter
from .broker import BrokerAdapter, BrokerOrder, OrderReq
from .oms import EntryBlocked

log = logging.getLogger("dalal.angelbroker")


class AngelOneBroker(BrokerAdapter):
    name = "angelone"

    def __init__(self, session: AngelSession, instruments: Instruments, locks, tag_prefix="D", sleep=None):
        """`locks` is a callable returning the labels of the live locks that are still closed."""
        self.session, self.instruments, self.locks, self.tag_prefix = session, instruments, locks, tag_prefix
        kwargs = {"sleep": sleep} if sleep else {}
        self.order_limit = RateLimiter(0.2, **kwargs)  # at most 5 order requests a second
        self.read_limit = RateLimiter(1.05, **kwargs)
        self.known: dict[str, dict] = {}  # tag -> {orderid, variety, symbol}
        self._book_cache: tuple[float, dict] = (0.0, {})

    def connect(self) -> None:
        self.session.login()

    def test(self) -> tuple[bool, str]:
        try:
            self.session.login(force=True)
            self.instruments.load()
            funds = self.funds()
            self.positions()
            return True, f"Connected. Available cash Rs {funds / 100:,.2f}"
        except Exception as exc:
            return False, str(exc)[:200]

    def _read(self, name: str):
        self.read_limit.wait()
        res = getattr(self.session.login(), name)()
        if not res or not res.get("status"):
            raise RuntimeError(f"{name} failed: {(res or {}).get('message', 'no response')}")
        return res.get("data")

    def funds(self) -> int:
        data = self._read("rmsLimit") or {}
        return int(float(data.get("availablecash") or 0) * 100)

    @staticmethod
    def _status(row: dict) -> str:
        state = str(row.get("status") or row.get("orderstatus") or "").lower()
        filled = int(float(row.get("filledshares") or 0))
        if state == "complete":
            return "FILLED"
        if state in ("cancelled", "canceled"):
            return "CANCELLED"
        if state == "rejected":
            return "REJECTED"
        return "PARTIAL" if filled else "OPEN"

    def orders(self) -> dict[str, BrokerOrder]:
        out = {}
        for row in self._read("orderBook") or []:
            tag = row.get("ordertag") or ""
            if not tag.startswith(self.tag_prefix):
                continue  # orders you placed elsewhere are left alone
            self.known[tag] = {"orderid": row.get("orderid"), "variety": row.get("variety"),
                               "symbol": str(row.get("tradingsymbol", "")).removesuffix("-EQ"),
                               "side": row.get("transactiontype"), "filled": int(float(row.get("filledshares") or 0))}
            out[tag] = BrokerOrder(tag, broker_id=str(row.get("orderid") or ""), status=self._status(row),
                                   filled_qty=self.known[tag]["filled"],
                                   avg_paise=int(round(float(row.get("averageprice") or 0) * 100)),
                                   message=str(row.get("text") or "")[:200])
        return out

    def positions(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for row in self._read("position") or []:
            if row.get("producttype", "INTRADAY") != "INTRADAY":
                continue
            symbol = str(row.get("tradingsymbol", "")).removesuffix("-EQ")
            out[symbol] = out.get(symbol, 0) + int(float(row.get("netqty") or 0))
        return out

    def _reduces(self, req: OrderReq) -> bool:
        net = 0
        try:
            net = self.positions().get(req.symbol, 0)
        except Exception as exc:
            log.warning("positions unavailable: %s", exc)
        if net == 0:  # the position report can lag a fill by a moment: fall back on our own filled orders
            try:
                self.orders()
            except Exception:
                pass
            net = sum((1 if k["side"] == "BUY" else -1) * k.get("filled", 0)
                      for k in self.known.values() if k["symbol"] == req.symbol)
        opposite = (net > 0 and req.side == "SELL") or (net < 0 and req.side == "BUY")
        return opposite and req.qty <= abs(net)

    def _guard(self, req: OrderReq) -> None:
        if self._reduces(req):
            return
        closed = self.locks()
        if closed:
            raise EntryBlocked("Live trading is locked: " + "; ".join(closed))

    def _params(self, req: OrderReq) -> dict:
        info = self.instruments.get(req.symbol)
        stop = req.kind == "SL_LIMIT"
        params = {
            "variety": "STOPLOSS" if stop else "NORMAL", "tradingsymbol": info["trading"],
            "symboltoken": info["token"], "transactiontype": req.side, "exchange": "NSE",
            "ordertype": "STOPLOSS_LIMIT" if stop else "LIMIT", "producttype": "INTRADAY", "duration": "DAY",
            "price": f"{req.price_paise / 100:.2f}", "quantity": str(req.qty), "ordertag": req.tag,
        }
        if stop:
            params["triggerprice"] = f"{req.trigger_paise / 100:.2f}"
        return params

    def place(self, req: OrderReq) -> BrokerOrder:
        self._guard(req)
        params = self._params(req)
        self.order_limit.wait()
        res = self.session.login().placeOrderFullResponse(dict(params))
        if res is None:
            raise TimeoutError("no response from the broker")  # the OMS checks the order book before any retry
        data = res.get("data") or {}
        if not res.get("status") or not data.get("orderid"):
            return BrokerOrder(req.tag, status="REJECTED", message=str(res.get("message") or "rejected")[:200])
        self.known[req.tag] = {"orderid": data["orderid"], "variety": params["variety"], "symbol": req.symbol,
                               "side": req.side, "filled": 0, "req": req}
        return BrokerOrder(req.tag, broker_id=str(data["orderid"]), status="OPEN")

    def close(self, req: OrderReq, ref_paise: int) -> BrokerOrder:
        if not self._reduces(req):
            raise EntryBlocked(f"Exit refused: the broker shows no {req.symbol} position of that size")
        return self.place(req)

    def _lookup(self, tag: str) -> dict:
        if tag not in self.known:
            self.orders()
        if tag not in self.known:
            raise KeyError(f"order {tag} is not in the order book")
        return self.known[tag]

    def modify(self, tag: str, qty: int, price_paise: int, trigger_paise: int = 0) -> BrokerOrder:
        info = self._lookup(tag)
        side = info["side"]
        self._guard(OrderReq(tag, info["symbol"], side, "LIMIT", qty, price_paise))
        instrument = self.instruments.get(info["symbol"])
        stop = info["variety"] == "STOPLOSS"
        params = {"variety": info["variety"], "orderid": info["orderid"],
                  "ordertype": "STOPLOSS_LIMIT" if stop else "LIMIT", "producttype": "INTRADAY", "duration": "DAY",
                  "price": f"{price_paise / 100:.2f}", "quantity": str(qty), "exchange": "NSE",
                  "tradingsymbol": instrument["trading"], "symboltoken": instrument["token"], "ordertag": tag}
        if stop:
            params["triggerprice"] = f"{trigger_paise / 100:.2f}"
        self.order_limit.wait()
        res = self.session.login().modifyOrder(params)
        if not res or not res.get("status"):
            raise RuntimeError(f"modify failed: {(res or {}).get('message', 'no response')}")
        return BrokerOrder(tag, broker_id=str(info["orderid"]), status="PARTIAL" if info.get("filled") else "OPEN",
                           filled_qty=info.get("filled", 0))

    def cancel(self, tag: str) -> BrokerOrder:
        info = self._lookup(tag)
        self.order_limit.wait()
        res = self.session.login().cancelOrder(info["orderid"], info["variety"])
        if not res or not res.get("status"):
            current = self.orders().get(tag)
            if current and current.status in ("FILLED", "CANCELLED", "REJECTED"):
                return current
            raise RuntimeError(f"cancel failed: {(res or {}).get('message', 'no response')}")
        current = self.orders().get(tag)
        if current and current.status in ("FILLED", "REJECTED"):
            return current
        return BrokerOrder(tag, broker_id=str(info["orderid"]), status="CANCELLED",
                           filled_qty=current.filled_qty if current else info.get("filled", 0),
                           avg_paise=current.avg_paise if current else 0)
