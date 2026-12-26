"""SQLite persistence: trades, broker orders, key-value state."""
from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import event
from sqlalchemy.pool import StaticPool
from sqlmodel import Field, Session, SQLModel, create_engine, select


class KV(SQLModel, table=True):
    key: str = Field(primary_key=True)
    value: str


class Trade(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    key: str = Field(index=True)  # setup identity, prevents duplicates
    run_id: str = ""
    session_date: str = Field(index=True)
    created_ts: int = 0
    symbol: str
    sector: str = ""
    side: str  # LONG | SHORT
    destination: str = "PAPER"  # PAPER | BROKER
    badge: str = "REPLAY"
    fixture: bool = False
    mode: str = "APPROVAL"  # APPROVAL | AUTO
    state: str = Field("PENDING", index=True)
    qty: int = 0
    filled_qty: int = 0
    open_qty: int = 0
    entry_paise: int = 0
    stop_paise: int = 0
    live_stop_paise: int = 0
    t1_paise: int = 0
    t2_paise: int = 0
    t3_paise: int = 0
    split: str = "[]"
    sweep_paise: int = 0
    expiry_ts: int = 0
    score: int = 0
    setup: str = "{}"
    review: str = "{}"
    entry_fill_paise: int = 0
    exit_avg_paise: int = 0
    gross_paise: int = 0
    cost_paise: int = 0
    net_paise: int = 0
    risk_paise: int = 0
    r_multiple: float = 0.0
    opened_ts: int = 0
    closed_ts: int = 0
    exit_reason: str = ""
    note: str = ""
    last_price_paise: int = 0


class Order(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    trade_id: int = Field(index=True)
    tag: str = Field(index=True, unique=True)
    broker_id: str = ""
    role: str  # ENTRY | STOP | T1 | T2 | T3 | EXIT
    symbol: str
    side: str  # BUY | SELL
    kind: str  # LIMIT | SL_LIMIT
    qty: int
    price_paise: int
    trigger_paise: int = 0
    status: str = "NEW"  # NEW | OPEN | PARTIAL | FILLED | CANCELLED | REJECTED
    filled_qty: int = 0
    avg_paise: int = 0
    destination: str = "PAPER"
    message: str = ""
    created_ts: int = 0
    updated_ts: int = 0


class Database:
    def __init__(self, path: Path | str | None):
        if path is None:  # in memory, used by the backtester and tests
            self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        else:
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            self.engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False, "timeout": 30})

            @event.listens_for(self.engine, "connect")
            def _pragmas(conn, _record):
                conn.execute("PRAGMA journal_mode=WAL")
                conn.execute("PRAGMA synchronous=NORMAL")

        SQLModel.metadata.create_all(self.engine)
        self._lock = threading.RLock()

    def session(self) -> Session:
        return Session(self.engine, expire_on_commit=False)

    def get(self, key: str, default: Any = None) -> Any:
        with self._lock, self.session() as s:
            row = s.get(KV, key)
            return default if row is None else json.loads(row.value)

    def put(self, key: str, value: Any) -> None:
        with self._lock, self.session() as s:
            row = s.get(KV, key) or KV(key=key, value="null")
            row.value = json.dumps(value)
            s.add(row)
            s.commit()

    def save(self, obj):
        with self._lock, self.session() as s:
            s.add(obj)
            s.commit()
            s.refresh(obj)
            return obj

    def trades(self, *where) -> list[Trade]:
        with self._lock, self.session() as s:
            q = select(Trade)
            for w in where:
                q = q.where(w)
            return list(s.exec(q.order_by(Trade.id)).all())

    def trade(self, trade_id: int) -> Trade | None:
        with self._lock, self.session() as s:
            return s.get(Trade, trade_id)

    def orders(self, trade_id: int | None = None) -> list[Order]:
        with self._lock, self.session() as s:
            q = select(Order)
            if trade_id is not None:
                q = q.where(Order.trade_id == trade_id)
            return list(s.exec(q.order_by(Order.id)).all())
