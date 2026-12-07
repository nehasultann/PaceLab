"use client";

import { useMemo, type MouseEvent } from "react";
import { at, interp } from "@/lib/trace";
import type { Comparison } from "@/lib/types";

type Props = {
  data: Comparison;
  colors: [string, string];
  t: number;
  onSeek: (t: number) => void;
};

const W = 1000; // viewBox width; maps to lap distance

function path(xs: number[], ys: number[], maxX: number, minY: number, maxY: number, h: number): string {
  const out: string[] = [];
  const step = Math.max(1, Math.floor(xs.length / 1200));
  for (let i = 0; i < xs.length; i += step) {
    const X = (xs[i] / maxX) * W;
    const Y = h - ((ys[i] - minY) / (maxY - minY || 1)) * h;
    out.push(`${out.length ? "L" : "M"}${X.toFixed(1)},${Y.toFixed(1)}`);
  }
  return out.join("");
}

export default function TelemetryCharts({ data, colors, t, onSeek }: Props) {
  const [a, b] = data.cars;
  const lapLen = a.trace.d[a.trace.d.length - 1];
  // Car B's distance is scaled to car A's lap length, the same way the backend aligns the gap.
  const bScale = lapLen / (b.trace.d[b.trace.d.length - 1] || 1);
  const bD = useMemo(() => b.trace.d.map((d) => d * bScale), [b, bScale]);

  const maxGap = Math.max(0.2, ...data.delta.delta.map(Math.abs));
  const cursorA = (Math.min(at(a.trace, "d", Math.min(t, a.lap_time)), lapLen) / lapLen) * W;
  const cursorB = (Math.min(interp(b.trace.t, bD, Math.min(t, b.lap_time)), lapLen) / lapLen) * W;

  const seek = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dist = ((e.clientX - r.left) / r.width) * lapLen;
    onSeek(interp(a.trace.d, a.trace.t, dist));
  };

  const panels = [
    {
      key: "gap",
      label: `Gap (${b.driver} behind ${a.driver}, s)`,
      h: 90,
      body: (h: number) => (
        <>
          {data.sectors.map((s, i) => (
            <rect
              key={i}
              x={(s.start / lapLen) * W}
              width={((s.end - s.start) / lapLen) * W}
              y={0}
              height={h}
              fill={s.gain_a >= 0 ? colors[0] : colors[1]}
              opacity={Math.min(0.28, 0.05 + Math.abs(s.gain_a) * 0.8)}
            />
          ))}
          <line x1={0} x2={W} y1={h / 2} y2={h / 2} className="axis" />
          <path d={path(data.delta.d, data.delta.delta, lapLen, -maxGap, maxGap, h)} className="line" stroke="#e7e9ee" />
        </>
      ),
    },
    {
      key: "speed",
      label: "Speed (km/h)",
      h: 130,
      body: (h: number) => (
        <>
          <path d={path(a.trace.d, a.trace.speed, lapLen, 50, 350, h)} className="line" stroke={colors[0]} />
          <path d={path(bD, b.trace.speed, lapLen, 50, 350, h)} className="line" stroke={colors[1]} />
        </>
      ),
    },
    {
      key: "throttle",
      label: "Throttle (%)",
      h: 60,
      body: (h: number) => (
        <>
          <path d={path(a.trace.d, a.trace.throttle, lapLen, 0, 100, h)} className="line" stroke={colors[0]} />
          <path d={path(bD, b.trace.throttle, lapLen, 0, 100, h)} className="line" stroke={colors[1]} />
        </>
      ),
    },
    {
      key: "brake",
      label: "Brake",
      h: 34,
      body: (h: number) => (
        <>
          <path d={path(a.trace.d, a.trace.brake.map((v) => v * 0.45 + 0.5), lapLen, 0, 1, h)} className="line" stroke={colors[0]} />
          <path d={path(bD, b.trace.brake.map((v) => v * 0.45), lapLen, 0, 1, h)} className="line" stroke={colors[1]} />
        </>
      ),
    },
  ];

  let lastLabel = -Infinity;

  return (
    <div className="charts">
      {panels.map((p) => (
        <div key={p.key} className="chart">
          <div className="chart-label">{p.label}</div>
          <svg viewBox={`0 0 ${W} ${p.h}`} preserveAspectRatio="none" height={p.h} onClick={seek} role="img" aria-label={p.label}>
            {p.body(p.h)}
            <line x1={cursorB} x2={cursorB} y1={0} y2={p.h} className="cursor" stroke={colors[1]} />
            <line x1={cursorA} x2={cursorA} y1={0} y2={p.h} className="cursor" stroke={colors[0]} />
          </svg>
        </div>
      ))}
      <div className="corner-axis">
        {data.corners
          .filter((c) => {
            // drop labels that would overlap the last label kept
            if (c.d - lastLabel < lapLen * 0.025) return false;
            lastLabel = c.d;
            return true;
          })
          .map((c) => (
            <span key={c.number} style={{ left: `${(c.d / lapLen) * 100}%` }}>
              T{c.number}
            </span>
          ))}
      </div>
    </div>
  );
}
