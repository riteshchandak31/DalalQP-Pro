import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { PriceChart } from "../components/PriceChart";
import { ReplayBar } from "../components/ReplayBar";
import { SlipCard } from "../components/SlipCard";
import { get } from "../lib/api";
import { pct, price, tone } from "../lib/format";
import { LAYERS, type Layers } from "../lib/overlay";
import { useStore } from "../lib/store";
import type { ChartData } from "../lib/types";

export default function ChartRoom() {
  const state = useStore((s) => s.state)!;
  const navigate = useNavigate();
  const params = useParams();
  const picks = [...state.lists.gainers, ...state.lists.losers];
  const symbol = params.symbol ?? state.trades[0]?.symbol ?? picks[0]?.symbol ?? state.river[0]?.symbol;
  const [layers, setLayers] = useState<Layers>(() => Object.fromEntries(LAYERS.map(([k]) => [k, true])) as Layers);
  const [why, setWhy] = useState(false);
  const signature = state.trades.concat(state.recent).map((t) => `${t.id}${t.state}${t.open_qty}`).join();
  const query = useQuery({
    queryKey: ["chart", symbol, state.data_ts, signature, state.universe, state.source],
    queryFn: () => get<ChartData>(`/api/chart/${encodeURIComponent(symbol!)}`),
    enabled: !!symbol && state.data_ts > 0,
    placeholderData: keepPreviousData,
  });
  const data = query.data?.symbol === symbol ? query.data : undefined;
  const slip = state.trades.find((t) => t.symbol === symbol);

  if (!symbol) return <p className="slip m-6 inline-block p-5">No stock to show yet. Load market data first.</p>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5">
        <select className="field-dark" aria-label="Stock" value={symbol} onChange={(e) => navigate(`/chart/${encodeURIComponent(e.target.value)}`)}>
          {picks.length > 0 && <optgroup label="Shortlist">{picks.map((r) => <option key={r.symbol} value={r.symbol}>{r.symbol}</option>)}</optgroup>}
          <optgroup label="All stocks">
            {[...state.river].sort((a, b) => a.symbol.localeCompare(b.symbol)).filter((r) => !picks.some((p) => p.symbol === r.symbol)).map((r) => <option key={r.symbol} value={r.symbol}>{r.symbol}</option>)}
          </optgroup>
        </select>
        <motion.h1 layoutId={`sym-${symbol}`} className="title m-0 text-2xl text-taxi">{symbol}</motion.h1>
        {data && (
          <>
            <span className="text-[0.875rem]">{data.name} · {data.sector}</span>
            <span className="num text-lg">₹{price(data.price)} <span className={tone(data.change)}>{pct(data.change)}</span></span>
            <span className={`stamp !mix-blend-normal ${data.side === "LONG" ? "up" : "down"}`}>{data.side === "LONG" ? "Long candidate" : "Short candidate"}</span>
          </>
        )}
        <div role="group" aria-label="Chart layers" className="ml-auto flex flex-wrap gap-1">
          {LAYERS.map(([key, label]) => (
            <button key={key} type="button" className="btn btn-dark !min-h-7 !px-2 !py-0 !text-[0.875rem]" aria-pressed={layers[key]} onClick={() => setLayers((l) => ({ ...l, [key]: !l[key] }))}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-auto lg:flex-row lg:overflow-hidden">
        <motion.div className="board relative mx-2 mb-1 min-h-[380px] flex-1 p-1 lg:min-h-0" initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.4, ease: [0.2, 0.8, 0.2, 1] }}>
          {data ? (
            <PriceChart view={data} layers={layers} levels={data.levels} range={data.opening_range} />
          ) : (
            <p role="status" className="p-4 font-slip">{query.error ? (query.error as Error).message : "Unrolling the chart…"}</p>
          )}
        </motion.div>

        <aside className="ledger flex w-full flex-none flex-col gap-2 overflow-y-auto p-3 pl-10 lg:w-[360px]" aria-label="Rule checklist">
          <div className="flex items-center justify-between gap-2">
            <h2 className="title m-0 text-lg">{why ? "Why no trade?" : "The rule book"}</h2>
            <button type="button" className="btn" aria-pressed={why} onClick={() => setWhy(!why)}>{why ? "All rules" : "Why no trade?"}</button>
          </div>
          {data && why && (
            <div data-testid="why">
              {data.veto ? <p className="m-0 text-base"><strong>The Risk Guard said no.</strong> {data.veto}.</p>
                : data.setup && !data.failed_rule ? <p className="m-0 text-base">A complete setup exists, so there is no rule to blame. It scored {data.setup.score} of 100.</p>
                : <p className="m-0 text-base">{data.reason || "This stock has not been examined yet."}{data.reason ? "." : ""}</p>}
              {data.failed_rule && <p className="m-0 mt-2">First rule that failed: <strong>{data.checks.find((c) => c.rule === data.failed_rule)?.label}</strong>. A day without a trade is a normal result.</p>}
            </div>
          )}
          {data && !why && (
            <ol className="m-0 list-none p-0">
              {data.checks.map((c) => (
                <li key={c.rule} className="flex gap-2 border-b border-ink/15 py-0.5">
                  <span aria-label={c.passed === true ? "passed" : c.passed === false ? "failed" : "not reached"} className={`w-4 flex-none font-bold ${c.passed === true ? "up" : c.passed === false ? "down" : "opacity-60"}`}>
                    {c.passed === true ? "✓" : c.passed === false ? "✗" : "·"}
                  </span>
                  <span><strong>{c.label}</strong>{c.detail && <span className="block">{c.detail}</span>}</span>
                </li>
              ))}
            </ol>
          )}
          {data?.setup && (
            <p className="num m-0 text-[0.875rem]">Setup score {data.setup.score}: {Object.entries(data.setup.parts).map(([k, v]) => `${k} ${v}`).join(", ")}. A score, not a chance of winning.</p>
          )}
          {slip && <SlipCard trade={slip} />}
        </aside>
      </div>
      <ReplayBar />
    </div>
  );
}
