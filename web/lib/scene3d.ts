/**
 * Builds the 3D world for the onboard view from real telemetry.
 *
 * Coordinates: OpenF1 positions are in decimetres. World units are metres, with
 * X = x / 10, Z = -y / 10 (so the map orientation is kept when seen from above) and
 * Y = elevation above the lowest point of the lap.
 */
import * as THREE from "three";
import type { Comparison, Trace } from "./types";
import { interp } from "./trace";

export const TRACK_WIDTH = 13;
const STEP_M = 3; // centreline resolution

export type Centreline = {
  d: number[]; // distance along the lap (m)
  p: THREE.Vector3[]; // centre point
  n: THREE.Vector3[]; // unit vector pointing to the left of the direction of travel (in the ground plane)
};

/** World position of a trace at time t (seconds into the lap). */
export function worldAt(tr: Trace, t: number, zMin: number, out = new THREE.Vector3()): THREE.Vector3 {
  const last = tr.t.length - 1;
  const f = Math.min(Math.max(t * 10, 0), last);
  const i = Math.floor(f);
  const j = Math.min(i + 1, last);
  const w = f - i;
  const lerp = (k: "x" | "y" | "z") => tr[k][i] * (1 - w) + tr[k][j] * w;
  return out.set(lerp("x") / 10, (lerp("z") - zMin) / 10, -lerp("y") / 10);
}

function smooth(values: number[], radius: number): number[] {
  return values.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = -radius; k <= radius; k++) {
      const v = values[(i + k + values.length) % values.length];
      sum += v;
      n++;
    }
    return sum / n;
  });
}

/** Evenly spaced, smoothed centreline from car A's path. */
export function buildCentreline(tr: Trace, zMin: number): Centreline {
  const lap = tr.d[tr.d.length - 1];
  const d: number[] = [];
  for (let s = 0; s < lap; s += STEP_M) d.push(s);
  const xs = smooth(d.map((s) => interp(tr.d, tr.x, s)), 2);
  const ys = smooth(d.map((s) => interp(tr.d, tr.y, s)), 2);
  const zs = smooth(d.map((s) => interp(tr.d, tr.z, s)), 8);
  const p = d.map((_, i) => new THREE.Vector3(xs[i] / 10, (zs[i] - zMin) / 10, -ys[i] / 10));
  const n = p.map((_, i) => {
    const a = p[(i - 1 + p.length) % p.length];
    const b = p[(i + 1) % p.length];
    const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    return new THREE.Vector3(dir.z, 0, -dir.x); // left of travel
  });
  return { d, p, n };
}

/**
 * A ribbon following the centreline, between two lateral offsets (metres, + = left).
 * colorAt lets a ribbon change colour along its length (used for kerb stripes).
 */
