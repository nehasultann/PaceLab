"use client";

import { useEffect, useMemo, useState } from "react";
import CarBadges from "@/components/CarBadges";
import CarIcon from "@/components/CarIcon";
import { getJSON } from "@/lib/api";
import { at, COMPOUND_COLORS, fmtLap } from "@/lib/trace";
import type { Comparison, DriverInfo, EventInfo, SessionSummary } from "@/lib/types";

export type EraSelection = { ka: number; kb: number; a: string; b: string; la: string; lb: string; ya: number; yb: number; circuit: number; session: string };

type Props = {
  /** Selection restored from a shared link, if any. */
  initial: Partial<EraSelection>;
  onSelect: (sel: EraSelection | null) => void;
  onStatus: (msg: string | null) => void;
  data: Comparison | null;
  colors: [string, string];
  t: number;
};

const FIRST_YEAR = 2023;

function LapSelect({ driver, value, onChange, label }: { driver?: DriverInfo; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="fastest">Fastest lap{driver?.fastest_lap ? ` (L${driver.fastest_lap})` : ""}</option>
      <option value="ultimate">Ultimate lap (best sectors)</option>
      {driver?.laps.map((l) => (
        <option key={l.lap} value={String(l.lap)}>
          L{l.lap} · {fmtLap(l.time)} {l.compound ? `· ${l.compound[0]}` : ""}
        </option>
      ))}
    </select>
  );
}

