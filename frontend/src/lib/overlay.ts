// One series primitive draws every strategy mark, anchored to price and time so it stays put while panning.
import type { IChartApi, ISeriesApi, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { ChartData, Fill, Setup, Trade } from "./types";

export const LAYERS = [
  ["range", "Opening range"], ["levels", "Liquidity levels"], ["sweep", "Sweep"], ["gap", "Fair value gap"],
  ["fib", "Fibonacci"], ["orders", "Entry, stop, targets"], ["path", "Trade path"], ["averages", "VWAP and EMA"], ["volume", "Volume"],
] as const;
export type Layer = (typeof LAYERS)[number][0];
export type Layers = Record<Layer, boolean>;

export interface Marks {
  times: number[]; // candle times as given to the chart (already shifted to IST)
  shift: number;
  setup: Setup | null;
  trade: Trade | null;
  fills: Fill[];
  levels: ChartData["levels"];
  range: ChartData["opening_range"];
}

// when each layer starts and how long it takes to ink, in seconds
const SCHEDULE: Record<string, [number, number]> = {
  range: [0, 0.35], levels: [0.2, 0.5], sweep: [0.7, 0.25], gap: [0.95, 0.3], fib: [1.25, 0.4], orders: [1.65, 0.45], path: [2.1, 0.5],
};
export const INK_SECONDS = 2.6;

export class Overlay implements ISeriesPrimitive<Time> {
  marks: Marks | null = null;
  layers: Layers;
  clock = INK_SECONDS;
  private chart: IChartApi | null = null;
  private series: ISeriesApi<"Candlestick"> | null = null;
  private redraw: () => void = () => {};

  constructor(layers: Layers) {
    this.layers = layers;
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<"Candlestick">;
    this.redraw = p.requestUpdate;
  }
  detached() {
    this.chart = this.series = null;
  }
  update() {
    this.redraw();
  }

  autoscaleInfo() {
    const s = this.marks?.setup;
    if (!s || !this.layers.orders) return null;
    const values = [s.stop, s.entry, s.t1, s.t2, s.t3];
    return { priceRange: { minValue: Math.min(...values), maxValue: Math.max(...values) } };
  }

  paneViews() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return [{ renderer: () => ({ draw: (target: any) => this.draw(target) }) }];
  }

  private x(shiftedTime: number): number | null {
    const times = this.marks!.times;
    let lo = 0, hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= shiftedTime) lo = mid;
      else hi = mid - 1;
    }
    const index = lo + (shiftedTime - times[lo]) / 300;
    return this.chart!.timeScale().logicalToCoordinate(index as Logical);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private draw(target: any) {
    const m = this.marks;
    const series = this.series;
    if (!m || !series || !this.chart || !m.times.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => {
      const X = (utc: number) => this.x(utc + m.shift) ?? 0;
      const Y = (price: number) => series.priceToCoordinate(price) ?? -100;
      const right = mediaSize.width;
      const part = (name: string) => {
        if (!this.layers[name as Layer]) return 0;
        const [at, length] = SCHEDULE[name];
        return Math.max(0, Math.min(1, (this.clock - at) / length));
      };
      const used: number[] = [];
      const label = (text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") => {
        if (used.some((u) => Math.abs(u - y) < 15)) return;
        used.push(y);
        ctx.font = "14px 'IBM Plex Mono', monospace";
        ctx.textAlign = align;
        const w = ctx.measureText(text).width + 8;
        ctx.fillStyle = "rgba(10,24,19,0.82)";
        ctx.fillRect(align === "right" ? x - w + 4 : x - 4, y - 9, w, 17);
        ctx.fillStyle = color;
        ctx.textBaseline = "middle";
        ctx.fillText(text, x, y);
      };
      const line = (x1: number, y1: number, x2: number, y2: number, color: string, p: number, dash: number[] = [], width = 1.4) => {
        if (p <= 0) return;
        ctx.beginPath();
        ctx.setLineDash(dash);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 + (x2 - x1) * p, y1 + (y2 - y1) * p);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      const box = (x1: number, x2: number, top: number, bottom: number, fill: string, stroke: string, p: number) => {
        if (p <= 0) return;
        const y = Math.min(Y(top), Y(bottom)), h = Math.abs(Y(bottom) - Y(top));
        ctx.fillStyle = fill;
        ctx.fillRect(x1, y, (x2 - x1) * p, h);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(x1, y, (x2 - x1) * p, h);
      };
      const s = m.setup;
      const long = s ? s.side === "LONG" : true;

      if (s && part("orders") > 0) {
        const x1 = X(s.confirm_ts - 300), p = part("orders");
        const rows: [string, number, string, number[]][] = [
          ["Entry", s.entry, "#f1e4c6", []], ["Stop", m.trade ? m.trade.live_stop : s.stop, "#ff7a63", []],
          ["T1", s.t1, "#63e38c", [6, 4]], ["T2", s.t2, "#63e38c", [6, 4]], ["T3", s.t3, "#63e38c", [6, 4]],
        ];
        for (const [name, value, color, dash] of rows) {
          line(x1, Y(value), right, Y(value), color, p, dash, name === "Entry" || name === "Stop" ? 2 : 1.2);
          if (p > 0.6) label(`${name} ${value.toFixed(2)}`, right - 6, Y(value), color, "right");
        }
      }
      if (m.range && part("range") > 0) {
        const p = part("range"), x1 = X(m.range.from_ts);
        box(x1, X(m.range.to_ts - 300), m.range.high, m.range.low, "rgba(198,146,59,0.14)", "rgba(198,146,59,0.55)", p);
        for (const [name, value] of [["OR high", m.range.high], ["OR low", m.range.low]] as const) {
          line(x1, Y(value), right, Y(value), "rgba(198,146,59,0.8)", p, [2, 3]);
          if (p === 1) label(name, x1 + 4, Y(value), "#f3d488");
        }
      }
      if (part("levels") > 0) {
        const p = part("levels");
        const major = m.levels.filter((l) => l.kind.startsWith("pd") || l.kind.startsWith("eq"));
        const swings = m.levels.filter((l) => l.kind.startsWith("swing")).slice(-6);
        const chosen = s ? [{ kind: s.level_kind, label: `swept: ${s.level_label}`, price: s.level, from_ts: s.sweep_ts - 3000 }] : [];
        for (const l of [...chosen, ...major, ...swings]) {
          const swept = l.label.startsWith("swept");
          const x1 = X(l.from_ts);
          line(x1, Y(l.price), right, Y(l.price), swept ? "#f0b429" : "rgba(241,228,198,0.35)", p, swept ? [] : [4, 5], swept ? 1.8 : 1);
          if (p === 1) label(l.label, x1 + 6, Y(l.price), swept ? "#f0b429" : "#d9cba6");
        }
      }
      if (s && part("gap") > 0) {
        box(X(s.fvg_ts), Math.min(right, X(s.confirm_ts + 2400)), s.fvg_top, s.fvg_bottom, "rgba(240,180,41,0.24)", "#f0b429", part("gap"));
        if (part("gap") === 1) label("FVG", X(s.fvg_ts) + 6, (Y(s.fvg_top) + Y(s.fvg_bottom)) / 2, "#f0b429");
      }
      if (s && part("fib") > 0) {
        const p = part("fib"), x1 = X(s.sweep_ts), x2 = Math.min(right, X(s.confirm_ts + 2400));
        box(x1, x2, s.zone_top, s.zone_bottom, "rgba(99,227,140,0.10)", "rgba(99,227,140,0.45)", p);
        line(x1, Y(s.fib_low), X(s.confirm_ts - 300), Y(s.fib_high), "rgba(241,228,198,0.55)", p, [3, 4]);
        for (const level of [0, 0.5, 0.618, 0.786, 1]) {
          const value = s.fib_high - level * (s.fib_high - s.fib_low);
          line(x1, Y(value), x2, Y(value), "rgba(241,228,198,0.28)", p);
          if (p === 1 && level > 0 && level < 1) label(level.toFixed(level === 0.5 ? 1 : 3), x1 - 6, Y(value), "#d9cba6", "right");
        }
      }
      if (s && part("sweep") > 0) {
        const p = part("sweep"), x = X(s.sweep_ts), y = Y(s.sweep_price);
        const dir = long ? 1 : -1;
        ctx.beginPath();
        ctx.strokeStyle = "#f0b429";
        ctx.lineWidth = 2.4;
        ctx.arc(x, y, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
        ctx.stroke();
        line(x, y + dir * 34, x, y + dir * 13, "#f0b429", p, [], 2);
        if (p === 1) label("Sweep", x, y + dir * 44, "#f0b429", "center");
      }
      if (part("path") > 0 && m.fills.length) {
        const p = part("path");
        const points = m.fills.map((f) => ({ x: X(f.ts - 300), y: Y(f.price), f }));
        const entry = points.find((q) => q.f.role === "ENTRY");
        if (entry) {
          for (const q of points) {
            if (q !== entry) line(entry.x, entry.y, q.x, q.y, "#ffffff", p, [], 2);
          }
          for (const q of points) {
            ctx.beginPath();
            ctx.fillStyle = q.f.role === "ENTRY" ? "#f0b429" : q.f.role === "STOP" ? "#ff7a63" : "#63e38c";
            ctx.arc(q.x, q.y, 5 * p, 0, Math.PI * 2);
            ctx.fill();
            if (p === 1) label(`${q.f.role === "ENTRY" ? "In" : q.f.role} ${q.f.qty}`, q.x + 9, q.y - 12, "#f1e4c6");
          }
        }
      }
    });
  }
}
