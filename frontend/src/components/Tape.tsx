import { memo, useEffect, useMemo, useState } from "react";
import { hhmmss, price, tone } from "../lib/format";
import { useStore } from "../lib/store";

function Clock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return <span className="num">{hhmmss(now / 1000)} IST</span>;
}

/** Ticker of the prices actually scanned: the largest movers of the current universe. */
export const Tape = memo(function Tape() {
  const river = useStore((s) => s.state?.river);
  const status = useStore((s) => s.state?.market_status);
  const nifty = useStore((s) => s.state?.nifty_change);
  const items = useMemo(() => [...(river ?? [])].sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 40), [river]);
  const line = (copy: string) =>
    items.map((q) => (
      <span key={copy + q.symbol} className="num mr-7">
        <span className="text-cream">{q.symbol}</span> {price(q.price)}{" "}
        <span className={tone(q.change)}>{q.change >= 0 ? "▲" : "▼"}{Math.abs(q.change).toFixed(2)}%</span>
      </span>
    ));
  return (
    <div className="flex flex-col border-b border-brass/60 bg-[#0b0806] text-[0.875rem] sm:flex-row sm:items-center">
      <div className="flex flex-none flex-wrap items-baseline gap-x-3 border-brass/60 px-3 py-0.5 sm:border-r">
        <span className="font-slip text-cream">{status === "OPEN" ? "Market open" : status === "PRE-OPEN" ? "Market pre-open" : status === "WEEKEND" ? "Market closed: weekend" : status === "HOLIDAY" ? "Market closed: holiday" : "Market closed"}</span>
        <span className="text-brass"><Clock /></span>
        {nifty != null && <span className="num">Nifty 50 <span className={tone(nifty)}>{nifty >= 0 ? "▲ +" : "▼ −"}{Math.abs(nifty).toFixed(2)}%</span></span>}
      </div>
      <div className="min-w-0 flex-1 overflow-hidden whitespace-nowrap py-0.5" aria-label="Ticker tape of scanned prices">
        <div className="tape-track" style={{ animationDuration: `${Math.max(30, items.length * 3.2)}s` }}>
          <div>{line("a")}</div>
          <div aria-hidden>{line("b")}</div>
        </div>
      </div>
    </div>
  );
});
