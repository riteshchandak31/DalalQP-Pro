import { AnimatePresence } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { Fragment, type CSSProperties } from "react";
import { get } from "../lib/api";
import { hhmmss } from "../lib/format";
import { useStore } from "../lib/store";
import type { AgentEvent, News } from "../lib/types";
import { Modal } from "./Modal";

// In pipeline order. Only Second Opinion can use AI; the others are fixed rules.
// `face` is the character, `prop` the tool it works with and `move` how that tool animates.
export const DESK = [
  { name: "Price Feed", face: "🧑‍💻", prop: "📡", move: "beam", does: "I fetch prices", job: "Fetches prices and checks their freshness" },
  { name: "Stock Picker", face: "🧐", prop: "📋", move: "flip", does: "I pick 10 stocks", job: "Ranks the market and picks the strongest 5 and weakest 5" },
  { name: "News Reader", face: "🤓", prop: "📰", move: "flip", does: "I read headlines", job: "Scores recent headlines; good or bad news raises or lowers a setup score" },
  { name: "Chart Marker", face: "🧑‍🎨", prop: "✏️", move: "scribble", does: "I draw levels", job: "Marks levels, fair value gaps and Fibonacci zones" },
  { name: "Setup Hunter", face: "🕵️", prop: "🔍", move: "search", does: "I hunt setups", job: "Finds sweeps and confirms complete setups" },
  { name: "Second Opinion", face: "🧑‍⚖️", prop: "⚖️", move: "weigh", does: "I double-check", job: "Second opinion: AI if a key is set, otherwise written rules" },
  { name: "Risk Guard", face: "💂", prop: "🛡️", move: "guard", does: "I limit risk", job: "Sizes the trade and applies every risk limit; can veto anything" },
  { name: "Order Desk", face: "🧑‍💼", prop: "📨", move: "send", does: "I place orders", job: "Sends orders and manages positions" },
];

const TONE: Record<string, "done" | "warn" | "stop" | "idle"> = {
  done: "done", filled: "done", closed: "done", placed: "done", info: "warn", warn: "warn", veto: "stop", alert: "stop", rejected: "stop", idle: "idle",
};
const TAG = { done: "Done", warn: "Note", stop: "Blocked", idle: "Waiting" };

const MOOD = { done: "✅", warn: "❗", stop: "✋", idle: "" };

