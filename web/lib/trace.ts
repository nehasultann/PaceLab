import type { Trace } from "./types";

export const HZ = 10;

/** Value of a channel at time t (seconds into the lap), linear between 10 Hz samples. */
export function at(trace: Trace, key: keyof Trace, t: number): number {
  const arr = trace[key];
  const last = arr.length - 1;
  const f = Math.min(Math.max(t * HZ, 0), last);
  const i = Math.floor(f);
  if (i >= last) return arr[last];
  const w = f - i;
  return arr[i] * (1 - w) + arr[i + 1] * w;
}

/** Linear interpolation of ys at x over ascending xs. */
export function interp(xs: number[], ys: number[], x: number): number {
  if (xs.length === 0) return 0;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const w = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] * (1 - w) + ys[hi] * w;
}

export function fmtLap(s: number | null | undefined): string {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const rest = (s - m * 60).toFixed(3).padStart(6, "0");
  return m > 0 ? `${m}:${rest}` : rest;
}

export const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#ff3b3b",
  MEDIUM: "#ffd400",
  HARD: "#f2f2f2",
  INTERMEDIATE: "#3ec43e",
  WET: "#2f7dff",
};
