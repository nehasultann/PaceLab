"use client";

import { useEffect, useRef } from "react";
import { drawCar } from "@/lib/carShape";
import { at, COMPOUND_COLORS, interp } from "@/lib/trace";
import type { Comparison } from "@/lib/types";

type Props = {
  data: Comparison;
  colors: [string, string];
  t: number;
  follow: boolean; // zoomed camera that tracks the cars
  dominance: boolean; // colour the track by the faster driver on each stretch
  focusCorner: string | null;
  speedMap: boolean; // colour the track by car A's speed instead
};

const TRAIL_S = 1.6;
const FOLLOW_ZOOM = 3.4;

/** Hex colour plus alpha (0..1) as an rgba() string. */
function rgba(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export default function TrackMap(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Latest props for the animation loop, so it never restarts on every frame of playback.
  const live = useRef(props);
  live.current = props;
  const cam = useRef({ x: 0, y: 0, zoom: 1, ready: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const { data, colors, t, follow, dominance, focusCorner, speedMap } = live.current;
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const xs = data.track.x, ys = data.track.y;
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const pad = 40;
      const fit = Math.min((width - 2 * pad) / (maxX - minX || 1), (height - 2 * pad) / (maxY - minY || 1));

      // Camera target: whole track, or the midpoint of the two cars when following.
      const carPos = data.cars.map((car) => {
        const tt = Math.min(t, car.lap_time);
        return { x: at(car.trace, "x", tt), y: at(car.trace, "y", tt), tt };
      });
      let tx = (minX + maxX) / 2, ty = (minY + maxY) / 2, tz = 1;
      if (follow) {
        tx = (carPos[0].x + carPos[1].x) / 2;
        ty = (carPos[0].y + carPos[1].y) / 2;
        // Zoom in, but keep both cars on screen when they are far apart.
        const spread = Math.max(Math.abs(carPos[0].x - carPos[1].x) / (width * 0.6), Math.abs(carPos[0].y - carPos[1].y) / (height * 0.6));
        tz = Math.max(1, Math.min(FOLLOW_ZOOM, 1 / (spread * fit || 1e-9)));
      }
      const c = cam.current;
      const k = !c.ready || reduceMotion ? 1 : 0.12; // ease toward the target each frame
      c.x += (tx - c.x) * k;
      c.y += (ty - c.y) * k;
      c.zoom += (tz - c.zoom) * k;
      c.ready = true;
      const scale = fit * c.zoom;
      const px = (x: number) => width / 2 + (x - c.x) * scale;
      const py = (y: number) => height / 2 - (y - c.y) * scale;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Track ribbon
      const ribbon = () => {
        ctx.beginPath();
        xs.forEach((x, i) => (i ? ctx.lineTo(px(x), py(ys[i])) : ctx.moveTo(px(x), py(ys[i]))));
      };
      ribbon();
      ctx.strokeStyle = "#232834";
      ctx.lineWidth = 16 * Math.sqrt(c.zoom);
      ctx.stroke();
      ribbon();
      ctx.strokeStyle = "#3a4150";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Dominance: who is faster over each ~80 m of track, from the slope of the gap.
      if (speedMap) {
        // Speed heatmap from car A: blue (slow) through green and yellow to red (fast)
        const A = data.cars[0].trace;
        ctx.lineWidth = 5 * Math.sqrt(c.zoom);
        for (let i = 1; i < xs.length; i++) {
          const v = interp(A.d, A.speed, (data.track.d[i] + data.track.d[i - 1]) / 2);
          const f = Math.min(1, Math.max(0, (v - 80) / 260));
          ctx.beginPath();
          ctx.moveTo(px(xs[i - 1]), py(ys[i - 1]));
          ctx.lineTo(px(xs[i]), py(ys[i]));
          ctx.strokeStyle = `hsl(${240 - 240 * f}, 85%, 55%)`;
          ctx.stroke();
        }
      } else if (dominance) {
        const dd = data.track.d;
        ctx.lineWidth = 5 * Math.sqrt(c.zoom);
        for (let i = 1; i < xs.length; i++) {
          const mid = (dd[i] + dd[i - 1]) / 2;
          const gain = interp(data.delta.d, data.delta.delta, mid + 40) - interp(data.delta.d, data.delta.delta, mid - 40);
          if (Math.abs(gain) < 0.004) continue;
          ctx.beginPath();
          ctx.moveTo(px(xs[i - 1]), py(ys[i - 1]));
          ctx.lineTo(px(xs[i]), py(ys[i]));
          ctx.strokeStyle = rgba(colors[gain > 0 ? 0 : 1], Math.min(0.95, 0.35 + Math.abs(gain) * 12));
          ctx.stroke();
        }
      }

      // Start/finish line
      ctx.fillStyle = "#e7e9ee";
      ctx.save();
      ctx.translate(px(xs[0]), py(ys[0]));
      const ang = Math.atan2(-(ys[1] - ys[0]), xs[1] - xs[0]);
      ctx.rotate(ang + Math.PI / 2);
      ctx.fillRect(-10, -2, 20, 4);
      ctx.restore();

      // Corner numbers (pushed outward) and the focused corner's pulsing ring
      const cxm = (minX + maxX) / 2, cym = (minY + maxY) / 2;
      ctx.font = "600 11px ui-sans-serif, system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const corner of data.corners) {
        const dx = corner.x - cxm, dy = corner.y - cym;
        const len = Math.hypot(dx, dy) || 1;
        const off = 22 / scale;
        const lx = px(corner.x + (dx / len) * off), ly = py(corner.y + (dy / len) * off);
        if (corner.number === focusCorner) {
          const pulse = reduceMotion ? 0.5 : (Math.sin(now / 220) + 1) / 2;
          ctx.beginPath();
          ctx.arc(px(corner.x), py(corner.y), 14 + pulse * 8, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,255,255,${0.35 + pulse * 0.4})`;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
        } else {
          ctx.fillStyle = "#8b93a7";
        }
        ctx.fillText(corner.number, lx, ly);
      }

      // Cars: fading trail, glow, brake halo, label
      data.cars.forEach((car, idx) => {
        const tr = car.trace;
        const { x, y, tt } = carPos[idx];
        const col = colors[idx];

        const steps = 24;
        let prev: [number, number] | null = null;
        for (let s = 0; s <= steps; s++) {
          const ts = tt - TRAIL_S + (TRAIL_S * s) / steps;
          if (ts < 0) continue;
          const p: [number, number] = [px(at(tr, "x", ts)), py(at(tr, "y", ts))];
          if (prev) {
            ctx.beginPath();
            ctx.moveTo(prev[0], prev[1]);
            ctx.lineTo(p[0], p[1]);
            ctx.strokeStyle = rgba(col, (s / steps) * 0.8);
            ctx.lineWidth = 1 + (s / steps) * 6;
            ctx.stroke();
          }
          prev = p;
        }

        const X = px(x), Y = py(y);
        const braking = at(tr, "brake", tt) > 0.5 && t < car.lap_time;
        if (braking) {
          const r = reduceMotion ? 22 : 20 + ((now / 12) % 14);
          ctx.beginPath();
          ctx.arc(X, Y, r, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,70,70,${reduceMotion ? 0.7 : 1 - (r - 20) / 14})`;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        // Heading from where the car was a moment ago to where it will be a moment later.
        const t0 = Math.max(0, tt - 0.15), t1 = Math.min(car.lap_time, tt + 0.15);
        const angle = Math.atan2(py(at(tr, "y", t1)) - py(at(tr, "y", t0)), px(at(tr, "x", t1)) - px(at(tr, "x", t0)));
        // Car B is the translucent "ghost", so both stay visible when they overlap.
        ctx.globalAlpha = idx === 1 ? 0.72 : 1;
        drawCar(ctx, {
          x: X,
          y: Y,
          angle,
          length: 30 + 30 * Math.max(0, c.zoom - 1) / (FOLLOW_ZOOM - 1),
          color: col,
          compound: COMPOUND_COLORS[car.compound ?? ""] ?? "#777",
          outline: idx === 0 ? "#0b0d12" : "#ffffff",
          glow: true,
          braking,
        });
        ctx.globalAlpha = 1;

        ctx.font = "700 12px ui-sans-serif, system-ui";
        ctx.textAlign = "left";
        const ly = Y + (idx === 0 ? -20 : 22);
        ctx.fillStyle = "rgba(11,13,18,0.75)";
        const label = t >= car.lap_time ? `${car.driver} FIN` : `${car.driver} ${Math.round(at(tr, "speed", tt))}`;
        const w = ctx.measureText(label).width + 10;
        ctx.fillRect(X + 14, ly - 9, w, 18);
        ctx.fillStyle = col;
        ctx.fillRect(X + 14, ly - 9, 3, 18);
        ctx.fillStyle = "#e7e9ee";
        ctx.fillText(label, X + 20, ly);
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Snap the camera when a new comparison loads.
  useEffect(() => {
    cam.current.ready = false;
  }, [props.data]);

  return <canvas ref={canvasRef} className="track" aria-label="Track map with both cars" />;
}
