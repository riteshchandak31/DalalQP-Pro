import { Pause, Play, SkipForward, StepForward } from "lucide-react";
import { control } from "../lib/api";
import { dayOf, hhmm } from "../lib/format";
import { useStore } from "../lib/store";

const clockAt = (bar: number) => {
  const m = 9 * 60 + 15 + bar * 5;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

export function ReplayBar() {
  const state = useStore((s) => s.state);
  if (!state) return null;
  const replay = state.badge === "REPLAY" || state.badge === "SYNTHETIC";
  const r = state.replay;
  return (
    <div data-tour="replay" className="flex flex-wrap items-center gap-2 border-t border-brass/60 bg-ink/80 px-3 py-1">
      {replay && state.source === "replay" ? (
        <>
          <label className="flex items-center gap-1.5">
            <span className="font-slip">Session</span>
            <select className="field-dark" aria-label="Replay date" value={r.date} onChange={(e) => void control("date", e.target.value)}>
              {r.sessions.map((d) => <option key={d} value={d}>{dayOf(d)}</option>)}
            </select>
          </label>
          <button type="button" className="btn min-w-[5.6rem]" onClick={() => void control(r.playing ? "pause" : "play")}>
            {r.playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
            {r.playing ? "Pause" : "Play"}
          </button>
          <button type="button" className="btn btn-dark" title="Step one candle (right arrow)" onClick={() => void control("step")}>
            <StepForward size={15} aria-hidden /> Step
          </button>
          <div role="group" aria-label="Replay speed" className="flex gap-1">
            {[1, 10, 60, 300].map((x) => (
              <button key={x} type="button" className="btn btn-dark num !px-2" aria-pressed={r.speed === x} onClick={() => void control("speed", x)}>{x}x</button>
            ))}
          </div>
          <button type="button" className="btn btn-dark" title="Play forward to the next setup (J)" onClick={() => void control(r.searching ? "pause" : "jump")}>
            <SkipForward size={15} aria-hidden /> {r.searching ? "Stop searching" : "Next setup"}
          </button>
          <div className="flex min-w-[12rem] flex-1 items-center gap-2">
            <span className="num" data-testid="replay-clock">{clockAt(r.bar)}</span>
            <div className="h-2 flex-1 border border-brass bg-black/40" role="progressbar" aria-label="Session progress" aria-valuenow={r.bar} aria-valuemin={0} aria-valuemax={r.bars}>
              <div className="h-full bg-taxi transition-[width] duration-200" style={{ width: `${(r.bar / r.bars) * 100}%` }} />
            </div>
            <span className="num">15:30</span>
          </div>
        </>
      ) : (
        <span className="font-slip">
          {state.badge === "LIVE" ? "Live market from Angel One" : "Delayed prices from Yahoo, polled once a minute. Paper orders only."}
          {state.data_ts ? ` · last candle ${hhmm(state.data_ts)} IST` : ""}
        </span>
      )}
    </div>
  );
}
