import { BookOpen, Command, Disc, FlaskConical, Phone, Settings2, StickyNote, Volume2, VolumeX, Waves, CandlestickChart, Power, Store } from "lucide-react";
import { NavLink } from "react-router";
import { stampIST } from "../lib/format";
import { useStore } from "../lib/store";
import { ClosingBell } from "./ClosingBell";

export const ROOMS = [
  { to: "/", label: "The Ring", icon: Waves },
  { to: "/chart", label: "Chart Room", icon: CandlestickChart },
  { to: "/slips", label: "Slips", icon: StickyNote },
  { to: "/khata", label: "Khata", icon: BookOpen },
  { to: "/records", label: "Records", icon: FlaskConical },
  { to: "/trunk", label: "Trunk Call", icon: Phone },
  { to: "/settings", label: "Settings", icon: Settings2 },
  { to: "/market", label: "Strategies", icon: Store },
];

const BADGE: Record<string, string> = {
  REPLAY: "bg-taxi text-ink",
  DELAYED: "bg-cream text-ink",
  LIVE: "bg-phosphor text-ink",
  SYNTHETIC: "bg-signal text-ink",
};

export function TopBar() {
  const { state, recording, prefs, setPrefs, set } = useStore();
  const waiting = state?.trades.filter((t) => t.state === "PENDING").length ?? 0;
  return (
    <header className="z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b-2 border-brass bg-ink/95 px-3 py-1.5">
      <NavLink to="/" className="flex items-baseline gap-2 no-underline">
        <span className="title text-[1.25rem] leading-none text-cream">Dalal Pilot <span className="text-taxi">’92</span></span>
        <span className="hidden text-[0.875rem] font-semibold tracking-wide text-brass sm:inline">SUMEDHHKUMAR.ai</span>
      </NavLink>

      <div className="flex items-center gap-2" data-tour="badge">
        {state && <span className={`rounded-sm px-2 py-0.5 text-[0.875rem] font-bold tracking-widest ${BADGE[state.badge]}`}>{state.badge}</span>}
        <span className="num text-[0.875rem]" title="Time of the newest data on screen">{stampIST(state?.data_ts ?? 0)}</span>
        {state?.fixture && <span className="rounded-sm border border-signal px-1.5 text-[0.875rem] font-bold text-cream">TEST FIXTURE</span>}
      </div>

      <nav aria-label="Rooms" className="order-last flex w-full gap-0.5 overflow-x-auto 2xl:order-none 2xl:mx-auto 2xl:w-auto">
        {ROOMS.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"}
            className={({ isActive }) => `flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2.5 py-1 text-[0.875rem] no-underline transition-colors ${isActive ? "bg-brass font-semibold text-ink" : "text-cream hover:bg-white/10"}`}>
            <Icon size={15} aria-hidden />
            {label}
            {to === "/slips" && waiting > 0 && <span className="num rounded-full bg-taxi px-1.5 text-ink">{waiting}</span>}
          </NavLink>
        ))}
      </nav>

      <div className="ml-auto flex flex-wrap items-center gap-2 2xl:ml-0">
        <span data-testid="destination" title="Where approved orders go"
          className={`rounded-sm border-2 px-2 py-0.5 text-[0.875rem] font-bold tracking-wider ${state?.destination === "BROKER" ? "border-cream bg-oxblood text-cream" : "border-phosphor text-phosphor"}`}>
          {state?.destination === "BROKER" ? "REAL MONEY" : "PAPER"}
        </span>
        <button type="button" className="btn btn-dark" aria-pressed={state?.auto ?? false}
          title={state?.auto ? "Automation is on. Click to switch it off." : "Automation is off. Click to switch it on."}
          onClick={() => set({ autoAsk: true })}>
          <span className={`lamp ${state?.auto ? "amber" : ""}`} aria-hidden />
          {state?.auto ? "AUTO" : "Manual"}
          <Power size={13} aria-hidden />
        </button>
        <button type="button" className="btn btn-dark !px-2" aria-label={prefs.sound ? "Turn sound off" : "Turn sound on"} title="Sound (M)"
          aria-pressed={prefs.sound} onClick={() => setPrefs({ sound: !prefs.sound })}>
          {prefs.sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
        <button type="button" className="btn btn-dark !px-2" aria-label="Recording mode" title="Recording mode (R)" aria-pressed={recording} onClick={() => set({ recording: !recording })}>
          <Disc size={16} />
        </button>
        <button type="button" className="btn btn-dark !px-2" aria-label="Command palette" title="Commands (Ctrl or Cmd + K)" onClick={() => set({ palette: true })}>
          <Command size={16} />
        </button>
        <ClosingBell />
      </div>
    </header>
  );
}
