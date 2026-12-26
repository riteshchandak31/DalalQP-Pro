export type Side = "LONG" | "SHORT";
export type TradeState = "PENDING" | "WORKING" | "OPEN" | "CLOSED" | "TORN" | "EXPIRED" | "CANCELLED" | "REJECTED";

export interface Review {
  decision?: "APPROVE" | "REJECT";
  reasons?: string[];
  main_risk?: string;
  plain_english?: string;
  source?: "AI" | "RULES";
}

export interface Trade {
  id: number; symbol: string; sector: string; side: Side; state: TradeState; mode: string; destination: "PAPER" | "BROKER";
  badge: string; fixture: boolean; demo: boolean; news: News | null; news_points: number; date: string; qty: number; filled_qty: number; open_qty: number;
  entry: number; stop: number; live_stop: number; t1: number; t2: number; t3: number; split: number[];
  risk: number; costs_estimate: number; score: number; parts: Record<string, number>; level: string; review: Review;
  created_ts: number; expiry_ts: number; seconds_left: number; fill: number; exit: number; gross: number; cost: number;
  net: number; r: number; unrealised: number; last: number; opened_ts: number; closed_ts: number; reason: string;
}

export interface Row {
  symbol: string; name: string; sector: string; price: number; change: number; relvol: number; relvol_sessions: number;
  gap: number; high: number; low: number; vwap: number; turnover_cr: number; spark: number[]; share: number;
  status: "slip" | "order" | "position" | "veto" | "watching" | "setup" | "none"; status_text: string; score: number | null;
}

export interface Flow { symbol: string; sector: string; share: number; change: number; price: number }
export interface AgentEvent {
  type: "agent"; agent: string; status: string; symbol: string | null; summary: string;
  data: Record<string, unknown>; duration_ms: number; timestamp: number;
}
export interface Lock { id: string; open: boolean; label: string }
export interface CloseResult { id: number; symbol: string; ok: boolean; message: string }
export interface UniverseStatus { ready: boolean; done: number; total: number; error: string }

export interface AppState {
  badge: "REPLAY" | "DELAYED" | "LIVE" | "SYNTHETIC"; source: "replay" | "delayed" | "live"; fixture: boolean;
  data_ts: number; market_status: string; stale: boolean; booting: boolean; message: string; nifty_change: number | null;
  universe: string; universes: Record<string, UniverseStatus>;
  replay: { date: string; bar: number; bars: number; playing: boolean; speed: number; searching: boolean; sessions: string[] };
  kill: { on: boolean; results: CloseResult[] };
  auto: boolean; auto_score: number; destination: "PAPER" | "BROKER"; halted: boolean; locks: Lock[];
  lists: { gainers: Row[]; losers: Row[] }; removed: number; river: Flow[]; trades: Trade[]; recent: Trade[];
  strategy: string; day_pnl: number; agents: Record<string, AgentEvent>; intro: { opening: boolean; support: boolean; tour: boolean };
  limits: Record<string, number>;
}

export interface Candle { time: number; open: number; high: number; low: number; close: number }
export interface Point { time: number; value: number }
export interface Setup {
  side: Side; level_kind: string; level_label: string; level: number; sweep_ts: number; sweep_price: number;
  reclaim_ts: number; disp_ts: number; mss_level: number; mss_ts: number; fvg_top: number; fvg_bottom: number;
  fvg_ts: number; fib_low: number; fib_high: number; zone_top: number; zone_bottom: number; entry: number; stop: number;
  t1: number; t2: number; t3: number; confirm_ts: number; expiry_ts: number; score: number;
  parts: Record<string, number>; orb: boolean;
}
export interface Fill { role: string; side: string; price: number; qty: number; ts: number }
export interface Check { rule: string; label: string; passed: boolean | null; detail: string }
export interface CandleView {
  symbol: string; day: string; shift: number; candles: Candle[];
  volume: (Point & { up: boolean })[]; vwap: Point[]; ema: Point[]; setup: Setup | null; trade: Trade | null; fills: Fill[];
}
export interface ChartData extends CandleView {
  name: string; sector: string; t: number; side: Side; change: number; price: number;
  levels: { kind: string; label: string; price: number; from_ts: number }[];
  opening_range: { high: number; low: number; from_ts: number; to_ts: number } | null;
  checks: Check[]; failed_rule: string | null; reason: string; veto: string | null;
}

export interface Stats {
  trades: number; wins: number; losses: number; win_rate: number | null; net: number; gross: number; costs: number;
  avg_r: number | null; profit_factor: number | null; max_drawdown: number;
  curve: { ts: number; date: string; equity: number; net: number }[];
}
export interface Khata { stats: Stats; open: Trade[]; history: Trade[]; results_viewed: boolean; paper_closed: number }
export interface BacktestResult {
  start: string; end: string; sessions: number; universe: string; min_score: number; stats: Stats; elapsed_s: number;
  badge: string; excluded: boolean; warning: string; survivorship: string; label: string; label_why: string;
  cancelled: boolean;
  trades: { date: string; symbol: string; side: Side; score: number; qty: number; entry: number; exit: number;
    reason: string; gross: number; costs: number; net: number; r: number }[];
}
export interface Backtest {
  running: boolean; done: number; total: number; trades: number; result: BacktestResult | null; error: string;
  sessions: string[];
}
export type Params = Record<"strategy" | "scanner" | "risk", Record<string, number | string>>;
export interface SettingsData {
  params: Params; defaults: Params; universe: string; source: string;
  universes: Record<string, UniverseStatus>; list_source: string;
}
export interface Connections {
  secrets: Record<string, { set: boolean; last4: string }>; model: string; live_enabled: boolean; broker_tested: boolean;
}
export interface Links {
  creator: string; brand: string; youtube: string; instagram: string; angel_keys: string; angel_totp: string;
  deepseek_keys: string;
}

export interface Headline { title: string; publisher: string; ts: number; score: number }
export interface News { symbol: string; sentiment: number; headlines: Headline[]; source: "YAHOO" | "DEMO" | "NONE" }
export interface StrategyCard {
  id: "sweep" | "momentum"; stats: Stats; open: Trade[]; recent: Trade[];
  replay: { start: string; end: string; stats: Stats } | null;
}
export interface Market { active: string; cards: StrategyCard[]; running: string; done: number; total: number; error: string }
