import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useNavigate } from "react-router";
import { act, control } from "../lib/api";
import { play } from "../lib/sound";
import { useStore } from "../lib/store";
import { Modal } from "./Modal";
import { ROOMS } from "./TopBar";

const SHORTCUTS: [string, string][] = [
  ["Ctrl / Cmd + K", "Commands"], ["Space", "Play or pause replay"], ["→", "Step one candle"], ["J", "Jump to next setup"],
  ["1 to 8", "Go to a room"], ["R", "Recording mode"], ["M", "Sound on or off"], ["T", "Guided tour"], ["?", "This list"],
  ["Hold the bell 1.5 s", "Kill switch"],
];

export function useShortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.set({ palette: !s.palette });
        return;
      }
      const el = e.target as HTMLElement;
      const typing = el.closest("input, textarea, select, [cmdk-root], [role=dialog]");
      if (typing || e.ctrlKey || e.metaKey || e.altKey || s.opening || !s.state?.intro.support) return;
      const key = e.key.toLowerCase();
      if (key === " " && !el.closest("button, a")) {
        e.preventDefault();
        void control(s.state.replay.playing ? "pause" : "play");
      } else if (key === "arrowright" && !el.closest("[role=group]")) void control("step");
      else if (key === "j") void control("jump");
      else if (key === "r") s.set({ recording: !s.recording });
      else if (key === "m") {
        s.setPrefs({ sound: !s.prefs.sound });
        play("key");
      } else if (key === "t") {
        navigate("/");
        s.set({ tour: true });
      } else if (key === "?") s.set({ help: true });
      else if (/^[1-8]$/.test(key)) navigate(ROOMS[Number(key) - 1].to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}

export function Palette() {
  const { palette, set, state, recording, prefs, setPrefs } = useStore();
  const navigate = useNavigate();
  if (!palette) return null;
  const run = (fn: () => void) => () => {
    set({ palette: false });
    fn();
  };
  return (
    <Modal label="Command palette" onClose={() => set({ palette: false })}>
      <Command label="Commands">
        <Command.Input autoFocus placeholder="Type a command or a stock symbol…" />
        <Command.List>
          <Command.Empty>No such command.</Command.Empty>
          <Command.Group heading="Rooms">
            {ROOMS.map((r) => <Command.Item key={r.to} onSelect={run(() => navigate(r.to))}>Go to {r.label}</Command.Item>)}
          </Command.Group>
          <Command.Group heading="Replay">
            <Command.Item onSelect={run(() => void control(state?.replay.playing ? "pause" : "play"))}>{state?.replay.playing ? "Pause" : "Play"} replay</Command.Item>
            <Command.Item onSelect={run(() => void control("step"))}>Step one candle</Command.Item>
            <Command.Item onSelect={run(() => void control("jump"))}>Jump to next setup</Command.Item>
          </Command.Group>
          <Command.Group heading="Desk">
            <Command.Item onSelect={run(() => set({ autoAsk: true }))}>Automation…</Command.Item>
            <Command.Item onSelect={run(() => setPrefs({ sound: !prefs.sound }))}>Sound {prefs.sound ? "off" : "on"}</Command.Item>
            <Command.Item onSelect={run(() => set({ recording: !recording }))}>Recording mode {recording ? "off" : "on"}</Command.Item>
            <Command.Item onSelect={run(() => { navigate("/"); set({ tour: true }); })}>Guided tour</Command.Item>
            <Command.Item onSelect={run(() => set({ opening: true }))}>Replay the opening</Command.Item>
            <Command.Item onSelect={run(() => set({ help: true }))}>Keyboard shortcuts</Command.Item>
          </Command.Group>
          <Command.Group heading="Stocks">
            {state?.river.map((s) => <Command.Item key={s.symbol} onSelect={run(() => navigate(`/chart/${encodeURIComponent(s.symbol)}`))}>{s.symbol}</Command.Item>)}
          </Command.Group>
        </Command.List>
      </Command>
    </Modal>
  );
}

