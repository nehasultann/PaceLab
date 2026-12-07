"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import CarIcon from "@/components/CarIcon";
import DriverPhoto, { type Photo } from "@/components/overview/DriverPhoto";
import StatusBanner from "@/components/StatusBanner";
import { getJSON } from "@/lib/api";
import { fmtLap } from "@/lib/trace";

// ---------------------------------------------------------------- API shapes

type DriverRow = {
  number: number;
  code: string;
  name: string;
  team: string | null;
  color: string;
  position: number | null;
  points: number | null;
  wins: number;
  podiums: number;
  poles: number;
  sprint_wins: number;
  fastest_laps: number;
  dnfs: number;
};
type TeamRow = { team: string; color: string; position: number | null; points: number | null; wins: number; podiums: number; poles: number };
type Leader = { number: number; code: string; name: string; team: string | null; color: string; value: number };
type Race = {
  round: number;
  session_key: number;
  name: string;
  circuit: string;
  country: string;
  date: string;
  sprint: boolean;
  winner: number | null;
  pole: number | null;
  fastest_lap: { driver: number; time: number; lap: number } | null;
  climber: { driver: number; from: number; to: number; gained: number } | null;
  sprint_winner: number | null;
};
type Overview = {
  year: number;
  races_done: number;
  races_total: number;
  complete: boolean;
  drivers: DriverRow[];
  teams: TeamRow[];
  records: Record<"wins" | "poles" | "podiums" | "fastest_laps" | "sprint_wins", Leader[]>;
  races: Race[];
  driver_info: Record<string, { number: number; code: string; name: string; team: string | null; color: string }>;
};
type CalEvent = {
  meeting_key: number;
  name: string;
  location: string;
  country: string;
  circuit: string;
  start: string;
  end: string;
  testing: boolean;
  sprint: boolean;
  cancelled: boolean;
  sessions: { name: string; start: string; end: string }[];
};
type Regs = {
  from: number;
  to: number;
  circuits: { circuit: string; name: string; pole_old: number; pole_new: number; diff_s: number; diff_pct: number; speed_old: number | null; speed_new: number | null }[];
  excluded_wet: { circuit: string; wet_in: number[] }[];
  avg_diff_s: number;
  avg_diff_pct: number;
  slower_count: number;
  avg_speed_change: number | null;
};

type Section = "standings" | "records" | "races" | "calendar" | "regulations";
const FIRST_YEAR = 2023;

// ---------------------------------------------------------------- page

export default function Overview() {
  const thisYear = new Date().getUTCFullYear();
  const nextYear = thisYear + 1;
  const years = useMemo(() => Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => thisYear - i), [thisYear]);
  const [year, setYear] = useState(thisYear);
  const [section, setSection] = useState<Section>("standings");
  const [data, setData] = useState<Overview | null>(null);
  const [photos, setPhotos] = useState<Record<string, Photo>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Links shared before the overview existed pointed at the lab on this path
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.has("s") || q.has("mode")) window.location.replace(`/lab${window.location.search}`);
    const sec = q.get("section");
    if (sec && ["standings", "records", "races", "calendar", "regulations"].includes(sec)) setSection(sec as Section);
    const y = Number(q.get("year"));
    if (y >= FIRST_YEAR && y <= thisYear) setYear(y);
  }, [thisYear]);

  useEffect(() => {
    window.history.replaceState(null, "", `?year=${year}&section=${section}`);
  }, [year, section]);

  useEffect(() => {
    let off = false;
    setData(null);
    setError(null);
    setStatus("Loading season…");
    getJSON<Overview>(`/api/overview/${year}`, (m) => !off && setStatus(m))
      .then((d) => {
        if (off) return;
        // a season that hasn't started yet: show the previous one
        if (d.races_done === 0 && year === thisYear) {
          setYear(year - 1);
          return;
        }
        setData(d);
      })
      .catch((e) => !off && setError(e.message))
      .finally(() => !off && setStatus(null));
    return () => {
      off = true;
    };
  }, [year, thisYear]);

  useEffect(() => {
    if (!data) return;
    const names = Object.values(data.driver_info).map((d) => d.name).filter((n) => !(n in photos));
    if (!names.length) return;
    getJSON<Record<string, Photo>>(`/api/photos?names=${encodeURIComponent(names.join(","))}`)
      .then((p) => setPhotos((cur) => ({ ...cur, ...p })))
      .catch(() => undefined);
  }, [data, photos]);

  const info = (n: number | null | undefined) => (n == null ? undefined : data?.driver_info[String(n)]);
  const photoOf = (n: number | null | undefined) => {
    const d = info(n);
    return d ? photos[d.name] : undefined;
  };

  const sections: { id: Section; label: string }[] = [
    { id: "standings", label: "Standings" },
    { id: "records", label: "Records" },
    { id: "races", label: "Races" },
    { id: "calendar", label: `${nextYear} calendar` },
    { id: "regulations", label: "Regulations" },
  ];

  return (
    <main className="overview-page">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>
            <CarIcon color="#e10600" compound="#ffd400" size={56} />
          </span>
          <div>
            <h1>Pace Lab</h1>
            <p className="muted">Formula 1 seasons, results and race pace, from open data.</p>
          </div>
        </div>
        <div className="pickers">
          {section !== "calendar" && section !== "regulations" && (
            <label className="field">
              <span>Season</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
          )}
          <Link href="/lab" className="cta">
            Open Race Pace Lab
          </Link>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="Sections">
        {sections.map((s) => (
          <button key={s.id} role="tab" aria-selected={section === s.id} className={section === s.id ? "on" : ""} onClick={() => setSection(s.id)}>
            {s.label}
          </button>
        ))}
      </nav>

      {error && <p className="error banner">{error}</p>}
      {status && section !== "calendar" && section !== "regulations" && <StatusBanner text={status} />}

      {section === "standings" && data && <Standings d={data} photos={photos} />}
      {section === "records" && data && <Records d={data} photos={photos} />}
      {section === "races" && data && <Races d={data} info={info} photoOf={photoOf} />}
      {section === "calendar" && <Calendar year={nextYear} />}
      {section === "regulations" && <Regulations />}

      <PhotoCredits photos={photos} />
      <footer className="muted small">
        Data: OpenF1. Photos: Wikimedia Commons (credits above). Unofficial project, not associated with Formula 1.
      </footer>
    </main>
  );
}

