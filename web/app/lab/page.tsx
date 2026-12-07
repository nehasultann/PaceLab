"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CarIcon from "@/components/CarIcon";
import EngineAudio from "@/components/EngineAudio";
import EraPanel from "@/components/EraPanel";
import EraPicker, { type EraSelection } from "@/components/EraPicker";
import CarBadges from "@/components/CarBadges";
import GridBattle from "@/components/GridBattle";
import RacePace, { type PaceView } from "@/components/RacePace";
import Insights from "@/components/Insights";
import StrategyChart from "@/components/StrategyChart";
import TimingTower from "@/components/TimingTower";
import LapChart from "@/components/LapChart";
import RadioPanel from "@/components/RadioPanel";
import StatusBanner from "@/components/StatusBanner";
import TelemetryCharts from "@/components/TelemetryCharts";
import TrackMap from "@/components/TrackMap";
import { at, COMPOUND_COLORS, fmtLap, interp } from "@/lib/trace";
import { getJSON } from "@/lib/api";
import type { Comparison, CornerInsight, DriverInfo, EventInfo, SessionSummary } from "@/lib/types";

// three.js is large, so the 3D view loads separately and only in the browser.
const Onboard3D = dynamic(() => import("@/components/Onboard3D"), {
  ssr: false,
  loading: () => <section className="panel onboard ob-loading">Loading 3D view…</section>,
});

type Mode = "session" | "era" | "pace";
type View = "replay" | "analysis" | "onboard" | "timing" | "grid" | "radio" | PaceView;
const VIEWS: { id: View; label: string; modes: Mode[] }[] = [
  { id: "replay", label: "Replay", modes: ["session", "era"] },
  { id: "analysis", label: "Analysis", modes: ["session", "era"] },
  { id: "onboard", label: "Onboard 3D", modes: ["session", "era"] },
  { id: "timing", label: "Timing", modes: ["session"] },
  { id: "grid", label: "Grid battle", modes: ["session"] },
  { id: "radio", label: "Team radio", modes: ["session"] },
  { id: "prediction", label: "Prediction", modes: ["pace"] },
  { id: "longruns", label: "Long runs", modes: ["pace"] },
  { id: "backtest", label: "Backtest", modes: ["pace"] },
  { id: "outlook", label: "Next season", modes: ["pace"] },
];

const FIRST_YEAR = 2023; // OpenF1 coverage starts here
const ALT_COLOR = "#5ee7ff"; // used for car B when both cars share a team colour
const RATES = [0.25, 0.5, 1, 2, 4];

function LapSelect({ driver, value, onChange }: { driver?: DriverInfo; value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Lap">
      <option value="fastest">Fastest lap{driver?.fastest_lap ? ` (L${driver.fastest_lap})` : ""}</option>
      <option value="ultimate">Ultimate lap (best sectors)</option>
      {driver?.laps.map((l) => (
        <option key={l.lap} value={String(l.lap)}>
          L{l.lap} · {fmtLap(l.time)} {l.compound ? `· ${l.compound[0]}` : ""}
          {l.pit_out ? " · out lap" : ""}
        </option>
      ))}
    </select>
  );
}

