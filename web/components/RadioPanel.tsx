"use client";

import { useEffect, useMemo, useState } from "react";
import { getJSON } from "@/lib/api";
import type { RadioAnalysis, RadioClip, SessionSummary } from "@/lib/types";

type Props = {
  summary: SessionSummary;
  focus: string[]; // driver abbreviations being compared
  colorOf: (abbr: string | null) => string;
  onJump: (driver: string, lap: number, offsetS: number) => void;
};

const CATEGORY_LABEL: Record<string, string> = {
  pit_call: "Pit call",
  strategy: "Strategy",
  tyres: "Tyres",
  car_issue: "Car issue",
  pace_gap: "Pace / gap",
  incident: "Incident",
  weather: "Weather",
  morale: "Morale",
  other: "Other",
};

export default function RadioPanel({ summary, focus, colorOf, onJump }: Props) {
  const [clips, setClips] = useState<RadioClip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyFocus, setOnlyFocus] = useState(true);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [clipErr, setClipErr] = useState<Record<string, string>>({});
  const [category, setCategory] = useState("all");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getJSON<{ clips: RadioClip[] }>(`/api/radio/${summary.session_key}`, (m) => !cancelled && setError(m))
      .then((d) => {
        if (cancelled) return;
        setError(null);
        setClips(d.clips);
      })
      .catch((e) => !cancelled && setError(String(e.message ?? e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [summary.session_key]);

  const compoundOf = (abbr: string | null, lap: number | null) =>
    summary.drivers.find((d) => d.abbr === abbr)?.laps.find((l) => l.lap === lap)?.compound ?? null;

  const shown = useMemo(
    () =>
      clips.filter(
        (c) =>
          (!onlyFocus || (c.driver && focus.includes(c.driver))) &&
          (category === "all" || c.analysis?.category === category),
      ),
    [clips, onlyFocus, focus, category],
  );

  async function analyze(clip: RadioClip, force = false) {
    setBusy((b) => ({ ...b, [clip.id]: true }));
    setClipErr((e) => ({ ...e, [clip.id]: "" }));
    try {
      const r = await fetch("/api/radio/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: clip.url,
          driver: clip.driver,
          lap: clip.lap,
          event: `${summary.year} ${summary.country} (${summary.event})`,
          session: summary.session,
          compound: compoundOf(clip.driver, clip.lap),
          force,
        }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.detail ?? r.statusText);
      const analysis = body as RadioAnalysis;
      setClips((cs) => cs.map((c) => (c.id === clip.id ? { ...c, analysis } : c)));
    } catch (e) {
      setClipErr((er) => ({ ...er, [clip.id]: String((e as Error).message) }));
    } finally {
      setBusy((b) => ({ ...b, [clip.id]: false }));
    }
  }

  async function analyzeAll() {
    for (const c of shown.filter((c) => !c.analysis)) {
      await analyze(c);
    }
  }

  const pending = shown.filter((c) => !c.analysis).length;

  return (
    <section className="panel radio">
      <header className="radio-head">
        <h2>Team radio</h2>
        <div className="radio-tools">
          <label className="check">
            <input type="checkbox" checked={onlyFocus} onChange={(e) => setOnlyFocus(e.target.checked)} />
            Only {focus.join(" & ")}
          </label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
            <option value="all">All types</option>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button className="ghost" disabled={!pending || Object.values(busy).some(Boolean)} onClick={analyzeAll}>
            Decode {pending || ""} clips
          </button>
        </div>
      </header>

      {loading && <p className="muted">Loading clips…</p>}
      {error && <p className="error">{error}</p>}
      {!loading && !error && shown.length === 0 && <p className="muted">No radio clips match.</p>}

      <ol className="clips">
        {shown.map((c) => {
          const a = c.analysis;
          return (
            <li key={c.id} className={`clip ${a?.pit_signal ? "pit" : ""}`}>
              <div className="clip-meta">
                <span className="badge" style={{ background: colorOf(c.driver) }}>
                  {c.driver ?? `#${c.driver_number}`}
                </span>
                <span className="lapno">{c.lap ? `Lap ${c.lap}` : "Pre-session"}</span>
                <span className="muted small">{new Date(c.date).toISOString().slice(11, 19)} UTC</span>
                {c.driver && c.lap && (
                  <button className="link" onClick={() => onJump(c.driver!, c.lap!, c.lap_offset_s ?? 0)}>
                    Replay this lap
                  </button>
                )}
              </div>
              <audio controls preload="none" src={c.url} />
              {a ? (
                <div className="analysis">
                  <div className="tags">
                    <span className={`tag cat-${a.category}`}>{CATEGORY_LABEL[a.category] ?? a.category}</span>
                    {a.urgency !== "low" && <span className={`tag urg-${a.urgency}`}>{a.urgency} urgency</span>}
                    {a.pit_signal && <span className="tag pitflag">BOX</span>}
                    {a.bluff_likelihood !== "none" && a.bluff_likelihood !== "low" && (
                      <span className="tag bluff">possible bluff</span>
                    )}
                    {a.possible_code_words.map((w) => (
                      <span key={w} className="tag code">
                        “{w}”
                      </span>
                    ))}
                  </div>
                  <blockquote>{a.transcript || <em>No speech detected</em>}</blockquote>
                  {a.tagger !== "keywords" && <p className="summary">{a.summary}</p>}
                  <p className="muted small">
                    {a.transcript_source} · tagged by {a.tagger}
                    <button className="link small" onClick={() => analyze(c, true)} disabled={busy[c.id]}>
                      redo
                    </button>
                  </p>
                </div>
              ) : (
                <button className="ghost" onClick={() => analyze(c)} disabled={busy[c.id]}>
                  {busy[c.id] ? "Transcribing…" : "Decode"}
                </button>
              )}
              {clipErr[c.id] && <p className="error small">{clipErr[c.id]}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
