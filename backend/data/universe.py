"""Official Nifty constituent lists: downloaded and dated, with a shipped fallback copy."""
from __future__ import annotations

import csv
import datetime as dt
import io
import logging
from pathlib import Path

import httpx

from ..settings import CACHE_DIR, LISTS_DIR

log = logging.getLogger("dalal.universe")
BASE = "https://www.niftyindices.com/IndexConstituent/"
FILES = {"NIFTY50": "ind_nifty50list.csv", "NIFTY100": "ind_nifty100list.csv", "NIFTY500": "ind_nifty500list.csv"}
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "text/csv,*/*;q=0.8", "Referer": "https://www.niftyindices.com/",
}


def parse(text: str) -> list[dict]:
    rows = []
    for r in csv.DictReader(io.StringIO(text.lstrip("\ufeff"))):
        sym = (r.get("Symbol") or "").strip()
        if sym and (r.get("Series") or "EQ").strip() == "EQ" and not sym.startswith("DUMMY"):
            rows.append({"symbol": sym, "name": (r.get("Company Name") or sym).strip(),
                         "sector": (r.get("Industry") or "Other").strip()})
    return rows


class Universe:
    def __init__(self, cache_dir: Path | None = None, offline: bool = False):
        self.dir = (cache_dir or CACHE_DIR) / "lists"
        self.offline = offline
        self._cache: dict[str, list[dict]] = {}
        self.source: dict[str, str] = {}

    def members(self, name: str) -> list[dict]:
        if name in self._cache:
            return self._cache[name]
        fname = FILES[name]
        cached = self.dir / fname
        fresh = cached.exists() and dt.date.fromtimestamp(cached.stat().st_mtime) == dt.date.today()
        rows: list[dict] = []
        if not fresh and not self.offline:
            try:
                r = httpx.get(BASE + fname, headers=HEADERS, timeout=15, follow_redirects=True)
                r.raise_for_status()
                rows = parse(r.text)
                if len(rows) < int(name[5:]) * 0.9:
                    raise ValueError(f"only {len(rows)} rows")
                self.dir.mkdir(parents=True, exist_ok=True)
                cached.write_text(r.text, encoding="utf-8")
                self.source[name] = f"niftyindices.com, {dt.date.today().isoformat()}"
            except Exception as exc:
                log.warning("index list download failed for %s: %s", name, exc)
                rows = []
        if not rows:
            path = cached if cached.exists() else LISTS_DIR / fname
            rows = parse(path.read_text(encoding="utf-8-sig"))
            self.source[name] = (f"cached {dt.date.fromtimestamp(path.stat().st_mtime).isoformat()}"
                                 if path == cached else "copy shipped with the app")
        self._cache[name] = rows
        return rows

    def symbols(self, name: str) -> list[str]:
        return [m["symbol"] for m in self.members(name)]

    def sector(self, symbol: str) -> str:
        for name in ("NIFTY500", "NIFTY100", "NIFTY50"):
            for m in self.members(name):
                if m["symbol"] == symbol:
                    return m["sector"]
        return "Other"

    def sector_map(self, name: str) -> dict[str, str]:
        return {m["symbol"]: m["sector"] for m in self.members(name)}
