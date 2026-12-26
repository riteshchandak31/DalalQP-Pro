// Pure geometry for the Money River. Screen pixels, origin top-left.
import type { Flow, Row } from "../lib/types";

export type Pt = [number, number];
export interface Stream {
  key: string; // symbol, or "" for an empty slot
  kind: "up" | "down" | "thread";
  sector: string;
  p: [Pt, Pt, Pt, Pt];
  width: number; // half-width of the water in px
  density: number; // 0..1 share of the particle capacity in use
}
export interface Plate { x: number; y: number; w: number; h: number }
export interface Layout {
  slots: Stream[]; // 5 gainers then 5 losers
  threads: Stream[];
  plates: Plate[];
  sectors: { name: string; x: number; y: number }[];
  source: Pt;
}

export const bezier = (p: Stream["p"], t: number): Pt => {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
};

/** Stable small jitter in -1..1 from a symbol, so threads do not overlap exactly. */
export function jitter(symbol: string, salt = 0): number {
  let h = 2166136261 + salt;
  for (let i = 0; i < symbol.length; i++) h = Math.imul(h ^ symbol.charCodeAt(i), 16777619);
  return ((h >>> 0) % 2001) / 1000 - 1;
}

export function layoutRiver(W: number, H: number, river: Flow[], gainers: Row[], losers: Row[]): Layout {
  const source: Pt = [Math.max(64, W * 0.075), H / 2];
  const plateW = Math.round(Math.min(300, Math.max(214, W * 0.23)));
  const top = 30, bottom = 30;
  const half = (H - top - bottom) / 2;
  const slotH = Math.min(84, (half - 8) / 5);
  const plates: Plate[] = [];
  for (let i = 0; i < 10; i++) {
    const down = i >= 5;
    const rank = i % 5;
    const y = down ? H / 2 + 8 + rank * slotH + slotH / 2 : top + rank * slotH + slotH / 2;
    plates.push({ x: W - plateW - 8, y, w: plateW, h: slotH - 4 });
  }

  const names = [...new Set(river.map((r) => r.sector))].sort();
  const sectorX = W * 0.34;
  const sectorY = new Map(names.map((n, i) => [n, H * 0.12 + (H * 0.76 * (i + 0.5)) / Math.max(1, names.length)]));
  const sectors = names.map((name) => ({ name, x: sectorX, y: sectorY.get(name)! }));

  const picked = [...gainers, ...losers];
  const maxShare = Math.max(1e-9, ...river.map((r) => r.share));
  const slots: Stream[] = plates.map((plate, i) => {
    const down = i >= 5;
    const row = (down ? losers : gainers)[i % 5];
    const sy = row ? sectorY.get(row.sector) ?? H / 2 : H / 2;
    // the gainers bend to the upper bank and the losers to the lower bank
    const bank = down ? H / 2 + (sy / H) * (H * 0.22) + 14 : (sy / H) * (H * 0.22) + H * 0.2;
    const end: Pt = [plate.x, plate.y];
    const weight = row ? Math.sqrt(row.share / maxShare) : 0;
    return {
      key: row?.symbol ?? "",
      kind: down ? "down" : "up",
      sector: row?.sector ?? "",
      p: [source, [sectorX, bank], [sectorX + (end[0] - sectorX) * 0.45, end[1]], end],
      width: row ? Math.min(4 + 24 * weight, plate.h * 0.42) : 0,
      density: row ? 0.28 + 0.72 * weight : 0,
    };
  });

  const taken = new Set(picked.map((r) => r.symbol));
  const threads: Stream[] = [...river].sort((a, b) => a.symbol.localeCompare(b.symbol)).map((f) => {
    const y = sectorY.get(f.sector) ?? H / 2;
    const endX = Math.min(plates[0].x - 40, W * (0.56 + 0.08 * jitter(f.symbol)));
    const spread = Math.max(8, (H * 0.76) / Math.max(1, names.length));
    return {
      key: f.symbol,
      kind: "thread",
      sector: f.sector,
      p: [source, [W * 0.2, y], [W * 0.42, y + jitter(f.symbol, 7) * spread * 0.3], [endX, y + jitter(f.symbol, 13) * spread * 0.7]],
      width: 1.5,
      density: taken.has(f.symbol) ? 0 : 0.35 + 0.65 * Math.sqrt(f.share / maxShare),
    };
  });
  return { slots, threads, plates, sectors, source };
}

/** The stream under the pointer, if any. */
export function nearest(layout: Layout, x: number, y: number, limit = 14): { stream: Stream; slot: number } | null {
  let best: { stream: Stream; slot: number } | null = null;
  let distance = limit;
  const scan = (stream: Stream, slot: number, reach: number) => {
    for (let i = 1; i <= 30; i++) {
      const [px, py] = bezier(stream.p, i / 30);
      const d = Math.hypot(px - x, py - y) - reach;
      if (d < distance && px > layout.source[0] + 40) {
        distance = d;
        best = { stream, slot };
      }
    }
  };
  layout.slots.forEach((s, i) => s.key && scan(s, i, s.width * 0.6));
  layout.threads.forEach((s, i) => s.density > 0 && scan(s, 10 + i, 0));
  return best;
}
