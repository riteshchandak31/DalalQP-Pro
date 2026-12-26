import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Scroll } from "../components/Scroll";
import { act, get } from "../lib/api";
import { useStore } from "../lib/store";
import type { Connections } from "../lib/types";

const ANGEL = [
  ["ANGEL_API_KEY", "API key"], ["ANGEL_CLIENT_CODE", "Client code"], ["ANGEL_PIN", "PIN"], ["ANGEL_TOTP_SECRET", "TOTP secret"],
] as const;

function Dial() {
  return (
    <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden className="flex-none">
      <circle cx="60" cy="60" r="56" fill="#17110d" stroke="#c6923b" strokeWidth="5" />
      <circle cx="60" cy="60" r="21" fill="#f1e4c6" />
      {Array.from({ length: 10 }, (_, i) => {
        const a = (-40 + i * 30) * (Math.PI / 180);
        return (
          <g key={i}>
            <circle cx={60 + 39 * Math.cos(a)} cy={60 + 39 * Math.sin(a)} r="8.5" fill="#0d332c" stroke="#f3d488" strokeWidth="1.5" />
            <text x={60 + 39 * Math.cos(a)} y={60 + 39 * Math.sin(a) + 4} textAnchor="middle" fontSize="11" fill="#f1e4c6" fontFamily="IBM Plex Mono">{(i + 1) % 10}</text>
          </g>
        );
      })}
      <text x="60" y="64" textAnchor="middle" fontSize="11" fill="#17110d" fontFamily="Special Elite">TRUNK</text>
    </svg>
  );
}

