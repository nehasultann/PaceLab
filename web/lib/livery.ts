/**
 * Original paint schemes and helmet designs.
 *
 * These are NOT the real liveries or helmet artwork (those are copyrighted and full of sponsor
 * trademarks). Each team gets its recognisable colour palette, applied with our own patterns,
 * and each driver gets a generated helmet in team colours with their number and code.
 */
import * as THREE from "three";

export type Livery = {
  primary: string;
  secondary: string;
  accent: string;
  style: "split" | "band" | "fade" | "arrow";
};

const PALETTES: { match: RegExp; livery: Livery }[] = [
  { match: /mclaren/i, livery: { primary: "#ff8000", secondary: "#14161a", accent: "#4fc3f7", style: "split" } },
  { match: /red bull/i, livery: { primary: "#1b2a5b", secondary: "#d6182c", accent: "#ffcc00", style: "band" } },
  { match: /ferrari/i, livery: { primary: "#d40000", secondary: "#f5f5f5", accent: "#ffd400", style: "arrow" } },
  { match: /mercedes/i, livery: { primary: "#1d1f23", secondary: "#c0c4c8", accent: "#27f4d2", style: "fade" } },
  { match: /aston/i, livery: { primary: "#00594f", secondary: "#cedc00", accent: "#111417", style: "band" } },
  { match: /alpine/i, livery: { primary: "#0093cc", secondary: "#ff87bc", accent: "#14161a", style: "split" } },
  { match: /williams/i, livery: { primary: "#00205b", secondary: "#64c4ff", accent: "#ffffff", style: "fade" } },
  { match: /haas/i, livery: { primary: "#f2f2f2", secondary: "#14161a", accent: "#e6002b", style: "split" } },
  { match: /racing bulls|rb f1|alphatauri|visa/i, livery: { primary: "#f2f2f2", secondary: "#1634cb", accent: "#d6182c", style: "arrow" } },
  { match: /sauber|stake|kick/i, livery: { primary: "#1b1b1b", secondary: "#52e252", accent: "#ffffff", style: "band" } },
  { match: /audi/i, livery: { primary: "#b9bcc0", secondary: "#14161a", accent: "#e1251b", style: "split" } },
  { match: /cadillac/i, livery: { primary: "#14161a", secondary: "#f2f2f2", accent: "#c9a14a", style: "fade" } },
];

export function liveryFor(team: string | null, fallback: string): Livery {
  const hit = PALETTES.find((p) => team && p.match.test(team));
  if (hit) return hit.livery;
  const dark = "#" + new THREE.Color(fallback).multiplyScalar(0.4).getHexString();
  return { primary: fallback, secondary: dark, accent: "#ffffff", style: "split" };
}

/**
 * Colour of the bodywork at a point. z runs nose (+) to tail (-) in metres,
 * side is 0 at the centreline to 1 at the widest point, up is -1 (bottom) to 1 (top).
 */
export function paintAt(l: Livery, z: number, side: number, up: number): THREE.Color {
  const P = new THREE.Color(l.primary), S = new THREE.Color(l.secondary), A = new THREE.Color(l.accent);
  if (up < -0.35) return S.clone().lerp(new THREE.Color("#101114"), 0.5); // lower body
  if (z > 2.25) return S; // nose tip
  switch (l.style) {
    case "split":
      if (up < 0.05) return S;
      if (Math.abs(up - 0.2) < 0.06) return A; // pinstripe at the split line
      return P;
    case "band": {
      const band = z + 0.9 * up; // diagonal band sweeping back over the engine cover
      if (Math.abs(band + 0.6) < 0.22) return S;
      if (Math.abs(band + 0.6) < 0.3) return A;
      return P;
    }
    case "fade":
      return P.clone().lerp(S, THREE.MathUtils.clamp((-z + 0.5) / 2.6, 0, 1) * (0.4 + 0.6 * side));
    case "arrow": {
      const arrow = Math.abs(side) * 0.9 - z * 0.45; // chevron pointing forward
      if (arrow > 0.15 && arrow < 0.35 && up > -0.1) return A;
      if (arrow > 0.35 && up > -0.1) return S;
      return P;
    }
  }
}