function ribbon(
  c: Centreline,
  from: number,
  to: number,
  lift: number,
  colorAt?: (i: number) => THREE.Color | null,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const N = c.p.length;
  let v = 0;
  for (let i = 0; i <= N; i++) {
    const k = i % N;
    const color = colorAt ? colorAt(k) : null;
    const p = c.p[k];
    const n = c.n[k];
    pos.push(p.x + n.x * from, p.y + lift, p.z + n.z * from, p.x + n.x * to, p.y + lift, p.z + n.z * to);
    const cc = color ?? new THREE.Color(1, 1, 1);
    col.push(cc.r, cc.g, cc.b, cc.r, cc.g, cc.b);
    const along = (i * STEP_M) / 8; // texture repeats every 8 m
    uv.push(0, along, 1, along);
    if (i > 0 && (!colorAt || (color && colorAt((i - 1) % N)))) {
      idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
    }
    v += 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Procedural noise texture (asphalt grain, grass), tiled. */
function noiseTexture(base: string, spread: number, stripes?: [string, string]): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext("2d")!;
  if (stripes) {
    // mowing stripes along the track
    g.fillStyle = stripes[0];
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = stripes[1];
    g.fillRect(0, 128, 256, 128);
  } else {
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
  }
  const img = g.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * spread;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function crowdTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 64;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#2a2e38";
  g.fillRect(0, 0, 512, 64);
  const cols = ["#ff8000", "#d40000", "#1b2a5b", "#f2f2f2", "#00594f", "#ffcc00", "#27f4d2", "#ff87bc"];
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = cols[Math.floor(Math.random() * cols.length)];
    g.fillRect(Math.random() * 512, Math.random() * 64, 2, 3);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function boardTexture(text: string): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 128;
  cv.height = 64;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#e7e9ee";
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = "#e10600";
  g.fillRect(0, 0, 10, 64);
  g.fillStyle = "#0b0d12";
  g.font = "bold 40px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 70, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Index of the centreline point closest to a distance along the lap. */
export function indexAt(c: Centreline, dist: number): number {
  const lap = c.d[c.d.length - 1] + STEP_M;
  const s = ((dist % lap) + lap) % lap;
  return Math.min(c.d.length - 1, Math.round(s / STEP_M));
}

export function buildTrack(data: Comparison, c: Centreline): THREE.Group {
  const g = new THREE.Group();
  const lit = (color: number, rough = 0.9) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05, side: THREE.DoubleSide });
  const vcol = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });

  // Ground, mown grass verges, run-off and textured asphalt with a rubbered-in racing line
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), lit(0x2f4a2a));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.3;
  ground.receiveShadow = true;
  g.add(ground);
  const grass = new THREE.MeshStandardMaterial({ map: noiseTexture("#3e6b35", 18, ["#3f6e36", "#477a3d"]), roughness: 1, side: THREE.DoubleSide });
  const asphalt = new THREE.MeshStandardMaterial({ map: noiseTexture("#3b3e44", 26), roughness: 0.92, side: THREE.DoubleSide });
  const runoff = new THREE.MeshStandardMaterial({ map: noiseTexture("#55585e", 30), roughness: 0.95, side: THREE.DoubleSide });
  const surfaces: [THREE.BufferGeometry, THREE.Material][] = [
    [ribbon(c, TRACK_WIDTH / 2 + 22, -TRACK_WIDTH / 2 - 22, -0.06), grass],
    [ribbon(c, TRACK_WIDTH / 2 + 5, TRACK_WIDTH / 2, -0.02), runoff],
    [ribbon(c, -TRACK_WIDTH / 2, -TRACK_WIDTH / 2 - 5, -0.02), runoff],
    [ribbon(c, TRACK_WIDTH / 2, -TRACK_WIDTH / 2, 0), asphalt],
  ];
  for (const [geo, mat] of surfaces) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  const rubber = new THREE.Mesh(
    ribbon(c, 1.4, -1.4, 0.01),
    new THREE.MeshStandardMaterial({ color: 0x15161a, transparent: true, opacity: 0.35, roughness: 0.7, depthWrite: false, side: THREE.DoubleSide }),
  );
  rubber.receiveShadow = true;
  g.add(rubber);

  // White edge lines
  const white = new THREE.MeshStandardMaterial({ color: 0xe7e9ee, roughness: 0.6, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(ribbon(c, TRACK_WIDTH / 2 - 0.25, TRACK_WIDTH / 2 - 0.55, 0.02), white));
  g.add(new THREE.Mesh(ribbon(c, -TRACK_WIDTH / 2 + 0.55, -TRACK_WIDTH / 2 + 0.25, 0.02), white));

  // Red and white kerbs for 60 m around each corner apex, on both edges
  const nearCorner = new Set<number>();
  for (const corner of data.corners) {
    const i0 = indexAt(c, corner.d - 30);
    for (let k = 0; k < 60 / STEP_M; k++) nearCorner.add((i0 + k) % c.p.length);
  }
  const red = new THREE.Color(0xd8262c), wht = new THREE.Color(0xf0f0f0);
  const kerbColor = (i: number) => (nearCorner.has(i) ? (Math.floor(i / 1) % 2 ? red : wht) : null);
  g.add(new THREE.Mesh(ribbon(c, TRACK_WIDTH / 2 + 1.2, TRACK_WIDTH / 2, 0.04, kerbColor), vcol()));
  g.add(new THREE.Mesh(ribbon(c, -TRACK_WIDTH / 2, -TRACK_WIDTH / 2 - 1.2, 0.04, kerbColor), vcol()));

  // Start / finish: white line across the track and a gantry with lights
  const sf = c.p[0], sn = c.n[0];
  const across = Math.atan2(-sn.z, sn.x); // rotation.y that lays a box's X axis across the track
  const strip = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH, 0.04, 1.2), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  strip.position.copy(sf).setY(sf.y + 0.03);
  strip.rotation.y = across;
  g.add(strip);
  const gantry = new THREE.Group();
  const postGeo = new THREE.BoxGeometry(0.5, 7, 0.5);
  for (const side of [1, -1]) {
    const post = new THREE.Mesh(postGeo, lit(0x30343d));
    post.position.set(sn.x * side * (TRACK_WIDTH / 2 + 2), 3.5, sn.z * side * (TRACK_WIDTH / 2 + 2));
    gantry.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH + 4, 0.9, 0.5), lit(0x30343d));
  beam.position.y = 7;
  beam.rotation.y = across;
  gantry.add(beam);
  for (let k = -2; k <= 2; k++) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshBasicMaterial({ color: 0x3dff6e }));
    lamp.position.set(sn.x * k * 1.2, 7, sn.z * k * 1.2);
    gantry.add(lamp);
  }
  gantry.position.copy(sf);
  g.add(gantry);

  // Barriers both sides and light poles: instanced for speed
  const every = 4; // centreline points between barrier blocks (12 m)
  const count = Math.ceil(c.p.length / every) * 2;
  const barrier = new THREE.InstancedMesh(new THREE.BoxGeometry(11.5, 1.1, 0.6), lit(0x2b4f8a, 0.6), count);
  const poleCount = Math.ceil(c.p.length / 40);
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.2, 9, 6), lit(0x555b66), poleCount);
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.3, 0.6), new THREE.MeshBasicMaterial({ color: 0xfff2c4 }), poleCount);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  let bi = 0, pi = 0;
  for (let i = 0; i < c.p.length; i += every) {
    const p = c.p[i], n = c.n[i];
    q.setFromAxisAngle(up, Math.atan2(-n.x, -n.z)); // box X axis along the direction of travel
    for (const side of [1, -1]) {
      const off = side * (TRACK_WIDTH / 2 + 16);
      m.compose(new THREE.Vector3(p.x + n.x * off, p.y + 0.55, p.z + n.z * off), q, one);
      barrier.setMatrixAt(bi++, m);
    }
    if (i % 40 === 0 && pi < poleCount) {
      const off = -(TRACK_WIDTH / 2 + 20);
      const base = new THREE.Vector3(p.x + n.x * off, p.y + 4.5, p.z + n.z * off);
      m.compose(base, q, one);
      poles.setMatrixAt(pi, m);
      m.compose(base.clone().setY(p.y + 9), q, one);
      lamps.setMatrixAt(pi, m);
      pi++;
    }
  }
  barrier.count = bi;
  poles.count = pi;
  lamps.count = pi;
  g.add(barrier, poles, lamps);

  // Trees, kept clear of every part of the track
  const rng = (() => {
    let x = 1234567;
    return () => ((x = (x * 16807) % 2147483647) / 2147483647);
  })();
  const spots: THREE.Vector3[] = [];
  const clearOf = (v: THREE.Vector3, r: number) => {
    for (let k = 0; k < c.p.length; k += 3) {
      const p = c.p[k];
      if ((p.x - v.x) ** 2 + (p.z - v.z) ** 2 < r * r) return false;
    }
    return true;
  };
  for (let i = 0; i < c.p.length; i += 7) {
    const p = c.p[i], n = c.n[i];
    for (const side of [1, -1]) {
      const off = side * (TRACK_WIDTH / 2 + 30 + rng() * 60);
      const v = new THREE.Vector3(p.x + n.x * off + (rng() - 0.5) * 10, p.y, p.z + n.z * off + (rng() - 0.5) * 10);
      if (clearOf(v, TRACK_WIDTH / 2 + 26)) spots.push(v);
    }
  }
  const foliage = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x2d5a2a, roughness: 1, flatShading: true }), spots.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 6), lit(0x4a3626), spots.length);
  spots.forEach((v, i) => {
    const h = 6 + rng() * 8, r = 2.5 + rng() * 2.5;
    m.compose(v.clone().setY(v.y + h * 0.35), q.identity(), new THREE.Vector3(1, h * 0.7, 1));
    trunks.setMatrixAt(i, m);
    m.compose(v.clone().setY(v.y + h * 0.75), q.setFromAxisAngle(up, rng() * 6), new THREE.Vector3(r, r * 1.2, r));
    foliage.setMatrixAt(i, m);
  });
  foliage.castShadow = trunks.castShadow = true;
  g.add(foliage, trunks);

  // Grandstand along the start/finish straight, with a crowd
  const crowd = crowdTexture();
  for (let k = 6; k < 70; k += 9) {
    const i = (c.p.length - k) % c.p.length;
    const p = c.p[i], n = c.n[i];
    const stand = new THREE.Group();
    for (let tier = 0; tier < 4; tier++) {
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(26, 1.2, 2.4),
        new THREE.MeshStandardMaterial({ map: crowd, roughness: 0.9 }),
      );
      step.position.set(0, 1 + tier * 1.3, tier * 2.4);
      stand.add(step);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(27, 0.3, 11), lit(0xd8dbe0, 0.5));
    roof.position.set(0, 7.5, 3.8);
    stand.add(roof);
    const off = TRACK_WIDTH / 2 + 22;
    stand.position.set(p.x + n.x * off, p.y, p.z + n.z * off);
    stand.lookAt(p.x, p.y, p.z);
    stand.rotateY(Math.PI);
    g.add(stand);
  }

  // Corner number boards on the outside of each corner
  for (const corner of data.corners) {
    const i = indexAt(c, corner.d - 50);
    const p = c.p[i], n = c.n[i];
    const board = new THREE.Sprite(new THREE.SpriteMaterial({ map: boardTexture(`T${corner.number}`) }));
    board.scale.set(4, 2, 1);
    const off = TRACK_WIDTH / 2 + 9;
    board.position.set(p.x + n.x * off, p.y + 2.6, p.z + n.z * off);
    g.add(board);
  }
  return g;
}

export function disposeTree(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    }
  });
}
