"""A mocked SmartConnect: order book, positions and failure injection. No network."""
from __future__ import annotations

from backend.data.angel import AngelSession, Instruments
from backend.trade.angel_broker import AngelOneBroker

ENV = {"ANGEL_API_KEY": "key-ABCD1234", "ANGEL_CLIENT_CODE": "A123456", "ANGEL_PIN": "1111",
       "ANGEL_TOTP_SECRET": "JBSWY3DPEHPK3PXP"}


class FakeSmart:
    def __init__(self):
        self.book: list[dict] = []
        self.net: dict[str, int] = {}
        self.placed: list[dict] = []
        self.fail_place: list[str] = []   # "timeout_after_accept" | "timeout" | "reject"
        self.reject_stops = False
        self.reject_exits = False
        self.login_ok = True
        self.candles: list = []
        self.market: dict[str, dict] = {}
        self.calls: list[str] = []

    def generateSession(self, client, pin, totp):
        if not self.login_ok:
            return {"status": False, "message": "Invalid totp", "errorcode": "AB1050"}
        return {"status": True, "data": {"jwtToken": "Bearer x", "feedToken": "feed"}}

    def getfeedToken(self):
        return "feed"

    def rmsLimit(self):
        return {"status": True, "data": {"availablecash": "250000.00"}}

    def position(self):
        return {"status": True, "data": [{"tradingsymbol": f"{s}-EQ", "netqty": str(q), "producttype": "INTRADAY"}
                                         for s, q in self.net.items()]}

    def orderBook(self):
        return {"status": True, "data": [dict(o) for o in self.book]}

    def placeOrderFullResponse(self, params):
        self.placed.append(params)
        mode = self.fail_place.pop(0) if self.fail_place else None
        if mode == "timeout":
            raise TimeoutError("no response")
        rejected = (mode == "reject" or (self.reject_stops and params["variety"] == "STOPLOSS"))
        if rejected:
            return {"status": False, "message": "RMS: order rejected"}
        order_id = str(len(self.book) + 1)
        self.book.append({"orderid": order_id, "ordertag": params["ordertag"], "status": "open", "filledshares": "0",
                          "averageprice": 0, "variety": params["variety"], "tradingsymbol": params["tradingsymbol"],
                          "transactiontype": params["transactiontype"], "quantity": params["quantity"],
                          "price": params["price"]})
        if mode == "timeout_after_accept":
            raise TimeoutError("accepted but the reply was lost")
        return {"status": True, "data": {"orderid": order_id}}

    def modifyOrder(self, params):
        row = self.row(params["orderid"])
        row.update(quantity=params["quantity"], price=params["price"])
        return {"status": True}

    def cancelOrder(self, order_id, variety):
        row = self.row(order_id)
        if row["status"] == "complete":
            return {"status": False, "message": "already filled"}
        row["status"] = "cancelled"
        return {"status": True}

    def getCandleData(self, params):
        self.calls.append("candles")
        return {"status": True, "data": self.candles}

    def getMarketData(self, mode, tokens):
        ids = tokens["NSE"]
        self.calls.append(f"quotes:{len(ids)}")
        return {"status": True, "data": {"fetched": [self.market[i] for i in ids if i in self.market]}}

    # ---- test controls
    def row(self, order_id):
        return next(o for o in self.book if o["orderid"] == order_id)

    def find(self, role: str) -> dict:
        return next(o for o in reversed(self.book) if role in o["ordertag"][5:])

    def fill(self, row: dict, qty: int | None = None, price: float | None = None):
        total = int(row["quantity"])
        qty = total - int(row["filledshares"]) if qty is None else qty
        done = int(row["filledshares"]) + qty
        row.update(filledshares=str(done), averageprice=price or float(row["price"]),
                   status="complete" if done >= total else "open")
        symbol = row["tradingsymbol"].removesuffix("-EQ")
        self.net[symbol] = self.net.get(symbol, 0) + (qty if row["transactiontype"] == "BUY" else -qty)


def instruments(tmp_path, symbols) -> Instruments:
    rows = [{"exch_seg": "NSE", "symbol": f"{s}-EQ", "token": str(1000 + i), "tick_size": "1.000000"}
            for i, s in enumerate(symbols)]
    return Instruments(tmp_path, fetch=lambda: rows)


def session(fake: FakeSmart) -> AngelSession:
    return AngelSession(lambda: dict(ENV), client_factory=lambda key: fake)


def broker(tmp_path, fake: FakeSmart, locks=lambda: [], symbols=("FIXTURE",)) -> AngelOneBroker:
    ins = instruments(tmp_path, symbols)
    ins.load()
    return AngelOneBroker(session(fake), ins, locks, sleep=lambda s: None)
