import { AnimatePresence, motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { get } from "../lib/api";
import { hhmmss } from "../lib/format";
import { useStore } from "../lib/store";
import type { AgentEvent } from "../lib/types";
import { Modal } from "./Modal";

export const DESK = [
  { name: "Runner", job: "Fetches prices and checks their freshness" },
  { name: "Crier", job: "Ranks the market and calls the top 5 and bottom 5" },
  { name: "Draughtsman", job: "Marks levels, fair value gaps and Fibonacci zones" },
  { name: "Hound", job: "Finds sweeps and confirms complete setups" },
  { name: "Old Hand", job: "Second opinion: AI if a key is set, otherwise written rules" },
  { name: "Muneem", job: "Risk manager; can veto anything" },
  { name: "Jobber", job: "Sends orders and manages positions" },
];

const LAMP: Record<string, string> = { done: "on", filled: "on", closed: "on", placed: "on", info: "amber", warn: "amber", veto: "red", alert: "red", rejected: "red", idle: "" };

export function DeskBar() {
  const agents = useStore((s) => s.state?.agents);
  const set = useStore((s) => s.set);
  return (
    <div data-tour="desk" className="flex gap-1.5 overflow-x-auto px-2 py-1.5" aria-label="The desk">
      {DESK.map((m) => {
        const e: AgentEvent | undefined = agents?.[m.name];
        return (
          <button key={m.name} type="button" onClick={() => set({ drawer: m.name })}
            className="board relative min-w-[11.5rem] flex-1 cursor-pointer px-2.5 py-1 text-left transition-[filter] duration-200 hover:brightness-125">
            {/* flashes once for each real event from this member */}
            <motion.span key={e?.timestamp ?? 0} className="pointer-events-none absolute inset-0 bg-taxi"
              initial={{ opacity: e ? 0.35 : 0 }} animate={{ opacity: 0 }} transition={{ duration: 0.45 }} />
            <span className="flex items-center gap-2">
              <span className={`lamp ${e ? LAMP[e.status] ?? "on" : ""}`} aria-hidden />
              <span className="title whitespace-nowrap text-[0.95rem] text-cream">The {m.name}</span>
              {e && <span className="num ml-auto hidden whitespace-nowrap text-[0.875rem] text-brass min-[1600px]:inline">{e.duration_ms ? `${Math.round(e.duration_ms)} ms` : e.status}</span>}
            </span>
            <span className="block truncate text-[0.875rem] text-cream/90">{e?.summary ?? "Waiting"}</span>
          </button>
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
        <Modal label={`The ${member.name}`} onClose={() => set({ drawer: null })}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="title text-2xl">The {member.name}</h2>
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
              {typeof latest.data.source === "string" && <p className="mb-0"><span className="stamp">{latest.data.source}</span></p>}
            </div>
          ) : (
            <p>Nothing to report yet. The {member.name} has not acted since the app started.</p>
          )}
          {past.length > 1 && (
            <ol aria-label={`${member.name}'s log`} className="crt m-0 list-none p-3 text-[0.875rem]">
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
