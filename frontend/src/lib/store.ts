import { create } from "zustand";
import type { AppState, Links } from "./types";

export interface Prefs {
  sound: boolean;
  volume: number;
  reduceMotion: boolean;
  quality: "auto" | "high" | "low";
}

const saved: Partial<Prefs> = (() => {
  try {
    return JSON.parse(localStorage.getItem("dalal.prefs") ?? "{}") as Partial<Prefs>;
  } catch {
    return {};
  }
})();

interface Store {
  state: AppState | null;
  links: Links | null;
  connected: boolean;
  prefs: Prefs;
  recording: boolean;
  palette: boolean;
  help: boolean;
  tour: boolean;
  opening: boolean;
  drawer: string | null; // desk member whose reasoning is open
  autoAsk: boolean;
  /** transient signals for the river and the flying slip; `n` changes for each new one */
  pulse: { symbol: string; n: number } | null;
  stamped: { symbol: string; n: number } | null;
  set: (patch: Partial<Omit<Store, "set" | "setPrefs">>) => void;
  setPrefs: (patch: Partial<Prefs>) => void;
}

export const useStore = create<Store>((set, get) => ({
  state: null,
  links: null,
  connected: true, // only a socket that closed or failed raises the banner
  prefs: {
    sound: false,
    volume: 0.6,
    reduceMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    quality: "auto",
    ...saved,
  },
  recording: false,
  palette: false,
  help: false,
  tour: false,
  opening: false,
  drawer: null,
  autoAsk: false,
  pulse: null,
  stamped: null,
  set: (patch) => set(patch),
  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    localStorage.setItem("dalal.prefs", JSON.stringify(prefs));
    set({ prefs });
  },
}));
