"use client";

import { useEffect, useMemo, useState } from "react";
import { getJSON } from "@/lib/api";
import { COMPOUND_COLORS } from "@/lib/trace";
import type { EventInfo } from "@/lib/types";

// ---------------------------------------------------------------- API shapes

type Finish = { position: number | null; dnf: boolean; dns: boolean } | null;
type PaceRow = {
  number: number;
  driver: string;
  name: string | null;
  team: string | null;
  color: string;
  pace: number | null;
  se: number | null;
  long_run_laps: number;
  long_runs: number;
  confidence: "high" | "medium" | "low" | "none";
  rank: number | null;
  long_run_pace: number | null;
  long_run_rank: number | null;
  mover: number | null;
  practice_rank: number | null;
  quali_rank: number | null;
  actual_pace: number | null;
  actual_rank: number | null;
  finish: Finish;
};
type Metric = { spearman: number; top3: number; mae_pos: number; drivers: number } | null;
type Prediction = {
  meeting_key: number;
  name: string;
  year: number;
  sessions: string[];
  race_done: boolean;
  wet_race: boolean;
  has_quali: boolean;
  quali_weight: number;
  practice_weight: number;
  fuel_s_per_lap: number;
  degradation: Record<string, number>;
  rows: PaceRow[];
  metrics: { model: Metric; long_run: Metric; practice: Metric; quali: Metric } | null;
  runs?: { number: number; session: string; compound: string; laps: [number, number][] }[];
};
type Agg = { spearman: number | null; top3: number | null; mae_pos: number | null };
type MoverStats = { drivers: number; corr: number; strong_signals: number; strong_right_direction: number; avg_positions_moved_when_signal_up: number; avg_positions_moved_when_signal_down: number };
type MoversFile = { threshold: number } & Record<string, { long_runs: MoverStats; practice: MoverStats; shuffled: { corr: number; strong_right_direction: number } } | number>;
type Backtest = {
  chosen: { fuel_s_per_lap: number; tolerance: number; min_laps?: number; driver_ridge?: number | null; quali_weight: number };
  long_run_setting: { fuel_s_per_lap: number; tolerance: number; min_laps?: number; driver_ridge?: number | null };
  weight_curve?: { quali_weight: number; train: number | null; test: number | null }[];
  movers?: MoversFile;
  prequali?: { chosen_practice_weight: number; curve: { practice_weight: number; train: number; test: number }[] };
  summary: Record<string, { races: number; model: Agg; long_run_only: Agg; quali: Agg; practice: Agg }>;
  wet_races: { races: number; model: Agg; quali: Agg };
  weekends: { meeting_key: number; name: string; year: number; wet: boolean; metrics: { model: Metric; quali: Metric; practice: Metric; long_run: Metric } }[];
};

export type PaceView = "prediction" | "longruns" | "backtest" | "outlook";

type SeasonPair = { from: number; to: number; regulation_change: boolean; late: { spearman: number; top_team_right: boolean } | null; full: { spearman: number; top_team_right: boolean } | null };
type Outlook = {
  season: number;
  based_on: number;
  window: number;
  method: "late" | "full";
  method_scores_stable: Record<string, number>;
  validation: SeasonPair[];
  outlook: { team: string; color: string; gap_pct: number; se: number | null; late_gap_pct: number | null; full_gap_pct: number; trend_pct: number | null; races: number }[];
  too_close: string[];
};

const FIRST_YEAR = 2023;
const fmt = (v: number | null | undefined, d = 3) => (v == null ? "—" : v.toFixed(d));

// ---------------------------------------------------------------- component

type Props = {
  view: PaceView;
  initial: { year?: number; meeting?: number };
  onSelect: (year: number, meeting: number | null) => void;
  onStatus: (msg: string | null) => void;
};

