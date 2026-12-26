import { AreaSeries, ColorType, createChart, type Time } from "lightweight-charts";
import { useEffect, useRef } from "react";
import { rupees, signed, tone } from "../lib/format";
import type { Stats } from "../lib/types";

export function StatsLedger({ stats }: { stats: Stats }) {
  const none = "—";
  const rows: [string, string, string?][] = [
    ["Net result", signed(stats.net), tone(stats.net)],
    ["Gross before costs", signed(stats.gross), tone(stats.gross)],
    ["Costs paid", rupees(stats.costs)],
    ["Closed trades", String(stats.trades)],
    ["Win rate", stats.win_rate == null ? none : `${stats.win_rate}% (${stats.wins} won, ${stats.losses} lost)`],
    ["Average R", stats.avg_r == null ? none : `${stats.avg_r > 0 ? "+" : ""}${stats.avg_r}`, tone(stats.avg_r ?? 0)],
    ["Profit factor", stats.profit_factor == null ? none : String(stats.profit_factor)],
    ["Maximum drawdown", rupees(stats.max_drawdown)],
  ];
  return (
    <dl className="m-0 grid grid-cols-2 gap-x-6 sm:grid-cols-4">
      {rows.map(([label, value, cls], i) => (
        <div key={label} className="border-b border-ink/25 py-1">
          <dt className="font-slip text-[0.875rem]">{label}</dt>
          <dd className={`num m-0 font-semibold ${i === 0 ? "text-2xl" : "text-lg"} ${cls ?? ""}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EquityCurve({ curve }: { curve: Stats["curve"] }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!curve.length) return;
    const chart = createChart(host.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#17110d", fontFamily: "'IBM Plex Mono', monospace", fontSize: 14 },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(13,51,44,0.18)" } },
      rightPriceScale: { borderColor: "#17110d" },
      timeScale: { borderColor: "#17110d" },
    });
    const series = chart.addSeries(AreaSeries, { lineColor: "#0d332c", topColor: "rgba(13,51,44,0.3)", bottomColor: "rgba(13,51,44,0.02)", lineWidth: 2 });
    let last = 0;
    series.setData(curve.map((p) => {
      last = Math.max(last + 1, p.ts + 19800);
      return { time: last as Time, value: p.equity };
    }));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [curve]);
  if (!curve.length) return <p className="m-0">The equity curve appears after the first closed trade.</p>;
  return <div ref={host} className="h-56 w-full" role="img" aria-label="Equity curve" />;
}
