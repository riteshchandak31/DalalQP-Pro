import { Instagram, Youtube } from "../components/Icons";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { act } from "../lib/api";
import { play } from "../lib/sound";
import { useStore } from "../lib/store";

type Half = "youtube" | "instagram";

/** A friendly honour system: we only know that the link was opened, and we say nothing more than thank you. */
export function SupportCounter() {
  const links = useStore((s) => s.links);
  const reduce = useStore((s) => s.prefs.reduceMotion);
  const [opened, setOpened] = useState<Record<Half, boolean>>({ youtube: false, instagram: false });
  const [done, setDone] = useState<Record<Half, boolean>>({ youtube: false, instagram: false });
  const [stuck, setStuck] = useState<Record<Half, boolean>>({ youtube: false, instagram: false });
  const [entering, setEntering] = useState(false);
  const pending = useRef<Set<Half>>(new Set());

  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "visible" || !pending.current.size) return;
      const halves = [...pending.current];
      pending.current.clear();
      setDone((d) => ({ ...d, ...Object.fromEntries(halves.map((h) => [h, true])) }));
      play("stamp");
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);

  const open = (half: Half) => {
    if (!links) return;
    if (!navigator.onLine) {
      setStuck((s) => ({ ...s, [half]: true }));
      return;
    }
    const win = window.open(links[half], "_blank");
    if (!win) {
      setStuck((s) => ({ ...s, [half]: true }));
      return;
    }
    win.opener = null;
    setOpened((o) => ({ ...o, [half]: true }));
    window.setTimeout(() => pending.current.add(half), 300);
  };

  const ready = done.youtube && done.instagram;
  const enter = () => {
    setEntering(true);
    play("bell");
    window.setTimeout(() => void act("/api/intro", { support: true }), reduce ? 0 : 900);
  };

  const halves = [
    { id: "youtube" as const, label: "Subscribe on YouTube", icon: <Youtube size={22} />, note: "Walkthroughs of this desk and how it was built." },
    { id: "instagram" as const, label: "Follow on Instagram", icon: <Instagram size={22} />, note: "Short notes from the same maker." },
  ];

  return (
    <div className="relative grid h-full place-items-center overflow-auto p-4">
      {/* brass gates that swing open on entry */}
      {[0, 1].map((side) => (
        <motion.div key={side} aria-hidden className="pointer-events-none fixed top-0 z-10 h-full w-1/2"
          style={{ left: side ? "50%" : 0, background: "repeating-linear-gradient(90deg, #c6923b 0 5px, #6e4a17 5px 8px, transparent 8px 56px)", borderTop: "14px solid #c6923b", borderBottom: "14px solid #c6923b" }}
          initial={{ x: side ? "101%" : "-101%" }}
          animate={entering ? { x: ["0%", side ? "101%" : "-101%"] } : { x: side ? "101%" : "-101%" }}
          transition={{ duration: 0.9, times: [0, 1], ease: "easeInOut" }} />
      ))}
      <motion.main className="slip w-full max-w-3xl px-6 py-8" initial={{ opacity: 0, y: 30, rotate: -1 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.45 }}>
        <p className="hindi m-0 text-center text-xl text-oxblood">सदस्य प्रवेश</p>
        <h1 className="title m-0 text-center text-4xl">Members’ Entry</h1>
        <p className="mx-auto mt-2 max-w-xl text-center font-sans">
          Dalal Pilot ’92 is free. If it helps you learn, both of these help its maker, Sumedh Kumar. Open each one once and the gate opens. We take your word for it and ask for no login.
        </p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {halves.map((h) => (
            <div key={h.id} className="relative border-2 border-dashed border-ink/50 p-4 text-center">
              <button type="button" className="btn w-full !min-h-14 !text-base" onClick={() => open(h.id)}>
                {h.icon} {h.label}
              </button>
              <p className="mb-0 mt-2 text-[0.875rem]">{h.note}</p>
              {opened[h.id] && !done[h.id] && <p className="m-0 text-[0.875rem]" role="status">Come back to this tab when you are done.</p>}
              {stuck[h.id] && !done[h.id] && (
                <p className="m-0 mt-2 text-[0.875rem]">
                  The link could not open.{" "}
                  <button type="button" className="btn" onClick={() => setDone((d) => ({ ...d, [h.id]: true }))}>I already follow</button>
                </p>
              )}
              {done[h.id] && (
                <motion.div className="mt-2" initial={{ scale: 2.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.25 }}>
                  <span className="stamp text-2xl text-oxblood">Thank you</span>
                </motion.div>
              )}
            </div>
          ))}
        </div>
        <div className="mt-6 text-center">
          <button type="button" className="btn btn-red !min-h-12 !px-8 !text-lg" disabled={!ready || entering} onClick={enter}>
            Enter the Ring
          </button>
          {!ready && <p className="mb-0 mt-2 text-[0.875rem]">Unlocks when both have been opened.</p>}
        </div>
        <p className="mb-0 mt-5 text-center font-sans text-[0.875rem]">Educational software. Not investment advice. Trading can lose money.</p>
      </motion.main>
    </div>
  );
}
