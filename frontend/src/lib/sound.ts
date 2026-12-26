// Original sounds synthesised with Web Audio (through Howler's context). Off by default.
import { Howler } from "howler";
import { useStore } from "./store";

export type Sound = "bell" | "stamp" | "key" | "paper";

function context(): AudioContext {
  Howler.volume(useStore.getState().prefs.volume); // creates the shared context on first use
  if (Howler.ctx.state === "suspended") void Howler.ctx.resume();
  return Howler.ctx;
}

function tone(ctx: AudioContext, freq: number, peak: number, length: number, delay = 0, type: OscillatorType = "sine") {
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(Howler.masterGain);
  osc.start(t);
  osc.stop(t + length + 0.05);
}

function noise(ctx: AudioContext, length: number, peak: number, filter: BiquadFilterType, freq: number, delay = 0) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const biquad = ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.frequency.value = freq;
  const gain = ctx.createGain();
  gain.gain.value = peak;
  src.connect(biquad).connect(gain).connect(Howler.masterGain);
  src.start(ctx.currentTime + delay);
}

export function play(sound: Sound): void {
  if (!useStore.getState().prefs.sound) return;
  const ctx = context();
  if (sound === "bell") {
    for (let strike = 0; strike < 2; strike++) {
      [880, 1318, 2217, 2960].forEach((f, i) => tone(ctx, f, 0.22 / (i + 1), 1.4 - i * 0.2, strike * 0.28));
    }
  } else if (sound === "stamp") {
    tone(ctx, 90, 0.6, 0.18, 0, "triangle");
    noise(ctx, 0.12, 0.7, "lowpass", 700);
  } else if (sound === "key") {
    noise(ctx, 0.03, 0.5, "highpass", 2500);
    tone(ctx, 1800, 0.05, 0.03, 0, "square");
  } else {
    noise(ctx, 0.35, 0.5, "bandpass", 3200);
    noise(ctx, 0.2, 0.3, "highpass", 4000, 0.12);
  }
}
