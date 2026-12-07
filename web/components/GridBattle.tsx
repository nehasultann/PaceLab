"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getJSON } from "@/lib/api";
import { drawCar } from "@/lib/carShape";
import { fmtLap, interp } from "@/lib/trace";
import type { GridData, SessionSummary } from "@/lib/types";

const MAX = 6;
const RATES = [0.5, 1, 2, 4];

type Standing = { idx: number; dist: number; gap: number | null; done: boolean };

/** Race up to six drivers' fastest laps at once, with a live leaderboard and a driving-style table. */
export default function GridBattle({ summary }: { summary: SessionSummary }) {
  const ranked = useMemo(
    () => [...summary.drivers].filter((d) => d.fastest_lap).sort((x, y) => Math.min(...x.laps.map((l) => l.time)) - Math.min(...y.laps.map((l) => l.time))),
    [summary],
  );
  const [picked, setPicked] = useState<string[]>(() => ranked.slice(0, 5).map((d) => d.abbr));
  const [data, setData] = useState<GridData | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ t: 0 });
  live.current.t = t;

  useEffect(() => {
    setPicked(ranked.slice(0, 5).map((d) => d.abbr));
    setData(null);
    setPlaying(false);
  }, [ranked]);

  const toggle = (abbr: string) =>
    setPicked((p) => (p.includes(abbr) ? p.filter((x) => x !== abbr) : p.length >= MAX ? p : [...p, abbr]));

  const load = async () => {
    setErr(null);
    setStatus("Loading laps…");
    try {
      const d = await getJSON<GridData>(`/api/grid/${summary.session_key}?drivers=${picked.join(",")}`, setStatus);
      setData(d);
      setT(0);
      setPlaying(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setStatus(null);
    }
  };

  const duration = data ? Math.max(...data.cars.map((c) => c.lap_time)) : 0;

  // Playback clock
  useEffect(() => {
    if (!playing || !data) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * rate;
      last = now;
      setT((x) => {
        const n = x + dt;
        if (n >= duration) {
          setPlaying(false);
          return duration;
        }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, duration, data]);

  // Standings at time t: order on the road, and the gap to the car in front
  const standings: Standing[] = useMemo(() => {
    if (!data) return [];
    const lead = data.cars[0].trace.d.at(-1)!;
    const rows = data.cars.map((c, idx) => {
      const tt = Math.min(t, c.lap_time);
      const dist = interp(c.trace.t, c.trace.d, tt) * (lead / c.trace.d.at(-1)!);
      return { idx, dist, gap: null as number | null, done: t >= c.lap_time };
    });
    rows.sort((x, y) => (x.done && y.done ? data.cars[x.idx].lap_time - data.cars[y.idx].lap_time : y.dist - x.dist));
    rows.forEach((r, i) => {
      if (i === 0) return;
      const ahead = rows[i - 1];
      const me = data.cars[r.idx];
      if (r.done) {
        r.gap = me.lap_time - data.cars[ahead.idx].lap_time;
        return;
      }
      // time this car will need to reach where the car ahead is now
      const target = ahead.dist * (me.trace.d.at(-1)! / lead);
      r.gap = interp(me.trace.d, me.trace.t, target) - Math.min(t, me.lap_time);
    });
    return rows;
  }, [data, t]);

  // Map drawing
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(width * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const xs = data.track.x, ys = data.track.y;
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const s = Math.min((width - 60) / (maxX - minX || 1), (height - 60) / (maxY - minY || 1));
    const ox = (width - (maxX - minX) * s) / 2, oy = (height - (maxY - minY) * s) / 2;
    const px = (x: number) => ox + (x - minX) * s;
    const py = (y: number) => height - (oy + (y - minY) * s);
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(px(x), py(ys[i])) : ctx.moveTo(px(x), py(ys[i]))));
    ctx.strokeStyle = "#232834";
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.strokeStyle = "#3a4150";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = "600 10px ui-sans-serif, system-ui";
    ctx.fillStyle = "#6b7387";
    ctx.textAlign = "center";
    for (const c of data.corners) ctx.fillText(c.number, px(c.x), py(c.y) - 12);

    // draw back-markers first so the leader is on top
    const order = [...standings].reverse();
    for (const st of order) {
      const c = data.cars[st.idx];
      const tt = Math.min(t, c.lap_time);
      const x = interp(c.trace.t, c.trace.x, tt), y = interp(c.trace.t, c.trace.y, tt);
      const x2 = interp(c.trace.t, c.trace.x, Math.min(c.lap_time, tt + 0.3)), y2 = interp(c.trace.t, c.trace.y, Math.min(c.lap_time, tt + 0.3));
      const X = px(x), Y = py(y);
      drawCar(ctx, { x: X, y: Y, angle: Math.atan2(py(y2) - Y, px(x2) - X), length: 26, color: c.color, compound: "#777", outline: "#0b0d12", glow: true });
      ctx.font = "700 11px ui-sans-serif, system-ui";
      ctx.textAlign = "left";
      const label = `${standings.indexOf(st) + 1} ${c.driver}`;
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = "rgba(11,13,18,0.8)";
      ctx.fillRect(X + 12, Y - 20, w, 16);
      ctx.fillStyle = c.color;
      ctx.fillRect(X + 12, Y - 20, 3, 16);
      ctx.fillStyle = "#e7e9ee";
      ctx.fillText(label, X + 18, Y - 8);
    }
  }, [data, t, standings]);

  const metrics: { key: keyof GridData["cars"][0]["style"]; label: string; unit: string; best?: "max" | "min"; hint: string }[] = [
    { key: "top_speed", label: "Top speed", unit: " km/h", best: "max", hint: "Highest speed on the lap" },
    { key: "avg_corner_speed", label: "Corner speed", unit: " km/h", best: "max", hint: "Average minimum speed through the corners" },
    { key: "full_throttle_pct", label: "Full throttle", unit: "%", best: "max", hint: "Share of the lap at 95%+ throttle" },
    { key: "braking_pct", label: "Braking", unit: "%", hint: "Share of the lap on the brakes" },
    { key: "coasting_pct", label: "Coasting", unit: "%", hint: "Neither pedal pressed: lift-and-coast or managing the car" },
    { key: "gear_changes", label: "Gear changes", unit: "", hint: "Up- and downshifts on the lap" },
    { key: "throttle_activity", label: "Throttle activity", unit: "%/s", hint: "How busy the right foot is: lower means smoother" },
  ];

  return (
    <section className="panel gridbattle">
      <header className="ins-head">
        <h2>Grid battle</h2>
        <p className="muted small">Race up to {MAX} drivers&apos; fastest laps at once. Pick drivers, then start.</p>
      </header>
      <div className="grid-pick">
        {ranked.map((d) => (
          <button key={d.abbr} className={`chip-pick ${picked.includes(d.abbr) ? "on" : ""}`} style={{ ["--c" as string]: d.color }} onClick={() => toggle(d.abbr)} aria-pressed={picked.includes(d.abbr)}>
            {d.abbr}
          </button>
        ))}
        <button className="play start" onClick={load} disabled={picked.length < 2 || !!status}>
          {status ? "Loading…" : data ? "Reload" : "Start"}
        </button>
      </div>
      {err && <p className="error small">{err}</p>}
      {status && <p className="muted small">{status}</p>}

      {data && (
        <>
          <div className="grid-stage">
            <canvas ref={canvasRef} className="grid-map" aria-label="Map with all selected cars" />
            <ol className="board">
              {standings.map((st, i) => {
                const c = data.cars[st.idx];
                return (
                  <li key={c.driver} style={{ ["--c" as string]: c.color }}>
                    <span className="bpos">{i + 1}</span>
                    <span className="bname">{c.driver}</span>
                    <span className="bgap">{i === 0 ? (st.done ? fmtLap(c.lap_time) : "Leader") : st.gap != null ? `+${st.gap.toFixed(3)}` : ""}</span>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="grid-controls">
            <button className="ghost" onClick={() => (t >= duration ? (setT(0), setPlaying(true)) : setPlaying((p) => !p))}>
              {playing ? "Pause" : t >= duration ? "Replay" : "Play"}
            </button>
            <input type="range" min={0} max={duration} step={0.05} value={t} onChange={(e) => setT(Number(e.target.value))} aria-label="Grid battle time" />
            <span className="clock">{fmtLap(t)}</span>
            <div className="rates">
              {RATES.map((r) => (
                <button key={r} className={r === rate ? "on" : ""} onClick={() => setRate(r)}>
                  {r}×
                </button>
              ))}
            </div>
          </div>

          <h3 className="sub">Driving style on each fastest lap</h3>
          <div className="tower-scroll">
            <table className="style-table">
              <thead>
                <tr>
                  <th />
                  {data.cars.map((c) => (
                    <th key={c.driver} style={{ color: c.color }}>
                      {c.driver}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.map((m) => {
                  const vals = data.cars.map((c) => c.style[m.key] as number | null);
                  const nums = vals.filter((v): v is number => v != null);
                  const best = m.best === "max" ? Math.max(...nums) : m.best === "min" ? Math.min(...nums) : null;
                  return (
                    <tr key={m.key}>
                      <th title={m.hint}>{m.label}</th>
                      {vals.map((v, i) => (
                        <td key={i} className={`num ${v != null && v === best ? "purple" : ""}`}>
                          {v == null ? "—" : `${v}${m.unit}`}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                <tr>
                  <th>Lap time</th>
                  {data.cars.map((c) => (
                    <td key={c.driver} className="num">
                      {fmtLap(c.lap_time)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
