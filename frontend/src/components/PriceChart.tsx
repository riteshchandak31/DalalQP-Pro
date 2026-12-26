import {
  CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type Time,
} from "lightweight-charts";
import { useEffect, useRef } from "react";
import { INK_SECONDS, Overlay, type Layers } from "../lib/overlay";
import { useStore } from "../lib/store";
import type { CandleView, ChartData } from "../lib/types";

interface Parts {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  volume: ISeriesApi<"Histogram">;
  vwap: ISeriesApi<"Line">;
  ema: ISeriesApi<"Line">;
  markers: ISeriesMarkersPluginApi<Time>;
  overlay: Overlay;
}

export function PriceChart({ view, layers, levels = [], range = null, upto }: {
  view: CandleView; layers: Layers; levels?: ChartData["levels"]; range?: ChartData["opening_range"]; upto?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const parts = useRef<Parts | null>(null);
  const shown = useRef("");
  const inked = useRef("");
  const reduce = useStore((s) => s.prefs.reduceMotion);

  useEffect(() => {
    const chart = createChart(host.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0a1c17" }, textColor: "#f1e4c6", fontFamily: "'IBM Plex Mono', monospace", fontSize: 14, attributionLogo: true },
      grid: { vertLines: { color: "rgba(198,146,59,0.10)" }, horzLines: { color: "rgba(198,146,59,0.10)" } },
      rightPriceScale: { borderColor: "#c6923b", scaleMargins: { top: 0.08, bottom: 0.2 } },
      timeScale: { borderColor: "#c6923b", timeVisible: true, secondsVisible: false, rightOffset: 8 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const candles = chart.addSeries(CandlestickSeries, { upColor: "#63e38c", downColor: "#e4553f", borderVisible: false, wickUpColor: "#63e38c", wickDownColor: "#e4553f" });
    const volume = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const line = (color: string, title: string) => chart.addSeries(LineSeries, { color, lineWidth: 2, title, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    const vwap = line("#f0b429", "VWAP");
    const ema = line("#8fb7ff", "EMA 20 (15m)");
    const overlay = new Overlay(layers);
    candles.attachPrimitive(overlay);
    parts.current = { chart, candles, volume, vwap, ema, markers: createSeriesMarkers(candles, []), overlay };
    return () => {
      chart.remove();
      parts.current = null;
      shown.current = inked.current = "";
    };
  }, []); // eslint-disable-line

  useEffect(() => {
    const p = parts.current;
    if (!p) return;
    const end = upto ?? view.candles.length;
    const cut = <T,>(a: T[]) => a.slice(0, end);
    const lastTime = view.candles[end - 1]?.time ?? 0;
    p.candles.setData(cut(view.candles) as never);
    p.volume.setData(cut(view.volume).map((v) => ({ time: v.time as Time, value: v.value, color: v.up ? "rgba(99,227,140,0.35)" : "rgba(228,85,63,0.35)" })));
    p.vwap.setData(view.vwap.filter((v) => v.time <= lastTime) as never);
    p.ema.setData(view.ema.filter((v) => v.time <= lastTime) as never);
    p.volume.applyOptions({ visible: layers.volume });
    p.vwap.applyOptions({ visible: layers.averages });
    p.ema.applyOptions({ visible: layers.averages });

    const visible = lastTime - view.shift;
    const setup = view.setup && view.setup.confirm_ts - 300 <= visible ? view.setup : null;
    const fills = view.fills.filter((f) => f.ts - 300 <= visible);
    p.overlay.layers = layers;
    p.overlay.marks = { times: cut(view.candles).map((c) => c.time), shift: view.shift, setup, trade: upto === undefined ? view.trade : null, fills, levels, range };
    const mss = setup && layers.sweep ? [{ time: (setup.mss_ts + view.shift) as Time, position: setup.side === "LONG" ? ("aboveBar" as const) : ("belowBar" as const), shape: "square" as const, color: "#f1e4c6", text: "MSS" }] : [];
    p.markers.setMarkers(mss);

    const key = `${view.symbol}|${view.day}`;
    if (shown.current !== key) {
      shown.current = key;
      p.chart.timeScale().setVisibleLogicalRange({ from: Math.max(-2, end - 90), to: end + 10 });
    }

    // ink the marks in sequence the first time a setup appears
    const ink = setup ? `${key}|${setup.sweep_ts}` : "";
    let frame = 0;
    if (ink && inked.current !== ink && !reduce && upto === undefined) {
      inked.current = ink;
      const start = performance.now();
      const tick = () => {
        p.overlay.clock = (performance.now() - start) / 1000;
        p.overlay.update();
        if (p.overlay.clock < INK_SECONDS) frame = requestAnimationFrame(tick);
      };
      p.overlay.clock = 0;
      frame = requestAnimationFrame(tick);
    } else {
      p.overlay.clock = INK_SECONDS;
      p.overlay.update();
    }
    return () => {
      cancelAnimationFrame(frame);
      p.overlay.clock = INK_SECONDS;
    };
  }, [view, layers, levels, range, upto, reduce]);

  return <div ref={host} className="h-full w-full" data-testid="price-chart" />;
}
