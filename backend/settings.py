"""Paths, environment (.env) and safe secret writing."""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = Path(os.environ.get("DALAL_ENV_PATH", ROOT / ".env"))
CACHE_DIR = Path(os.environ.get("DALAL_CACHE_DIR", ROOT / "data_cache"))
DB_PATH = Path(os.environ.get("DALAL_DB_PATH", ROOT / "dalal.db"))
LOG_DIR = Path(os.environ.get("DALAL_LOG_DIR", ROOT / "logs"))
CONFIG_DIR = ROOT / "config"
LISTS_DIR = ROOT / "backend" / "data" / "lists"

SECRET_KEYS = ["DEEPSEEK_API_KEY", "ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET"]
DEFAULTS = {
    "DEEPSEEK_API_KEY": "", "DEEPSEEK_MODEL": "deepseek-flash", "DEEPSEEK_BASE_URL": "https://api.deepseek.com",
    "ANGEL_API_KEY": "", "ANGEL_CLIENT_CODE": "", "ANGEL_PIN": "", "ANGEL_TOTP_SECRET": "",
    "DATA_SOURCE": "replay", "UNIVERSE": "NIFTY50", "PAPER_CAPITAL": "100000", "LIVE_TRADING_ENABLED": "false",
}


def _parse_value(raw: str) -> str:
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        return raw[1:-1]
    if raw.startswith("#"):
        return ""
    cut = raw.find(" #")
    return (raw[:cut] if cut >= 0 else raw).strip()


def read_env(path: Path | None = None) -> dict[str, str]:
    """Defaults, then the .env file, then process environment (for tests)."""
    path = path or ENV_PATH
    values = dict(DEFAULTS)
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            values[k.strip()] = _parse_value(v)
    for k in DEFAULTS:
        if os.environ.get("DALAL_ENV_" + k) is not None:
            values[k] = os.environ["DALAL_ENV_" + k]
    return values


def write_env(updates: dict[str, str], path: Path | None = None) -> None:
    """Atomically update keys in .env while preserving every other line."""
    path = path or ENV_PATH
    for k, v in updates.items():
        if any(c in v for c in "\r\n\"'#") or v != v.strip():
            raise ValueError(f"{k} contains characters that are not allowed in .env")
    lines = path.read_text(encoding="utf-8-sig").splitlines() if path.exists() else []
    pending = dict(updates)
    out = []
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line and not line.strip().startswith("#") else None
        if key in updates:
            out.append(f"{key}={updates[key]}")
            pending.pop(key, None)
        else:
            out.append(line)
    out += [f"{k}={v}" for k, v in pending.items()]
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".env.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(out) + "\n")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def mask(value: str) -> dict:
    """What the browser is allowed to know about a secret."""
    return {"set": bool(value), "last4": value[-4:] if len(value) >= 8 else ""}
