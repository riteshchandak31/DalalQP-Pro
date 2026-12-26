import { useState } from "react";
import { act } from "../lib/api";
import { rupees } from "../lib/format";
import { useStore } from "../lib/store";
import { Modal } from "./Modal";

export function AutoDialog() {
  const { autoAsk, state, set } = useStore();
  const [liveOk, setLiveOk] = useState(false);
  if (!autoAsk || !state) return null;
  const close = () => {
    setLiveOk(false);
    set({ autoAsk: false });
  };
  const live = state.destination === "BROKER";
  const L = state.limits;
  const submit = async (on: boolean) => {
    if (await act("/api/auto", { on, confirm: on, confirm_live: liveOk })) close();
  };
  return (
    <Modal label="Automation" onClose={close}>
      <h2 className="title text-2xl">{state.auto ? "Automation is on" : "Switch automation on?"}</h2>
      {state.auto ? (
        <p>Setups are being placed without a click. Switch it off to return to approval slips.</p>
      ) : (
        <>
          <p>Setups scoring <strong>{state.auto_score} or more</strong> that pass the Risk Guard are placed without asking you, to <strong>{live ? "your broker with real money" : "paper"}</strong>.</p>
          <ul className="num">
            <li>Capital {rupees(L.capital, 0)}, risk {L.risk_pct}% a trade ({rupees((L.capital * L.risk_pct) / 100, 0)})</li>
            <li>At most {L.max_open} open, {L.max_per_sector} per sector, {L.max_trades_day} trades a day</li>
            <li>Stops for the day at {L.daily_loss_pct}% loss ({rupees((L.capital * L.daily_loss_pct) / 100, 0)})</li>
            <li>Pauses {L.cooldown_min} minutes after {L.loss_streak} losses in a row</li>
          </ul>
          <p>It switches itself off after the Closing Bell, the daily limit, a data failure or a restart.</p>
          {live && (
            <label className="mb-3 flex items-start gap-2 font-semibold text-oxblood">
              <input type="checkbox" checked={liveOk} onChange={(e) => setLiveOk(e.target.checked)} />
              Second confirmation: place REAL orders automatically with my money.
            </label>
          )}
        </>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        {state.auto ? (
          <button type="button" className="btn btn-red" onClick={() => void submit(false)}>Switch off</button>
        ) : (
          <button type="button" className="btn btn-red" disabled={live && !liveOk} onClick={() => void submit(true)}>Switch on</button>
        )}
      </div>
    </Modal>
  );
}
