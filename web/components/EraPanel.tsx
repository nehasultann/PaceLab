"use client";

import { interp } from "@/lib/trace";
import type { Comparison, EraStraight } from "@/lib/types";

type Props = { data: Comparison; colors: [string, string]; onSeek: (t: number) => void };

const fmt = (v: number | null | undefined, unit = "", digits = 0) => (v == null ? "—" : `${v.toFixed(digits)}${unit}`);

/** Plain-English findings from the numbers. Worded as observations, with likely causes hedged. */
function findings(data: Comparison): string[] {
  const e = data.era!;
  const [A, B] = data.cars;
  const out: string[] = [];
  const dt = B.lap_time - A.lap_time;
  out.push(`${dt > 0 ? A.driver : B.driver} is ${Math.abs(dt).toFixed(3)}s faster over the lap.`);

  const faded = e.straights.filter((s) => s.fade_b - s.fade_a >= 8);
  if (faded.length) {
    const worst = faded.reduce((x, y) => (y.fade_b - y.fade_a > x.fade_b - x.fade_a ? y : x));
    out.push(
      `On ${faded.length} straight${faded.length > 1 ? "s" : ""}, ${B.driver} stops gaining speed early and loses up to ${worst.fade_b.toFixed(0)} km/h with the throttle still flat, ` +
        `while ${A.driver} keeps accelerating to the braking zone. That pattern is consistent with the car running out of deployable electrical energy before the end of the straight.`,
    );
  }
  const fadedA = e.straights.filter((s) => s.fade_a - s.fade_b >= 8);
  if (fadedA.length) out.push(`${A.driver} shows the same end-of-straight speed loss on ${fadedA.length} straight${fadedA.length > 1 ? "s" : ""}.`);

  const ft = e.full_throttle_pct.b - e.full_throttle_pct.a;
  if (Math.abs(ft) >= 2) out.push(`${B.driver} is at full throttle for ${Math.abs(ft).toFixed(1)}% ${ft < 0 ? "less" : "more"} of the lap (${e.full_throttle_pct.b}% vs ${e.full_throttle_pct.a}%).`);

  for (const [label, c] of [["slow", e.slow_corners], ["fast", e.fast_corners]] as const) {
    if (c.n && c.a != null && c.b != null && Math.abs(c.b - c.a) >= 3) {
      out.push(`In the ${c.n} ${label} corners, ${B.driver}'s minimum speed is ${Math.abs(c.b - c.a).toFixed(0)} km/h ${c.b < c.a ? "lower" : "higher"} on average.`);
    }
  }
  if (e.brake_point_shift_m != null && Math.abs(e.brake_point_shift_m) >= 5) {
    out.push(`${B.driver} starts braking ${Math.abs(e.brake_point_shift_m).toFixed(0)} m ${e.brake_point_shift_m > 0 ? "earlier" : "later"} on average.`);
  }
  if (e.drs_pct.a > 5 && e.drs_pct.b < 1) {
    out.push(`${A.driver} has DRS open for ${e.drs_pct.a}% of the lap; ${B.driver}'s timing data reports none (the newer rules replace DRS with active aerodynamics, which the public data doesn't show).`);
  }
  return out;
}

