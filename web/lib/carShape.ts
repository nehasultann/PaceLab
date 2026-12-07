/**
 * Top-down open-wheel race car, drawn once as SVG paths in a 100 x 40 box pointing right (+x).
 * The same geometry renders on the canvas track map (via Path2D) and as an SVG icon.
 */
export const CAR_W = 100;
export const CAR_H = 40;

export const CAR_PATHS = {
  // painted bodywork: floor, sidepods, engine cover and nose
  body: "M12,13 L28,9 L52,9 L58,13 L72,16 L93,18.2 L93,21.8 L72,24 L58,27 L52,31 L28,31 L12,27 Z",
  // front and rear wings (also team colour, drawn darker)
  frontWing: "M90,3 L99,5 L99,35 L90,37 L92,31 L94,20 L92,9 Z",
  rearWing: "M1,5 L10,5 L10,35 L1,35 Z",
  // four tyres
  tyres: "M13,0.5 h14 a2,2 0 0 1 2,2 v6 a2,2 0 0 1 -2,2 h-14 a2,2 0 0 1 -2,-2 v-6 a2,2 0 0 1 2,-2 Z M13,29.5 h14 a2,2 0 0 1 2,2 v6 a2,2 0 0 1 -2,2 h-14 a2,2 0 0 1 -2,-2 v-6 a2,2 0 0 1 2,-2 Z M67,2.5 h11 a2,2 0 0 1 2,2 v5 a2,2 0 0 1 -2,2 h-11 a2,2 0 0 1 -2,-2 v-5 a2,2 0 0 1 2,-2 Z M67,28.5 h11 a2,2 0 0 1 2,2 v5 a2,2 0 0 1 -2,2 h-11 a2,2 0 0 1 -2,-2 v-5 a2,2 0 0 1 2,-2 Z",
  // compound stripe on each tyre wall (outer edge)
  stripes: "M13,1.5 h14 v1.6 h-14 Z M13,36.9 h14 v1.6 h-14 Z M67,3.5 h11 v1.4 h-11 Z M67,35.1 h11 v1.4 h-11 Z",
  // suspension arms
  arms: "M27,5 L36,12 M27,35 L36,28 M78,7 L70,16 M78,33 L70,24",
  // halo around the cockpit
  halo: "M44,15 Q40,20 44,25 L58,22 Q60,20 58,18 Z",
  // driver helmet
  helmet: "M47,20 m-3.6,0 a3.6,3.6 0 1 0 7.2,0 a3.6,3.6 0 1 0 -7.2,0",
};

const TYRE = "#16181d";

/** Darken a #rrggbb colour by a factor (0..1). */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

type CarPaths = Record<keyof typeof CAR_PATHS, Path2D>;
let cache: CarPaths | null = null;
function paths(): CarPaths {
  if (!cache) {
    cache = Object.fromEntries(Object.entries(CAR_PATHS).map(([k, d]) => [k, new Path2D(d)])) as CarPaths;
  }
  return cache;
}

type DrawOpts = {
  x: number;
  y: number;
  angle: number; // radians, screen space, 0 = pointing right
  length: number; // pixels, nose to rear wing
  color: string;
  compound: string; // tyre stripe colour
  outline: string;
  glow?: boolean;
  braking?: boolean;
};

/** Draw the car centred at (x, y) on a 2D canvas. */
export function drawCar(ctx: CanvasRenderingContext2D, o: DrawOpts): void {
  const p = paths();
  const s = o.length / CAR_W;
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate(o.angle);
  ctx.scale(s, s);
  ctx.translate(-CAR_W / 2, -CAR_H / 2);

  ctx.fillStyle = TYRE;
  ctx.fill(p.tyres);
  ctx.fillStyle = o.compound;
  ctx.fill(p.stripes);

  ctx.strokeStyle = "#9aa1b0";
  ctx.lineWidth = 1.4;
  ctx.stroke(p.arms);

  if (o.glow) {
    ctx.shadowColor = o.color;
    ctx.shadowBlur = 14 / s;
  }
  ctx.fillStyle = o.color;
  ctx.fill(p.body);
  ctx.shadowBlur = 0;
  ctx.fillStyle = shade(o.color, 0.6);
  ctx.fill(p.frontWing);
  ctx.fill(p.rearWing);
  ctx.strokeStyle = o.outline;
  ctx.lineWidth = 1.6 / Math.max(s, 0.2);
  ctx.stroke(p.body);

  // brake lights glow on the rear wing while braking
  if (o.braking) {
    ctx.fillStyle = "#ff3030";
    ctx.shadowColor = "#ff3030";
    ctx.shadowBlur = 10 / s;
    ctx.fillRect(0, 16, 3, 8);
    ctx.shadowBlur = 0;
  }

  ctx.fillStyle = "#11131a";
  ctx.fill(p.halo);
  ctx.fillStyle = "#f4f4f4";
  ctx.fill(p.helmet);
  ctx.restore();
}
