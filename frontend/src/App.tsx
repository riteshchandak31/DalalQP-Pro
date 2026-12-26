import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "motion/react";
import { lazy, Suspense, useEffect, useRef } from "react";
import { Route, Routes, useLocation } from "react-router";
import { Toaster } from "sonner";
import { AutoDialog } from "./components/AutoDialog";
import { KillReport } from "./components/ClosingBell";
import { DeskDrawer } from "./components/DeskBar";
import { Help, Palette, Tour, useShortcuts } from "./components/Overlays";
import { Tape } from "./components/Tape";
import { TopBar } from "./components/TopBar";
import { useStore } from "./lib/store";
import { RingView } from "./views/RingView";
import { SupportCounter } from "./views/SupportCounter";

const Opening = lazy(() => import("./scenes/Opening"));
const ChartRoom = lazy(() => import("./views/ChartRoom"));
const SlipsView = lazy(() => import("./views/SlipsView"));
const KhataView = lazy(() => import("./views/KhataView"));
const RecordRoom = lazy(() => import("./views/RecordRoom"));
const TrunkCall = lazy(() => import("./views/TrunkCall"));
const SettingsView = lazy(() => import("./views/SettingsView"));
const MarketView = lazy(() => import("./views/MarketView"));

function CursorGlow() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (ref.current) ref.current.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, []);
  return <div ref={ref} className="cursor-glow left-0 top-0" aria-hidden style={{ transform: "translate(-400px,-400px)" }} />;
}

function Footer() {
  const links = useStore((s) => s.links);
  return (
    <footer className="flex flex-wrap items-center justify-between gap-x-4 border-t border-brass/60 bg-ink px-3 py-0.5 text-[0.875rem]">
      <span>Educational software. Not investment advice. Trading can lose money.</span>
      <span className="flex items-center gap-3">
        <span className="font-semibold text-brass">SUMEDHHKUMAR.ai</span>
        {links && (
          <>
            <a className="text-cream underline" href={links.youtube} target="_blank" rel="noreferrer noopener">YouTube</a>
            <a className="text-cream underline" href={links.instagram} target="_blank" rel="noreferrer noopener">Instagram</a>
          </>
        )}
      </span>
    </footer>
  );
}

export default function App() {
  const { state, connected, recording, prefs, opening, set } = useStore();
  const location = useLocation();
  const openingDue = !!state && !state.intro.opening;
  useShortcuts();

  useEffect(() => {
    if (openingDue) set({ opening: true });
  }, [openingDue, set]);
  // the six-step tour runs once, right after the first entry
  const tourDue = !!state && state.intro.support && !state.intro.tour && !opening;
  useEffect(() => {
    if (tourDue) set({ tour: true });
  }, [tourDue, set]);
  useEffect(() => {
    document.documentElement.classList.toggle("recording", recording);
    document.documentElement.classList.toggle("reduce", prefs.reduceMotion);
  }, [recording, prefs.reduceMotion]);

  if (!state) {
    return (
      <div className="grid h-full place-items-center text-center">
        <div>
          <p className="title text-3xl">Dalal Pilot ’92</p>
          <p role="status" className="font-slip">Opening the shutters… waiting for the back office.</p>
        </div>
      </div>
    );
  }

  const room = location.pathname.split("/")[1];
  return (
    <MotionConfig reducedMotion={prefs.reduceMotion ? "always" : "never"}>
      {opening ? (
        <Suspense fallback={<div className="fixed inset-0 bg-ink" />}>
          <Opening />
        </Suspense>
      ) : !state.intro.support ? (
        <SupportCounter />
      ) : (
        <LayoutGroup>
          <div className={`flex h-full flex-col ${state.destination === "BROKER" ? "frame-live p-1.5" : ""}`}>
            <TopBar />
            <Tape />
            {state.badge === "SYNTHETIC" && <div role="alert" className="bg-signal py-1 text-center font-bold text-ink">SYNTHETIC: NOT REAL PRICES. These results are excluded from all statistics.</div>}
            {state.destination === "BROKER" && <div className="bg-oxblood py-0.5 text-center font-bold tracking-[0.3em] text-cream">REAL MONEY</div>}
            {!connected && <div role="alert" className="bg-taxi py-1 text-center font-semibold text-ink">Lost the connection to the back office. Reconnecting…</div>}
            {state.halted && <div role="alert" className="bg-oxblood py-1 text-center text-cream">Daily loss limit reached. No new trades until the next session.</div>}
            {(state.stale || (state.message && !state.booting)) && <div role="status" className="bg-taxi/90 py-0.5 text-center text-ink">{state.stale ? "Price data is older than 15 seconds: new entries are blocked." : state.message}</div>}
            <KillReport />
            <main className="relative min-h-0 flex-1 overflow-hidden">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div key={room} className="absolute inset-0" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
                  <Suspense fallback={<p className="p-6 font-slip">Fetching the file…</p>}>
                    <Routes location={location}>
                      <Route path="/" element={<RingView />} />
                      <Route path="/chart/:symbol?" element={<ChartRoom />} />
                      <Route path="/slips" element={<SlipsView />} />
                      <Route path="/khata" element={<KhataView />} />
                      <Route path="/records" element={<RecordRoom />} />
                      <Route path="/trunk" element={<TrunkCall />} />
                      <Route path="/settings" element={<SettingsView />} />
                      <Route path="/market" element={<MarketView />} />
                      <Route path="*" element={<RingView />} />
                    </Routes>
                  </Suspense>
                </motion.div>
              </AnimatePresence>
            </main>
            <Footer />
          </div>
          <DeskDrawer />
          <AutoDialog />
          <Palette />
          <Help />
          <Tour />
          {!recording && !prefs.reduceMotion && <CursorGlow />}
        </LayoutGroup>
      )}
      {!recording && <Toaster position="bottom-right" offset={44} toastOptions={{ style: { background: "#f1e4c6", color: "#17110d", border: "2px solid #c6923b", fontFamily: "Special Elite, monospace", fontSize: "0.9rem" } }} />}
    </MotionConfig>
  );
}