export function Help() {
  const { help, set } = useStore();
  if (!help) return null;
  return (
    <Modal label="Keyboard shortcuts" onClose={() => set({ help: false })}>
      <h2 className="title text-2xl">Keyboard shortcuts</h2>
      <table className="book">
        <tbody>{SHORTCUTS.map(([k, v]) => <tr key={k}><td className="num font-semibold">{k}</td><td>{v}</td></tr>)}</tbody>
      </table>
      <div className="mt-3 text-right"><button type="button" className="btn" onClick={() => set({ help: false })}>Close</button></div>
    </Modal>
  );
}

const STEPS = [
  { target: "badge", title: "Know what you are looking at", text: "This badge always says whether prices are REPLAY, DELAYED, LIVE or SYNTHETIC, with the data time in IST." },
  { target: "river", title: "The Money River", text: "Wider water means more activity: turnover × relative volume × size of the move. It is activity, not actual buy or sell orders." },
  { target: "replay", title: "Replay a real session", text: "Play, step one candle, change speed, or jump straight to the next setup." },
  { target: "desk", title: "Eight steps, left to right", text: "Each lights up only when it has really done something. 'You' glows when a trade needs your decision. Click a step for its reasoning." },
  { target: "slips", title: "Trade slips", text: "A complete setup arrives here as a slip. Approve it, tear it up, or let it expire." },
  { target: "bell", title: "The Closing Bell", text: "Hold it for 1.5 seconds to block new entries, cancel orders, close positions and switch automation off." },
];

export function Tour() {
  const { tour, set } = useStore();
  const [i, setI] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!tour) return;
    const measure = () => setBox(document.querySelector(`[data-tour="${STEPS[i].target}"]`)?.getBoundingClientRect() ?? null);
    measure();
    const id = window.setTimeout(measure, 350);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("resize", measure);
    };
  }, [tour, i]);
  if (!tour) return null;
  const finish = () => {
    setI(0);
    set({ tour: false });
    void act("/api/intro", { tour: true });
  };
  const step = STEPS[i];
  const w = Math.min(340, window.innerWidth - 24);
  const below = box ? box.bottom + 200 < window.innerHeight : true;
  const inside = box && box.height > window.innerHeight * 0.5;
  const left = box ? Math.max(12, Math.min(window.innerWidth - w - 12, box.left + box.width / 2 - w / 2)) : 12;
  const top = !box ? 80 : inside ? box.top + box.height / 2 - 90 : below ? box.bottom + 12 : Math.max(12, box.top - 200);
  return (
    <div className="fixed inset-0 z-[55]" role="dialog" aria-label="Guided tour">
      {box && (
        <motion.div className="pointer-events-none fixed rounded border-[3px] border-taxi" style={{ boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.62)" }}
          initial={false} animate={{ left: box.left - 4, top: box.top - 4, width: box.width + 8, height: box.height + 8 }} transition={{ duration: 0.3 }} />
      )}
      <AnimatePresence mode="wait">
        <motion.div key={i} className="slip fixed p-4" style={{ left, top, width: w }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <p className="m-0 text-[0.875rem]">Step {i + 1} of {STEPS.length}</p>
          <h3 className="title my-1 text-lg">{step.title}</h3>
          <p className="m-0 font-sans">{step.text}</p>
          <div className="mt-3 flex justify-between gap-2">
            <button type="button" className="btn" onClick={finish}>Skip tour</button>
            <span className="flex gap-2">
              {i > 0 && <button type="button" className="btn" onClick={() => setI(i - 1)}>Back</button>}
              <button type="button" className="btn btn-red" autoFocus onClick={() => (i === STEPS.length - 1 ? finish() : setI(i + 1))}>
                {i === STEPS.length - 1 ? "Done" : "Next"}
              </button>
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