// ---------------------------------------------------------------- standings

function Standings({ d, photos }: { d: Overview; photos: Record<string, Photo> }) {
  const champ = d.drivers[0];
  const team = d.teams[0];
  const label = d.complete ? `${d.year} champion` : `Leader after ${d.races_done} of ${d.races_total} races`;
  const maxPts = Math.max(1, ...d.drivers.map((r) => r.points ?? 0));
  const maxTeam = Math.max(1, ...d.teams.map((r) => r.points ?? 0));
  return (
    <>
      <section className="hero-row">
        {champ && (
          <div className="hero panel" style={{ ["--c" as string]: champ.color }}>
            <DriverPhoto name={champ.name} color={champ.color} photo={photos[champ.name]} size={112} />
            <div>
              <span className="eyebrow">{label}</span>
              <h2 className="hero-name">{champ.name}</h2>
              <p className="muted">{champ.team}</p>
              <p className="hero-stats">
                <strong>{champ.points}</strong> pts · {champ.wins} wins · {champ.poles} poles · {champ.podiums} podiums
              </p>
            </div>
          </div>
        )}
        {team && (
          <div className="hero panel" style={{ ["--c" as string]: team.color }}>
            <span className="team-swatch" style={{ background: team.color }} aria-hidden>
              <CarIcon color={team.color} compound="#777" size={96} />
            </span>
            <div>
              <span className="eyebrow">{d.complete ? `${d.year} constructors' champion` : "Constructors' leader"}</span>
              <h2 className="hero-name">{team.team}</h2>
              <p className="hero-stats">
                <strong>{team.points}</strong> pts · {team.wins} wins · {team.podiums} podiums · {team.poles} poles
              </p>
            </div>
          </div>
        )}
      </section>

      <section className="two-col">
        <div className="panel">
          <h2>Drivers&apos; championship</h2>
          <div className="tower-scroll">
            <table className="pace-table standings">
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>Driver</th>
                  <th>Points</th>
                  <th aria-label="Points bar" />
                  <th>Wins</th>
                  <th>Podiums</th>
                  <th>Poles</th>
                </tr>
              </thead>
              <tbody>
                {d.drivers.map((r) => (
                  <tr key={r.number}>
                    <td className="pos">{r.position}</td>
                    <td>
                      <span className="who">
                        <DriverPhoto name={r.name} color={r.color} photo={photos[r.name]} size={30} />
                        <span>
                          <strong>{r.name}</strong>
                          <span className="muted small"> {r.team}</span>
                        </span>
                      </span>
                    </td>
                    <td className="num">{r.points}</td>
                    <td className="bar-cell">
                      <span className="pts-bar">
                        <i style={{ width: `${((r.points ?? 0) / maxPts) * 100}%`, background: r.color }} />
                      </span>
                    </td>
                    <td className="num">{r.wins || "—"}</td>
                    <td className="num">{r.podiums || "—"}</td>
                    <td className="num">{r.poles || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel">
          <h2>Constructors&apos; championship</h2>
          <div className="tower-scroll">
            <table className="pace-table standings">
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>Team</th>
                  <th>Points</th>
                  <th aria-label="Points bar" />
                  <th>Wins</th>
                </tr>
              </thead>
              <tbody>
                {d.teams.map((r) => (
                  <tr key={r.team}>
                    <td className="pos">{r.position}</td>
                    <td>
                      <span className="team-bar" style={{ background: r.color }} />
                      <strong>{r.team}</strong>
                    </td>
                    <td className="num">{r.points}</td>
                    <td className="bar-cell">
                      <span className="pts-bar">
                        <i style={{ width: `${((r.points ?? 0) / maxTeam) * 100}%`, background: r.color }} />
                      </span>
                    </td>
                    <td className="num">{r.wins || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- records

function Records({ d, photos }: { d: Overview; photos: Record<string, Photo> }) {
  const cards: { key: keyof Overview["records"]; label: string; note?: string }[] = [
    { key: "wins", label: "Most wins" },
    { key: "poles", label: "Most pole positions" },
    { key: "podiums", label: "Most podiums" },
    { key: "fastest_laps", label: "Most fastest laps", note: "Fastest lap of each race, from lap timing" },
    { key: "sprint_wins", label: "Most sprint wins" },
  ];
  return (
    <section className="records-grid">
      {cards.map((c) => {
        const rows = d.records[c.key];
        const top = Math.max(1, ...rows.map((r) => r.value));
        return (
          <div key={c.key} className="panel record-card">
            <h2>{c.label}</h2>
            {rows.length === 0 && <p className="muted small">None this season.</p>}
            <ol>
              {rows.map((r, i) => (
                <li key={r.number} className={i === 0 ? "first" : ""}>
                  <DriverPhoto name={r.name} color={r.color} photo={photos[r.name]} size={i === 0 ? 56 : 34} />
                  <span className="rec-name">
                    <strong>{r.name}</strong>
                    <span className="muted small">{r.team}</span>
                  </span>
                  <span className="rec-bar">
                    <i style={{ width: `${(r.value / top) * 100}%`, background: r.color }} />
                  </span>
                  <span className="rec-val">{r.value}</span>
                </li>
              ))}
            </ol>
            {c.note && <p className="muted small">{c.note}</p>}
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------- races

type Info = (n: number | null | undefined) => { name: string; code: string; color: string; team: string | null } | undefined;

function Races({ d, info, photoOf }: { d: Overview; info: Info; photoOf: (n: number | null | undefined) => Photo | undefined }) {
  const person = (n: number | null | undefined) => {
    const p = info(n);
    if (!p) return <span className="muted">—</span>;
    return (
      <span className="who">
        <DriverPhoto name={p.name} color={p.color} photo={photoOf(n)} size={26} />
        <span>{p.code}</span>
      </span>
    );
  };
  return (
    <>
      <p className="explain small">
        Biggest climber is Pace Lab&apos;s data pick: the driver who gained the most places from their qualifying position to the finish. It is not
        F1&apos;s official Driver of the Day, which is a fan vote and isn&apos;t published as open data.
      </p>
      <section className="race-grid">
        {d.races.map((r) => (
          <article key={r.session_key} className="panel race-card">
            <header>
              <span className="round">R{r.round}</span>
              <div>
                <h3>{r.name}</h3>
                <p className="muted small">
                  {new Date(r.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })} · {r.circuit}
                  {r.sprint ? " · Sprint weekend" : ""}
                </p>
              </div>
            </header>
            <dl>
              <dt>Winner</dt>
              <dd>{person(r.winner)}</dd>
              <dt>Pole</dt>
              <dd>{person(r.pole)}</dd>
              <dt>Fastest lap</dt>
              <dd>
                {r.fastest_lap ? (
                  <>
                    {person(r.fastest_lap.driver)} <span className="muted small">{fmtLap(r.fastest_lap.time)}</span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
              <dt>Biggest climber</dt>
              <dd>
                {r.climber ? (
                  <>
                    {person(r.climber.driver)}{" "}
                    <span className="muted small">
                      P{r.climber.from} to P{r.climber.to} (+{r.climber.gained})
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
              {r.sprint && (
                <>
                  <dt>Sprint winner</dt>
                  <dd>{person(r.sprint_winner)}</dd>
                </>
              )}
            </dl>
            <Link href={`/lab?y=${d.year}&s=${r.session_key}&tab=replay`} className="card-link">
              Replay in Race Pace Lab
            </Link>
          </article>
        ))}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- calendar

function Calendar({ year }: { year: number }) {
  const [cal, setCal] = useState<{ events: CalEvent[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    getJSON<{ events: CalEvent[] }>(`/api/calendar/${year}`)
      .then(setCal)
      .catch((e) => setErr(e.message));
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [year]);
  if (err) return <p className="error banner">{err}</p>;
  if (!cal) return <p className="muted banner">Loading calendar…</p>;
  if (!cal.events.length) return <p className="muted banner">The {year} calendar hasn&apos;t been published in the open data yet.</p>;

  const first = cal.events.find((e) => !e.testing && !e.cancelled);
  const testing = cal.events.find((e) => e.testing);
  const until = (iso: string) => {
    const ms = new Date(iso).getTime() - now;
    if (ms <= 0) return "under way";
    const days = Math.floor(ms / 86_400_000);
    return `${days} days`;
  };
  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  let round = 0;
  const races = cal.events.filter((e) => !e.testing).length;
  const sprints = cal.events.filter((e) => e.sprint).length;

  return (
    <>
      <section className="cal-summary">
        {testing && (
          <div className="tile">
            <span className="muted small">Pre-season testing</span>
            <span className="num">{until(testing.start)}</span>
            <span className="muted small">
              {fmtDay(testing.start)}, {testing.location}
            </span>
          </div>
        )}
        {first && (
          <div className="tile">
            <span className="muted small">First race</span>
            <span className="num">{until(first.start)}</span>
            <span className="muted small">
              {first.name}, {fmtDay(first.start)}
            </span>
          </div>
        )}
        <div className="tile">
          <span className="muted small">Season</span>
          <span className="num">{races} rounds</span>
          <span className="muted small">{sprints} sprint weekends</span>
        </div>
      </section>
      <p className="muted small">Times are shown in your time zone. Click an event to see every session.</p>
      <section className="cal-list">
        {cal.events.map((e) => {
          if (!e.testing) round += 1;
          const isOpen = open === e.meeting_key;
          return (
            <article key={e.meeting_key} className={`panel cal-event ${e.testing ? "testing" : ""} ${e.cancelled ? "cancelled" : ""}`}>
              <button className="cal-head" onClick={() => setOpen(isOpen ? null : e.meeting_key)} aria-expanded={isOpen}>
                <span className="round">{e.testing ? "Test" : `R${round}`}</span>
                <span className="cal-name">
                  <strong>{e.name}</strong>
                  <span className="muted small">
                    {e.location}, {e.country}
                  </span>
                </span>
                <span className="cal-dates">
                  {fmtDay(e.start)} – {fmtDay(e.end)}
                </span>
                <span className="cal-tags">
                  {e.sprint && <span className="chip-info">Sprint</span>}
                  {e.cancelled && <span className="chip-info">Cancelled</span>}
                </span>
              </button>
              {isOpen && (
                <ul className="cal-sessions">
                  {e.sessions.map((s) => (
                    <li key={s.name + s.start}>
                      <span>{s.name}</span>
                      <span className="muted">{fmtTime(s.start)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- regulations

const CHANGES: { title: string; text: string }[] = [
  {
    title: "Power units",
    text: "Roughly half the power now comes from the electrical side: the electric motor's output rose to about 350 kW, from 120 kW. The MGU-H, which recovered energy from the turbo, was removed. Managing battery energy over a lap matters far more than before.",
  },
  {
    title: "Active aerodynamics",
    text: "Front and rear wings can switch between a high-downforce setting for corners and a low-drag setting for straights. This replaces DRS, which only opened a flap on the rear wing in set zones.",
  },
  {
    title: "Overtaking aid",
    text: "Instead of DRS, a driver within about a second of the car ahead can use extra electrical deployment (a manual override mode) to attack.",
  },
  {
    title: "Smaller, lighter cars",
    text: "The cars became shorter and narrower, and the minimum weight dropped by around 30 kg, aiming for more agile cars that follow each other more closely.",
  },
  {
    title: "Sustainable fuel",
    text: "The engines run on fully sustainable fuel.",
  },
  {
    title: "New teams and engine suppliers",
    text: "Cadillac joined as an eleventh team, and Audi took over the Sauber team as a works entry. Honda moved to Aston Martin, and Ford partnered Red Bull's own power unit programme.",
  },
];

function Regulations() {
  const [r, setR] = useState<Regs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getJSON<Regs>("/api/regulations")
      .then(setR)
      .catch((e) => setErr(e.message));
  }, []);
  return (
    <>
      <p className="explain small">
        The 2026 rules were the biggest change in years, and they stay in place for 2027. Below: what changed (a summary of the published
        regulations), and what the timing data shows it did.
      </p>
      <section className="reg-grid">
        {CHANGES.map((c) => (
          <div key={c.title} className="panel reg-card">
            <h3>{c.title}</h3>
            <p>{c.text}</p>
          </div>
        ))}
      </section>

      <section className="panel reg-data">
        <h2>What the data shows</h2>
        {err && <p className="error small">{err}</p>}
        {r && (
          <>
            <div className="score-tiles">
              <div className="tile">
                <span className="muted small">Average pole lap</span>
                <span className="num">+{r.avg_diff_s.toFixed(2)} s</span>
                <span className="muted small">{r.avg_diff_pct.toFixed(1)}% slower in {r.to} than {r.from}</span>
              </div>
              <div className="tile">
                <span className="muted small">Circuits with a slower pole</span>
                <span className="num">
                  {r.slower_count} of {r.circuits.length}
                </span>
                <span className="muted small">dry qualifying in both seasons</span>
              </div>
              {r.avg_speed_change != null && (
                <div className="tile">
                  <span className="muted small">Top speed in qualifying</span>
                  <span className="num">
                    {r.avg_speed_change > 0 ? "+" : ""}
                    {r.avg_speed_change.toFixed(0)} km/h
                  </span>
                  <span className="muted small">average change at the speed trap</span>
                </div>
              )}
            </div>
            <div className="tower-scroll">
              <table className="pace-table">
                <thead>
                  <tr>
                    <th>Circuit</th>
                    <th>{r.from} pole</th>
                    <th>{r.to} pole</th>
                    <th>Change</th>
                    <th>Top speed</th>
                  </tr>
                </thead>
                <tbody>
                  {r.circuits.map((c) => (
                    <tr key={c.circuit}>
                      <td>
                        <strong>{c.circuit}</strong> <span className="muted small hide-sm">{c.name}</span>
                      </td>
                      <td className="num">{fmtLap(c.pole_old)}</td>
                      <td className="num">{fmtLap(c.pole_new)}</td>
                      <td className={`num ${c.diff_s > 0 ? "bad" : "good"}`}>
                        {c.diff_s > 0 ? "+" : ""}
                        {c.diff_s.toFixed(3)} s ({c.diff_pct > 0 ? "+" : ""}
                        {c.diff_pct.toFixed(1)}%)
                      </td>
                      <td className="num muted">
                        {c.speed_old ?? "—"} to {c.speed_new ?? "—"} km/h
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {r.excluded_wet.length > 0 && (
              <p className="muted small">
                Left out because qualifying was wet in at least one season:{" "}
                {r.excluded_wet.map((w) => `${w.circuit} (${w.wet_in.join(", ")})`).join(", ")}.
              </p>
            )}
            <p className="small">
              To see where the time goes, open the{" "}
              <Link href="/lab?mode=era&tab=replay" className="back-link">
                Regulation ghost
              </Link>{" "}
              in Race Pace Lab: it races a {r.from} lap against a {r.to} lap at the same circuit and shows, for example, the 2026 cars losing speed
              at the end of long straights as they run out of electrical energy.
            </p>
          </>
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- photo credits

function PhotoCredits({ photos }: { photos: Record<string, Photo> }) {
  const used = Object.entries(photos).filter(([, p]) => p) as [string, NonNullable<Photo>][];
  if (!used.length) return null;
  return (
    <details className="credits">
      <summary className="muted small">Photo credits ({used.length})</summary>
      <ul>
        {used.map(([name, p]) => (
          <li key={name} className="small">
            {name}: {p.author},{" "}
            {p.licence_url ? (
              <a href={p.licence_url} target="_blank" rel="noreferrer">
                {p.licence}
              </a>
            ) : (
              p.licence
            )}
            {p.source && (
              <>
                ,{" "}
                <a href={p.source} target="_blank" rel="noreferrer">
                  Wikimedia Commons
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
