const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const price = (v: number) => money.format(v);
export const rupees = (v: number, digits = 2) => `₹${(digits ? money : whole).format(Math.abs(v))}`;
/** Signed amounts always carry a sign, so colour is never the only cue. */
export const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${rupees(v)}`;
export const pct = (v: number) => `${v > 0 ? "▲ +" : v < 0 ? "▼ −" : ""}${Math.abs(v).toFixed(2)}%`;
export const tone = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : "");

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
const clockS = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

export const hhmm = (ts: number) => clock.format(ts * 1000);
export const hhmmss = (ts: number) => clockS.format(ts * 1000);
export const day = (ts: number) => date.format(ts * 1000);
export const dayOf = (iso: string) => (iso ? date.format(new Date(`${iso}T12:00:00+05:30`)) : "");
export const stampIST = (ts: number) => (ts ? `${day(ts)}, ${hhmm(ts)} IST` : "no data yet");