/** Pick the same circuit in two seasons, a session type, and a driver and lap from each. */
export default function EraPicker({ initial, onSelect, onStatus, data, colors, t }: Props) {
  const thisYear = new Date().getUTCFullYear();
  const years = useMemo(() => Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => thisYear - i), [thisYear]);
  const [ya, setYa] = useState(initial.ya ?? thisYear - 1);
  const [yb, setYb] = useState(initial.yb ?? thisYear);
  const [evA, setEvA] = useState<EventInfo[]>([]);
  const [evB, setEvB] = useState<EventInfo[]>([]);
  const [circuit, setCircuit] = useState<number | null>(initial.circuit ?? null);
  const [sessionName, setSessionName] = useState(initial.session ?? "Qualifying");
  const [sumA, setSumA] = useState<SessionSummary | null>(null);
  const [sumB, setSumB] = useState<SessionSummary | null>(null);
  const [a, setA] = useState(initial.a ?? "");
  const [b, setB] = useState(initial.b ?? "");
  const [la, setLa] = useState(initial.la ?? "fastest");
  const [lb, setLb] = useState(initial.lb ?? "fastest");
  const [err, setErr] = useState<string | null>(null);

  // Calendars for both seasons
  useEffect(() => {
    let off = false;
    onStatus("Loading seasons…");
    Promise.all([getJSON<EventInfo[]>(`/api/events/${ya}`, onStatus), getJSON<EventInfo[]>(`/api/events/${yb}`, onStatus)])
      .then(([x, y]) => {
        if (off) return;
        setEvA(x);
        setEvB(y);
        setErr(null);
      })
      .catch((e) => !off && setErr(e.message))
      .finally(() => !off && onStatus(null));
    return () => {
      off = true;
    };
  }, [ya, yb, onStatus]);

  // Circuits raced in both seasons, in the later season's calendar order
  const common = useMemo(() => {
    const inA = new Set(evA.map((e) => e.circuit_key));
    return evB.filter((e) => e.circuit_key != null && inA.has(e.circuit_key));
  }, [evA, evB]);
  useEffect(() => {
    if (common.length && !common.some((e) => e.circuit_key === circuit)) setCircuit(common[0].circuit_key ?? null);
  }, [common, circuit]);

  const eventA = evA.find((e) => e.circuit_key === circuit);
  const eventB = evB.find((e) => e.circuit_key === circuit);
  const sessionNames = useMemo(() => {
    const inA = new Set(eventA?.sessions.map((s) => s.name));
    return (eventB?.sessions ?? []).map((s) => s.name).filter((n) => inA.has(n));
  }, [eventA, eventB]);
  useEffect(() => {
    if (sessionNames.length && !sessionNames.includes(sessionName)) {
      setSessionName(sessionNames.includes("Qualifying") ? "Qualifying" : sessionNames.at(-1)!);
    }
  }, [sessionNames, sessionName]);
  const ka = eventA?.sessions.find((s) => s.name === sessionName)?.key;
  const kb = eventB?.sessions.find((s) => s.name === sessionName)?.key;

  // Drivers of both sessions; default to the fastest driver in each
  useEffect(() => {
    if (!ka || !kb) return;
    let off = false;
    setSumA(null);
    setSumB(null);
    onSelect(null);
    onStatus("Loading sessions…");
    Promise.all([getJSON<SessionSummary>(`/api/session/${ka}`, onStatus), getJSON<SessionSummary>(`/api/session/${kb}`, onStatus)])
      .then(([x, y]) => {
        if (off) return;
        setSumA(x);
        setSumB(y);
        setA((cur) => (x.drivers.some((d) => d.abbr === cur) ? cur : (x.drivers[0]?.abbr ?? "")));
        setB((cur) => (y.drivers.some((d) => d.abbr === cur) ? cur : (y.drivers[0]?.abbr ?? "")));
        setErr(null);
      })
      .catch((e) => !off && setErr(e.message))
      .finally(() => !off && onStatus(null));
    return () => {
      off = true;
    };
  }, [ka, kb, onSelect, onStatus]);

  useEffect(() => {
    if (ka && kb && a && b && circuit && sumA?.session_key === ka && sumB?.session_key === kb)
      onSelect({ ka, kb, a, b, la, lb, ya, yb, circuit, session: sessionName });
  }, [ka, kb, a, b, la, lb, ya, yb, circuit, sessionName, sumA, sumB, onSelect]);

  const sides = [
    { year: ya, setYear: setYa, sum: sumA, who: a, setWho: setA, lap: la, setLap: setLa, idx: 0 },
    { year: yb, setYear: setYb, sum: sumB, who: b, setWho: setB, lap: lb, setLap: setLb, idx: 1 },
  ];

  return (
    <>
      <section className="era-picker panel">
        <div className="era-intro">
          <h2>Regulation ghost</h2>
          <p className="muted small">
            The same circuit in two seasons. Pick the years, track and session; each side can be any driver and lap.
          </p>
        </div>
        <div className="pickers">
          <label className="field">
            <span>Circuit</span>
            <select value={circuit ?? ""} onChange={(e) => setCircuit(Number(e.target.value))}>
              {common.map((e) => (
                <option key={e.circuit_key} value={e.circuit_key}>
                  {e.circuit} — {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Session</span>
            <select value={sessionName} onChange={(e) => setSessionName(e.target.value)}>
              {sessionNames.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
        {err && <p className="error small">{err}</p>}
        {!common.length && evA.length > 0 && evB.length > 0 && <p className="muted small">No circuit has data in both {ya} and {yb} yet.</p>}
      </section>

      <section className="matchup">
        {sides.flatMap(({ year, setYear, sum, who, setWho, lap, setLap, idx }) => {
          const car = data?.cars[idx];
          const drv = sum?.drivers.find((d) => d.abbr === who);
          const paint = data ? colors[idx] : (drv?.color ?? "#555");
          const tt = car ? Math.min(t, car.lap_time) : 0;
          return [
            <div key={idx} className="car-card" style={{ borderColor: paint }}>
              <div className="car-pick">
                <CarIcon color={paint} compound={COMPOUND_COLORS[car?.compound ?? ""] ?? "#777"} size={58} />
                <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={`Season ${idx ? "B" : "A"}`} className="year">
                  {years.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
                <select value={who} onChange={(e) => (setWho(e.target.value), setLap("fastest"))} aria-label={`Driver ${idx ? "B" : "A"}`}>
                  {sum?.drivers.map((d) => (
                    <option key={d.abbr} value={d.abbr}>
                      {d.abbr} · {d.name}
                      {d.team ? ` (${d.team})` : ""}
                    </option>
                  ))}
                </select>
                <LapSelect driver={drv} value={lap} onChange={setLap} label={`Lap ${idx ? "B" : "A"}`} />
              </div>
              {car && (
                <div className="readout">
                  <div>
                    <span className="big">{Math.round(at(car.trace, "speed", tt))}</span>
                    <span className="unit">km/h</span>
                  </div>
                  <div>
                    <span className="big">{Math.round(at(car.trace, "gear", tt))}</span>
                    <span className="unit">gear</span>
                  </div>
                  <div className="bars">
                    <span className="bar-label">THR</span>
                    <div className="bar">
                      <i style={{ width: `${at(car.trace, "throttle", tt)}%` }} className="thr" />
                    </div>
                    <span className="bar-label">BRK</span>
                    <div className="bar">
                      <i style={{ width: `${at(car.trace, "brake", tt) > 0.5 ? 100 : 0}%` }} className="brk" />
                    </div>
                  </div>
                  <div className="laptime">
                    <span>{fmtLap(car.lap_time)}</span>
                    <span className="muted small">
                      {car.season} · {car.ultimate ? "Ultimate" : `L${car.lap}`}
                    </span>
                  </div>
                </div>
              )}
              {car && <CarBadges car={car} />}
            </div>,
          ].concat(idx === 0 ? [<span key="vs" className="vs" aria-hidden>vs</span>] : []);
        })}
      </section>
    </>
  );
}
