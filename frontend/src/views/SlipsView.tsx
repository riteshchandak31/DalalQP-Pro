import { AnimatePresence } from "motion/react";
import { ReplayBar } from "../components/ReplayBar";
import { SlipCard } from "../components/SlipCard";
import { signed, tone } from "../lib/format";
import { useStore } from "../lib/store";
import type { Trade } from "../lib/types";

function Spike({ title, hint, trades }: { title: string; hint: string; trades: Trade[] }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="title m-0 mb-2 text-xl text-taxi">{title} <span className="num text-cream">{trades.length}</span></h2>
      {trades.length === 0 && <p className="m-0 border border-dashed border-brass/70 p-3">{hint}</p>}
      <div className="flex flex-col gap-3">
        <AnimatePresence initial={false}>{trades.map((t) => <SlipCard key={t.id} trade={t} />)}</AnimatePresence>
      </div>
    </section>
  );
}

export default function SlipsView() {
  const state = useStore((s) => s.state)!;
  const by = (...states: string[]) => state.trades.filter((t) => states.includes(t.state));
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-4 px-4 py-2">
        <h1 className="title m-0 text-3xl">Trade Slips</h1>
        <p className="m-0">Approval mode is the default: nothing is sent until you approve. Paper orders fill only when price trades through the limit.</p>
        <span className={`num ml-auto text-lg ${tone(state.day_pnl)}`}>Today, net {signed(state.day_pnl)}</span>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-4 pb-4 md:grid-cols-2 xl:grid-cols-4">
        <Spike title="Waiting for you" hint="No slip is waiting. Press Next setup in the replay bar to find one." trades={by("PENDING")} />
        <Spike title="Order resting" hint="Approved orders wait here until price trades through the entry." trades={by("WORKING")} />
        <Spike title="In the market" hint="No open position." trades={by("OPEN")} />
        <Spike title="Finished today" hint="Closed, torn and expired slips collect here." trades={[...state.recent].reverse()} />
      </div>
      <ReplayBar />
    </div>
  );
}
