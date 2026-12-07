"use client";

import { useEffect, useRef } from "react";
import { at } from "@/lib/trace";
import type { Comparison } from "@/lib/types";

type Props = { data: Comparison; t: number; playing: boolean; rate: number; on: boolean; onToggle: () => void };

type Voice = { osc: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };

/**
 * Synthesised engine sound driven by real telemetry: pitch follows RPM (a V6 fires 3 times
 * per revolution), brightness and volume follow throttle. Car A is panned left, car B right.
 */
export default function EngineAudio({ data, t, playing, rate, on, onToggle }: Props) {
  const ctxRef = useRef<AudioContext | null>(null);
  const voices = useRef<Voice[]>([]);
  const master = useRef<GainNode | null>(null);

  // Build or tear down the audio graph when the toggle changes.
  useEffect(() => {
    if (!on) return;
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    out.connect(comp).connect(ctx.destination);
    master.current = out;

    voices.current = [-0.7, 0.7].map((pan) => {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      const sub = ctx.createOscillator();
      sub.type = "square";
      const subGain = ctx.createGain();
      subGain.gain.value = 0.35;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 6;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      osc.connect(filter);
      sub.connect(subGain).connect(filter);
      filter.connect(gain).connect(panner).connect(out);
      osc.start();
      sub.start();
      return { osc, sub, filter, gain };
    });

    return () => {
      voices.current = [];
      master.current = null;
      ctxRef.current = null;
      void ctx.close();
    };
  }, [on]);

  // Follow the telemetry.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!on || !ctx || !master.current) return;
    const now = ctx.currentTime;
    master.current.gain.setTargetAtTime(playing ? 0.22 : 0, now, 0.08);
    data.cars.forEach((car, i) => {
      const v = voices.current[i];
      if (!v) return;
      const tt = Math.min(t, car.lap_time);
      const done = t >= car.lap_time;
      // Slow-motion playback lowers the pitch a little, like a slowed recording.
      const rpm = Math.max(4000, at(car.trace, "rpm", tt)) * Math.min(1, 0.55 + 0.45 * rate);
      const thr = at(car.trace, "throttle", tt) / 100;
      const f = (rpm / 60) * 3;
      v.osc.frequency.setTargetAtTime(f, now, 0.03);
      v.sub.frequency.setTargetAtTime(f / 2, now, 0.03);
      v.filter.frequency.setTargetAtTime(500 + thr * 2600, now, 0.05);
      v.gain.gain.setTargetAtTime(done ? 0 : 0.25 + 0.75 * thr, now, 0.05);
    });
  }, [on, data, t, playing, rate]);

  return (
    <button
      className={`sound ${on ? "on" : ""}`}
      onClick={onToggle}
      aria-pressed={on}
      title="Engine sound synthesised from each car's RPM and throttle (A left, B right). Shortcut: M"
    >
      {on ? "Engine audio: on" : "Engine audio"}
    </button>
  );
}
