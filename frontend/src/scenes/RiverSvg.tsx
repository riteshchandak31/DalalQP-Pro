// The simpler river: used on small screens and when WebGL is missing.
import type { Layout, Stream } from "./riverLayout";

const COLOR = { up: "#63e38c", down: "#e4553f", thread: "#c6923b" };
const path = (s: Stream) => `M${s.p[0]} C${s.p[1]} ${s.p[2]} ${s.p[3]}`;

export function RiverSvg({ layout, width, height, focus, animate }: { layout: Layout; width: number; height: number; focus: number; animate: boolean }) {
  const all = [...layout.threads, ...layout.slots];
  return (
    <svg width={width} height={height} role="img" aria-label="Money river: activity by stock" data-testid="river-svg">
      {all.map((s, i) => {
        const row = i < layout.threads.length ? 10 + i : i - layout.threads.length;
        if (!s.density) return null;
        const dim = focus >= 0 && focus !== row;
        return (
          <g key={`${s.kind}-${s.key || row}`} opacity={dim ? 0.2 : 1}>
            <path d={path(s)} fill="none" stroke={COLOR[s.kind]} strokeOpacity={s.kind === "thread" ? 0.35 : 0.28} strokeWidth={Math.max(1, s.width * 1.4)} style={{ transition: "d 1.2s ease" }} />
            <path d={path(s)} fill="none" stroke={COLOR[s.kind]} strokeWidth={s.kind === "thread" ? 1 : 2.5} strokeDasharray="5 14" style={{ transition: "d 1.2s ease" }}>
              {animate && <animate attributeName="stroke-dashoffset" from="38" to="0" dur={s.kind === "thread" ? "1.6s" : "0.9s"} repeatCount="indefinite" />}
            </path>
          </g>
        );
      })}
    </svg>
  );
}
