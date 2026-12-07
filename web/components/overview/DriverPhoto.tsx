"use client";

export type Photo = { url: string; author: string; licence: string; licence_url?: string | null; source?: string | null } | null;

type Props = { name: string; color: string; photo: Photo | undefined; size?: number };

/** Freely licensed driver photo (Wikimedia Commons) with its credit, or initials in team colour. */
export default function DriverPhoto({ name, color, photo, size = 64 }: Props) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  if (!photo) {
    return (
      <span className="dphoto none" style={{ width: size, height: size, ["--c" as string]: color, fontSize: size * 0.32 }} aria-hidden>
        {initials}
      </span>
    );
  }
  const credit = `Photo: ${photo.author}, ${photo.licence}, via Wikimedia Commons`;
  return (
    <span className="dphoto" style={{ width: size, height: size, ["--c" as string]: color }} title={credit}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.url} alt={name} loading="lazy" referrerPolicy="no-referrer" />
    </span>
  );
}
