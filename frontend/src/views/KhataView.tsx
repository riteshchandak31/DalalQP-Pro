import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { Modal } from "../components/Modal";
import { PriceChart } from "../components/PriceChart";
import { Scroll } from "../components/Scroll";
import { act, downloadUrl, get } from "../lib/api";
import { dayOf, hhmm, price, signed, tone } from "../lib/format";
import { LAYERS, type Layers } from "../lib/overlay";
import { useStore } from "../lib/store";
import type { CandleView, Khata, Trade } from "../lib/types";
import { EquityCurve, StatsLedger } from "./Stats";

const ALL = Object.fromEntries(LAYERS.map(([k]) => [k, true])) as Layers;

function Replay({ id, onClose }: { id: number; onClose: () => void }) {
  const query = useQuery({ queryKey: ["replay", id], queryFn: () => get<CandleView>(`/api/trades/${id}/replay`) });
  const view = query.data;
  const start = view ? Math.max(1, view.candles.findIndex((c) => c.time - view.shift >= (view.trade?.created_ts ?? 0) - 300) + 1) : 1;
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const upto = at || start;
  useEffect(() => {
    if (!view || !playing) return;
    if (upto >= view.candles.length) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => setAt(upto + 1), 320);
    return () => window.clearTimeout(id);
  }, [view, playing, upto]);
  return (
    <Modal label="Trade replay" onClose={onClose} wide>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="title m-0 text-2xl">Trade replay{view ? `: ${view.symbol}, ${dayOf(view.day)}` : ""}</h2>
        <span className="flex gap-2">
          <button type="button" className="btn" onClick={() => {
            if (view && upto >= view.candles.length) setAt(start);
            setPlaying(!playing);
          }}>{playing ? "Pause" : view && upto >= view.candles.length ? "Play again" : "Play"}</button>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </span>
      </div>
      <div className="mt-2 h-[58vh]">
        {view ? <PriceChart view={view} layers={ALL} upto={upto} /> : <p>{query.error ? (query.error as Error).message : "Fetching the candles…"}</p>}
      </div>
    </Modal>
  );
}

export default function KhataView() {
  const client = useQueryClient();
  const state = useStore((s) => s.state)!;
  const recording = useStore((s) => s.recording);
  const signature = state.trades.concat(state.recent).map((t) => `${t.id}${t.state}${t.open_qty}`).join();
  const query = useQuery({ queryKey: ["khata", signature, state.data_ts], queryFn: () => get<Khata>("/api/khata"), placeholderData: (p) => p });
  const [replay, setReplay] = useState<number | null>(null);
  const data = query.data;
  if (!data) return <p className="p-6 font-slip">Opening the ledger…</p>;

  const row = (t: Trade) => (
    <tr key={t.id}>
      <td className="num">{dayOf(t.date)} {t.closed_ts ? hhmm(t.closed_ts) : ""}</td>
      <td><strong>{t.symbol}</strong></td>
      <td>{t.side === "LONG" ? "▲ Long" : "▼ Short"}</td>
      <td className="num">{t.filled_qty || t.qty}</td>
      <td className="num">{t.fill ? price(t.fill) : price(t.entry)}</td>
      <td className="num">{t.exit ? price(t.exit) : "—"}</td>
      <td className="num">{t.state === "CLOSED" ? signed(-t.cost).replace("−", "") : "—"}</td>
      <td className={`num font-semibold ${tone(t.net)}`}>{t.state === "CLOSED" ? signed(t.net) : "—"}</td>
      <td className="num">{t.state === "CLOSED" ? t.r.toFixed(2) : "—"}</td>
      <td>{t.state === "CLOSED" ? t.reason : `${t.state.toLowerCase()}: ${t.reason}`}{t.fixture ? " (TEST FIXTURE)" : ""}</td>
      <td>{t.filled_qty > 0 && <button type="button" className="btn !min-h-7" onClick={() => setReplay(t.id)}>Replay</button>}</td>
    </tr>
  );

  return (
    <Scroll className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="title m-0 text-3xl">The Khata <span className="hindi text-2xl text-brass">खाता</span></h1>
        <a className="btn no-underline" href={downloadUrl} download>Export CSV</a>
      </div>

      <section className="ledger rounded-sm p-4 pl-12" aria-label="Results">
        <StatsLedger stats={data.stats} />
        <p className="mb-0 text-[0.875rem]">Net of brokerage, STT, exchange, SEBI, stamp duty and GST. Synthetic prices and test fixtures are never counted.</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {data.results_viewed ? (
            <span className="stamp text-oxblood">Net results viewed</span>
          ) : (
            <button type="button" className="btn" onClick={async () => { await act("/api/khata/viewed"); void client.invalidateQueries({ queryKey: ["khata"] }); }}>
              I have read my net results
            </button>
          )}
          <span className="num">{data.paper_closed} closed paper trades on record. Live mode asks for 20; that number proves nothing about profit.</span>
        </div>
      </section>

      <section className="ledger rounded-sm p-4 pl-12" aria-label="Equity curve">
        <h2 className="title m-0 mb-2 text-xl">Equity curve</h2>
        <EquityCurve curve={data.stats.curve} />
      </section>

      <section className="ledger rounded-sm p-4 pl-12" aria-label="Open positions">
        <h2 className="title m-0 mb-2 text-xl">Open positions</h2>
        {data.open.length === 0 ? <p className="m-0">Nothing is open.</p> : (
          <div className="overflow-x-auto">
            <table className="book">
              <thead><tr><th>Stock</th><th>Side</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Last</th><th>Unrealised</th><th>State</th><th></th></tr></thead>
              <tbody>
                {data.open.map((t) => (
                  <tr key={t.id}>
                    <td><strong>{t.symbol}</strong></td><td>{t.side === "LONG" ? "▲ Long" : "▼ Short"}</td>
                    <td className="num">{t.open_qty || t.qty}</td><td className="num">{price(t.fill || t.entry)}</td><td className="num">{price(t.live_stop)}</td>
                    <td className="num">{price(t.last)}</td><td className={`num ${tone(t.unrealised)}`}>{signed(t.unrealised)}</td>
                    <td>{t.state.toLowerCase()} · {recording && t.destination === "BROKER" ? "••••" : t.destination.toLowerCase()}</td>
                    <td><button type="button" className="btn !min-h-7" onClick={() => void act(`/api/positions/${t.id}/close`)}>Close</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ledger rounded-sm p-4 pl-12" aria-label="History">
        <h2 className="title m-0 mb-2 text-xl">History</h2>
        {data.history.length === 0 ? <p className="m-0">No entries yet. Approve a slip and it will be written here.</p> : (
          <div className="overflow-x-auto">
            <table className="book">
              <thead><tr><th>Date</th><th>Stock</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Costs</th><th>Net</th><th>R</th><th>How it ended</th><th></th></tr></thead>
              <tbody>{data.history.map(row)}</tbody>
            </table>
          </div>
        )}
      </section>
      <AnimatePresence>{replay !== null && <Replay id={replay} onClose={() => setReplay(null)} />}</AnimatePresence>
    </Scroll>
  );
}
