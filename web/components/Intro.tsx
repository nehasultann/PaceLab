"use client";

import { useCallback, useEffect, useState } from "react";
import CarIcon from "@/components/CarIcon";

/**
 * Opening sequence: five start lights come on one by one, go out, a car streaks across and the
 * title appears, then the overlay fades to reveal the app (which has been loading underneath).
 * Plays once per browser session; skippable; skipped entirely with reduced motion.
 * Without JavaScript the overlay fades out on its own (CSS fallback), so it never blocks the page.
 */
const LIGHT_MS = 450; // gap between lights coming on
const HOLD_MS = 700; // pause with all five lit before lights out
const REVEAL_MS = 1500; // car streak and title
const FADE_MS = 700;
export const INTRO_KEY = "pacelab.intro";

type Phase = { lit: number; out: boolean; fading: boolean; done: boolean };

/** Show the page again (it is hidden while the intro is pending). */
function reveal() {
  document.documentElement.classList.remove("intro-pending");
}

export default function Intro() {
  // Nothing is rendered on the server: the intro only exists once JavaScript runs,
  // so a failed script or stylesheet can never leave it on screen.
  const [p, setP] = useState<Phase>({ lit: 0, out: false, fading: false, done: true });

  const finish = useCallback(() => {
    reveal();
    setP((s) => (s.fading || s.done ? s : { ...s, out: true, fading: true }));
  }, []);

  useEffect(() => {
    if (!document.documentElement.classList.contains("intro-pending")) return; // already seen, or reduced motion
    try {
      sessionStorage.setItem(INTRO_KEY, "1");
    } catch {
      /* storage unavailable: the intro just plays again next time */
    }
    setP({ lit: 0, out: false, fading: false, done: false });
    const timers: number[] = [];
    for (let i = 1; i <= 5; i++) timers.push(window.setTimeout(() => setP((s) => ({ ...s, lit: i })), 350 + i * LIGHT_MS));
    const outAt = 350 + 5 * LIGHT_MS + HOLD_MS;
    timers.push(window.setTimeout(() => setP((s) => ({ ...s, out: true })), outAt));
    timers.push(window.setTimeout(finish, outAt + REVEAL_MS));
    return () => timers.forEach(clearTimeout);
  }, [finish]);

  // Remove the overlay once it has faded
  useEffect(() => {
    if (!p.fading || p.done) return;
    const id = window.setTimeout(() => setP((s) => ({ ...s, done: true })), FADE_MS);
    return () => clearTimeout(id);
  }, [p.fading, p.done]);

  // Skip with Escape, Enter or Space
  useEffect(() => {
    if (p.done) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        finish();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [p.done, finish]);

  if (p.done) return null;

  return (
    <div
      className={`intro ${p.out ? "lights-out" : ""} ${p.fading ? "fading" : ""}`}
      // the cover itself doesn't depend on the stylesheet
      style={{ position: "fixed", inset: 0, zIndex: 100, overflow: "hidden", background: "radial-gradient(1200px 700px at 50% 40%, #1a0d10 0%, #07080b 65%)" }}
      onClick={finish}
      role="presentation"
      aria-hidden="true"
    >
      <div className="intro-stage">
        <div className="gantry">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="pod">
              <span className={`lamp ${!p.out && p.lit > i ? "on" : ""}`} />
              <span className={`lamp ${!p.out && p.lit > i ? "on" : ""}`} />
            </div>
          ))}
        </div>

        <div className="intro-road">
          <div className="intro-car">
            <span className="streak" />
            <CarIcon color="#e10600" compound="#ffd400" size={180} />
          </div>
        </div>

        <div className="intro-title">
          <h1>PACE LAB</h1>
          <p>Find the real race pace.</p>
        </div>
      </div>
      <button className="intro-skip" onClick={finish} tabIndex={-1}>
        Skip
      </button>
    </div>
  );
}
