"""Typed events for the eight desk members, fanned out over WebSocket from any thread."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from typing import Any

log = logging.getLogger("dalal.events")

AGENTS = ["Price Feed", "Stock Picker", "News Reader", "Chart Marker", "Setup Hunter", "Second Opinion", "Risk Guard", "Order Desk"]


class EventHub:
    def __init__(self) -> None:
        self.clients: set = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.queue: asyncio.Queue | None = None
        self.latest: dict[str, dict] = {}
        self.history: deque[dict] = deque(maxlen=200)

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.queue = asyncio.Queue(maxsize=5000)

    def agent(self, agent: str, status: str, summary: str, symbol: str | None = None,
              data: Any = None, started: float | None = None) -> None:
        event = {
            "type": "agent", "agent": agent, "status": status, "symbol": symbol, "summary": summary,
            "data": data or {}, "duration_ms": round((time.perf_counter() - started) * 1000, 1) if started else 0,
            "timestamp": time.time(),
        }
        self.latest[agent] = event
        self.history.append(event)
        self._send(event)

    def push(self, type_: str, data: Any) -> None:
        self._send({"type": type_, "data": data, "timestamp": time.time()})

    def _send(self, event: dict) -> None:
        if self.loop is None or self.queue is None or self.loop.is_closed():
            return
        try:
            self.loop.call_soon_threadsafe(self._put, event)
        except RuntimeError:
            pass

    def _put(self, event: dict) -> None:
        assert self.queue is not None
        if self.queue.full():
            self.queue.get_nowait()
        self.queue.put_nowait(event)

    async def pump(self) -> None:
        assert self.queue is not None
        while True:
            event = await self.queue.get()
            if not self.clients:
                continue
            payload = json.dumps(event, default=str)
            for ws in list(self.clients):
                try:
                    await asyncio.wait_for(ws.send_text(payload), timeout=5)
                except Exception:  # broken or stalled socket
                    self.clients.discard(ws)


class NullHub(EventHub):
    """Used by the backtester: nothing is broadcast."""

    def agent(self, *a, **k) -> None:
        pass

    def push(self, *a, **k) -> None:
        pass