/** The eight desk members as characters handing work down one line, with the user's decision where it happens. */
export function DeskBar() {
  const state = useStore((s) => s.state);
  const set = useStore((s) => s.set);
  const waiting = state?.trades.filter((t) => t.state === "PENDING").length ?? 0;
  return (
    <div data-tour="desk" className="pipeline flex items-stretch overflow-x-auto px-2 pb-1.5 pt-2" aria-label="The desk, in the order it works">
      {DESK.map((m, i) => {
        const e: AgentEvent | undefined = state?.agents?.[m.name];
        const tone = e ? TONE[e.status] ?? "done" : "idle";
        const opinion = m.name === "Second Opinion" && tone !== "idle";
        const mood = opinion ? (tone === "stop" ? "👎" : "👍") : MOOD[tone];
        // every animation keyed on the timestamp plays once per real event, one member after another
        const wait = { "--wait": `${i * 110}ms` } as CSSProperties;
        return (
          <Fragment key={m.name}>
            {m.name === "Order Desk" && (
              <>
                <span className="pipe" aria-hidden />
                <div className={`you ${waiting ? "you-turn" : ""}`} role="status" aria-label={state?.auto ? "Automation decides" : waiting ? "Your turn to approve" : "Your approval step"}>
                  <span className="you-face" aria-hidden>{state?.auto ? "🤖" : waiting ? "🙋" : "🧑"}</span>
                  <strong>{state?.auto ? "Auto" : "You"}</strong>
                  <span>{state?.auto ? "score 75+" : waiting ? `${waiting} to decide` : "approve"}</span>
                </div>
              </>
            )}
            {i > 0 && (
              <span className="pipe" aria-hidden>
                {e && <span key={e.timestamp} className="packet" style={wait}>📄</span>}
              </span>
            )}
            <button type="button" onClick={() => set({ drawer: m.name })} className={`agent agent-${tone}`} style={{ "--beat": `${i * -0.37}s` } as CSSProperties}>
              {e && <span key={e.timestamp} className="agent-flash" style={wait} aria-hidden />}
              <span className="portrait" aria-hidden>
                <span className="bob">
                  <span key={e?.timestamp ?? "idle"} className={e ? "hop" : "asleep"} style={wait}>{m.face}</span>
                </span>
                <span key={`p${e?.timestamp}`} className={`prop ${e ? `prop-${m.move}` : ""}`} style={wait}>{m.prop}</span>
                {e ? <span key={`m${e.timestamp}`} className="mood" style={wait}>{mood}</span> : <span className="zzz">💤</span>}
              </span>
              <span className="w-full truncate text-center font-semibold text-cream">{m.name}</span>
              <span className="bubble">
                {e && <span key={`d${e.timestamp}`} className="typing" style={wait} aria-hidden><i /><i /><i /></span>}
                <span key={e?.timestamp ?? "idle"} className={`line-clamp-2 ${e ? "said" : ""}`} style={wait} title={e?.summary}>
                  <strong className="agent-tag">{!e ? "Waiting" : opinion ? (tone === "stop" ? "Says skip" : "Says take") : TAG[tone]}</strong>{" "}
                  {e?.summary ?? m.does}
                </span>
              </span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

export function DeskDrawer() {
  const name = useStore((s) => s.drawer);
  const latest = useStore((s) => (s.drawer ? s.state?.agents[s.drawer] : undefined));
  const set = useStore((s) => s.set);
  const history = useQuery({
    queryKey: ["events", name, latest?.timestamp],
    queryFn: () => get<{ events: AgentEvent[] }>("/api/events"),
    enabled: !!name,
  });
  const member = DESK.find((m) => m.name === name);
  const past = (history.data?.events ?? []).filter((e) => e.agent === name).slice(-8).reverse();
  return (
    <AnimatePresence>
      {member && (
        <Modal label={member.name} onClose={() => set({ drawer: null })}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="title text-2xl"><span aria-hidden>{member.face}</span> {member.name}</h2>
            <button type="button" className="btn" onClick={() => set({ drawer: null })}>Close</button>
          </div>
          <p className="font-slip">{member.job}</p>
          {latest ? (
            <div className="my-3 border-2 border-ink/50 p-3">
              <p className="m-0 font-semibold">{latest.symbol ? `${latest.symbol}: ` : ""}{latest.summary}</p>
              <p className="num m-0">{latest.status} · {latest.duration_ms} ms · {hhmmss(latest.timestamp)} IST (wall clock)</p>
              {Array.isArray(latest.data.reasons) && <ul className="mb-0">{(latest.data.reasons as string[]).map((r) => <li key={r}>{r}</li>)}</ul>}
              {typeof latest.data.plain_english === "string" && <p className="mb-0">{latest.data.plain_english}</p>}
              {typeof latest.data.main_risk === "string" && <p className="mb-0"><strong>Main risk:</strong> {latest.data.main_risk}</p>}
              {Array.isArray(latest.data.items) && (
                <ul className="mb-0 pl-4">
                  {(latest.data.items as News[]).flatMap((n) => n.headlines.map((h) => (
                    <li key={n.symbol + h.title}>
                      <strong>{n.symbol}</strong> {h.score > 0 ? "▲ good" : h.score < 0 ? "▼ bad" : "• neutral"}: {h.title} <em>({h.publisher})</em>
                    </li>
                  )))}
                </ul>
              )}
              {typeof latest.data.source === "string" && <p className="mb-0"><span className="stamp">{latest.data.source}</span></p>}
            </div>
          ) : (
            <p>Nothing to report yet. {member.name} has not acted since the app started.</p>
          )}
          {past.length > 1 && (
            <ol aria-label={`${member.name} log`} className="crt m-0 list-none p-3 text-[0.875rem]">
              {past.map((e) => (
                <li key={e.timestamp + e.summary} className="flex gap-3 py-0.5">
                  <span className="flex-none">{hhmmss(e.timestamp)}</span>
                  <span className="min-w-0 flex-1">{e.summary}</span>
                  <span className="flex-none">{Math.round(e.duration_ms)} ms</span>
                </li>
              ))}
            </ol>
          )}
        </Modal>
      )}
    </AnimatePresence>
  );
}
