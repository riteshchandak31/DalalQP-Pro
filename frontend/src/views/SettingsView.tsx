import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Scroll } from "../components/Scroll";
import { act, get } from "../lib/api";
import { play } from "../lib/sound";
import { useStore, type Prefs } from "../lib/store";
import type { Params, SettingsData } from "../lib/types";

const LABELS: Record<keyof Params, Record<string, string>> = {
  strategy: {
    ema_len: "Trend EMA length (15 min)", or_minutes: "Opening range minutes", swing_left: "Swing candles left", swing_right: "Swing candles right",
    equal_pct: "Equal highs/lows within %", sweep_min_pct: "Sweep at least %", sweep_max_pct: "Sweep at most %", reclaim_candles: "Extra candles to reclaim",
    displacement_window: "Displacement within candles", body_mult: "Body × average", body_avg_len: "Body average length", atr_len: "ATR length",
    fvg_min_atr: "Gap at least × ATR", fib_low: "Fibonacci zone from", fib_high: "Fibonacci zone to", entry_expiry: "Entry expires after candles",
    stop_buffer_pct: "Stop buffer %", stop_buffer_atr: "Stop buffer × ATR", stop_min_pct: "Stop distance at least %", stop_max_pct: "Stop distance at most %",
    t1_r: "Target 1 (R)", t2_r: "Target 2 (R)", t3_r: "Target 3 (R)", no_entry_before: "No entry before", no_entry_after: "No entry after",
    square_off: "Close everything at", show_score: "Show setups scoring", auto_score: "Automation needs score", news_weight: "News weight (points)",
  },
  scanner: { min_price: "Minimum price ₹", min_turnover_cr: "Minimum turnover ₹ crore", top_n: "Picks per side", keep_rank: "Keep while inside top", relvol_sessions: "Sessions for relative volume" },
  risk: {
    capital: "Paper capital ₹", risk_pct: "Risk per trade %", leverage: "Paper leverage", max_position_pct: "Max capital per position %", max_open: "Max open positions",
    max_per_sector: "Max per sector", max_trades_day: "Max trades a day", daily_loss_pct: "Daily loss limit %", loss_streak: "Losses before a pause",
    cooldown_min: "Pause minutes", slippage_pct: "Stop slippage %",
  },
};

export default function SettingsView() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state, prefs, setPrefs, set } = useStore();
  const query = useQuery({ queryKey: ["settings"], queryFn: () => get<SettingsData>("/api/settings") });
  const [edits, setEdits] = useState<Params | null>(null);
  const data = query.data;
  if (!data || !state) return <p className="p-6 font-slip">Opening the cabinet…</p>;
  const params = edits ?? data.params;
  const refresh = () => client.invalidateQueries({ queryKey: ["settings"] });

  const save = async (next: Params, message: string) => {
    if (await act("/api/settings", { params: next }, "PUT")) {
      toast(message);
      setEdits(null);
      void refresh();
    }
  };
  const group = (name: keyof Params, title: string) => (
    <fieldset className="ledger m-0 rounded-sm border-y-0 border-r-0 p-4 pl-12">
      <legend className="sr-only">{title}</legend>
      <h2 className="title m-0 mb-2 text-xl">{title}</h2>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-3 xl:grid-cols-4">
        {Object.entries(params[name]).map(([key, value]) => (
          <label key={key} className="flex flex-col justify-end font-slip text-[0.875rem]">
            {LABELS[name][key] ?? key}
            <input className="field" type={typeof data.defaults[name][key] === "string" ? "time" : "number"} step="any" value={value}
              onChange={(e) => {
                const raw = e.target.value;
                const next = typeof data.defaults[name][key] === "string" || raw === "" ? raw : Number(raw);
                setEdits({ ...params, [name]: { ...params[name], [key]: next } });
              }} />
          </label>
        ))}
      </div>
    </fieldset>
  );
  const choice = <T extends string>(label: string, value: T, options: [T, string, boolean?][], pick: (v: T) => void) => (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="w-28 font-slip">{label}</span>
      {options.map(([v, text, disabled]) => (
        <button key={v} type="button" className="btn btn-dark" aria-pressed={value === v} disabled={disabled} onClick={() => pick(v)}>{text}</button>
      ))}
    </div>
  );

  return (
    <Scroll className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4">
      <h1 className="title m-0 text-3xl">Settings</h1>
      <section className="board flex flex-col gap-3 p-4" aria-label="Data and display">
        {choice("Universe", state.universe, Object.entries(state.universes).map(([n, u]) => [n, `${n.replace("NIFTY", "Nifty ")}${u.ready ? "" : ` (${u.done}/${u.total})`}`, !u.ready && state.source !== "live"]),
          async (universe) => { await act("/api/settings", { universe }, "PUT"); void refresh(); })}
        <p className="m-0 text-[0.875rem]">Index list: {data.list_source}.</p>
        {choice("Data source", state.source, [["replay", "Replay (30+ days old)"], ["delayed", "Delayed (today)"], ["live", "Live (Angel One)"]],
          async (source) => { if (await act("/api/settings", { source }, "PUT")) toast(`Data source: ${source}`); void refresh(); })}
        {choice<Prefs["quality"]>("Quality", prefs.quality, [["auto", "Auto"], ["high", "High"], ["low", "Low"]], (quality) => setPrefs({ quality }))}
        {choice("Sound", prefs.sound ? "on" : "off", [["on", "On"], ["off", "Off"]], (v) => { setPrefs({ sound: v === "on" }); play("bell"); })}
        <label className="flex items-center gap-2"><span className="w-28 font-slip">Volume</span>
          <input type="range" min={0} max={1} step={0.05} value={prefs.volume} onChange={(e) => setPrefs({ volume: Number(e.target.value) })} onPointerUp={() => play("key")} />
        </label>
        {choice("Motion", prefs.reduceMotion ? "reduced" : "full", [["full", "Full"], ["reduced", "Reduced"]], (v) => setPrefs({ reduceMotion: v === "reduced" }))}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => set({ autoAsk: true })}>Automation: {state.auto ? "on" : "off"}…</button>
          <button type="button" className="btn" onClick={() => set({ opening: true })}>Replay the opening</button>
          <button type="button" className="btn" onClick={() => { navigate("/"); set({ tour: true }); }}>Take the tour</button>
          <button type="button" className="btn" onClick={() => set({ help: true })}>Keyboard shortcuts</button>
        </div>
      </section>

      <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void save(params, "Settings saved. The same rules now apply to replay, paper and backtests."); }}>
        {group("strategy", "Strategy: the 1992 Sweep")}
        {group("scanner", "Scanner: the Stock Picker")}
        {group("risk", "Risk: the Risk Guard")}
        <div className="sticky bottom-0 flex flex-wrap gap-2 bg-green/95 py-2">
          <button type="submit" className="btn btn-red" disabled={!edits}>Save changes</button>
          <button type="button" className="btn" disabled={!edits} onClick={() => setEdits(null)}>Discard</button>
          <button type="button" className="btn" onClick={() => void save(data.defaults, "Defaults restored")}>Restore defaults</button>
        </div>
      </form>
    </Scroll>
  );
}
