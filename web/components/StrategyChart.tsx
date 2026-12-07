"use client";

import { COMPOUND_COLORS } from "@/lib/trace";
import type { SessionSummary } from "@/lib/types";

/** Tyre strategy: each driver's stints as coloured bars across the race. A new stint starts at each pit stop. */
export default function StrategyChart({ summary, highlight }: { summary: SessionSummary; highlight: string[] }) {
  const maxLap = Math.max(0, ...summary.drivers.flatMap((d) => d.laps.map((l) => l.lap)));
  if (!maxLap) return null;
  // order by laps completed, then by best lap: a rough finishing order
  const drivers = [...summary.drivers].sort((x, y) => y.laps.length - x.laps.length || 0);
  const used = new Set<string>();

  return (
    <section className="panel strategy">
      <header className="ins-head">
        <h2>Tyre strategy</h2>
        <p className="muted small">Stints by compound, split at pit stops where the car stopped (safety-car drive-throughs are ignored). Ordered by laps completed.</p>
      </header>
      <div className="stints">
        {drivers.map((d) => {
          // A stint ends at a real pit stop (car stationary) or when the reported compound changes.
          const stopLaps = new Set((d.stops ?? []).map((s) => s.lap));
          const stints: { from: number; to: number; compound: string }[] = [];
          for (const l of [...d.laps].sort((x, y) => x.lap - y.lap)) {
            const c = l.compound ?? "UNKNOWN";
            used.add(c);
            const last = stints.at(-1);
            // a stop on lap s ends the stint containing s, unless that stint already began at s
            // (some data switches the compound on the stop lap itself)
            const pitted = last != null && [...stopLaps].some((s) => s >= last.from && s <= last.to && s !== last.from && s < l.lap);
            if (last && last.compound === c && !pitted) last.to = l.lap;
            else stints.push({ from: l.lap, to: l.lap, compound: c });
          }
          return (
            <div key={d.abbr} className={`stint-row ${highlight.includes(d.abbr) ? "hl" : ""}`}>
              <span className="stint-name">
                <i style={{ background: d.color }} />
                {d.abbr}
              </span>
              <div className="stint-track">
                {stints.map((s) => (
                  <span
                    key={s.from}
                    className="stint"
                    style={{
                      left: `${((s.from - 1) / maxLap) * 100}%`,
                      width: `calc(${((s.to - s.from + 1) / maxLap) * 100}% - 2px)`,
                      background: COMPOUND_COLORS[s.compound] ?? "#555",
                    }}
                    title={`${d.abbr}: ${s.compound}, laps ${s.from}–${s.to} (${s.to - s.from + 1} laps)`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="legend-row small muted">
        {[...used].filter((c) => COMPOUND_COLORS[c]).map((c) => (
          <span key={c}>
            <i style={{ background: COMPOUND_COLORS[c] }} /> {c.toLowerCase()}
          </span>
        ))}
        <span>Laps 1–{maxLap}</span>
      </div>
    </section>
  );
}
