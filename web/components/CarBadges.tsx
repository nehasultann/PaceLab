import type { Car } from "@/lib/types";

/** Weather at the time of the lap, plus the ultimate-lap breakdown when that lap is selected. */
export default function CarBadges({ car }: { car: Car }) {
  const w = car.weather;
  return (
    <div className="badges">
      {w && (
        <span className="chip-info" title={`Humidity ${w.humidity ?? "?"}% · wind ${w.wind ?? "?"} m/s`}>
          {w.rain ? "Wet" : "Dry"} · Track {w.track ?? "?"}°C · Air {w.air ?? "?"}°C
        </span>
      )}
      {car.ultimate && (
        <span className="chip-info ultimate" title="Best sector 1, 2 and 3 from any laps, stitched together">
          Ultimate lap: {car.ultimate.sectors.map((s) => `S${s.sector} L${s.lap}`).join(" · ")}
          {car.ultimate.gain_vs_fastest > 0 ? ` (−${car.ultimate.gain_vs_fastest.toFixed(3)}s vs best lap)` : " (= best lap)"}
        </span>
      )}
    </div>
  );
}
