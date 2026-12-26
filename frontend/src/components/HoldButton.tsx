import { useEffect, useRef, useState, type ReactNode } from "react";

/** Press and hold (mouse, touch, Space or Enter) to confirm. Letting go early cancels. */
export function HoldButton({ ms = 1500, onConfirm, children, className = "", label }: {
  ms?: number; onConfirm: () => void; children: ReactNode; className?: string; label: string;
}) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<number>(0);
  const done = useRef<number>(0);

  const cancel = () => {
    window.clearInterval(timer.current);
    window.clearTimeout(done.current);
    setProgress(0);
  };
  const begin = () => {
    cancel();
    const start = performance.now();
    timer.current = window.setInterval(() => setProgress(Math.min(1, (performance.now() - start) / ms)), 30);
    done.current = window.setTimeout(() => {
      cancel();
      onConfirm();
    }, ms);
  };
  useEffect(() => cancel, []);

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`relative overflow-hidden select-none touch-none ${className}`}
      onPointerDown={(e) => e.button === 0 && begin()}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => (e.key === " " || e.key === "Enter") && cancel()}
      onBlur={cancel}
    >
      <span className="absolute inset-y-0 left-0 bg-white/45" style={{ width: `${progress * 100}%` }} />
      <span className="relative flex items-center justify-center gap-2">{children}</span>
    </button>
  );
}