function StraightChart({ s, data, colors, onSeek }: { s: EraStraight; data: Comparison; colors: [string, string]; onSeek: (t: number) => void }) {
  const [A, B] = data.cars;
  const lapA = A.trace.d.at(-1)!;
  const bD = B.trace.d.map((d) => d * (lapA / B.trace.d.at(-1)!));
  const lo = s.start - 60, hi = s.end + 80;
  const W = 300, H = 90;
  const all = [s.peak_a, s.peak_b, s.end_a, s.end_b];
  const vMax = Math.max(...all) + 8, vMin = Math.min(...all) - 60;
  const X = (d: number) => ((d - lo) / (hi - lo)) * W;
  const Y = (v: number) => H - ((v - vMin) / (vMax - vMin)) * H;
  const line = (ds: number[], vs: number[]) =>
    ds
      .map((d, i) => [d, vs[i]] as const)
      .filter(([d]) => d >= lo && d <= hi)
      .map(([d, v], i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Y(v).toFixed(1)}`)
      .join("");
  return (
    <button className="straight" onClick={() => onSeek(Math.max(0, interp(A.trace.d, A.trace.t, s.start) - 1))} title="Watch this straight">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <rect x={X(s.start)} width={X(s.end) - X(s.start)} y={0} height={H} className="flatzone" />
        <path d={line(A.trace.d, A.trace.speed)} stroke={colors[0]} className="line" />
        <path d={line(bD, B.trace.speed)} stroke={colors[1]} className="line" />
        <circle cx={X(s.peak_at_a)} cy={Y(s.peak_a)} r={3.5} fill={colors[0]} />
        <circle cx={X(s.peak_at_b)} cy={Y(s.peak_b)} r={3.5} fill={colors[1]} />
      </svg>
      <span className="straight-cap">
        <strong>
          {Math.round(s.start)}–{Math.round(s.end)} m
        </strong>
        <span>
          <i style={{ background: colors[0] }} /> {A.driver} peak {s.peak_a.toFixed(0)}
          {s.fade_a >= 3 ? `, −${s.fade_a.toFixed(0)}` : ""}
        </span>
        <span>
          <i style={{ background: colors[1] }} /> {B.driver} peak {s.peak_b.toFixed(0)}
          {s.fade_b >= 3 ? `, −${s.fade_b.toFixed(0)} flat out` : ""}
        </span>
      </span>
    </button>
  );
}

export default function EraPanel({ data, colors, onSeek }: Props) {
  if (!data.era) return null;
  const e = data.era;
  const [A, B] = data.cars;
  const tiles: [string, string, string][] = [
    ["Lap time", `${A.lap_time.toFixed(3)}s`, `${B.lap_time.toFixed(3)}s`],
    ["Top speed", fmt(e.top_speed.a, " km/h"), fmt(e.top_speed.b, " km/h")],
    ["Full throttle", fmt(e.full_throttle_pct.a, "%", 1), fmt(e.full_throttle_pct.b, "%", 1)],
    ["Slow-corner min speed", fmt(e.slow_corners.a, " km/h"), fmt(e.slow_corners.b, " km/h")],
    ["Fast-corner min speed", fmt(e.fast_corners.a, " km/h"), fmt(e.fast_corners.b, " km/h")],
    ["Braking", fmt(e.braking_pct.a, "% of lap", 1), fmt(e.braking_pct.b, "% of lap", 1)],
    ["DRS open", fmt(e.drs_pct.a, "%", 1), fmt(e.drs_pct.b, "%", 1)],
    ["Max RPM", fmt(e.max_rpm.a), fmt(e.max_rpm.b)],
  ];
  return (
    <section className="panel era">
      <header className="ins-head">
        <h2>What changed between the cars</h2>
        <p className="muted small">
          {A.driver} ({A.team}) vs {B.driver} ({B.team}), {A.session}
        </p>
      </header>
      <ul className="findings">
        {findings(data).map((f, i) => (
          <li key={i} style={{ animationDelay: `${i * 80}ms` }}>
            {f}
          </li>
        ))}
      </ul>
      <div className="tiles">
        {tiles.map(([k, va, vb]) => (
          <div key={k} className="tile">
            <span className="muted small">{k}</span>
            <span style={{ color: colors[0] }}>{va}</span>
            <span style={{ color: colors[1] }}>{vb}</span>
          </div>
        ))}
      </div>
      {e.straights.length > 0 && (
        <>
          <h3 className="sub">Speed along each straight (shaded: full throttle). Click to watch.</h3>
          <div className="straights">
            {e.straights.map((s) => (
              <StraightChart key={s.start} s={s} data={data} colors={colors} onSeek={onSeek} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
