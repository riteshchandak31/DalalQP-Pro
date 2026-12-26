import { describe, expect, it } from "vitest";
import { pct, signed } from "../lib/format";
import type { Flow, Row } from "../lib/types";
import { bezier, jitter, layoutRiver, nearest } from "./riverLayout";

const flow = (symbol: string, sector: string, share: number, change = 1): Flow => ({ symbol, sector, share, change, price: 100 });
const row = (f: Flow) => ({ ...f, name: f.symbol, relvol: 1, relvol_sessions: 5, gap: 0, high: 1, low: 1, vwap: 1, turnover_cr: 1, spark: [], status: "none", status_text: "", score: null }) as Row;
const river = [flow("AAA", "Bank", 0.4), flow("BBB", "IT", 0.1), flow("CCC", "IT", 0.05, -2), flow("DDD", "Power", 0.02)];

describe("money river layout", () => {
  const out = layoutRiver(1600, 800, river, [row(river[0]), row(river[1])], [row(river[2])]);

  it("has five upper and five lower slots, filled in rank order", () => {
    expect(out.slots.map((s) => s.key)).toEqual(["AAA", "BBB", "", "", "", "CCC", "", "", "", ""]);
    expect(out.plates.slice(0, 5).every((p) => p.y < 400)).toBe(true);
    expect(out.plates.slice(5).every((p) => p.y > 400)).toBe(true);
    expect(out.slots[0].kind).toBe("up");
    expect(out.slots[5].kind).toBe("down");
  });

  it("makes width and particle density grow with the flow share", () => {
    expect(out.slots[0].width).toBeGreaterThan(out.slots[1].width);
    expect(out.slots[0].density).toBeGreaterThan(out.slots[1].density);
    expect(out.slots[2].density).toBe(0);
  });

  it("starts every stream at the source and ends picks at their plates", () => {
    expect(bezier(out.slots[0].p, 0)).toEqual(out.source);
    expect(bezier(out.slots[0].p, 1)).toEqual([out.plates[0].x, out.plates[0].y]);
  });

  it("does not draw a second thread for a picked stock", () => {
    const density = Object.fromEntries(out.threads.map((t) => [t.key, t.density]));
    expect(density.AAA).toBe(0);
    expect(density.DDD).toBeGreaterThan(0);
  });

  it("keeps plates inside the frame at laptop height", () => {
    for (const p of layoutRiver(1070, 500, river, [], []).plates) {
      expect(p.y - p.h / 2).toBeGreaterThanOrEqual(0);
      expect(p.y + p.h / 2).toBeLessThanOrEqual(500);
      expect(p.x + p.w).toBeLessThanOrEqual(1070);
    }
  });

  it("finds the stream under the pointer", () => {
    const [x, y] = bezier(out.slots[0].p, 0.6);
    expect(nearest(out, x, y)?.stream.key).toBe("AAA");
    expect(nearest(out, 5, 5)).toBeNull();
  });

  it("jitters deterministically", () => {
    expect(jitter("AAA")).toBe(jitter("AAA"));
    expect(Math.abs(jitter("RELIANCE", 3))).toBeLessThanOrEqual(1);
  });
});

describe("signed numbers", () => {
  it("never rely on colour alone", () => {
    expect(signed(12)).toContain("+");
    expect(signed(-12)).toContain("−");
    expect(pct(-1.5)).toBe("▼ −1.50%");
  });
});
