import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Scroll } from "../components/Scroll";
import { act, get } from "../lib/api";
import { dayOf, price, rupees, signed, tone } from "../lib/format";
import { useStore } from "../lib/store";
import type { Market, StrategyCard, Trade } from "../lib/types";
import { EquityCurve } from "./Stats";

const ABOUT = {
  sweep: {
    name: "The 1992 Sweep", tag: "Real rules",
    text: "Waits for price to sweep a key level, snap back and pull into a gap. Strict, so it trades rarely.",
  },
  momentum: {
    name: "Demo Momentum", tag: "DEMO",
    text: "Buys a picked gainer (or shorts a picked loser) as soon as a candle moves its way, with a 0.4% stop. Trades often, so there is something to watch. It is not a tested edge.",
  },
};

export default function MarketView() {
  const state = useStore((s) => s.state)!;
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ["strategies"], queryFn: () => get<Market>("/api/strategies"), refetchInterval: 2000 });
  const refetch = query.refetch;
  useEffect(() => void refetch(), [state.strategy, state.data_ts, refetch]);
  const data = query.data;
  if (!data) return <p className="p-6 font-slip">Opening the market…</p>;

  const activate = async (id: StrategyCard["id"]) => {
    if (await act("/api/strategies/activate", { id })) {
      toast(`${ABOUT[id].name} is now trading on the Ring`);
      await refetch();
      navigate("/");
    }
  };

  return (
    <Scroll className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4">
      <div>
        <h1 className="title m-0 text-3xl">Strategy Market</h1>
        <p className="m-0 text-cream/90">Pick which strategy the desk follows. One trades at a time.</p>
      </div>
      {data.error && <p role="alert" className="slip p-3">The test failed: {data.error}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.cards.map((card) => {
          const about = ABOUT[card.id];
          const active = data.active === card.id;
          const s = card.stats;
          const r = card.replay;
          return (
            <article key={card.id} data-testid={`strategy-${card.id}`} aria-label={about.name}
              className={`ledger flex flex-col gap-3 rounded-sm p-4 pl-12 ${active ? "outline outline-4 outline-taxi" : ""}`}>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="title m-0 text-2xl">{about.name}</h2>
                <span className="stamp text-oxblood">{about.tag}</span>
                {active && <span className="rounded-sm bg-ink px-2 py-0.5 font-semibold text-taxi">● Trading now</span>}
              </div>
              <p className="m-0">{about.text}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-red" disabled={active} onClick={() => void activate(card.id)}>
                  {active ? "In use" : "Use this strategy"}
                </button>
                <button type="button" className="btn" disabled={!!data.running}
                  onClick={async () => { await act("/api/strategies/test", { id: card.id }); void refetch(); }}>
                  Test on last 5 sessions
                </button>
                {data.running === card.id && <span role="status" className="num self-center">Session {data.done} of {data.total}…</span>}
              </div>

              <section aria-label={`${about.name} trades so far`}>
                <h3 className="m-0 font-slip text-lg">Your trades so far</h3>
                <Figures net={s.net} trades={s.trades} wins={s.wins} losses={s.losses} costs={s.costs} />
                {card.open.length + card.recent.length === 0
                  ? <p className="m-0">No trades yet. {active ? "Press Next setup on the Ring." : "Switch it on to start."}</p>
                  : <TradeRows trades={[...card.open, ...card.recent]} />}
              </section>

              {r && (
                <section aria-label={`${about.name} test result`} data-testid={`result-${card.id}`}>
                  <h3 className="m-0 font-slip text-lg">Test: {dayOf(r.start)} to {dayOf(r.end)}</h3>
                  <Figures net={r.stats.net} trades={r.stats.trades} wins={r.stats.wins} losses={r.stats.losses} costs={r.stats.costs} />
                  <EquityCurve curve={r.stats.curve} />
                </section>
              )}
            </article>
          );
        })}
      </div>
      <p className="slip m-0 p-3">
        Demo trades are labelled DEMO, can never reach a real broker, and are left out of your Khata results and the live-trading count.
        Losses are shown as they happen; no result here predicts the future.
      </p>
    </Scroll>
  );
}

function Figures({ net, trades, wins, losses, costs }: { net: number; trades: number; wins: number; losses: number; costs: number }) {
  return (
    <p className="m-0 flex flex-wrap items-baseline gap-x-5">
      <span>Profit / loss <strong className={`num text-2xl ${tone(net)}`}>{signed(net)}</strong></span>
      <span className="num">{trades} closed · <span className="up">{wins} profit</span> · <span className="down">{losses} loss</span></span>
      <span className="num">costs {rupees(costs)}</span>
    </p>
  );
}

function TradeRows({ trades }: { trades: Trade[] }) {
  return (
    <div className="max-h-72 overflow-auto">
      <table className="book">
        <thead><tr><th>Stock</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Profit / loss</th></tr></thead>
        <tbody>
          {trades.map((t) => {
            const open = t.state !== "CLOSED";
            return (
              <tr key={t.id}>
                <td><strong>{t.symbol}</strong></td>
                <td>{t.side === "LONG" ? "▲ Buy" : "▼ Short"}</td>
                <td className="num">{t.filled_qty || t.qty}</td>
                <td className="num">{price(t.fill || t.entry)}</td>
                <td className="num">{open ? "open" : price(t.exit)}</td>
                <td className={`num font-semibold ${tone(open ? t.unrealised : t.net)}`}>{t.state === "WORKING" ? "waiting" : signed(open ? t.unrealised : t.net)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
