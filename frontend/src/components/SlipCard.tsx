import { motion } from "motion/react";
import { useState } from "react";
import { Link } from "react-router";
import { act } from "../lib/api";
import { price, rupees, signed, tone } from "../lib/format";
import { play } from "../lib/sound";
import { useStore } from "../lib/store";
import type { Trade } from "../lib/types";

const candlesLeft = (t: Trade) => Math.ceil(t.seconds_left / 300);

export function SlipCard({ trade: t, compact }: { trade: Trade; compact?: boolean }) {
  const [effect, setEffect] = useState<"" | "stamp" | "tear">("");
  const [busy, setBusy] = useState(false);
  const reduce = useStore((s) => s.prefs.reduceMotion);

  const approve = async () => {
    setBusy(true);
    const ok = await act(`/api/slips/${t.id}/approve`);
    if (ok) {
      play("stamp");
      setEffect("stamp");
      window.setTimeout(() => setEffect(""), 900); // the ink must not sit on the figures
    }
    setBusy(false);
  };
  const tear = async () => {
    setBusy(true);
    setEffect("tear");
    play("paper");
    await new Promise((r) => setTimeout(r, reduce ? 0 : 420));
    if (!(await act(`/api/slips/${t.id}/tear`))) setEffect("");
    setBusy(false);
  };

  const body = (
    <div className="px-3.5 py-3.5 text-[0.875rem]">
      <div className="flex items-center justify-between gap-2">
        <Link to={`/chart/${encodeURIComponent(t.symbol)}`} className="text-lg text-ink underline decoration-ink/40 underline-offset-2">{t.symbol}</Link>
        <span className={`stamp ${t.side === "LONG" ? "text-[#14603a]" : "text-[#9a2a1c]"}`}>{t.side === "LONG" ? "▲ Buy" : "▼ Short"}</span>
      </div>
      <dl className="num m-0 mt-1 grid grid-cols-[auto_1fr_auto_1fr] gap-x-2">
        <dt>Qty</dt><dd className="m-0 text-right font-semibold">{t.filled_qty || t.qty}</dd>
        <dt>Entry</dt><dd className="m-0 text-right font-semibold">{price(t.fill || t.entry)}</dd>
        <dt>Stop</dt><dd className="m-0 text-right">{price(t.live_stop)}</dd>
        <dt>T1</dt><dd className="m-0 text-right">{t.split[0] ? price(t.t1) : "—"}</dd>
        <dt>T2</dt><dd className="m-0 text-right">{price(t.t2)}</dd>
        <dt>T3</dt><dd className="m-0 text-right">{t.split[2] ? price(t.t3) : "—"}</dd>
        <dt>At risk</dt><dd className="m-0 text-right">{rupees(t.risk)}</dd>
        <dt>Costs≈</dt><dd className="m-0 text-right">{rupees(t.costs_estimate)}</dd>
      </dl>
      <p className="m-0 mt-1">Setup score <strong className="num">{t.score}</strong> of 100 · {t.demo ? t.level : `${t.level} sweep`}</p>
      {t.news && t.news.headlines.length > 0 && (
        <p className="m-0 mt-1" data-testid="slip-news">
          <strong>News {t.news_points > 0 ? `helps this ${t.side === "LONG" ? "buy" : "short"} (+${t.news_points})` : t.news_points < 0 ? `is against it (${t.news_points})` : "is neutral"}:</strong> {t.news.headlines[0].title}
        </p>
      )}
      {!compact && (
        <p className="num m-0 text-[0.875rem]">
          {Object.entries(t.parts).map(([k, v]) => `${k} ${v}`).join(" · ")}
        </p>
      )}
      <p className="m-0 mt-1">
        <strong>Second opinion ({t.review.source === "AI" ? "AI" : "rules"}): {t.review.decision === "APPROVE" ? "take it" : "skip it"}.</strong>{" "}
        {!compact && t.review.plain_english}
      </p>

      {t.state === "PENDING" && (
        <>
          <p className="m-0 mt-1" data-testid="countdown">Expires in <strong className="num">{candlesLeft(t)}</strong> candle{candlesLeft(t) === 1 ? "" : "s"} ({Math.round(t.seconds_left / 60)} market min)</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn flex-1" disabled={busy} onClick={() => void approve()}>Approve</button>
            <button type="button" className="btn btn-red flex-1" disabled={busy} onClick={() => void tear()}>Tear up</button>
          </div>
        </>
      )}
      {t.state === "WORKING" && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="stamp text-oxblood">Order resting</span>
          <button type="button" className="btn" onClick={() => void act(`/api/slips/${t.id}/tear`)}>Cancel order</button>
        </div>
      )}
      {t.state === "OPEN" && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span>Open {t.open_qty} at {price(t.last)} <strong className={`num ${tone(t.unrealised)}`}>{signed(t.unrealised)}</strong></span>
          <button type="button" className="btn" onClick={() => void act(`/api/positions/${t.id}/close`)}>Close</button>
        </div>
      )}
      {!["PENDING", "WORKING", "OPEN"].includes(t.state) && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="stamp text-oxblood">{t.state.toLowerCase()}</span>
          {t.state === "CLOSED" ? <strong className={`num ${tone(t.net)}`}>net {signed(t.net)}</strong> : <span>{t.reason}</span>}
        </div>
      )}
      {(t.fixture || t.destination === "BROKER") && <p className="m-0 mt-1 font-bold text-oxblood">{t.demo ? "DEMO TRADE: not counted in your results" : t.fixture ? "TEST FIXTURE" : "REAL MONEY"}</p>}
    </div>
  );

  return (
    <motion.article layout="position" aria-label={`Trade slip ${t.symbol}`} data-testid="slip" data-state={t.state} className="relative flex-none"
      initial={{ opacity: 0, y: -18, rotate: -1.5 }}
      animate={effect === "stamp" && !reduce ? { opacity: 1, y: 0, rotate: 0, x: [0, -5, 4, -2, 0] } : { opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 0.32 }}>
      {effect === "tear" && !reduce ? (
        <div className="relative">
          <div className="invisible">{body}</div>
          {[-1, 1].map((side) => (
            <motion.div key={side} aria-hidden className="slip absolute inset-0"
              style={{ clipPath: side < 0 ? "polygon(0 0,52% 0,46% 22%,55% 41%,45% 63%,53% 82%,48% 100%,0 100%)" : "polygon(52% 0,100% 0,100% 100%,48% 100%,53% 82%,45% 63%,55% 41%,46% 22%)" }}
              animate={{ x: side * 46, y: 26, rotate: side * 9, opacity: 0 }} transition={{ duration: 0.42, ease: "easeIn" }}>
              {body}
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="slip">{body}</div>
      )}
      {effect === "stamp" && (
        <motion.span aria-hidden className="stamp pointer-events-none absolute right-6 top-1/2 bg-transparent text-3xl text-oxblood"
          initial={{ scale: 2.6, opacity: 0 }} animate={{ scale: 1, opacity: 0.9, filter: ["blur(3px)", "blur(0px)"] }} transition={{ duration: 0.25 }}>
          Approved
        </motion.span>
      )}
    </motion.article>
  );
}
