"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { buildCarRig, drawDisplay, type CarRig } from "@/lib/carModel";
import { liveryFor } from "@/lib/livery";
import { buildCentreline, buildTrack, disposeTree, indexAt, type Centreline } from "@/lib/scene3d";
import { at, COMPOUND_COLORS, fmtLap, HZ } from "@/lib/trace";
import type { Comparison, Trace } from "@/lib/types";

type Mode = "cockpit" | "onboard" | "chase" | "tv" | "showroom";
type Props = { data: Comparison; colors: [string, string]; t: number; playing: boolean; rate: number; onRecordStart: () => void };

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "cockpit", label: "Cockpit", hint: "Driver's eye view with the steering wheel display" },
  { id: "onboard", label: "T-cam", hint: "Camera above the airbox, behind the helmet" },
  { id: "chase", label: "Chase", hint: "Behind and above the car" },
  { id: "tv", label: "TV", hint: "Trackside cameras that cut as the car passes" },
  { id: "showroom", label: "Showroom", hint: "Slow orbit around the car to inspect it (drag-free)" },
];
const REDLINE = 12500;
const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(58), THREE.MathUtils.degToRad(140));

/** Catmull-Rom sample of a 10 Hz channel: smooth curves instead of straight segments between samples. */
function smooth(arr: number[], t: number): number {
  const last = arr.length - 1;
  const f = Math.min(Math.max(t * HZ, 0), last);
  const i = Math.floor(f), u = f - i;
  const p0 = arr[Math.max(0, i - 1)], p1 = arr[i], p2 = arr[Math.min(last, i + 1)], p3 = arr[Math.min(last, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
}

/** Frame-rate independent smoothing factor. */
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Track elevation at a distance along car A's lap (from the smoothed centreline). */
function elevation(c: Centreline, dist: number): number {
  const i = indexAt(c, dist);
  const j = (i + 1) % c.p.length;
  const w = THREE.MathUtils.clamp((dist - c.d[i]) / 3, 0, 1);
  return c.p[i].y * (1 - w) + c.p[j].y * w;
}

type CarState = { yaw: number; pitch: number; roll: number; steer: number; brakeTemp: number; drs: number; ready: boolean };

/** Pick a video format the browser can record: MP4 where supported (Chrome/Edge/Safari), else WebM. */
function recordingType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const [mime, ext] of [["video/mp4;codecs=avc1", "mp4"], ["video/mp4", "mp4"], ["video/webm;codecs=vp9", "webm"], ["video/webm", "webm"]]) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return null;
}

type Recording = { recorder: MediaRecorder; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; started: number; ext: string; chunks: Blob[] };

