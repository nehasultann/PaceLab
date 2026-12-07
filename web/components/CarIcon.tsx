import { CAR_H, CAR_PATHS, CAR_W, shade } from "@/lib/carShape";

type Props = { color: string; compound?: string; size?: number; title?: string };

/** The same car as on the map, as an inline SVG (used on cards and legends). */
export default function CarIcon({ color, compound = "#777", size = 64, title }: Props) {
  return (
    <svg
      viewBox={`-2 -2 ${CAR_W + 4} ${CAR_H + 4}`}
      width={size}
      height={(size * (CAR_H + 4)) / (CAR_W + 4)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      className="car-icon"
    >
      {title && <title>{title}</title>}
      <path d={CAR_PATHS.tyres} fill="#16181d" />
      <path d={CAR_PATHS.stripes} fill={compound} />
      <path d={CAR_PATHS.arms} stroke="#9aa1b0" strokeWidth={1.4} fill="none" />
      <path d={CAR_PATHS.body} fill={color} stroke="#0b0d12" strokeWidth={1} />
      <path d={CAR_PATHS.frontWing} fill={shade(color, 0.6)} />
      <path d={CAR_PATHS.rearWing} fill={shade(color, 0.6)} />
      <path d={CAR_PATHS.halo} fill="#11131a" />
      <path d={CAR_PATHS.helmet} fill="#f4f4f4" />
    </svg>
  );
}
