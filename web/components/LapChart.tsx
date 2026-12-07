"use client";

import { fmtLap } from "@/lib/trace";
import type { DriverInfo } from "@/lib/types";

type Props = {
  drivers: [DriverInfo | undefined, DriverInfo | undefined];
  colors: [string, string];
  selected: [string, string];
  onPick: (idx: 0 | 1, lap: string) => void;
};

/** Every timed lap of both drivers; click a dot to compare that lap. Slow laps (pit, safety car) are greyed out. */
export default function LapChart({ drivers, colors, selected, onPick }: Props) {
  const laps = drivers.flatMap((d, idx) => (d ? d.laps.filter((l) => l.time).map((l) => ({ ...l, idx: idx as 0 | 1, d })) : []));
  if (!laps.length) return null;
  const best = Math.min(...laps.map((l) => l.time));
  const cutoff = best * 1.07; // F1's 107% rule: anything slower isn't a representative lap
  const shown = laps.filter((l) => l.time <= cutoff);
  const hi = Math.max(...shown.map((l) => l.time), best + 0.5);
  const maxLap = Math.max(...laps.map((l) => l.lap));
  const W = 1000, H = 150, pad = 22;
  const X = (n: number) => pad + ((n - 1) / Math.max(1, maxLap - 1)) * (W - 2 * pad);
  const Y = (t: number) => pad / 2 + ((Math.min(t, hi) - best) / (hi - best || 1)) * (H - pad);
  return (
    <section className="panel lapchart">
      <header className="ins-head">
        <h2>Lap times</h2>
        <p className="muted small">Click a lap to compare it. Laps over 107% of the best are greyed out.</p>
      </header>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Lap times of both drivers">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad} x2={W - pad} y1={Y(best + f * (hi - best))} y2={Y(best + f * (hi - best))} className="axis" />
            <text x={2} y={Y(best + f * (hi - best)) + 4} className="tick">
              {fmtLap(best + f * (hi - best))}
            </text>
          </g>
        ))}
        {laps.map((l) => {
          const slow = l.time > cutoff;
          const on = selected[l.idx] === String(l.lap) || (selected[l.idx] === "fastest" && l.lap === l.d.fastest_lap);
          return (
            <circle
              key={`${l.idx}-${l.lap}`}
              cx={X(l.lap) + (l.idx ? 3 : -3)}
              cy={slow ? H - 4 : Y(l.time)}
              r={on ? 7 : 4.5}
              fill={slow ? "#3a4152" : colors[l.idx]}
              stroke={on ? "#fff" : "none"}
              strokeWidth={2}
              className="lapdot"
              onClick={() => onPick(l.idx, String(l.lap))}
            >
              <title>
                {l.d.abbr} lap {l.lap}: {fmtLap(l.time)}
                {l.compound ? ` (${l.compound})` : ""}
              </title>
            </circle>
          );
        })}
      </svg>
    </section>
  );
}