export default function Onboard3D({ data, colors, t, playing, rate, onRecordStart }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("onboard");
  const [subject, setSubject] = useState<0 | 1>(0);
  const [webgl, setWebgl] = useState(true);
  const live = useRef({ t, mode, subject, playing, rate });
  live.current = { t, mode, subject, playing, rate };
  const rec = useRef<Recording | null>(null);
  const [recording, setRecording] = useState(false);
  const [recMsg, setRecMsg] = useState<string | null>(null);
  const canRecord = useRef<ReturnType<typeof recordingType>>(null);
  useEffect(() => {
    canRecord.current = recordingType();
  }, []);

  const stopRecording = () => {
    const r = rec.current;
    if (r && r.recorder.state !== "inactive") r.recorder.stop();
  };

  const startRecording = () => {
    const type = canRecord.current;
    if (!type) {
      setRecMsg("This browser can't record video.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d")!;
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: 8_000_000 });
    const r: Recording = { recorder, canvas, ctx, started: performance.now(), ext: type.ext, chunks: [] };
    recorder.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    recorder.onstop = () => {
      const blob = new Blob(r.chunks, { type: type.mime.split(";")[0] });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `pacelab-${data.cars.map((c) => c.driver.replace(/[^A-Za-z0-9]+/g, "")).join("-vs-")}.${r.ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      rec.current = null;
      setRecording(false);
      setRecMsg(`Saved ${a.download}`);
    };
    recorder.start(500);
    rec.current = r;
    setRecording(true);
    setRecMsg(null);
    onRecordStart(); // replay from the start line
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    } catch {
      setWebgl(false);
      return;
    }
    const maxDpr = Math.min(window.devicePixelRatio, 2);
    let dpr = maxDpr;
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.6;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xb9c6d6, 300, 2400);

    // Sky, sun and image-based reflections
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const su = sky.material.uniforms;
    su.turbidity.value = 3.5;
    su.rayleigh.value = 1.4;
    su.mieCoefficient.value = 0.004;
    su.mieDirectionalG.value = 0.8;
    su.sunPosition.value.copy(SUN_DIR);
    scene.add(sky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.55;
    scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a4a2a, 0.9));
    const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 400 });
    sun.shadow.bias = -0.0005;
    scene.add(sun, sun.target);

    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.05, 30000);

    // World from telemetry
    const zMin = Math.min(...data.cars[0].trace.z, ...data.cars[1].trace.z);
    const centre = buildCentreline(data.cars[0].trace, zMin);
    scene.add(buildTrack(data, centre));
    const lapA = data.cars[0].trace.d.at(-1)!;
    const rigs: CarRig[] = data.cars.map((car, i) =>
      buildCarRig(liveryFor(car.team, car.color), car.abbr ?? car.driver, car.number, COMPOUND_COLORS[car.compound ?? ""] ?? "#777777", i === 1),
    );
    rigs.forEach((r) => scene.add(r.root));
    const states: CarState[] = rigs.map(() => ({ yaw: 0, pitch: 0, roll: 0, steer: 0, brakeTemp: 0, drs: 0, ready: false }));

    const tvCams: THREE.Vector3[] = [];
    for (let i = 0, k = 0; i < centre.p.length; i += 80, k++) {
      const p = centre.p[i], n = centre.n[i], side = k % 2 ? 1 : -1;
      tvCams.push(new THREE.Vector3(p.x + n.x * side * 30, p.y + 10, p.z + n.z * side * 30));
    }

    const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
    const posAt = (tr: Trace, tt: number, scale: number, out: THREE.Vector3) =>
      out.set(smooth(tr.x, tt) / 10, elevation(centre, smooth(tr.d, tt) * scale), -smooth(tr.y, tt) / 10);
    const yawAt = (tr: Trace, tt: number) => {
      posAt(tr, tt - 0.08, 1, tmpA);
      posAt(tr, tt + 0.08, 1, tmpB);
      return Math.atan2(tmpB.x - tmpA.x, tmpB.z - tmpA.z);
    };

    let simT = live.current.t;
    let last = performance.now();
    let raf = 0;
    let visible = true;
    let frames = 0, frameMs = 0, displayTick = 0;
    let camReady = false;
    let lastMode = live.current.mode, lastSubject = live.current.subject;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
    const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
    const forwardAxis = new THREE.Vector3();
    let tvCam: THREE.Vector3 | null = null;
    let fov = 65;

    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(wrap);
    const resize = () => {
      const { width, height } = wrap.getBoundingClientRect();
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      const L = live.current;

      // Own clock: advance smoothly while playing, follow seeks, and gently correct drift
      if (L.playing) simT += dt * L.rate;
      if (Math.abs(L.t - simT) > 1) camReady = false; // a seek: cut the camera instead of gliding across the track
      if (!L.playing || Math.abs(L.t - simT) > 0.3) simT = L.t;
      else simT += (L.t - simT) * damp(4, dt);

      data.cars.forEach((car, i) => {
        const rig = rigs[i], st = states[i], tr = car.trace;
        const tt = Math.min(simT, car.lap_time);
        posAt(tr, tt, lapA / tr.d.at(-1)!, rig.root.position);

        const yaw = yawAt(tr, tt);
        const yawRate = wrapAngle(yawAt(tr, tt + 0.1) - yawAt(tr, tt - 0.1)) / 0.2;
        const v = Math.max(1, smooth(tr.speed, tt) / 3.6);
        const aLong = (smooth(tr.speed, tt + 0.1) - smooth(tr.speed, tt - 0.1)) / 3.6 / 0.2;
        const aLat = v * yawRate;
        const f = (r: number) => (st.ready ? damp(r, dt) : 1);
        st.yaw += wrapAngle(yaw - st.yaw) * f(18);
        // Suspension: the nose dives under braking, squats on power and the body rolls to the outside in corners
        st.pitch += (THREE.MathUtils.clamp(-aLong * 0.0011, -0.018, 0.05) - st.pitch) * f(8);
        st.roll += (THREE.MathUtils.clamp(aLat * 0.0007, -0.045, 0.045) - st.roll) * f(8);
        st.steer += (THREE.MathUtils.clamp(Math.atan(3.6 * (yawRate / v)) * 2.2, -0.42, 0.42) - st.steer) * f(12);
        st.brakeTemp = THREE.MathUtils.clamp(st.brakeTemp + (smooth(tr.brake, tt) > 0.5 ? dt * 1.6 : -dt * 0.5), 0, 1);
        const drsOpen = tr.drs ? at(tr, "drs", tt) > 0.5 : false;
        st.drs += ((drsOpen ? 1 : 0) - st.drs) * f(10);
        st.ready = true;

        rig.root.rotation.set(0, st.yaw, 0);
        rig.body.rotation.set(st.pitch, 0, st.roll);
        rig.body.position.y = -st.pitch * 0.6;
        const spin = smooth(tr.d, tt) / 0.36;
        rig.spin.forEach((w) => (w.rotation.x = spin));
        rig.steer.forEach((w) => (w.rotation.y = st.steer));
        rig.wheel.rotation.z = -st.steer * 4;
        rig.drsFlap.rotation.x = -0.55 * st.drs;
        rig.brakeGlow.emissiveIntensity = st.brakeTemp ** 2 * 3;
      });

      // Camera
      if (L.mode !== lastMode || L.subject !== lastSubject) camReady = false; // hard cut on a camera change
      lastMode = L.mode;
      lastSubject = L.subject;
      const me = data.cars[L.subject], rig = rigs[L.subject];
      const tt = Math.min(simT, me.lap_time);
      const speed = smooth(me.trace.speed, tt);
      rig.root.updateMatrixWorld(true);
      rigs.forEach((r, i) => {
        r.helmet.visible = !(L.mode === "cockpit" && i === L.subject);
        r.tcam.visible = !(L.mode === "onboard" && i === L.subject);
        r.wheel.visible = L.mode === "cockpit" && i === L.subject; // only the driver sees the steering wheel
      });
      // The other car fades out as it gets close to the camera, like a ghost in a racing sim
      const other = rigs[L.subject ? 0 : 1];
      const gapM = other.root.position.distanceTo(rig.root.position);
      const onCar = L.mode === "cockpit" || L.mode === "onboard" || L.mode === "showroom";
      other.setOpacity(onCar ? THREE.MathUtils.clamp((gapM - 3) / 12, 0.06, 1) : 1);
      rig.setOpacity(1);
      let follow = 30;
      let targetFov = 62;
      if (L.mode === "cockpit") {
        rig.body.localToWorld(wantPos.set(0, 0.95, -0.05));
        rig.body.localToWorld(wantLook.set(0, 0.78, 10));
        targetFov = 74 + (speed / 340) * 10;
        follow = 60;
      } else if (L.mode === "onboard") {
        rig.body.localToWorld(wantPos.set(0, 1.32, -0.95));
        rig.body.localToWorld(wantLook.set(0, 0.85, 12));
        targetFov = 66 + (speed / 340) * 14;
        follow = 45;
      } else if (L.mode === "chase") {
        rig.root.localToWorld(wantPos.set(0, 3.1, -9.5));
        rig.root.localToWorld(wantLook.set(0, 0.9, 6));
        targetFov = 58 + (speed / 340) * 10;
        follow = 5;
      } else if (L.mode === "showroom") {
        // slow orbit around the car, low and close, to show off the bodywork
        const ang = now / 6000;
        const p = rig.root.position;
        wantPos.set(p.x + Math.sin(ang) * 6.5, p.y + 1.5 + Math.sin(ang * 0.7) * 0.5, p.z + Math.cos(ang) * 6.5);
        rig.root.localToWorld(wantLook.set(0, 0.55, 0.3));
        targetFov = 42;
        follow = 12;
      } else {
        const p = rig.root.position;
        let best = tvCams[0], bd = Infinity;
        for (const c of tvCams) {
          const d2 = c.distanceToSquared(p);
          if (d2 < bd) [bd, best] = [d2, c];
        }
        if (best !== tvCam) camReady = false; // cut to the next trackside camera
        tvCam = best;
        wantPos.copy(best);
        wantLook.copy(p).setY(p.y + 0.7);
        targetFov = THREE.MathUtils.clamp(2600 / Math.max(30, Math.sqrt(bd)), 10, 50);
        follow = 8;
      }
      if (!camReady || reduceMotion) {
        camPos.copy(wantPos);
        camLook.copy(wantLook);
        fov = targetFov;
        camReady = true;
      } else {
        camPos.lerp(wantPos, damp(follow, dt));
        camLook.lerp(wantLook, damp(follow, dt));
        fov += (targetFov - fov) * damp(3, dt);
      }
      camera.position.copy(camPos);
      if ((L.mode === "onboard" || L.mode === "cockpit") && L.playing && !reduceMotion) {
        const amp = (speed / 340) ** 2 * 0.012; // fine high-speed vibration
        camera.position.x += Math.sin(now / 29) * amp;
        camera.position.y += Math.sin(now / 17 + 1) * amp;
      }
      // car-mounted cameras lean with the body roll
      camera.up.set(0, 1, 0);
      if (L.mode === "cockpit" || L.mode === "onboard") {
        forwardAxis.set(0, 0, 1).applyQuaternion(rig.root.quaternion);
        camera.up.applyAxisAngle(forwardAxis, -states[L.subject].roll);
      }
      camera.lookAt(camLook);
      camera.fov = fov;
      camera.updateProjectionMatrix();

      // Shadows follow the car being watched
      sun.position.copy(rig.root.position).addScaledVector(SUN_DIR, 200);
      sun.target.position.copy(rig.root.position);
      sun.target.updateMatrixWorld();

      // Steering-wheel display, a few times a second
      if (L.mode === "cockpit" && ++displayTick % 4 === 0) {
        const rival = data.cars[L.subject ? 0 : 1];
        const myD = smooth(me.trace.d, tt) * (lapA / me.trace.d.at(-1)!);
        const rivD = smooth(rival.trace.d, Math.min(simT, rival.lap_time)) * (lapA / rival.trace.d.at(-1)!);
        const m = Math.round(rivD - myD);
        drawDisplay(
          rig.display,
          Math.round(at(me.trace, "gear", tt)),
          Math.round(speed),
          smooth(me.trace.rpm, tt),
          `${rival.driver} ${m >= 0 ? "+" : ""}${m}m`,
          me.trace.drs ? at(me.trace, "drs", tt) > 0.5 : false,
        );
      }

      renderer.render(scene, camera);

      // Recording: composite the 3D frame and a broadcast-style overlay into the video canvas
      const r = rec.current;
      if (r) {
        const g = r.ctx, W = r.canvas.width, H = r.canvas.height;
        g.drawImage(renderer.domElement, 0, 0, W, H);
        const rival = data.cars[L.subject ? 0 : 1];
        const myD = smooth(me.trace.d, tt) * (lapA / me.trace.d.at(-1)!);
        const rivD = smooth(rival.trace.d, Math.min(simT, rival.lap_time)) * (lapA / rival.trace.d.at(-1)!);
        const gapM = Math.round(rivD - myD);
        g.fillStyle = "rgba(11,13,18,0.78)";
        g.fillRect(24, H - 96, 470, 72);
        g.fillStyle = colors[L.subject];
        g.fillRect(24, H - 96, 6, 72);
        g.fillStyle = "#fff";
        g.font = "800 40px system-ui, sans-serif";
        g.fillText(`${Math.round(speed)}`, 46, H - 46);
        g.font = "600 14px system-ui, sans-serif";
        g.fillText("KM/H", 46, H - 30);
        g.fillStyle = "#ffd400";
        g.font = "800 40px system-ui, sans-serif";
        g.fillText(String(Math.round(at(me.trace, "gear", tt)) || "N"), 150, H - 46);
        g.fillStyle = "#e7e9ee";
        g.font = "700 18px system-ui, sans-serif";
        g.fillText(me.driver, 200, H - 66);
        g.font = "600 16px system-ui, sans-serif";
        g.fillText(`${rival.driver} ${Math.abs(gapM) < 1 ? "alongside" : `${Math.abs(gapM)} m ${gapM > 0 ? "ahead" : "behind"}`}`, 200, H - 42);
        g.fillText(fmtLap(tt), 400, H - 42);
        g.font = "800 18px system-ui, sans-serif";
        g.fillStyle = "rgba(255,255,255,0.85)";
        g.textAlign = "right";
        g.fillText("PACE LAB", W - 24, 36);
        g.textAlign = "left";
        // stop at the end of the lap (or if playback was paused at the finish)
        if (simT >= Math.max(...data.cars.map((c) => c.lap_time)) - 0.05 && now - r.started > 1000) stopRecording();
      }

      // Adaptive resolution keeps the frame rate smooth on slower GPUs
      frameMs += dt * 1000;
      if (++frames === 40) {
        const avg = frameMs / frames;
        const next = avg > 24 ? Math.max(0.6, dpr - 0.25) : avg < 13 ? Math.min(maxDpr, dpr + 0.25) : dpr;
        if (next !== dpr) {
          dpr = next;
          renderer.setPixelRatio(dpr);
          resize();
        }
        frames = 0;
        frameMs = 0;
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      if (rec.current && rec.current.recorder.state !== "inactive") rec.current.recorder.stop();
      io.disconnect();
      ro.disconnect();
      disposeTree(scene);
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [data]);

  // ---------- HUD ----------
  const me = data.cars[subject];
  const rival = data.cars[subject ? 0 : 1];
  const tt = Math.min(t, me.lap_time);
  const speed = Math.round(at(me.trace, "speed", tt));
  const gear = Math.round(at(me.trace, "gear", tt));
  const rpm = at(me.trace, "rpm", tt);
  const thr = at(me.trace, "throttle", tt);
  const brk = at(me.trace, "brake", tt) > 0.5;
  const drs = me.trace.drs ? at(me.trace, "drs", tt) > 0.5 : false;
  const lapA = data.cars[0].trace.d.at(-1)!;
  const onLapA = (c: typeof me, time: number) => at(c.trace, "d", Math.min(time, c.lap_time)) * (lapA / c.trace.d.at(-1)!);
  const myD = onLapA(me, t);
  const metres = onLapA(rival, t) - myD;
  const shift = Math.max(0, Math.min(1, (rpm - 9500) / (REDLINE - 9500)));
  const lights = 10;
  const corner = data.corners.find((c) => Math.abs(c.d - myD) < 60);

  return (
    <section className="panel onboard" aria-label="3D onboard view">
      <header className="ob-head">
        <h2>Onboard 3D</h2>
        <div className="ob-tools">
          <div className="seg" role="group" aria-label="Camera">
            {MODES.map((m) => (
              <button key={m.id} className={mode === m.id ? "on" : ""} aria-pressed={mode === m.id} onClick={() => setMode(m.id)} title={m.hint}>
                {m.label}
              </button>
            ))}
          </div>
          <button className={`rec-btn ${recording ? "on" : ""}`} onClick={recording ? stopRecording : startRecording} title="Record this view with its overlay as a video file">
            {recording ? "Stop and save" : "Export clip"}
          </button>
          <div className="seg" role="group" aria-label="Ride with">
            {data.cars.map((c, i) => (
              <button key={c.driver} className={subject === i ? "on" : ""} aria-pressed={subject === i} onClick={() => setSubject(i as 0 | 1)} style={{ ["--c" as string]: colors[i] }}>
                <i className="swatch" /> {c.driver}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div ref={wrapRef} className="ob-view">
        <canvas ref={canvasRef} className="ob-canvas" aria-label={`3D ${mode} camera following ${me.driver}`} />
        {!webgl && <p className="ob-fallback">3D view needs WebGL, which is turned off or unsupported in this browser.</p>}

        <div className="dash" aria-hidden>
          <div className="dash-top">
            <span className={`rec ${playing ? "live" : ""}`}>REC</span>
            <span>
              CAM {MODES.findIndex((m) => m.id === mode) + 1} · {MODES.find((m) => m.id === mode)!.label.toUpperCase()} · {me.driver}
            </span>
            <span className="dash-time">
              {me.ultimate ? "ULTIMATE LAP" : `LAP ${me.lap}`} · {fmtLap(tt)}
            </span>
          </div>
          {corner && <div className="dash-corner">TURN {corner.number}</div>}
          {drs && <div className="dash-drs">DRS</div>}
          {mode !== "cockpit" && (
            <div className="dash-bottom">
              <div className="shift">
                {Array.from({ length: lights }, (_, i) => (
                  <i key={i} className={i < shift * lights ? (i < 4 ? "g" : i < 8 ? "r" : "b") : ""} />
                ))}
              </div>
              <div className="dash-row">
                <div className="pedals">
                  <div className="pedal">
                    <i className="thr" style={{ height: `${thr}%` }} />
                  </div>
                  <div className="pedal">
                    <i className="brk" style={{ height: brk ? "100%" : "0%" }} />
                  </div>
                </div>
                <div className="speedo">
                  <span className="kph">{speed}</span>
                  <span className="unit">KM/H</span>
                </div>
                <div className="gearbox">
                  <span className="gear">{gear || "N"}</span>
                  <span className="unit">{Math.round(rpm).toLocaleString()} RPM</span>
                </div>
                <div className="rival" style={{ ["--c" as string]: colors[subject ? 0 : 1] }}>
                  <span className="unit">{rival.driver}</span>
                  <span className="gapm">{Math.abs(metres) < 1 ? "alongside" : `${Math.abs(Math.round(metres))} m ${metres > 0 ? "ahead" : "behind"}`}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {recMsg && <p className="small ob-note">{recMsg}</p>}
      {recording && <p className="small ob-note rec-note">Recording: the lap replays from the start and the video downloads when it finishes.</p>}
      <p className="muted small ob-note">
        Track shape, elevation and every car movement come from real telemetry. Liveries and helmets are original designs in
        team colours (not the official artwork), and the scenery is illustrative.
      </p>
    </section>
  );
}