export default function Lab() {
  const years = useMemo(() => {
    const now = new Date().getUTCFullYear();
    return Array.from({ length: now - FIRST_YEAR + 1 }, (_, i) => now - i);
  }, []);

  const [year, setYear] = useState(2025);
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [meeting, setMeeting] = useState<number | null>(null);
  const [sessionKey, setSessionKey] = useState<number | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [lapA, setLapA] = useState("fastest");
  const [lapB, setLapB] = useState("fastest");
  const [data, setData] = useState<Comparison | null>(null);
  const [status, setStatus] = useState<string | null>("Loading season…");
  const [error, setError] = useState<string | null>(null);

  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [follow, setFollow] = useState(false);
  const [dominance, setDominance] = useState(true);
  const [speedMap, setSpeedMap] = useState(false);
  const [focusCorner, setFocusCorner] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ who: string; idx: number; key: number } | null>(null);
  const leader = useRef<number | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const [started, setStarted] = useState(false); // false in the server HTML, true once the app runs
  const [sound, setSound] = useState(false);
  const [help, setHelp] = useState(false);
  // "session": two laps from one session. "era": the same circuit in two seasons (regulation ghost).
  const [mode, setMode] = useState<Mode>("session");
  const paceInit = useRef<{ year?: number; meeting?: number }>({});
  const [paceSel, setPaceSel] = useState<{ year: number; meeting: number | null } | null>(null);
  const onPaceSelect = useCallback((year: number, meeting: number | null) => setPaceSel({ year, meeting }), []);
  const [eraSel, setEraSel] = useState<EraSelection | null>(null);
  const eraInit = useRef<Partial<EraSelection>>({});
  const [view, setViewState] = useState<View>("replay");
  const views = VIEWS.filter((v) => v.modes.includes(mode));
  const setView = useCallback((v: View) => {
    setViewState(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  const [toast, setToast] = useState<string | null>(null);

  // A shared link (?y=2025&s=9693&a=NOR&b=VER&la=43&lb=fastest) restores that exact comparison.
  type Shared = { s?: number; a?: string; b?: string; la?: string; lb?: string };
  const shared = useRef<Shared | null>(null);
  const [urlRead, setUrlRead] = useState(false);
  useEffect(() => {
    setStarted(true);
    (window as unknown as { __pacelabStarted?: boolean }).__pacelabStarted = true;
    const q = new URLSearchParams(window.location.search);
    const tab = q.get("tab");
    if (tab && VIEWS.some((v) => v.id === tab)) setViewState(tab as View);
    if (q.get("mode") === "pace") {
      paceInit.current = { year: Number(q.get("y")) || undefined, meeting: Number(q.get("m")) || undefined };
      setMode("pace");
    }
    if (q.get("mode") === "era") {
      const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined);
      eraInit.current = {
        ya: num("ya"), yb: num("yb"), circuit: num("c"), session: q.get("ss") ?? undefined,
        a: q.get("a") ?? undefined, b: q.get("b") ?? undefined, la: q.get("la") ?? undefined, lb: q.get("lb") ?? undefined,
      };
      setMode("era");
    }
    const y = Number(q.get("y"));
    if (y >= FIRST_YEAR && y <= new Date().getUTCFullYear()) setYear(y);
    if (q.get("s")) {
      shared.current = {
        s: Number(q.get("s")),
        a: q.get("a") ?? undefined,
        b: q.get("b") ?? undefined,
        la: q.get("la") ?? undefined,
        lb: q.get("lb") ?? undefined,
      };
    }
    setUrlRead(true);
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 1800);
  }, []);

  // Season -> events
  useEffect(() => {
    if (!urlRead || mode !== "session") return;
    let cancelled = false;
    setSummary(null);
    setData(null);
    setStatus("Loading season…");
    setError(null);
    getJSON<EventInfo[]>(`/api/events/${year}`, (m) => !cancelled && setStatus(m))
      .then((evs) => {
        if (cancelled) return;
        setEvents(evs);
        const want = shared.current?.s;
        const fromLink = want ? evs.find((e) => e.sessions.some((x) => x.key === want)) : undefined;
        const first = fromLink ?? evs[0];
        setMeeting(first?.meeting_key ?? null);
        const race = first?.sessions.find((s) => s.name === "Race") ?? first?.sessions.at(-1);
        setSessionKey(fromLink ? want! : (race?.key ?? null));
        if (!fromLink) shared.current = null;
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [year, urlRead, mode]);

  // Session -> drivers and laps
  useEffect(() => {
    if (!sessionKey) return;
    let cancelled = false;
    setSummary(null);
    setData(null);
    setStatus("Loading session…");
    setError(null);
    getJSON<SessionSummary>(`/api/session/${sessionKey}`, (m) => !cancelled && setStatus(m))
      .then((s) => {
        if (cancelled) return;
        setSummary(s);
        const link = shared.current?.s === sessionKey ? shared.current : null;
        shared.current = null;
        const has = (abbr?: string) => !!abbr && s.drivers.some((d) => d.abbr === abbr);
        setA(has(link?.a) ? link!.a! : (s.drivers[0]?.abbr ?? ""));
        setB(has(link?.b) ? link!.b! : (s.drivers[1]?.abbr ?? ""));
        setLapA(link?.la ?? "fastest");
        setLapB(link?.lb ?? "fastest");
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [sessionKey]);

  // Selection -> comparison
  useEffect(() => {
    if (mode !== "session" || !sessionKey || !a || !b || !summary || summary.session_key !== sessionKey) return;
    let cancelled = false;
    setStatus("Loading telemetry…");
    setError(null);
    setPlaying(false);
    const q = new URLSearchParams({ a, b, lap_a: lapA, lap_b: lapB });
    getJSON<Comparison>(`/api/compare/${sessionKey}?${q}`, (m) => !cancelled && setStatus(m))
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setT(pendingSeek.current ?? 0);
        if (pendingSeek.current != null) setPlaying(true);
        pendingSeek.current = null;
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [mode, sessionKey, summary, a, b, lapA, lapB]);

  // Regulation ghost: car B comes from the same circuit in another season
  useEffect(() => {
    if (mode !== "era") return;
    setData(null);
    if (!eraSel) return;
    let cancelled = false;
    setStatus("Loading telemetry…");
    setError(null);
    setPlaying(false);
    const q = new URLSearchParams({ a: eraSel.a, b: eraSel.b, lap_a: eraSel.la, lap_b: eraSel.lb, session_b: String(eraSel.kb) });
    getJSON<Comparison>(`/api/compare/${eraSel.ka}?${q}`, (m) => !cancelled && setStatus(m))
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setT(0);
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [mode, eraSel]);

  useEffect(() => {
    // each mode has its own tabs; fall back to the first one when the current tab doesn't exist there
    if (!VIEWS.find((v) => v.id === view)?.modes.includes(mode)) setViewState(VIEWS.find((v) => v.modes.includes(mode))!.id);
  }, [mode, view]);

  const switchMode = useCallback((m: Mode) => {
    setData(null);
    setStatus(null);
    setError(null);
    setPlaying(false);
    setMode(m);
  }, []);

  const duration = data ? Math.max(data.cars[0].lap_time, data.cars[1].lap_time) : 0;

  // Keep the address bar in sync so the current comparison can be shared or bookmarked.
  useEffect(() => {
    if (mode === "pace") {
      if (!paceSel) return;
      const q = new URLSearchParams({ mode: "pace", y: String(paceSel.year), m: String(paceSel.meeting ?? ""), tab: view });
      window.history.replaceState(null, "", `?${q}`);
      return;
    }
    if (mode === "era") {
      if (!eraSel) return;
      const e = eraSel;
      const q = new URLSearchParams({ mode: "era", ya: String(e.ya), yb: String(e.yb), c: String(e.circuit), ss: e.session, a: e.a, b: e.b, la: e.la, lb: e.lb, tab: view });
      window.history.replaceState(null, "", `?${q}`);
      return;
    }
    if (!summary || !sessionKey || !a || !b) return;
    const q = new URLSearchParams({ y: String(year), s: String(sessionKey), a, b, la: lapA, lb: lapB, tab: view });
    window.history.replaceState(null, "", `?${q}`);
  }, [mode, eraSel, paceSel, summary, year, sessionKey, a, b, lapA, lapB, view]);

  const swap = useCallback(() => {
    setA(b);
    setB(a);
    setLapA(lapB);
    setLapB(lapA);
  }, [a, b, lapA, lapB]);

  const share = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify("Link copied — anyone with it sees this exact comparison");
    } catch {
      notify("Copy the address bar to share this comparison");
    }
  }, [notify]);

  // Playback clock
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * rate;
      last = now;
      setT((prev) => {
        const next = prev + dt;
        if (next >= duration) {
          setPlaying(false);
          return duration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, duration]);

  // Keyboard shortcuts (shown with "?")
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      const step = e.shiftKey ? 0.1 : 1;
      switch (e.code) {
        case "Space":
          e.preventDefault();
          setPlaying((p) => !p);
          break;
        case "ArrowRight":
          e.preventDefault();
          setT((x) => Math.min(duration, x + step));
          break;
        case "ArrowLeft":
          e.preventDefault();
          setT((x) => Math.max(0, x - step));
          break;
        case "Home":
          setT(0);
          break;
        case "KeyF":
          setFollow((f) => !f);
          break;
        case "KeyD":
          setDominance((d) => !d);
          break;
        case "KeyV":
          setSpeedMap((v) => !v);
          break;
        case "KeyM":
          setSound((m) => !m);
          break;
        case "KeyS":
          swap();
          break;
        case "Escape":
          setHelp(false);
          break;
        case "Slash":
          setHelp((h) => !h);
          break;
        default:
          if (/^Digit[1-5]$/.test(e.code)) setRate(RATES[Number(e.code.slice(5)) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [duration, swap]);

  const colors: [string, string] = useMemo(() => {
    if (!data) return ["#888", "#ccc"];
    const [ca, cb] = [data.cars[0].color, data.cars[1].color];
    return [ca, ca.toLowerCase() === cb.toLowerCase() ? ALT_COLOR : cb];
  }, [data]);

  const colorOf = useCallback(
    (abbr: string | null) => {
      if (data && abbr === data.cars[0].driver) return colors[0];
      if (data && abbr === data.cars[1].driver) return colors[1];
      return summary?.drivers.find((d) => d.abbr === abbr)?.color ?? "#555";
    },
    [data, colors, summary],
  );

  const onJump = useCallback(
    (driver: string, lap: number, offset: number) => {
      pendingSeek.current = Math.max(0, offset - 3);
      if (driver === b) setLapB(String(lap));
      else {
        if (driver !== a) setA(driver);
        setLapA(String(lap));
      }
      setView("replay");
    },
    [a, b, setView],
  );

  const event = events.find((e) => e.meeting_key === meeting);
  const driverA = summary?.drivers.find((d) => d.abbr === a);
  const driverB = summary?.drivers.find((d) => d.abbr === b);

  // Live gap at car A's current position
  let gap: number | null = null;
  if (data) {
    const dA = at(data.cars[0].trace, "d", Math.min(t, data.cars[0].lap_time));
    gap = interp(data.delta.d, data.delta.delta, dA);
  }

  // Flash when the lead on the road changes hands during playback (ignore tiny wobbles).
  const lead = gap == null || Math.abs(gap) < 0.02 ? null : gap > 0 ? 0 : 1;
  useEffect(() => {
    if (lead == null || !data) return;
    if (playing && leader.current != null && leader.current !== lead) {
      setFlash({ who: data.cars[lead].driver, idx: lead, key: Date.now() });
    }
    leader.current = lead;
  }, [lead, playing, data]);
  useEffect(() => {
    leader.current = null;
    setFlash(null);
    setFocusCorner(null);
  }, [data]);

  const pickCorner = useCallback(
    (c: CornerInsight) => {
      if (!data) return;
      const A = data.cars[0].trace;
      setFocusCorner(c.corner);
      setFollow(true);
      setT(Math.max(0, interp(A.d, A.t, c.start) - 1));
      setPlaying(true);
      setView("replay");
    },
    [data, setView],
  );

  return (
    <main>
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>
            <CarIcon color="#e10600" compound="#ffd400" size={56} />
          </span>
          <div>
            <h1>
              Pace Lab <span className="lab-tag">Race Pace Lab</span>
            </h1>
            <p className="muted">
              <Link href="/" className="back-link">
                Season overview
              </Link>{" "}
              · Replay and compare laps, compare eras, and predict race pace from practice.
            </p>
          </div>
        </div>
        <div className="seg modes" role="tablist" aria-label="Comparison type">
          <button role="tab" aria-selected={mode === "session"} className={mode === "session" ? "on" : ""} onClick={() => switchMode("session")}>
            Head to head
          </button>
          <button role="tab" aria-selected={mode === "era"} className={mode === "era" ? "on" : ""} onClick={() => switchMode("era")}>
            Regulation ghost
          </button>
          <button role="tab" aria-selected={mode === "pace"} className={mode === "pace" ? "on" : ""} onClick={() => switchMode("pace")}>
            Race pace
          </button>
        </div>
        <div className="pickers">
          {mode === "session" && (
          <>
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
          <select
            value={meeting ?? ""}
            onChange={(e) => {
              const m = Number(e.target.value);
              setMeeting(m);
              const ev = events.find((x) => x.meeting_key === m);
              const race = ev?.sessions.find((s) => s.name === "Race") ?? ev?.sessions.at(-1);
              setSessionKey(race?.key ?? null);
            }}
          >
            {events.map((ev) => (
              <option key={ev.meeting_key} value={ev.meeting_key}>
                {ev.name}
              </option>
            ))}
          </select>
          </label>
          <label className="field">
            <span>Session</span>
            <select value={sessionKey ?? ""} onChange={(e) => setSessionKey(Number(e.target.value))}>
              {event?.sessions.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          </>
          )}
          <div className="head-actions">
            <button className="ghost" onClick={share} disabled={!data && mode !== "pace"} title="Copy a link to this view">
              Share
            </button>
            <button className="ghost" onClick={() => setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
              Shortcuts
            </button>
          </div>
        </div>
      </header>

      {mode === "era" && (
        <EraPicker initial={eraInit.current} onSelect={setEraSel} onStatus={setStatus} data={data} colors={colors} t={t} />
      )}

      {mode === "session" && summary && (
        <div className="quick-picks" role="group" aria-label="Quick picks">
          <span className="muted small">Quick pick:</span>
          <button
            className="ghost"
            onClick={() => {
              setA(summary.drivers[0]?.abbr ?? a);
              setB(summary.drivers[1]?.abbr ?? b);
              setLapA("fastest");
              setLapB("fastest");
            }}
            title={/race|sprint/i.test(summary.session) && !/qualifying|shootout/i.test(summary.session) ? "Winner and runner-up" : "Top two in the classification"}
          >
            {/race|sprint/i.test(summary.session) && !/qualifying|shootout/i.test(summary.session) ? "Winner vs runner-up" : /qualifying|shootout/i.test(summary.session) ? "Pole vs P2" : "Top two"}
          </button>
          <button
            className="ghost"
            onClick={() => {
              const team = driverA?.team;
              const mate = summary.drivers.find((d) => d.team === team && d.abbr !== a);
              if (mate) {
                setB(mate.abbr);
                setLapB("fastest");
              }
            }}
            disabled={!summary.drivers.some((d) => d.team === driverA?.team && d.abbr !== a)}
            title="Car A against their team-mate: same car, so the difference is the driver"
          >
            {a} vs team-mate
          </button>
          <span className="muted small hide-sm">
            Default: the official classification ({/race|sprint/i.test(summary.session) && !/qualifying|shootout/i.test(summary.session) ? "winner vs runner-up" : /qualifying|shootout/i.test(summary.session) ? "pole vs P2" : "fastest two"}).
          </span>
        </div>
      )}

      {mode === "session" && summary && (
        <section className="matchup">
          {[
            { who: a, setWho: setA, lap: lapA, setLap: setLapA, drv: driverA, idx: 0 },
            { who: b, setWho: setB, lap: lapB, setLap: setLapB, drv: driverB, idx: 1 },
          ].flatMap(({ who, setWho, lap, setLap, drv, idx }) => {
            const car = data?.cars[idx];
            const paint = data ? colors[idx] : (drv?.color ?? "#555");
            return [
              <div key={idx} className="car-card" style={{ borderColor: paint }}>
                <div className="car-pick">
                  <CarIcon
                    color={paint}
                    compound={COMPOUND_COLORS[car?.compound ?? ""] ?? "#777"}
                    size={58}
                    title={drv ? `${drv.name}, ${drv.team ?? ""}` : undefined}
                  />
                  <select
                    value={who}
                    onChange={(e) => {
                      setWho(e.target.value);
                      setLap("fastest");
                    }}
                    aria-label={`Driver ${idx ? "B" : "A"}`}
                  >
                    {summary.drivers.map((d) => (
                      <option key={d.abbr} value={d.abbr}>
                        {d.abbr} · {d.name}
                        {d.team ? ` (${d.team})` : ""}
                      </option>
                    ))}
                  </select>
                  <LapSelect driver={drv} value={lap} onChange={setLap} />
                </div>
                {car && (
                  <div className="readout">
                    <div>
                      <span className="big">{Math.round(at(car.trace, "speed", Math.min(t, car.lap_time)))}</span>
                      <span className="unit">km/h</span>
                    </div>
                    <div>
                      <span className="big">{Math.round(at(car.trace, "gear", Math.min(t, car.lap_time)))}</span>
                      <span className="unit">gear</span>
                    </div>
                    <div className="bars">
                      <span className="bar-label">THR</span>
                      <div className="bar" role="meter" aria-label="Throttle" aria-valuenow={Math.round(at(car.trace, "throttle", Math.min(t, car.lap_time)))} aria-valuemin={0} aria-valuemax={100}>
                        <i style={{ width: `${at(car.trace, "throttle", Math.min(t, car.lap_time))}%` }} className="thr" />
                      </div>
                      <span className="bar-label">BRK</span>
                      <div className="bar" role="meter" aria-label="Brake" aria-valuenow={at(car.trace, "brake", Math.min(t, car.lap_time)) > 0.5 ? 100 : 0} aria-valuemin={0} aria-valuemax={100}>
                        <i style={{ width: `${at(car.trace, "brake", Math.min(t, car.lap_time)) > 0.5 ? 100 : 0}%` }} className="brk" />
                      </div>
                    </div>
                    <div className="laptime">
                      <span>{fmtLap(car.lap_time)}</span>
                      <span className="muted small">
                        {car.ultimate ? "Ultimate" : `Lap ${car.lap}`}
                        {car.compound && (
                          <i className="dot" style={{ background: COMPOUND_COLORS[car.compound] ?? "#777" }} title={car.compound} />
                        )}
                      </span>
                    </div>
                  </div>
                )}
                {car && <CarBadges car={car} />}
              </div>,
            ].concat(
              idx === 0
                ? [
                    <button key="swap" className="swap" onClick={swap} title="Swap cars A and B (S)" aria-label="Swap drivers">
                      Swap
                    </button>,
                  ]
                : [],
            );
          })}
        </section>
      )}

      <nav className="tabs" role="tablist" aria-label="Views">
        {views.map((v) => (
          <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => setView(v.id)}>
            {v.label}
          </button>
        ))}
      </nav>

      {error && <p className="error banner">{error}</p>}
      {status && <StatusBanner text={status} />}
      {!started && (
        <p className="boot-hint" role="alert">
          The app hasn&apos;t started. Try a hard reload (Ctrl+Shift+R). If it still doesn&apos;t start, something in the
          browser is blocking its scripts: try a private window, or turn Brave Shields off for localhost.{" "}
          <a href="" className="boot-reload">
            Reload
          </a>
        </p>
      )}
      <noscript>
        <p className="boot-hint now">JavaScript is turned off. Pace Lab needs JavaScript to run.</p>
      </noscript>

      {mode === "pace" && (
        <RacePace view={view as PaceView} initial={paceInit.current} onSelect={onPaceSelect} onStatus={setStatus} />
      )}

      {view === "replay" && (
        <>
          {!data && status && (
            <section className="stage skeleton" aria-hidden>
              <div className="panel map" />
              <div className="panel" />
            </section>
          )}
          {data && (
            <>
          <section className="stage">
            <div className="panel map">
              <TrackMap data={data} colors={colors} t={t} follow={follow} dominance={dominance && !speedMap} focusCorner={focusCorner} speedMap={speedMap} />
              <div className="map-tools" role="group" aria-label="Map options">
                <button className={follow ? "on" : ""} aria-pressed={follow} onClick={() => setFollow((f) => !f)}>
                  Follow cam
                </button>
                <button className={dominance && !speedMap ? "on" : ""} aria-pressed={dominance && !speedMap} onClick={() => (setSpeedMap(false), setDominance((d) => !d || speedMap))}>
                  Dominance
                </button>
                <button className={speedMap ? "on" : ""} aria-pressed={speedMap} onClick={() => setSpeedMap((v) => !v)} title={`Colour the track by ${data.cars[0].driver}'s speed`}>
                  Speed map
                </button>
              </div>
              {speedMap && (
                <div className="legend small speed-legend">
                  {data.cars[0].driver} speed: <span>80</span>
                  <i className="grad" /> <span>340 km/h</span>
                </div>
              )}
              {dominance && !speedMap && (
                <div className="legend small">
                  <i style={{ background: colors[0] }} /> {data.cars[0].driver} faster
                  <i style={{ background: colors[1] }} /> {data.cars[1].driver} faster
                </div>
              )}
              {flash && (
                <div key={flash.key} className="flash" style={{ ["--c" as string]: colors[flash.idx] }} aria-live="polite">
                  {flash.who} takes the lead
                </div>
              )}
              <div className="gap" style={{ color: gap != null && gap >= 0 ? colors[0] : colors[1] }}>
                {gap != null && (
                  <>
                    <span className="big">{gap >= 0 ? data.cars[0].driver : data.cars[1].driver}</span>
                    <span> ahead by {Math.abs(gap).toFixed(3)}s</span>
                  </>
                )}
              </div>
            </div>
            <div className="panel">
              <TelemetryCharts data={data} colors={colors} t={t} onSeek={(s) => setT(s)} />
            </div>
          </section>

          <section className="transport panel">
            <button className="play" onClick={() => (t >= duration ? (setT(0), setPlaying(true)) : setPlaying((p) => !p))}>
              {playing ? "Pause" : t >= duration ? "Replay" : "Play"}
            </button>
            <input
              type="range"
              min={0}
              max={duration}
              step={0.05}
              value={t}
              onChange={(e) => setT(Number(e.target.value))}
              aria-label="Lap time"
            />
            <span className="clock">{fmtLap(t)}</span>
            <div className="rates" role="group" aria-label="Playback speed">
              {RATES.map((r) => (
                <button key={r} className={r === rate ? "on" : ""} onClick={() => setRate(r)}>
                  {r}×
                </button>
              ))}
            </div>
            <EngineAudio data={data} t={t} playing={playing} rate={rate} on={sound} onToggle={() => setSound((m) => !m)} />
          </section>

            </>
          )}
        </>
      )}

      {view === "analysis" && data && (
        <>
          {data.era && <EraPanel data={data} colors={colors} onSeek={(s) => (setT(s), setPlaying(true), setView("replay"))} />}
          <Insights data={data} colors={colors} focus={focusCorner} onPick={pickCorner} />
        </>
      )}

      {view === "onboard" && data && (
        <>
          <Onboard3D data={data} colors={colors} t={t} playing={playing} rate={rate} onRecordStart={() => (setT(0), setPlaying(true))} />
          <section className="transport panel">
            <button className="play" onClick={() => (t >= duration ? (setT(0), setPlaying(true)) : setPlaying((p) => !p))}>
              {playing ? "Pause" : t >= duration ? "Replay" : "Play"}
            </button>
            <input
              type="range"
              min={0}
              max={duration}
              step={0.05}
              value={t}
              onChange={(e) => setT(Number(e.target.value))}
              aria-label="Lap time"
            />
            <span className="clock">{fmtLap(t)}</span>
            <div className="rates" role="group" aria-label="Playback speed">
              {RATES.map((r) => (
                <button key={r} className={r === rate ? "on" : ""} onClick={() => setRate(r)}>
                  {r}×
                </button>
              ))}
            </div>
            <EngineAudio data={data} t={t} playing={playing} rate={rate} on={sound} onToggle={() => setSound((m) => !m)} />
          </section>

        </>
      )}

      {view === "timing" && mode === "session" && summary && (
        <>
          <TimingTower summary={summary} a={a} b={b} onSet={(idx, abbr) => (idx ? (setB(abbr), setLapB("fastest")) : (setA(abbr), setLapA("fastest")))} />
          <LapChart
            drivers={[driverA, driverB]}
            colors={data ? colors : [driverA?.color ?? "#888", driverB?.color ?? "#ccc"]}
            selected={[lapA, lapB]}
            onPick={(idx, lap) => (idx ? setLapB(lap) : setLapA(lap))}
          />
          {/race|sprint/i.test(summary.session) && !/qualifying|shootout/i.test(summary.session) && <StrategyChart summary={summary} highlight={[a, b]} />}
        </>
      )}

      {view === "grid" && mode === "session" && summary && <GridBattle summary={summary} />}

      {view === "radio" && mode === "session" && summary && <RadioPanel summary={summary} focus={[a, b]} colorOf={colorOf} onJump={onJump} />}

      {help && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={() => setHelp(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard shortcuts</h2>
            <dl className="keys">
              {[
                ["Space", "Play / pause"],
                ["Left / Right", "Step 1 s (Shift: 0.1 s)"],
                ["Home", "Back to the start line"],
                ["1 – 5", "Speed 0.25× … 4×"],
                ["F", "Follow cam"],
                ["D", "Dominance map"],
                ["V", "Speed map"],
                ["M", "Engine sound"],
                ["S", "Swap cars A and B"],
                ["?", "This help"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <button onClick={() => setHelp(false)}>Close</button>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

      <footer className="muted small">
        Data: OpenF1 and MultiViewer. Unofficial project, not associated with Formula 1. Press ? for keyboard shortcuts.
      </footer>
    </main>
  );
}
