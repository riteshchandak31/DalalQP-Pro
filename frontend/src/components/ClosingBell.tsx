import { BellRing } from "lucide-react";
import { act } from "../lib/api";
import { useStore } from "../lib/store";
import { HoldButton } from "./HoldButton";

/** The kill switch. Hold 1.5 s to ring it; hold again to release. */
export function ClosingBell() {
  const on = useStore((s) => s.state?.kill.on ?? false);
  return (
    <div data-tour="bell">
      <HoldButton
        key={String(on)}
        label={on ? "Hold for one and a half seconds to release the kill switch" : "Hold for one and a half seconds to ring the Closing Bell: the kill switch"}
        onConfirm={() => void act("/api/kill", { action: on ? "release" : "engage" })}
        className={`btn ${on ? "" : "btn-red"} min-w-[8.6rem]`}
      >
        <BellRing size={16} aria-hidden />
        {on ? "Hold to release" : "Closing Bell"}
      </HoldButton>
    </div>
  );
}

export function KillReport() {
  const kill = useStore((s) => s.state?.kill);
  if (!kill?.on) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-oxblood px-4 py-1.5 text-cream">
      <strong className="title text-base">The Closing Bell has rung</strong>
      <span>New entries are blocked and automation is off.</span>
      {kill.results.length === 0 && <span>Nothing was open.</span>}
      {kill.results.map((r) => (
        <span key={r.id} className="num">
          {r.ok ? "✓" : "✗"} {r.symbol}: {r.message}
          {!r.ok && " (retrying)"}
        </span>
      ))}
    </div>
  );
}
