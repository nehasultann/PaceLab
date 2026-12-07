"use client";

import { useMemo } from "react";
import { COMPOUND_COLORS, fmtLap } from "@/lib/trace";
import type { SessionSummary } from "@/lib/types";

type Props = {
  summary: SessionSummary;
  a: string;
  b: string;
  onSet: (idx: 0 | 1, abbr: string) => void;
};

type Row = {
  abbr: string;
  name: string;
  team: string | null;
  color: string;
  best: number;
  bestLap: number;
  compound: string | null;
  sectors: (number | null)[];
  ultimate: number | null;
};

/** Live-timing style table: best lap, gap, best sectors (purple = fastest in the session) and ultimate lap. */
export default function TimingTower({ summary, a, b, onSet }: Props) {
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const d of summary.drivers) {
      const timed = d.laps.filter((l) => l.time && !l.pit_out);
      if (!timed.length) continue;
      const bestLap = timed.reduce((x, y) => (y.time < x.time ? y : x));
      const sectors = [0, 1, 2].map((k) => {
        const vals = d.laps.map((l) => l.s?.[k]).filter((v): v is number => v != null && v > 0);
        return vals.length ? Math.min(...vals) : null;
      });
      const ultimate = sectors.every((v) => v != null) ? (sectors as number[]).reduce((x, y) => x + y, 0) : null;
      out.push({ abbr: d.abbr, name: d.name, team: d.team, color: d.color, best: bestLap.time, bestLap: bestLap.lap, compound: bestLap.compound, sectors, ultimate });
    }
    return out.sort((x, y) => x.best - y.best);
  }, [summary]);

  if (!rows.length) return null;
  const leader = rows[0].best;
  const purple = [0, 1, 2].map((k) => Math.min(...rows.map((r) => r.sectors[k] ?? Infinity)));

  return (
    <section className="panel tower">
      <header className="ins-head">
        <h2>Timing tower</h2>
        <p className="muted small">Best sectors in purple are the fastest of the session. Click A or B to compare a driver.</p>
      </header>
      <div className="tower-scroll">
        <table>
          <thead>
            <tr>
              <th>Pos</th>
              <th>Driver</th>
              <th>Best lap</th>
              <th>Gap</th>
              <th>S1</th>
              <th>S2</th>
              <th>S3</th>
              <th title="Sum of the driver's best three sectors">Ultimate</th>
              <th>Tyre</th>
              <th aria-label="Compare" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.abbr} className={r.abbr === a ? "sel-a" : r.abbr === b ? "sel-b" : ""}>
                <td className="pos">{i + 1}</td>
                <td>
                  <span className="team-bar" style={{ background: r.color }} />
                  <strong>{r.abbr}</strong> <span className="muted small hide-sm">{r.team}</span>
                </td>
                <td className="num" title={`Lap ${r.bestLap}`}>
                  {fmtLap(r.best)}
                </td>
                <td className="num muted">{i ? `+${(r.best - leader).toFixed(3)}` : "—"}</td>
                {r.sectors.map((v, k) => (
                  <td key={k} className={`num ${v != null && v === purple[k] ? "purple" : ""}`}>
                    {v?.toFixed(3) ?? "—"}
                  </td>
                ))}
                <td className="num">
                  {r.ultimate ? fmtLap(r.ultimate) : "—"}
                  {r.ultimate && r.best - r.ultimate > 0.0005 && <span className="muted small"> (−{(r.best - r.ultimate).toFixed(3)})</span>}
                </td>
                <td>
                  {r.compound && <i className="tyre" style={{ borderColor: COMPOUND_COLORS[r.compound] ?? "#777" }} title={r.compound}>{r.compound[0]}</i>}
                </td>
                <td className="pick">
                  <button className={r.abbr === a ? "on" : ""} onClick={() => onSet(0, r.abbr)} aria-label={`Set ${r.abbr} as car A`}>
                    A
                  </button>
                  <button className={r.abbr === b ? "on" : ""} onClick={() => onSet(1, r.abbr)} aria-label={`Set ${r.abbr} as car B`}>
                    B
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
