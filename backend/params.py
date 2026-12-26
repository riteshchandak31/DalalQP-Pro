"""Editable settings with the spec defaults. One object is shared by live, replay, paper and backtest."""
from __future__ import annotations

import hashlib
import json

from pydantic import BaseModel, Field


class StrategyParams(BaseModel):
    ema_len: int = Field(20, ge=5, le=60)
    or_minutes: int = Field(15, ge=5, le=60)
    swing_left: int = Field(2, ge=1, le=5)
    swing_right: int = Field(2, ge=1, le=5)
    equal_pct: float = Field(0.05, ge=0.01, le=0.2)
    sweep_min_pct: float = Field(0.03, ge=0.0, le=0.5)
    sweep_max_pct: float = Field(0.40, ge=0.05, le=2.0)
    reclaim_candles: int = Field(2, ge=0, le=5)
    displacement_window: int = Field(6, ge=1, le=15)
    body_mult: float = Field(1.3, ge=0.5, le=4.0)
    body_avg_len: int = Field(20, ge=5, le=50)
    atr_len: int = Field(14, ge=5, le=30)
    fvg_min_atr: float = Field(0.10, ge=0.0, le=1.0)
    fib_low: float = Field(0.50, ge=0.2, le=0.8)
    fib_high: float = Field(0.786, ge=0.5, le=0.95)
    entry_expiry: int = Field(12, ge=1, le=40)
    stop_buffer_pct: float = Field(0.05, ge=0.0, le=0.5)
    stop_buffer_atr: float = Field(0.10, ge=0.0, le=1.0)
    stop_min_pct: float = Field(0.20, ge=0.05, le=1.0)
    stop_max_pct: float = Field(1.50, ge=0.3, le=5.0)
    t1_r: float = Field(1.0, ge=0.5, le=3.0)
    t2_r: float = Field(2.0, ge=1.0, le=5.0)
    t3_r: float = Field(3.0, ge=1.5, le=8.0)
    no_entry_before: str = "09:45"
    no_entry_after: str = "14:30"
    square_off: str = "15:15"
    show_score: int = Field(60, ge=0, le=100)
    auto_score: int = Field(75, ge=0, le=100)
    news_weight: int = Field(10, ge=0, le=25)  # most points news can add to or take from a score


class ScannerParams(BaseModel):
    min_price: float = Field(50.0, ge=0)
    min_turnover_cr: float = Field(5.0, ge=0)
    top_n: int = Field(5, ge=1, le=10)
    keep_rank: int = Field(8, ge=1, le=20)
    relvol_sessions: int = Field(20, ge=1, le=40)


class RiskParams(BaseModel):
    capital: float = Field(100000.0, ge=1000)
    risk_pct: float = Field(0.5, ge=0.05, le=2.0)
    leverage: float = Field(1.0, ge=1.0, le=5.0)
    max_position_pct: float = Field(25.0, ge=1, le=100)
    max_open: int = Field(3, ge=1, le=10)
    max_per_sector: int = Field(2, ge=1, le=10)
    max_trades_day: int = Field(5, ge=1, le=20)
    daily_loss_pct: float = Field(1.5, ge=0.25, le=5.0)
    loss_streak: int = Field(2, ge=1, le=10)
    cooldown_min: int = Field(30, ge=0, le=240)
    slippage_pct: float = Field(0.05, ge=0.0, le=1.0)


class AppParams(BaseModel):
    strategy: StrategyParams = StrategyParams()
    scanner: ScannerParams = ScannerParams()
    risk: RiskParams = RiskParams()

    def fingerprint(self) -> str:
        return hashlib.sha256(json.dumps(self.model_dump(), sort_keys=True).encode()).hexdigest()[:12]