export default function TrunkCall() {
  const client = useQueryClient();
  const state = useStore((s) => s.state)!;
  const links = useStore((s) => s.links);
  const recording = useStore((s) => s.recording);
  const query = useQuery({ queryKey: ["connections"], queryFn: () => get<Connections>("/api/connections") });
  const [values, setValues] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [busy, setBusy] = useState("");
  const [phrase, setPhrase] = useState("");
  const data = query.data;
  const refresh = () => client.invalidateQueries({ queryKey: ["connections"] });
  const phraseDone = state.locks.find((l) => l.id === "phrase")?.open ?? false;
  const ipDone = state.locks.find((l) => l.id === "ip")?.open ?? false;

  const save = async (keys: string[]) => {
    const body = Object.fromEntries(keys.map((k) => [k, values[k] ?? ""]));
    if (await act("/api/connections", body)) {
      toast("Saved to the .env file on this computer");
      setValues((v) => ({ ...v, ...Object.fromEntries(keys.map((k) => [k, ""])) })); // saved values are never shown again
      void refresh();
    }
  };
  const test = async (which: "angel" | "deepseek") => {
    setBusy(which);
    const out = await act<{ ok: boolean; message: string }>(`/api/connections/test/${which}`);
    if (out) setResults((r) => ({ ...r, [which]: out }));
    setBusy("");
    void refresh();
  };
  const field = (key: string, label: string) => {
    const saved = data?.secrets[key];
    return (
      <label key={key} className="block font-slip">
        {label}
        <span className="num ml-2 font-mono text-[0.875rem]">
          {saved?.set ? (recording ? "saved ••••" : `saved${saved.last4 ? ` ••••${saved.last4}` : ""}`) : "not set"}
        </span>
        <input className="field" type="password" autoComplete="off" spellCheck={false} value={values[key] ?? ""} placeholder={saved?.set ? "type to replace" : "type here"}
          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
      </label>
    );
  };
  const outcome = (which: string) =>
    results[which] && <p role="status" data-testid={`result-${which}`} className={`m-0 font-semibold ${results[which].ok ? "up" : "down"}`}>{results[which].ok ? "✓ " : "✗ "}{recording ? results[which].message.replace(/[\d,.]{4,}/g, "••••") : results[which].message}</p>;
  const link = (href: string | undefined, text: string) => <a className="text-oxblood underline" href={href} target="_blank" rel="noreferrer noopener">{text}</a>;

  return (
    <Scroll className="mx-auto flex max-w-[1300px] flex-col gap-4 p-4">
      <div className="flex items-center gap-4">
        <Dial />
        <div>
          <h1 className="title m-0 text-3xl">The Trunk Call</h1>
          <p className="m-0">Connections. Keys are written to the <code>.env</code> file on this computer and are never sent back to this page. Both are optional.</p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <form className="ledger flex flex-col gap-2 rounded-sm p-4 pl-12" onSubmit={(e) => { e.preventDefault(); void save(ANGEL.map(([k]) => k)); }}>
          <h2 className="title m-0 text-xl">Angel One SmartAPI</h2>
          <p className="m-0 text-[0.875rem]">Free with your own account; needed for live data and real orders. {link(links?.angel_keys, "Create an API key")} · {link(links?.angel_totp, "Enable TOTP")}</p>
          {ANGEL.map(([k, l]) => field(k, l))}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn">Save</button>
            <button type="button" className="btn" disabled={busy === "angel"} onClick={() => void test("angel")}>{busy === "angel" ? "Ringing…" : "Test connection"}</button>
            <button type="button" className="btn" onClick={async () => { if (await act("/api/connections", { clear: ANGEL.map(([k]) => k) })) { toast("Angel One keys removed"); void refresh(); } }}>Remove keys</button>
          </div>
          {outcome("angel")}
        </form>

        <form className="ledger flex flex-col gap-2 rounded-sm p-4 pl-12" onSubmit={(e) => { e.preventDefault(); void save(["DEEPSEEK_API_KEY"]); }}>
          <h2 className="title m-0 text-xl">DeepSeek second opinion</h2>
          <p className="m-0 text-[0.875rem]">A paid API at low cost. Without a key the Second Opinion uses written rules. {link(links?.deepseek_keys, "Create a key")}</p>
          {field("DEEPSEEK_API_KEY", "API key")}
          <p className="num m-0 text-[0.875rem]">Model: {data?.model}</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn">Save</button>
            <button type="button" className="btn" disabled={busy === "deepseek"} onClick={() => void test("deepseek")}>{busy === "deepseek" ? "Ringing…" : "Test connection"}</button>
            <button type="button" className="btn" onClick={async () => { if (await act("/api/connections", { clear: ["DEEPSEEK_API_KEY"] })) { toast("DeepSeek key removed"); void refresh(); } }}>Remove key</button>
          </div>
          {outcome("deepseek")}
        </form>
      </div>

      <section className="ledger rounded-sm p-4 pl-12" aria-label="Live trading locks">
        <h2 className="title m-0 text-xl">Where orders go</h2>
        <p className="mt-0">Real orders need all five locks open. Orders that only close a position are never blocked.</p>
        <ul className="m-0 list-none p-0">
          {state.locks.map((l) => (
            <li key={l.id} className="flex items-center gap-2 py-0.5" data-testid={`lock-${l.id}`}>
              <span className={`lamp ${l.open ? "on" : "red"}`} aria-hidden />
              <span><strong>{l.open ? "Open" : "Closed"}:</strong> {l.label}</span>
            </li>
          ))}
        </ul>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={ipDone} onChange={(e) => void act("/api/locks", { ip_confirmed: e.target.checked })} />
          I confirm my static IP is registered with Angel One for order placement.
        </label>
        <form className="mt-2 flex max-w-md items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act("/api/locks", { phrase })) setPhrase(""); }}>
          <label className="flex-1 font-slip">Type I UNDERSTAND THE RISK
            <input className="field" value={phrase} disabled={phraseDone} placeholder={phraseDone ? "done for this session" : ""} onChange={(e) => setPhrase(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={phraseDone || !phrase}>Confirm</button>
        </form>
        <div className="mt-3 flex gap-2" role="group" aria-label="Order destination">
          <button type="button" className="btn" aria-pressed={state.destination === "PAPER"} onClick={() => void act("/api/destination", { destination: "PAPER" })}>PAPER</button>
          <button type="button" className="btn btn-red" aria-pressed={state.destination === "BROKER"} disabled={state.locks.some((l) => !l.open)} onClick={() => void act("/api/destination", { destination: "BROKER" })}>
            BROKER (real money)
          </button>
        </div>
      </section>
    </Scroll>
  );
}
