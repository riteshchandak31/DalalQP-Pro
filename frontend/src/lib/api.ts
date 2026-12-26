import { toast } from "sonner";
import { play } from "./sound";
import { useStore } from "./store";
import type { AppState, Links } from "./types";

let token = "";

export async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { detail?: string }).detail ?? res.statusText);
  return (await res.json()) as T;
}

export async function send<T = { ok: boolean }>(url: string, body: unknown = {}, method = "POST"): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", "X-Session-Token": token },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Request failed (${res.status})`);
  return data as T;
}

/** POST that shows the backend's plain-English refusal as a toast. */
export async function act<T = { ok: boolean }>(url: string, body: unknown = {}, method = "POST"): Promise<T | null> {
  try {
    return await send<T>(url, body, method);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "That did not work");
    return null;
  }
}

export const control = (action: string, value?: string | number) => act("/api/replay", { action, value: value ?? null });

export const downloadUrl = "/api/khata/export.csv";

let socket: WebSocket | null = null;
let retry = 500;

function connectSocket() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
  socket.onopen = () => {
    retry = 500;
    useStore.getState().set({ connected: true });
  };
  socket.onmessage = (msg) => handle(JSON.parse(msg.data as string));
  socket.onclose = () => {
    useStore.getState().set({ connected: false });
    // a restarted server has a new token, so fetch it again before reconnecting
    setTimeout(() => void boot(), retry);
    retry = Math.min(retry * 2, 8000);
  };
}

let serial = 0;

function handle(event: { type: string; data?: unknown; agent?: string }) {
  const { set, state, recording } = useStore.getState();
  if (event.type === "state") {
    set({ state: event.data as AppState });
  } else if (event.type === "agent" && state) {
    const e = event as unknown as AppState["agents"][string];
    set({ state: { ...state, agents: { ...state.agents, [e.agent]: e } } });
  } else if (event.type === "setup") {
    const d = event.data as { symbol: string; side: string; score: number; auto: boolean };
    set({ pulse: { symbol: d.symbol, n: ++serial } });
    play("key");
    if (!recording) toast(`${d.symbol}: ${d.side.toLowerCase()} setup, score ${d.score}${d.auto ? " (automation)" : ""}`);
  } else if (event.type === "trade") {
    const d = event.data as { symbol: string; kind: string; message: string };
    if (d.kind === "filled") {
      set({ stamped: { symbol: d.symbol, n: ++serial } });
      play("stamp");
    }
    if (!recording && ["filled", "closed", "alert", "rejected", "expired"].includes(d.kind)) {
      (d.kind === "alert" || d.kind === "rejected" ? toast.error : toast)(d.message);
    }
  } else if (event.type === "notice") {
    toast((event.data as { text: string }).text);
  } else if (event.type === "kill") {
    if ((event.data as { on: boolean }).on) play("bell");
  } else if (event.type === "backtest") {
    window.dispatchEvent(new CustomEvent("dalal:backtest"));
  }
}

export async function boot(): Promise<void> {
  try {
    const session = await get<{ token: string; links: Links }>("/api/session");
    token = session.token;
    const state = await get<AppState>("/api/state");
    useStore.getState().set({ links: session.links, state });
    if (!socket || socket.readyState === WebSocket.CLOSED) connectSocket();
  } catch {
    useStore.getState().set({ connected: false });
    setTimeout(() => void boot(), retry);
    retry = Math.min(retry * 2, 8000);
  }
}
