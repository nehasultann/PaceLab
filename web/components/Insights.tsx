"use client";

import { useMemo } from "react";
import type { Comparison, CornerInsight } from "@/lib/types";

type Props = {
  data: Comparison;
  colors: [string, string];
  focus: string | null;
  onPick: (c: CornerInsight) => void;
};

/** Turn the numbers for one corner into a short, plain-English explanation.
 *  What helped the faster car is listed first; what went against it is phrased as "despite". */
export function explain(c: CornerInsight, a: string, b: string): { who: string; idx: 0 | 1; reasons: string[] } {
  const aWins = c.gain_a >= 0;
  const w = aWins ? "a" : "b";
  const l = aWins ? "b" : "a";
  const num = (k: string, side: string) => c[`${k}_${side}` as keyof CornerInsight] as number | null;
  const pros: string[] = [];
  const cons: string[] = [];

  const bw = num("brake", w), bl = num("brake", l);
  if (bw != null && bl != null && Math.abs(bl - bw) >= 6) {
    (bw < bl ? pros : cons).push(`brakes ${Math.round(Math.abs(bl - bw))} m ${bw < bl ? "later" : "earlier"}`);
  } else if (bw == null && bl != null) {
    pros.push("flat out where the other car brakes");
  }
  for (const [key, where] of [["min_speed", "at the apex"], ["exit_speed", "on exit"]] as const) {
    const diff = (num(key, w) ?? 0) - (num(key, l) ?? 0);
    if (Math.abs(diff) >= 3) (diff > 0 ? pros : cons).push(`${diff > 0 ? "+" : "−"}${Math.abs(Math.round(diff))} km/h ${where}`);
  }
  if (!pros.length) {
    const avg = (num("avg_speed", w) ?? 0) - (num("avg_speed", l) ?? 0);
    pros.push(avg >= 0.5 ? `+${avg.toFixed(1)} km/h average through the section` : "a tighter line through the section");
  }
  const reasons = [...pros, ...(cons.length ? [`despite ${cons.join(", ")}`] : [])];
  return { who: aWins ? a : b, idx: aWins ? 0 : 1, reasons };
}

export default function Insights({ data, colors, focus, onPick }: Props) {
  const [A, B] = data.cars;
  const sorted = useMemo(() => [...data.insights].sort((x, y) => Math.abs(y.gain_a) - Math.abs(x.gain_a)), [data]);
  const biggest = Math.max(0.05, ...data.insights.map((c) => Math.abs(c.gain_a)));
  const total = B.lap_time - A.lap_time;

  if (!data.insights.length) return null;

  return (
    <section className="panel insights">
      <header className="ins-head">
        <h2>Where the time went</h2>
        <p className="muted small">
          {Math.abs(total) < 0.0005
            ? "Dead heat."
            : `${total > 0 ? A.driver : B.driver} is ${Math.abs(total).toFixed(3)}s faster over the lap.`}{" "}
          Click a corner to watch it.
        </p>
      </header>

      {/* Every corner as a chip, coloured by who won it, in lap order */}
      <div className="corner-strip" role="list" aria-label="Corners in lap order">
        {data.insights.map((c) => {
          const idx = c.gain_a >= 0 ? 0 : 1;
          return (
            <button
              key={c.corner}
              role="listitem"
              className={`chip ${focus === c.corner ? "on" : ""}`}
              style={{ ["--c" as string]: colors[idx], opacity: 0.35 + 0.65 * (Math.abs(c.gain_a) / biggest) }}
              onClick={() => onPick(c)}
              title={`T${c.corner}: ${idx ? B.driver : A.driver} +${Math.abs(c.gain_a).toFixed(3)}s`}
            >
              T{c.corner}
            </button>
          );
        })}
      </div>

      <ol className="ins-list">
        {sorted.slice(0, 5).map((c, rank) => {
          const e = explain(c, A.driver, B.driver);
          return (
            <li key={c.corner}>
              <button
                className={`ins-card ${focus === c.corner ? "on" : ""}`}
                style={{ ["--c" as string]: colors[e.idx], animationDelay: `${rank * 70}ms` }}
                onClick={() => onPick(c)}
              >
                <span className="ins-corner">T{c.corner}</span>
                <span className="ins-body">
                  <strong>
                    {e.who} gains {Math.abs(c.gain_a).toFixed(3)}s
                  </strong>
                  <span className="muted">{e.reasons.join(" · ")}</span>
                </span>
                <span className="ins-bar" aria-hidden>
                  <i style={{ width: `${(Math.abs(c.gain_a) / biggest) * 100}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