/** Race pace predictor: who is fastest on race pace, from practice long runs (and qualifying). */
export default function RacePace({ view, initial, onSelect, onStatus }: Props) {
  const thisYear = new Date().getUTCFullYear();
  const years = useMemo(() => Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => thisYear - i), [thisYear]);
  const [year, setYear] = useState(initial.year ?? thisYear);
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [meeting, setMeeting] = useState<number | null>(initial.meeting ?? null);
  const [pred, setPred] = useState<Prediction | null>(null);
  const [backtest, setBacktest] = useState<Backtest | null>(null);
  const [outlook, setOutlook] = useState<Outlook | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // weekends with at least one practice session done, latest first
  useEffect(() => {
    let off = false;
    onStatus("Loading season…");
    getJSON<EventInfo[]>(`/api/events/${year}`, (m) => !off && onStatus(m))
      .then((evs) => {
        if (off) return;
        const withPractice = evs.filter((e) => e.sessions.some((s) => /practice|sprint$/i.test(s.name))).reverse();
        setEvents(withPractice);
        setMeeting((m) => (m && withPractice.some((e) => e.meeting_key === m) ? m : (withPractice[0]?.meeting_key ?? null)));
      })
      .catch((e) => !off && setErr(e.message))
      .finally(() => !off && onStatus(null));
    return () => {
      off = true;
    };
  }, [year, onStatus]);

  useEffect(() => onSelect(year, meeting), [year, meeting, onSelect]);

  useEffect(() => {
    if (!meeting || (view !== "prediction" && view !== "longruns") || pred?.meeting_key === meeting) return;
    let off = false;
    setPred(null);
    setErr(null);
    onStatus("Analysing practice long runs…");
    getJSON<Prediction>(`/api/pace/${meeting}`, (m) => !off && onStatus(m))
      .then((p) => !off && setPred(p))
      .catch((e) => !off && setErr(e.message))
      .finally(() => !off && onStatus(null));
    return () => {
      off = true;
    };
  }, [meeting, view, onStatus, pred?.meeting_key]);

  useEffect(() => {
    if (view !== "outlook" || outlook) return;
    getJSON<Outlook>("/api/pace/season")
      .then(setOutlook)
      .catch((e) => setErr(e.message));
  }, [view, outlook]);

  useEffect(() => {
    if (view !== "backtest" || backtest) return;
    getJSON<Backtest>("/api/pace/backtest")
      .then(setBacktest)
      .catch((e) => setErr(e.message));
  }, [view, backtest]);

  return (
    <>
      <section className="panel pace-picker">
        <div className="era-intro">
          <h2>Race pace predictor</h2>
          <p className="muted small">
            Predicts the race-pace order from practice long runs (fuel- and tyre-corrected) and qualifying. Once the race has run,
            the prediction is scored against the actual race pace.
          </p>
        </div>
        {(view === "prediction" || view === "longruns") && (
          <div className="pickers">
            <label className="field">
              <span>Season</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Grand Prix</span>
              <select value={meeting ?? ""} onChange={(e) => setMeeting(Number(e.target.value))}>
                {events.map((e) => (
                  <option key={e.meeting_key} value={e.meeting_key}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </section>
      {err && <p className="error banner">{err}</p>}
      {view === "prediction" && pred && <PredictionView p={pred} />}
      {view === "longruns" && pred && <LongRunsView p={pred} />}
      {view === "backtest" && backtest && <BacktestView b={backtest} />}
      {view === "outlook" && outlook && <OutlookView o={outlook} />}
    </>
  );
}

// ---------------------------------------------------------------- prediction

const MOVER_THRESHOLD = 3;

function PredictionView({ p }: { p: Prediction }) {
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    getJSON<Backtest>("/api/pace/backtest")
      .then((b) => {
        const m = b.movers?.["test 2025-2026"];
        const t = b.movers?.["train 2023-2024"];
        const pick = typeof m === "object" && m.long_runs.strong_signals >= 30 ? m : t;
        if (typeof pick === "object") setRate(pick.long_runs.strong_right_direction);
      })
      .catch(() => setRate(null));
  }, []);
  const rows = p.rows.filter((r) => r.pace != null).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const maxGap = Math.max(0.5, ...rows.map((r) => (r.pace ?? 0) + (r.se ?? 0)));
  const basis = [p.sessions.join(", "), p.has_quali && p.quali_weight > 0 ? "Qualifying" : null].filter(Boolean).join(" + ");
  const movers = p.rows.filter((r) => r.mover != null && Math.abs(r.mover) >= MOVER_THRESHOLD).sort((a, b) => (b.mover ?? 0) - (a.mover ?? 0));
  const followsQuali = p.has_quali && p.quali_weight >= 0.99;
  return (
    <section className="panel pace">
      <header className="ins-head">
        <h2>
          {p.year} {p.name}: predicted race pace
        </h2>
        <p className="muted small">Based on {basis}. Gap is seconds per lap behind the fastest; bars show ± one standard error.</p>
      </header>

      <p className="explain small">
        {followsQuali
          ? "Across 2023–2024, qualifying order was the best predictor of race pace, so after qualifying the predicted order follows it. Practice long runs then add something qualifying can't: which drivers are likely to race faster or slower than they qualified."
          : `Qualifying hasn't run yet, so the order blends the practice timesheet (${Math.round(p.practice_weight * 100)}%) with long-run pace (${Math.round((1 - p.practice_weight) * 100)}%). In the backtest this beat the timesheet alone, in 2023–2024 and again in 2025–2026.`}
      </p>

      {movers.length > 0 && (
        <div className="movers">
          <h3 className="sub">
            Likely movers: long-run pace at least {MOVER_THRESHOLD} places away from qualifying
            {rate != null && ` (signals like these pointed the right way ${Math.round(rate * 100)}% of the time in the backtest, against about 50% by chance)`}
          </h3>
          <div className="mover-list">
            {movers.map((r) => {
              const hit = r.actual_rank != null && r.quali_rank != null ? Math.sign(r.quali_rank - r.actual_rank) === Math.sign(r.mover ?? 0) : null;
              return (
                <div key={r.number} className={`mover ${(r.mover ?? 0) > 0 ? "up" : "down"}`} style={{ ["--c" as string]: r.color }}>
                  <strong>{r.driver}</strong>
                  <span>
                    qualified P{r.quali_rank} · long runs P{r.long_run_rank}
                  </span>
                  <span className="mv">{(r.mover ?? 0) > 0 ? `likely faster (+${r.mover})` : `likely slower (${r.mover})`}</span>
                  {p.race_done && hit != null && <span className={`outcome ${hit ? "good" : "bad"}`}>{hit ? "right" : "wrong"} · raced P{r.actual_rank}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {p.race_done && p.metrics && (
        <div className={`score ${p.wet_race ? "wet" : ""}`}>
          {p.wet_race && <p className="small">Wet race: dry practice can&apos;t predict it, so this weekend is left out of the headline accuracy.</p>}
          <div className="score-tiles">
            {(
              [
                ["Prediction", p.metrics.model],
                ["Long runs only", p.metrics.long_run],
                ["Qualifying order", p.metrics.quali],
                ["Fastest practice lap", p.metrics.practice],
              ] as const
            ).map(([label, m]) => (
              <div key={label} className="tile">
                <span className="muted small">{label}</span>
                <span className="num">{m ? `ρ ${m.spearman.toFixed(2)}` : "—"}</span>
                <span className="muted small">{m ? `${Math.round(m.top3 * 3)}/3 top three · ${m.mae_pos} pos. avg error` : ""}</span>
              </div>
            ))}
          </div>
          <p className="muted small">
            ρ is the rank correlation with the actual race pace (1 = perfect order). Actual race pace is each driver&apos;s median
            green-flag lap, without lap 1, pit stops or safety cars.
          </p>
        </div>
      )}

      <div className="tower-scroll">
        <table className="pace-table">
          <thead>
            <tr>
              <th>Pred.</th>
              <th>Driver</th>
              <th>Gap / lap</th>
              <th aria-label="Gap chart" />
              <th title="Laps in practice long runs">Long-run laps</th>
              <th>Long runs</th>
              <th title="Qualifying rank minus long-run rank: positive means long runs say faster than they qualified">Signal</th>
              <th>Quali</th>
              <th>Practice</th>
              {p.race_done && (
                <>
                  <th>Actual</th>
                  <th>Actual gap</th>
                  <th>Finish</th>
                  <th title="Predicted position minus actual race-pace position">Error</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const err = r.rank != null && r.actual_rank != null ? r.rank - r.actual_rank : null;
              return (
                <tr key={r.number}>
                  <td className="pos">{r.rank}</td>
                  <td>
                    <span className="team-bar" style={{ background: r.color }} />
                    <strong>{r.driver}</strong> <span className="muted small hide-sm">{r.team}</span>
                  </td>
                  <td className="num">{r.rank === 1 ? "—" : `+${fmt(r.pace)}`}</td>
                  <td className="gapbar-cell">
                    <span className="gapbar">
                      <i className="gb-se" style={{ left: `${(Math.max(0, (r.pace ?? 0) - (r.se ?? 0)) / maxGap) * 100}%`, width: `${((2 * (r.se ?? 0)) / maxGap) * 100}%` }} />
                      <i className="gb-dot" style={{ left: `${((r.pace ?? 0) / maxGap) * 100}%`, background: r.color }} />
                    </span>
                  </td>
                  <td className="num">
                    {r.long_run_laps} <span className={`conf ${r.confidence}`}>{r.confidence}</span>
                  </td>
                  <td className="num muted">{r.long_run_rank ?? "—"}</td>
                  <td className={`num ${r.mover == null ? "muted" : r.mover >= MOVER_THRESHOLD ? "good" : r.mover <= -MOVER_THRESHOLD ? "bad" : "muted"}`}>
                    {r.mover == null ? "—" : r.mover > 0 ? `+${r.mover}` : r.mover}
                  </td>
                  <td className="num muted">{r.quali_rank ?? "—"}</td>
                  <td className="num muted">{r.practice_rank ?? "—"}</td>
                  {p.race_done && (
                    <>
                      <td className="num">{r.actual_rank ?? "—"}</td>
                      <td className="num muted">{r.actual_pace == null ? "—" : r.actual_rank === 1 ? "—" : `+${fmt(r.actual_pace)}`}</td>
                      <td className="num muted">{r.finish ? (r.finish.dns ? "DNS" : r.finish.dnf ? "DNF" : r.finish.position ?? "—") : "—"}</td>
                      <td className={`num ${err == null ? "" : Math.abs(err) <= 1 ? "good" : Math.abs(err) >= 4 ? "bad" : ""}`}>
                        {err == null ? "—" : err === 0 ? "0" : err > 0 ? `+${err}` : err}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Tyre wear fitted from long runs (seconds per lap of tyre age):{" "}
        {Object.entries(p.degradation)
          .map(([c, v]) => `${c.toLowerCase()} ${v.toFixed(3)}`)
          .join(", ") || "not enough long runs"}
        . Confidence reflects how many long-run laps a driver did.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- long runs

function LongRunsView({ p }: { p: Prediction }) {
  const ranked = p.rows.filter((r) => r.long_run_laps > 0).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const [picked, setPicked] = useState<number[]>(() => ranked.slice(0, 4).map((r) => r.number));
  const byNum = Object.fromEntries(p.rows.map((r) => [r.number, r]));
  const runs = (p.runs ?? []).filter((r) => picked.includes(r.number));
  const pts = runs.flatMap((r) => r.laps);
  if (!p.runs?.length) return <section className="panel"><p className="muted">No long runs were found in this weekend&apos;s practice.</p></section>;
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const x0 = Math.min(0, ...xs), x1 = Math.max(10, ...xs);
  const y0 = Math.min(...ys) - 0.3, y1 = Math.max(...ys) + 0.3;
  const W = 1000, H = 360, pad = 40;
  const X = (v: number) => pad + ((v - x0) / (x1 - x0 || 1)) * (W - 2 * pad);
  const Y = (v: number) => H - pad - ((v - y0) / (y1 - y0 || 1)) * (H - 2 * pad);
  const toggle = (n: number) => setPicked((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n]));
  const dash: Record<string, string> = { "Practice 1": "6 4", "Practice 2": "", "Practice 3": "2 3", Sprint: "10 3 2 3" };

  return (
    <section className="panel longruns">
      <header className="ins-head">
        <h2>Practice long runs</h2>
        <p className="muted small">Fuel-corrected lap time against tyre age. Line style shows the session, colour the tyre compound. Steeper lines mean more tyre wear.</p>
      </header>
      <div className="grid-pick">
        {ranked.map((r) => (
          <button key={r.number} className={`chip-pick ${picked.includes(r.number) ? "on" : ""}`} style={{ ["--c" as string]: r.color }} onClick={() => toggle(r.number)} aria-pressed={picked.includes(r.number)}>
            {r.driver}
          </button>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="lr-chart" role="img" aria-label="Long-run lap times against tyre age">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = y0 + f * (y1 - y0);
          return (
            <g key={f}>
              <line x1={pad} x2={W - pad} y1={Y(v)} y2={Y(v)} className="axis" />
              <text x={4} y={Y(v) + 4} className="tick">
                {v.toFixed(1)}s
              </text>
            </g>
          );
        })}
        {Array.from({ length: Math.floor((x1 - x0) / 5) + 1 }, (_, i) => x0 + i * 5).map((v) => (
          <text key={v} x={X(v)} y={H - pad + 16} className="tick" textAnchor="middle">
            {v}
          </text>
        ))}
        <text x={W / 2} y={H - 6} className="tick" textAnchor="middle">
          Tyre age (laps)
        </text>
        {runs.map((r, i) => {
          const d = r.laps.map(([a, t], k) => `${k ? "L" : "M"}${X(a).toFixed(1)},${Y(t).toFixed(1)}`).join("");
          const col = COMPOUND_COLORS[r.compound] ?? "#888";
          return (
            <g key={i}>
              <path d={d} fill="none" stroke={col} strokeWidth={2} strokeDasharray={dash[r.session] ?? ""} opacity={0.9} />
              {r.laps.map(([a, t], k) => (
                <circle key={k} cx={X(a)} cy={Y(t)} r={3.2} fill={byNum[r.number]?.color ?? "#888"}>
                  <title>
                    {byNum[r.number]?.driver} · {r.session} · {r.compound.toLowerCase()} · age {a}: {t.toFixed(3)}s
                  </title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <div className="legend-row small muted">
        {Object.keys(p.degradation).map((c) => (
          <span key={c}>
            <i style={{ background: COMPOUND_COLORS[c] }} /> {c.toLowerCase()}
          </span>
        ))}
        <span className="plain">Dots are coloured by team.</span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- backtest

function BacktestView({ b }: { b: Backtest }) {
  const rows = Object.entries(b.summary);
  const cell = (a: Agg, k: keyof Agg, best: boolean) => (
    <td className={`num ${best ? "purple" : ""}`}>{a[k] == null ? "—" : k === "top3" ? `${Math.round((a[k] as number) * 100)}%` : (a[k] as number).toFixed(k === "mae_pos" ? 2 : 3)}</td>
  );
  const methods = [
    ["Prediction", "model"],
    ["Long runs only", "long_run_only"],
    ["Qualifying order", "quali"],
    ["Fastest practice lap", "practice"],
  ] as const;
  const weekends = [...b.weekends].sort((x, y) => y.year - x.year || x.meeting_key - y.meeting_key);
  return (
    <section className="panel backtest">
      <header className="ins-head">
        <h2>Backtest: how accurate is it?</h2>
        <p className="muted small">
          Every setting was chosen on 2023–2024 only and then applied unchanged to 2025–2026. Long runs: at least {b.long_run_setting.min_laps ?? 5} laps,
          laps within {Math.round(b.long_run_setting.tolerance * 100)}% of the run&apos;s pace, fuel effect {b.long_run_setting.fuel_s_per_lap} s/lap
          {b.long_run_setting.driver_ridge != null ? ", team-mates pooled" : ""}. After qualifying the prediction uses qualifying weight {b.chosen.quali_weight}
          {b.prequali ? `; before qualifying, ${Math.round(b.prequali.chosen_practice_weight * 100)}% timesheet and ${Math.round((1 - b.prequali.chosen_practice_weight) * 100)}% long runs` : ""}.
          Dry races only; best value per row in purple.
        </p>
      </header>
      <div className="tower-scroll">
        <table className="pace-table">
          <thead>
            <tr>
              <th>Seasons</th>
              <th>Races</th>
              {methods.map(([label]) => (
                <th key={label} colSpan={3}>
                  {label}
                </th>
              ))}
            </tr>
            <tr>
              <th />
              <th />
              {methods.map(([label]) => (
                <th key={label + "s"} colSpan={3} className="subhead">
                  ρ · top-3 · pos. error
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, r]) => {
              const best = (k: keyof Agg) => {
                const vals = methods.map(([, m]) => r[m][k]).filter((v): v is number => v != null);
                return k === "mae_pos" ? Math.min(...vals) : Math.max(...vals);
              };
              return (
                <tr key={label} className={label.startsWith("test") ? "sel-a" : ""}>
                  <td>
                    <strong>{label}</strong>
                  </td>
                  <td className="num">{r.races}</td>
                  {methods.map(([, m]) => (
                    <FragmentCells key={m}>
                      {cell(r[m], "spearman", r[m].spearman === best("spearman"))}
                      {cell(r[m], "top3", r[m].top3 === best("top3"))}
                      {cell(r[m], "mae_pos", r[m].mae_pos === best("mae_pos"))}
                    </FragmentCells>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Wet races ({b.wet_races.races}) are excluded above: prediction ρ {fmt(b.wet_races.model.spearman, 2)} vs qualifying{" "}
        {fmt(b.wet_races.quali.spearman, 2)}.
      </p>

      {b.weight_curve && (
        <>
          <h3 className="sub">Blending long runs with qualifying (ρ by qualifying weight)</h3>
          <div className="tower-scroll">
            <table className="pace-table">
              <thead>
                <tr>
                  <th>Qualifying weight</th>
                  {b.weight_curve.map((w) => (
                    <th key={w.quali_weight}>{w.quali_weight === 0 ? "long runs only" : w.quali_weight === 1 ? "qualifying only" : w.quali_weight}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["train", "test"] as const).map((k) => (
                  <tr key={k}>
                    <td>{k === "train" ? "train 2023–2024" : "test 2025–2026"}</td>
                    {b.weight_curve!.map((w) => (
                      <td key={w.quali_weight} className="num">
                        {fmt(w[k], 3)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            More weight on qualifying keeps helping, so after qualifying the order follows it. Long runs on their own are weaker than the
            practice timesheet; they earn their place as an extra signal: before qualifying (next table) and in spotting likely movers (below).
          </p>
        </>
      )}

      {b.prequali && (
        <>
          <h3 className="sub">Before qualifying: blending the practice timesheet with long runs (ρ by timesheet weight)</h3>
          <div className="tower-scroll">
            <table className="pace-table">
              <thead>
                <tr>
                  <th>Timesheet weight</th>
                  {b.prequali.curve.map((c) => (
                    <th key={c.practice_weight}>{c.practice_weight === 0 ? "long runs only" : c.practice_weight === 1 ? "timesheet only" : c.practice_weight}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["train", "test"] as const).map((k) => {
                  const best = Math.max(...b.prequali!.curve.map((c) => c[k]));
                  return (
                    <tr key={k}>
                      <td>{k === "train" ? "train 2023–2024" : "test 2025–2026"}</td>
                      {b.prequali!.curve.map((c) => (
                        <td key={c.practice_weight} className={`num ${c[k] === best ? "purple" : ""}`}>
                          {fmt(c[k], 3)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Chosen on 2023–2024: {Math.round(b.prequali.chosen_practice_weight * 100)}% timesheet and {Math.round((1 - b.prequali.chosen_practice_weight) * 100)}% long runs.
            The gain over the timesheet alone is small but held on the unseen 2025–2026 races.
          </p>
        </>
      )}

      {b.movers && (
        <>
          <h3 className="sub">Do long runs spot drivers who race better or worse than they qualified?</h3>
          <div className="tower-scroll">
            <table className="pace-table">
              <thead>
                <tr>
                  <th>Seasons</th>
                  <th>Signal source</th>
                  <th title={`Signals of at least ${b.movers.threshold} places`}>Strong signals</th>
                  <th>Right direction</th>
                  <th>Avg. places gained when signal says faster</th>
                </tr>
              </thead>
              <tbody>
                {(["train 2023-2024", "test 2025-2026"] as const).flatMap((label) => {
                  const g = b.movers![label];
                  if (typeof g !== "object") return [];
                  return [
                    <tr key={label + "lr"} className="sel-a">
                      <td>{label}</td>
                      <td>Long runs</td>
                      <td className="num">{g.long_runs.strong_signals}</td>
                      <td className="num purple">{Math.round(g.long_runs.strong_right_direction * 100)}%</td>
                      <td className="num">{g.long_runs.avg_positions_moved_when_signal_up}</td>
                    </tr>,
                    <tr key={label + "pr"}>
                      <td />
                      <td>Fastest practice lap</td>
                      <td className="num">{g.practice.strong_signals}</td>
                      <td className="num">{Math.round(g.practice.strong_right_direction * 100)}%</td>
                      <td className="num">{g.practice.avg_positions_moved_when_signal_up}</td>
                    </tr>,
                    <tr key={label + "sh"}>
                      <td />
                      <td>Random order (chance)</td>
                      <td className="num">—</td>
                      <td className="num">{Math.round(g.shuffled.strong_right_direction * 100)}%</td>
                      <td className="num">—</td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            A signal is the gap between a driver&apos;s long-run rank and qualifying rank, counted when it is at least {b.movers.threshold} places.
            &quot;Right direction&quot; means the driver then raced faster (or slower) than they qualified, as the signal said. The random row shows
            what chance alone gives with the same method.
          </p>
        </>
      )}

      <h3 className="sub">Every race (ρ of the prediction vs qualifying order)</h3>
      <div className="bt-races">
        {weekends.map((w) => {
          const m = w.metrics.model?.spearman ?? null;
          const q = w.metrics.quali?.spearman ?? null;
          return (
            <div key={w.meeting_key} className={`bt-race ${w.wet ? "wet" : ""}`} title={w.wet ? "Wet race (excluded from the summary)" : ""}>
              <span className="bt-name">
                {w.year} {w.name.replace(" Grand Prix", "")}
                {w.wet ? " (wet)" : ""}
              </span>
              <span className="bt-bars">
                <i className="bt-model" style={{ width: `${Math.max(0, m ?? 0) * 100}%` }} />
                <i className="bt-quali" style={{ width: `${Math.max(0, q ?? 0) * 100}%` }} />
              </span>
              <span className="num small">{fmt(m, 2)}</span>
              <span className="num small muted">{fmt(q, 2)}</span>
            </div>
          );
        })}
      </div>
      <div className="legend-row small muted">
        <span>
          <i style={{ background: "var(--accent)" }} /> prediction
        </span>
        <span>
          <i style={{ background: "#5c6478" }} /> qualifying order
        </span>
      </div>
    </section>
  );
}

function FragmentCells({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}


// ---------------------------------------------------------------- next season

function OutlookView({ o }: { o: Outlook }) {
  const max = Math.max(...o.outlook.map((r) => r.gap_pct + 2 * (r.se ?? 0)), 0.5);
  const stable = o.validation.filter((v) => !v.regulation_change);
  const change = o.validation.find((v) => v.regulation_change);
  const label = o.method === "late" ? `last ${o.window} races` : "whole season";
  return (
    <section className="panel outlook">
      <header className="ins-head">
        <h2>{o.season} outlook: expected team order</h2>
        <p className="muted small">
          From each team&apos;s race pace over the {label} of {o.based_on}: gap to the fastest team as a percentage of lap time, with the
          range of ± two standard errors.
        </p>
      </header>

      <p className="explain small">
        {o.season} keeps the {o.based_on} regulations, the situation where end-of-season form carried over best in past seasons (ρ ≈{" "}
        {o.method_scores_stable[o.method].toFixed(2)}). Winter upgrades and driver changes aren&apos;t in the data, so this is a starting
        point, not a result.
        {o.too_close.length > 1 && ` ${o.too_close.join(", ")} are within each other's margins: too close to call.`}
      </p>

      <div className="tower-scroll">
        <table className="pace-table">
          <thead>
            <tr>
              <th>Exp.</th>
              <th>Team</th>
              <th>Gap</th>
              <th aria-label="Gap chart" />
              <th title={`Average over the whole ${o.based_on} season`}>{o.based_on} average</th>
              <th title="Last races minus season average: negative means the team finished the season closer to the front">Trend</th>
              <th>Races</th>
            </tr>
          </thead>
          <tbody>
            {o.outlook.map((r, i) => {
              const lo = Math.max(0, r.gap_pct - 2 * (r.se ?? 0));
              const hi = r.gap_pct + 2 * (r.se ?? 0);
              return (
                <tr key={r.team} className={o.too_close.includes(r.team) ? "sel-a" : ""}>
                  <td className="pos">{i + 1}</td>
                  <td>
                    <span className="team-bar" style={{ background: r.color }} />
                    <strong>{r.team}</strong>
                  </td>
                  <td className="num">{i === 0 ? "—" : `+${r.gap_pct.toFixed(2)}%`}</td>
                  <td className="gapbar-cell">
                    <span className="gapbar">
                      <i className="gb-se" style={{ left: `${(lo / max) * 100}%`, width: `${((hi - lo) / max) * 100}%` }} />
                      <i className="gb-dot" style={{ left: `${(r.gap_pct / max) * 100}%`, background: r.color }} />
                    </span>
                  </td>
                  <td className="num muted">+{r.full_gap_pct.toFixed(2)}%</td>
                  <td className={`num ${r.trend_pct == null ? "muted" : r.trend_pct < -0.1 ? "good" : r.trend_pct > 0.1 ? "bad" : "muted"}`}>
                    {r.trend_pct == null ? "—" : `${r.trend_pct > 0 ? "+" : ""}${r.trend_pct.toFixed(2)}`}
                  </td>
                  <td className="num muted">{r.races}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        A 1% gap is roughly 0.9 s per lap on a 90-second lap. Highlighted rows are too close to call.{" "}
        {o.outlook.filter((r) => (r.trend_pct ?? 0) < 0).length > o.outlook.length / 2 &&
          `Most teams show a negative trend because the whole field closed up on the front over ${o.based_on}, not because each of them improved more than the others.`}
      </p>

      <h3 className="sub">Has end-of-season form predicted the next season before?</h3>
      <div className="tower-scroll">
        <table className="pace-table">
          <thead>
            <tr>
              <th>Seasons</th>
              <th>Rules</th>
              <th>Last {o.window} races (ρ)</th>
              <th>Whole season (ρ)</th>
              <th>Fastest team right?</th>
            </tr>
          </thead>
          <tbody>
            {o.validation.map((v) => {
              const m = o.method === "late" ? v.late : v.full;
              return (
                <tr key={v.from} className={v.regulation_change ? "" : "sel-a"}>
                  <td>
                    {v.from} to the first {o.window} races of {v.to}
                  </td>
                  <td>{v.regulation_change ? "new regulations" : "stable"}</td>
                  <td className="num">{v.late ? v.late.spearman.toFixed(3) : "—"}</td>
                  <td className="num">{v.full ? v.full.spearman.toFixed(3) : "—"}</td>
                  <td>{m ? (m.top_team_right ? "yes" : "no") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        With stable rules ({stable.map((v) => `${v.from} to ${v.to}`).join(", ")}) the order carried over well; across the{" "}
        {change ? `${change.to} rule change it dropped to ρ ${(o.method === "late" ? change.late : change.full)?.spearman.toFixed(2)}` : "rule change it dropped"}.
        Picking the single fastest team is much harder than the overall order. Race-by-race {o.season} predictions start automatically once
        each weekend&apos;s practice has run.
      </p>
    </section>
  );
}