function seeded(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/**
 * Generated helmet texture (equirectangular, for the helmet shell): unique per driver, in team colours.
 * Layout around the shell (u): 0.25 = front, 0.5 = right side, 0.75 = back, 0 / 1 = left side.
 * v runs from the crown (top) to the neck (bottom).
 */
export function helmetTexture(code: string, number: number, l: Livery): THREE.CanvasTexture {
  const rand = seeded(code);
  const cv = document.createElement("canvas");
  cv.width = 1024;
  cv.height = 512;
  const g = cv.getContext("2d")!;
  g.scale(2, 2); // draw in a 512 x 256 coordinate space
  const palette = [l.primary, l.secondary, l.accent, "#f4f4f4"];
  const base = palette[Math.floor(rand() * 2)];
  const c1 = palette[(palette.indexOf(base) + 1 + Math.floor(rand() * 3)) % 4];
  const c2 = palette[(palette.indexOf(c1) + 1 + Math.floor(rand() * 2)) % 4];

  // glossy base with a soft vertical gradient
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, new THREE.Color(base).offsetHSL(0, 0, 0.08).getStyle());
  grad.addColorStop(1, new THREE.Color(base).offsetHSL(0, 0, -0.12).getStyle());
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 256);

  const pattern = Math.floor(rand() * 4);
  if (pattern === 0) {
    // twin racing stripes running front to back over the crown
    for (const x of [128, 384]) {
      g.fillStyle = c1;
      g.fillRect(x - 22, 0, 44, 120);
      g.fillStyle = c2;
      g.fillRect(x - 30, 0, 5, 120);
      g.fillRect(x + 25, 0, 5, 120);
    }
  } else if (pattern === 1) {
    // chevrons all the way round
    g.fillStyle = c1;
    for (let x = -64; x < 576; x += 64) {
      g.beginPath();
      g.moveTo(x, 150);
      g.lineTo(x + 32, 110);
      g.lineTo(x + 64, 150);
      g.lineTo(x + 64, 172);
      g.lineTo(x + 32, 132);
      g.lineTo(x, 172);
      g.fill();
    }
  } else if (pattern === 2) {
    // swooping two-tone with a pinstripe, mirrored on both sides
    for (const flip of [1, -1]) {
      g.save();
      if (flip < 0) {
        g.translate(512, 0);
        g.scale(-1, 1);
      }
      g.fillStyle = c1;
      g.beginPath();
      g.moveTo(128, 256);
      g.bezierCurveTo(170, 120, 250, 190, 300, 70);
      g.lineTo(384, 70);
      g.lineTo(384, 256);
      g.fill();
      g.strokeStyle = c2;
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(120, 250);
      g.bezierCurveTo(162, 112, 242, 182, 292, 62);
      g.stroke();
      g.restore();
    }
  } else {
    // starfield over the crown
    g.fillStyle = c1;
    for (let i = 0; i < 18; i++) {
      const x = rand() * 512, y = 10 + rand() * 90, r = 5 + rand() * 9;
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const rr = k % 2 ? r * 0.45 : r;
        g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      g.fill();
    }
  }
  // crown cap and neck trim
  g.fillStyle = c2;
  g.fillRect(0, 0, 512, 10);
  g.fillStyle = "#0b0d12";
  g.fillRect(0, 236, 512, 20);

  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const outlined = (text: string, x: number, y: number, size: number) => {
    g.font = `900 ${size}px system-ui, sans-serif`;
    g.lineWidth = size / 8;
    g.strokeStyle = "#0b0d12";
    g.strokeText(text, x, y);
    g.fillStyle = "#ffffff";
    g.fillText(text, x, y);
  };
  // race number on both sides (the left side wraps across the texture seam)
  for (const x of [256, 0, 512]) outlined(String(number), x, 160, 52);
  // driver code across the back
  outlined(code, 384, 150, 34);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Visor strip: the band across the top of the visor carrying the driver code. */
export function visorStripTexture(code: string, l: Livery): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 64;
  const g = cv.getContext("2d")!;
  g.fillStyle = l.secondary;
  g.fillRect(0, 0, 512, 64);
  g.fillStyle = l.accent;
  g.fillRect(0, 0, 512, 6);
  g.fillRect(0, 58, 512, 6);
  g.font = "900 36px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#ffffff";
  g.fillText(code, 256, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Text decal (driver code or race number) with a transparent background. */
export function textDecal(text: string, color: string, outline: string, w = 256, h = 128): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const g = cv.getContext("2d")!;
  g.font = `900 ${Math.round(h * 0.7)}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = h / 12;
  g.strokeStyle = outline;
  g.strokeText(text, w / 2, h / 2 + 4);
  g.fillStyle = color;
  g.fillText(text, w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Fine carbon-fibre weave, tiled. */
export function carbonTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 64;
  cv.height = 64;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#121418";
  g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const odd = ((x + y) / 8) % 2;
      const grd = odd ? g.createLinearGradient(x, y, x + 8, y) : g.createLinearGradient(x, y, x, y + 8);
      grd.addColorStop(0, "#1c1f25");
      grd.addColorStop(0.5, "#2a2e36");
      grd.addColorStop(1, "#16181d");
      g.fillStyle = grd;
      g.fillRect(x + 0.5, y + 0.5, 7, 7);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Number board texture for the nose. */
export function numberTexture(number: number, l: Livery): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 128;
  cv.height = 128;
  const g = cv.getContext("2d")!;
  g.clearRect(0, 0, 128, 128);
  g.font = "bold 84px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 8;
  g.strokeStyle = l.secondary;
  g.fillStyle = l.accent === l.primary ? "#ffffff" : l.accent;
  g.strokeText(String(number), 64, 68);
  g.fillText(String(number), 64, 68);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
