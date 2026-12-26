import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Scroll } from "../components/Scroll";
import { act, get } from "../lib/api";
import { dayOf, price, signed, tone } from "../lib/format";
import { useStore } from "../lib/store";
import type { Backtest } from "../lib/types";
import { EquityCurve, StatsLedger } from "./Stats";

export default function RecordRoom() {
  const state = useStore((s) => s.state)!;
  const query = useQuery({ queryKey: ["backtest"], queryFn: () => get<Backtest>("/api/backtest"), refetchInterval: (q) => (q.state.data?.running ? 1500 : false) });
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [universe, setUniverse] = useState("NIFTY50");
  const [score, setScore] = useState(75);
  const data = query.data;
  useEffect(() => {
    const refresh = () => void query.refetch();
    window.addEventListener("dalal:backtest", refresh);
    return () => window.removeEventListener("dalal:backtest", refresh);
  }, [query]);
  const sessions = data?.sessions ?? [];
  const from = start || sessions[0] || "";
  const to = end || sessions[sessions.length - 1] || "";
  const r = data?.result;

  return (
    <Scroll className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4">
      <h1 className="title m-0 text-3xl">The Record Room</h1>
      <form className="ledger flex flex-wrap items-end gap-4 rounded-sm p-4 pl-12" onSubmit={async (e) => {
        e.preventDefault();
        await act("/api/backtest", { start: from, end: to, universe, min_score: score });
        void query.refetch();
      }}>
        <label className="font-slip">From
          <select className="field" value={from} onChange={(e) => setStart(e.target.value)}>{sessions.map((d) => <option key={d} value={d}>{dayOf(d)}</option>)}</select>
        </label>
        <label className="font-slip">To
          <select className="field" value={to} onChange={(e) => setEnd(e.target.value)}>{sessions.map((d) => <option key={d} value={d}>{dayOf(d)}</option>)}</select>
        </label>
        <label className="font-slip">Universe
          <select className="field" value={universe} onChange={(e) => setUniverse(e.target.value)}>
            {Object.entries(state.universes).map(([name, u]) => (
              <option key={name} value={name} disabled={!u.ready}>{name.replace("NIFTY", "Nifty ")}{u.ready ? "" : ` (${u.done}/${u.total})`}</option>
            ))}
          </select>
        </label>
        <label className="font-slip">Take setups scoring
          <select className="field" value={score} onChange={(e) => setScore(Number(e.target.value))}>
            <option value={60}>60 or more (every slip)</option>
            <option value={75}>75 or more (automation)</option>
            <option value={85}>85 or more</option>
          </select>
        </label>
        <button type="submit" className="btn btn-red" disabled={data?.running || !from}>Run backtest</button>
        {data?.running && <button type="button" className="btn" onClick={async () => { await act("/api/backtest/cancel"); void query.refetch(); }}>Stop</button>}
        {data?.running && (
          <span role="status" className="num">Session {data.done} of {data.total || "…"} · {data.trades} trades so far</span>
        )}
        <p className="m-0 w-full text-[0.875rem]">
          Uses the current Settings and the same rules, paper fills and costs as everywhere else; the AI is not consulted. Yahoo keeps only about 60 days of 5-minute candles, so these tests are short and are not padded with made-up data. Longer history needs an Angel One connection and a longer local cache.
        </p>
      </form>

      {data?.error && <p role="alert" className="slip p-3">The backtest failed: {data.error}</p>}
      {!r && !data?.running && <p className="slip p-4">No backtest yet. Choose dates and press Run backtest.</p>}
      {r && (
        <section className="ledger rounded-sm p-4 pl-12" aria-label="Backtest result" data-testid="backtest-result">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="title m-0 text-xl">{dayOf(r.start)} to {dayOf(r.end)}</h2>
            <span className="stamp text-oxblood">{r.label}</span>
            <span className="num">{r.sessions} sessions · {r.universe.replace("NIFTY", "Nifty ")} · score ≥ {r.min_score} · {r.elapsed_s}s{r.cancelled ? " · stopped early" : ""}</span>
          </div>
          <p className="my-1 text-[0.875rem]">{r.label_why} {r.survivorship}</p>
          {r.excluded && <p className="my-1 font-bold text-oxblood">{r.badge === "SYNTHETIC" ? "SYNTHETIC: NOT REAL PRICES." : "TEST FIXTURE."} Excluded from statistics.</p>}
          {r.warning && <p className="my-1 font-bold text-oxblood">{r.warning}</p>}
          <StatsLedger stats={r.stats} />
          <div className="mt-3"><EquityCurve curve={r.stats.curve} /></div>
          {r.trades.length > 0 && (
            <div className="mt-3 max-h-96 overflow-auto">
              <table className="book">
                <thead><tr><th>Date</th><th>Stock</th><th>Side</th><th>Score</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Ended by</th><th>Gross</th><th>Costs</th><th>Net</th><th>R</th></tr></thead>
                <tbody>
                  {r.trades.map((t, i) => (
                    <tr key={i}>
                      <td className="num">{dayOf(t.date)}</td><td><strong>{t.symbol}</strong></td><td>{t.side === "LONG" ? "▲ Long" : "▼ Short"}</td>
                      <td className="num">{t.score}</td><td className="num">{t.qty}</td><td className="num">{price(t.entry)}</td><td className="num">{price(t.exit)}</td><td>{t.reason}</td>
                      <td className={`num ${tone(t.gross)}`}>{signed(t.gross)}</td><td className="num">{price(t.costs)}</td>
                      <td className={`num font-semibold ${tone(t.net)}`}>{signed(t.net)}</td><td className="num">{t.r.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </Scroll>
  );
}
