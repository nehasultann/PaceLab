export type EventInfo = {
  meeting_key: number;
  name: string;
  country: string;
  circuit_key?: number;
  circuit?: string;
  sessions: { key: number; name: string }[];
};

export type LapInfo = { lap: number; time: number; compound: string | null; pit_out: boolean; s?: (number | null)[] };

export type DriverInfo = {
  abbr: string;
  number: number;
  name: string;
  team: string | null;
  color: string;
  fastest_lap: number | null;
  position?: number | null;
  stops?: { lap: number; stop: number | null; lane: number | null }[];
  laps: LapInfo[];
};

export type SessionSummary = {
  session_key: number;
  event: string;
  country: string;
  session: string;
  year: number;
  drivers: DriverInfo[];
};

/** Channels sampled at 10 Hz from the start of the lap. */
export type Trace = {
  t: number[];
  d: number[];
  x: number[];
  y: number[];
  z: number[];
  speed: number[];
  throttle: number[];
  brake: number[];
  gear: number[];
  rpm: number[];
  drs: number[];
};

export type Car = {
  driver: string; // display label, e.g. "VER" or "VER '26" in a cross-season comparison
  abbr?: string;
  number: number;
  color: string;
  team: string | null;
  season?: number;
  session?: string;
  session_key?: number;
  weather?: Weather | null;
  ultimate?: { sectors: { sector: number; lap: number; time: number }[]; time: number; gain_vs_fastest: number } | null;
  lap: number;
  lap_time: number;
  compound: string | null;
  trace: Trace;
};

export type Comparison = {
  session_key: number;
  track: { x: number[]; y: number[]; d: number[] };
  corners: { number: string; x: number; y: number; d: number }[];
  cars: [Car, Car];
  delta: { d: number[]; delta: number[] };
  sectors: { start: number; end: number; gain_a: number }[];
  insights: CornerInsight[];
  cross?: boolean;
  era?: EraSummary;
};

type Pair = { a: number; b: number };

export type EraStraight = {
  start: number;
  end: number;
  peak_a: number;
  peak_b: number;
  peak_at_a: number;
  peak_at_b: number;
  end_a: number;
  end_b: number;
  fade_a: number;
  fade_b: number;
  lift_early_a: number;
  lift_early_b: number;
};

export type EraSummary = {
  top_speed: Pair;
  full_throttle_pct: Pair;
  braking_pct: Pair;
  slow_corners: { a: number | null; b: number | null; n: number };
  fast_corners: { a: number | null; b: number | null; n: number };
  brake_point_shift_m: number | null;
  max_rpm: Pair;
  top_gear: Pair;
  drs_pct: Pair;
  straights: EraStraight[];
};

export type CornerInsight = {
  corner: string;
  start: number;
  apex: number;
  end: number;
  gain_a: number;
  brake_a: number | null;
  brake_b: number | null;
  min_speed_a: number;
  min_speed_b: number;
  exit_speed_a: number;
  exit_speed_b: number;
  avg_speed_a: number;
  avg_speed_b: number;
};

export type RadioAnalysis = {
  transcript: string;
  transcript_source: string;
  category: string;
  summary: string;
  urgency: "low" | "medium" | "high";
  pit_signal: boolean;
  possible_code_words: string[];
  bluff_likelihood: "none" | "low" | "medium" | "high";
  tagger: string;
};

export type RadioClip = {
  id: string;
  url: string;
  date: string;
  driver: string | null;
  driver_number: number;
  lap: number | null;
  lap_offset_s: number | null;
  analysis: RadioAnalysis | null;
};

export type Weather = { air: number | null; track: number | null; humidity: number | null; wind: number | null; rain: boolean };

export type DrivingStyle = {
  top_speed: number;
  full_throttle_pct: number;
  braking_pct: number;
  coasting_pct: number;
  avg_corner_speed: number | null;
  gear_changes: number;
  throttle_activity: number;
};

export type GridCar = {
  driver: string;
  color: string;
  team: string | null;
  lap: number;
  lap_time: number;
  style: DrivingStyle;
  trace: { t: number[]; x: number[]; y: number[]; d: number[]; speed: number[] };
};

export type GridData = {
  session_key: number;
  track: { x: number[]; y: number[]; d: number[] };
  corners: { number: string; x: number; y: number }[];
  cars: GridCar[];
};
