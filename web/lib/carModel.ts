/**
 * Detailed open-wheel race car, built procedurally (no external model files).
 * Faces +Z, about 5.6 m long and 2 m wide. Original design, painted with an original livery.
 *
 * Animated parts are exposed: body (pitch/roll), wheel spin, front steering, DRS flap,
 * brake-disc glow, steering wheel and its display, plus visibility handles for cameras.
 */
import * as THREE from "three";
import { carbonTexture, helmetTexture, paintAt, textDecal, visorStripTexture, type Livery } from "./livery";

// ---------------------------------------------------------------- geometry helpers

/** Cross-section of a lofted part at one point along the car. */
type Station = { z: number; w: number; h: number; y: number };

/**
 * Sweep superellipse cross-sections along Z into one smooth closed mesh.
 * colour(z, side, up) paints each vertex, which is how the livery is applied.
 */
function loft(stations: Station[], colour: (z: number, side: number, up: number) => THREE.Color, exp = 2.6, seg = 40): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const maxW = Math.max(...stations.map((s) => s.w));
  const fine: Station[] = [];
  const steps = 6;
  for (let i = 0; i < stations.length - 1; i++) {
    const p0 = stations[Math.max(0, i - 1)], p1 = stations[i], p2 = stations[i + 1], p3 = stations[Math.min(stations.length - 1, i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const cr = (k: keyof Station) =>
        0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t);
      fine.push({ z: cr("z"), w: Math.max(0.01, cr("w")), h: Math.max(0.01, cr("h")), y: cr("y") });
    }
  }
  fine.push(stations[stations.length - 1]);
  for (const st of fine) {
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      const x = st.w * Math.sign(c) * Math.abs(c) ** (2 / exp);
      const yy = st.h * Math.sign(s) * Math.abs(s) ** (2 / exp);
      pos.push(x, st.y + yy, st.z);
      const cc = colour(st.z, Math.abs(x) / maxW, yy / st.h);
      col.push(cc.r, cc.g, cc.b);
    }
  }
  for (let i = 0; i < fine.length - 1; i++) {
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k, b = i * seg + ((k + 1) % seg), c = a + seg, d = b + seg;
      idx.push(a, c, b, b, c, d);
    }
  }
  for (const [ring, flip] of [[0, true], [fine.length - 1, false]] as const) {
    const centre = pos.length / 3;
    const st = fine[ring];
    pos.push(0, st.y, st.z);
    const cc = colour(st.z, 0, 0);
    col.push(cc.r, cc.g, cc.b);
    for (let k = 0; k < seg; k++) {
      const a = ring * seg + k, b = ring * seg + ((k + 1) % seg);
      if (flip) idx.push(centre, b, a);
      else idx.push(centre, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Wing element: an airfoil profile extruded across the car (span along X, chord running back along -Z). */
function airfoil(chord: number, thickness: number, span: number): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(0, 0);
  sh.bezierCurveTo(chord * 0.25, thickness * 1.6, chord * 0.7, thickness * 0.9, chord, 0);
  sh.bezierCurveTo(chord * 0.7, -thickness * 0.2, chord * 0.25, -thickness * 0.5, 0, 0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, curveSegments: 10 });
  g.translate(0, 0, -span / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

/** Thin flat panel in the side (Y-Z) plane, outline given as [z, y] points; placed at x by the caller. */
function sidePanel(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const sh = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: thickness, bevelEnabled: false });
  g.translate(0, 0, -thickness / 2);
  g.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world x
  return g;
}

function tube(points: [number, number, number][], r: number, mat: THREE.Material, segs = 32): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, segs, r, 10, false), mat);
}

/** Straight rod between two points (suspension members, stalks). */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- rig

export type CarRig = {
  root: THREE.Group; // positioned/rotated along the track
  body: THREE.Group; // pitches and rolls on its suspension
  spin: THREE.Object3D[]; // wheel spin (rotation.x)
  steer: THREE.Object3D[]; // front wheel steering (rotation.y)
  drsFlap: THREE.Object3D;
  brakeGlow: THREE.MeshStandardMaterial;
  helmet: THREE.Object3D;
  tcam: THREE.Object3D; // camera pod, hidden when the T-cam view rides on it
  wheel: THREE.Object3D; // steering wheel (rotation.z)
  /** Fade the whole car (used when it gets close to the camera of the other car). */
  setOpacity: (o: number) => void;
  display: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture };
};

export function buildCarRig(l: Livery, code: string, number: number, compound: string, ghost: boolean): CarRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // ---- materials
  const carbonMap = carbonTexture();
  const paint = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  const solid = (color: string, rough = 0.3) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  const primary = solid(l.primary);
  const secondary = solid(l.secondary);
  const accent = solid(l.accent, 0.4);
  const carbon = new THREE.MeshPhysicalMaterial({ map: carbonMap, roughness: 0.38, metalness: 0.2, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  const matte = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.85 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x151517, roughness: 0.95 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x24272e, roughness: 0.3, metalness: 0.85 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: compound, roughness: 0.55 });
  const brakeGlow = new THREE.MeshStandardMaterial({ color: 0x3a2a22, emissive: 0xff5a1a, emissiveIntensity: 0, roughness: 0.6 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a0c10, roughness: 0.04, metalness: 0.95, clearcoat: 1 });
  const mirrorGlass = new THREE.MeshPhysicalMaterial({ color: 0x9fb4c8, roughness: 0.02, metalness: 1 });
  const rainLight = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a1a, emissiveIntensity: 1.6 });
  const helmetMat = new THREE.MeshPhysicalMaterial({ map: helmetTexture(code, number, l), roughness: 0.18, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
  const visorStrip = new THREE.MeshStandardMaterial({ map: visorStripTexture(code, l), roughness: 0.4 });
  const suit = new THREE.MeshStandardMaterial({ color: l.primary, roughness: 0.8 });
  const all: THREE.Material[] = [paint, primary, secondary, accent, carbon, matte, tyreMat, rimMat, stripeMat, brakeGlow, glass, mirrorGlass, rainLight, helmetMat, visorStrip, suit];
  const decals: THREE.MeshBasicMaterial[] = []; // alpha-textured, always transparent

  const baseOpacity = ghost ? 0.45 : 1;
  let current = -1;
  const setOpacity = (o: number) => {
    const v = Math.round(Math.min(baseOpacity, o) * 50) / 50; // stepped, so materials aren't recompiled every frame
    if (v === current) return;
    current = v;
    for (const m of all) {
      const see = v < 1;
      if (m.transparent !== see) {
        m.transparent = see;
        m.needsUpdate = true;
      }
      m.opacity = v;
      m.depthWrite = !see;
    }
    for (const m of decals) m.opacity = v;
  };

  const add = (m: THREE.Object3D, parent: THREE.Object3D = body) => {
    m.traverse((o) => {
      o.castShadow = !ghost;
      o.receiveShadow = !ghost;
    });
    parent.add(m);
    return m;
  };
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = body) => {
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    return add(m, parent) as THREE.Mesh;
  };
  const decal = (tex: THREE.Texture, w: number, h: number) => {
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    decals.push(mat);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  };
  const colour = (z: number, side: number, up: number) => paintAt(l, z, side, up);

  // ---- monocoque, nose and engine cover: one smooth painted shape
  mesh(loft([
    { z: 2.74, w: 0.045, h: 0.04, y: 0.27 },
    { z: 2.4, w: 0.11, h: 0.085, y: 0.3 },
    { z: 1.8, w: 0.18, h: 0.13, y: 0.37 },
    { z: 1.15, w: 0.245, h: 0.185, y: 0.44 },
    { z: 0.6, w: 0.31, h: 0.225, y: 0.49 },
    { z: 0.05, w: 0.345, h: 0.235, y: 0.5 },
    { z: -0.35, w: 0.35, h: 0.29, y: 0.55 },
    { z: -0.72, w: 0.27, h: 0.4, y: 0.66 },
    { z: -1.3, w: 0.21, h: 0.3, y: 0.58 },
    { z: -1.9, w: 0.14, h: 0.2, y: 0.47 },
    { z: -2.38, w: 0.09, h: 0.12, y: 0.4 },
  ], colour), paint);

  // cockpit opening: dark tub with padded rim and headrest
  const opening = new THREE.Shape();
  opening.absellipse(0, 0, 0.24, 0.42, 0, Math.PI * 2, false, 0);
  const tub = mesh(new THREE.ShapeGeometry(opening, 32), matte, 0, 0.737, 0.12);
  tub.rotation.x = -Math.PI / 2;
  const rimPad = mesh(new THREE.TorusGeometry(1, 0.035, 8, 40), primary, 0, 0.74, 0.12);
  rimPad.scale.set(0.25, 0.43, 1);
  rimPad.rotation.x = -Math.PI / 2;
  for (const x of [0.2, -0.2]) {
    const pad = mesh(new THREE.CapsuleGeometry(0.06, 0.28, 6, 12), secondary, x, 0.78, -0.12);
    pad.rotation.x = Math.PI / 2;
  }
  mesh(new THREE.CapsuleGeometry(0.07, 0.24, 6, 12), secondary, 0, 0.8, -0.3).rotation.z = Math.PI / 2;

  // driver: shoulders in the team's race suit, visible inside the cockpit
  mesh(new THREE.CapsuleGeometry(0.11, 0.24, 6, 12), suit, 0, 0.66, -0.06).rotation.z = Math.PI / 2;

  // ---- sidepods with inlets, undercut and cooling louvres
  mesh(loft([
    { z: 0.62, w: 0.4, h: 0.1, y: 0.36 },
    { z: 0.32, w: 0.79, h: 0.19, y: 0.38 },
    { z: -0.35, w: 0.8, h: 0.21, y: 0.4 },
    { z: -1.05, w: 0.56, h: 0.165, y: 0.37 },
    { z: -1.75, w: 0.22, h: 0.1, y: 0.33 },
  ], colour, 3.2), paint);
  for (const sx of [1, -1]) {
    const inlet = new THREE.Shape();
    inlet.absarc(0, 0, 1, 0, Math.PI * 2, false);
    const mouth = mesh(new THREE.ShapeGeometry(inlet, 24), matte, sx * 0.55, 0.42, 0.405);
    mouth.scale.set(0.17, 0.09, 1);
    for (let k = 0; k < 5; k++) {
      const louvre = mesh(new THREE.BoxGeometry(0.32, 0.012, 0.035), matte, sx * 0.5, 0.6 - k * 0.012, -0.55 - k * 0.09);
      louvre.rotation.z = sx * 0.12;
    }
  }

  // ---- shark fin with the race number, engine air intake, roll-hoop camera pod
  mesh(sidePanel([[-0.85, 1.02], [-2.3, 0.92], [-2.3, 0.62], [-1.0, 0.62]], 0.012), primary);
  for (const sx of [1, -1]) {
    const n = decal(textDecal(String(number), "#ffffff", l.secondary), 0.34, 0.17);
    n.position.set(sx * 0.008, 0.8, -1.55);
    n.rotation.y = sx * Math.PI / 2;
    add(n);
  }
  const intakeShape = new THREE.Shape();
  intakeShape.moveTo(-0.11, -0.07);
  intakeShape.quadraticCurveTo(0, 0.2, 0.11, -0.07);
  intakeShape.quadraticCurveTo(0, -0.1, -0.11, -0.07);
  mesh(new THREE.ShapeGeometry(intakeShape, 16), matte, 0, 0.98, -0.395);
  const tcam = mesh(new THREE.BoxGeometry(0.15, 0.06, 0.12), accent, 0, 1.105, -0.6);

  // ---- floor: carbon plank, edge fences, diffuser with strakes
  const floor = new THREE.Shape();
  floor.moveTo(-0.45, 1.9);
  floor.lineTo(0.45, 1.9);
  floor.lineTo(0.82, 1.15);
  floor.lineTo(0.84, -1.85);
  floor.lineTo(0.6, -2.3);
  floor.lineTo(-0.6, -2.3);
  floor.lineTo(-0.84, -1.85);
  floor.lineTo(-0.82, 1.15);
  floor.closePath();
  const floorGeo = new THREE.ExtrudeGeometry(floor, { depth: 0.035, bevelEnabled: false });
  floorGeo.rotateX(Math.PI / 2);
  mesh(floorGeo, carbon, 0, 0.13, 0);
  for (const sx of [1, -1]) {
    for (let k = 0; k < 4; k++) {
      const fence = mesh(sidePanel([[1.55, 0.13], [0.95, 0.13], [1.0, 0.26 - k * 0.02], [1.5, 0.22 - k * 0.02]], 0.008), carbon, sx * (0.38 + k * 0.1), 0, 0);
      fence.rotation.y = sx * 0.06;
    }
    mesh(sidePanel([[0.9, 0.13], [-1.8, 0.13], [-1.8, 0.2], [0.9, 0.17]], 0.01), carbon, sx * 0.83, 0, 0); // floor edge wing
  }
  const diffuser = mesh(new THREE.BoxGeometry(1.15, 0.02, 0.62), carbon, 0, 0.27, -2.48);
  diffuser.rotation.x = -0.38;
  for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) mesh(sidePanel([[-2.18, 0.13], [-2.78, 0.38], [-2.78, 0.16]], 0.01), carbon, x, 0, 0);

  // ---- front wing: four elements sweeping up towards shaped endplates
  const frontWing = new THREE.Group();
  add(frontWing);
  [[0.0, 0.085, 0.02, 0.27], [0.12, 0.13, 0.14, 0.22], [0.22, 0.175, 0.28, 0.2], [0.31, 0.215, 0.42, 0.17]].forEach(([dz, y, aoa, chord], i) => {
    const mat = i === 0 ? secondary : i === 3 ? accent : carbon;
    const centre = new THREE.Mesh(airfoil(chord, 0.026, 0.58), mat);
    centre.position.set(0, y, 2.9 - dz);
    centre.rotation.x = -aoa;
    add(centre, frontWing);
    for (const sx of [1, -1]) {
      const tip = new THREE.Mesh(airfoil(chord, 0.026, 0.66), mat);
      const tilt = 0.1 + i * 0.035; // elements rise towards the endplates
      tip.position.set(sx * (0.29 + 0.33 * Math.cos(tilt)), y + 0.33 * Math.sin(tilt), 2.9 - dz - 0.03);
      tip.rotation.set(-aoa, 0, sx * tilt);
      add(tip, frontWing);
    }
  });
  for (const sx of [1, -1]) {
    mesh(sidePanel([[3.0, 0.06], [2.45, 0.06], [2.42, 0.18], [2.55, 0.33], [2.95, 0.3]], 0.025), secondary, sx * 0.97, 0, 0);
    mesh(new THREE.BoxGeometry(0.14, 0.012, 0.5), carbon, sx * 0.91, 0.065, 2.73); // footplate
  }
  for (const x of [0.11, -0.11]) add(rod(V(x, 0.31, 2.5), V(x, 0.11, 2.72), 0.018, carbon)); // nose pillars

  // ---- rear wing: spoon main plane, DRS flap, curved endplates, swan-neck mount, two-element beam wing
  const main = new THREE.Group();
  add(main);
  const mainCentre = new THREE.Mesh(airfoil(0.34, 0.045, 0.5), secondary);
  mainCentre.position.set(0, 0.87, -2.26);
  mainCentre.rotation.x = -0.14;
  add(mainCentre, main);
  for (const sx of [1, -1]) {
    const side = new THREE.Mesh(airfoil(0.34, 0.045, 0.27), secondary);
    side.position.set(sx * 0.37, 0.9, -2.26);
    side.rotation.set(-0.14, 0, sx * 0.18); // "spoon" shape: tips rise
    add(side, main);
  }
  const drsFlap = new THREE.Group();
  drsFlap.position.set(0, 1.0, -2.6);
  const flap = new THREE.Mesh(airfoil(0.24, 0.03, 1.0), primary);
  flap.position.set(0, 0, 0.24);
  flap.rotation.x = -0.38;
  drsFlap.add(flap);
  add(drsFlap);
  for (const sx of [1, -1]) {
    mesh(sidePanel([[-2.1, 0.62], [-2.8, 0.62], [-2.86, 1.06], [-2.55, 1.16], [-2.12, 1.0]], 0.022), primary, sx * 0.53, 0, 0);
  }
  add(tube([[0, 0.5, -2.05], [0, 1.08, -2.25], [0, 1.02, -2.4]], 0.022, carbon)); // swan neck over the main plane
  for (const [y, z] of [[0.43, -2.32], [0.5, -2.46]]) {
    const beam = new THREE.Mesh(airfoil(0.17, 0.022, 0.92), carbon);
    beam.position.set(0, y, z);
    beam.rotation.x = -0.2;
    add(beam);
  }

  // ---- rear crash structure and rain light
  mesh(new THREE.BoxGeometry(0.16, 0.12, 0.45), carbon, 0, 0.38, -2.55);
  mesh(new THREE.BoxGeometry(0.1, 0.06, 0.02), rainLight, 0, 0.39, -2.78);

  // ---- halo, mirrors, driver code on the cockpit sides
  add(tube([[-0.31, 0.7, -0.28], [-0.33, 0.87, 0.12], [0, 0.94, 0.42], [0.33, 0.87, 0.12], [0.31, 0.7, -0.28]], 0.034, carbon));
  add(tube([[0, 0.94, 0.42], [0, 0.84, 0.62], [0, 0.73, 0.82]], 0.032, carbon));
  for (const sx of [1, -1]) {
    add(rod(V(sx * 0.26, 0.66, 0.4), V(sx * 0.46, 0.74, 0.34), 0.012, carbon));
    const housing = mesh(new THREE.CapsuleGeometry(0.035, 0.1, 4, 10), primary, sx * 0.47, 0.755, 0.33);
    housing.rotation.z = Math.PI / 2;
    const m = mesh(new THREE.PlaneGeometry(0.12, 0.05), mirrorGlass, sx * 0.47, 0.755, 0.295);
    m.rotation.y = Math.PI; // faces back
    const name = decal(textDecal(code, "#ffffff", l.secondary), 0.26, 0.11);
    name.position.set(sx * 0.33, 0.55, 0.25);
    name.rotation.y = sx * (Math.PI / 2 - 0.12);
    add(name);
  }
  const noseNum = decal(textDecal(String(number), l.accent === l.primary ? "#ffffff" : l.accent, l.secondary), 0.3, 0.15);
  noseNum.rotation.x = -Math.PI / 2 + 0.12;
  noseNum.position.set(0, 0.537, 1.45);
  add(noseNum);

  // ---- helmet: shaped shell, visor with name strip and tear-offs, intake, spoiler, chin vents, HANS
  const helmet = new THREE.Group();
  helmet.position.set(0, 0.81, -0.05);
  const shellGeo = new THREE.SphereGeometry(0.15, 48, 32);
  const p = shellGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y < 0) y *= 1.18; // deeper lower shell
    if (z > 0 && y < -0.03) z *= 1.2; // chin bar juts forward
    if (z < 0) z *= 1.06; // longer at the back
    x *= 0.95;
    p.setXYZ(i, x, y, z);
  }
  shellGeo.computeVertexNormals();
  const shell = new THREE.Mesh(shellGeo, helmetMat);
  shell.scale.set(1, 1.02, 1.08);
  helmet.add(shell);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.153, 40, 10, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.4, Math.PI * 0.13), glass);
  visor.scale.copy(shell.scale);
  helmet.add(visor);
  const strip = new THREE.Mesh(new THREE.SphereGeometry(0.1535, 40, 4, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.355, Math.PI * 0.045), visorStrip);
  strip.scale.copy(shell.scale);
  helmet.add(strip);
  for (const sx of [1, -1]) {
    const tab = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.02), accent);
    tab.position.set(sx * 0.13, 0.0, 0.08);
    helmet.add(tab);
  }
  const intake = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.05, 4, 8), matte);
  intake.rotation.z = Math.PI / 2;
  intake.position.set(0, 0.155, 0.06);
  helmet.add(intake);
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.05), accent);
  spoiler.position.set(0, 0.12, -0.13);
  spoiler.rotation.x = 0.5;
  helmet.add(spoiler);
  for (const x of [-0.03, 0, 0.03]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.01), matte);
    vent.position.set(x, -0.15, 0.15);
    helmet.add(vent);
  }
  const hans = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.03, 8, 24, Math.PI * 1.1), matte);
  hans.rotation.set(Math.PI / 2, 0, Math.PI * 0.95);
  hans.position.set(0, -0.15, -0.04);
  helmet.add(hans);
  add(helmet);

  // ---- steering wheel with a live display (seen from the cockpit camera)
  const wheel = new THREE.Group();
  wheel.position.set(0, 0.8, 0.3);
  wheel.rotation.x = -0.25;
  wheel.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.04), carbon));
  for (const x of [-0.16, 0.16]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 10), tyreMat);
    grip.position.x = x;
    wheel.add(grip);
  }
  for (const [x, y, c] of [[-0.1, 0.05, "#ff4b4b"], [0.1, 0.05, "#3ddc84"], [-0.1, -0.05, "#ffd400"], [0.1, -0.05, "#5ea0ff"]] as const) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.015, 10), new THREE.MeshStandardMaterial({ color: c }));
    knob.rotation.x = Math.PI / 2;
    knob.position.set(x, y, -0.025);
    wheel.add(knob);
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.075), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  screen.position.set(0, 0.005, -0.021);
  screen.rotation.y = Math.PI;
  wheel.add(screen);
  add(wheel);

  // ---- wheels: tyre, rim, wheel cover, compound stripe, brake duct and glowing disc, wake deflector; fronts steer
  const tyreProfile = (r: number, w: number) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = -Math.PI / 2 + (i / 16) * Math.PI;
      pts.push(new THREE.Vector2(r - 0.06 + Math.cos(a) * 0.06, (Math.sin(a) * w) / 2));
    }
    pts.unshift(new THREE.Vector2(r * 0.64, -w / 2));
    pts.push(new THREE.Vector2(r * 0.64, w / 2));
    const g = new THREE.LatheGeometry(pts, 40);
    g.rotateZ(Math.PI / 2);
    return g;
  };
  const coverMarks = new THREE.MeshStandardMaterial({ color: l.accent, roughness: 0.4 });
  all.push(coverMarks);
  const spin: THREE.Object3D[] = [], steer: THREE.Object3D[] = [];
  for (const [x, z, w] of [[0.86, 1.78, 0.36], [-0.86, 1.78, 0.36], [0.88, -1.8, 0.42], [-0.88, -1.8, 0.42]] as const) {
    const front = z > 0, sx = Math.sign(x);
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.36, z);
    const rotor = new THREE.Group();
    rotor.add(new THREE.Mesh(tyreProfile(0.36, w), tyreMat));
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, w * 0.92, 24), rimMat);
    rim.rotation.z = Math.PI / 2;
    rotor.add(rim);
    const cover = new THREE.Mesh(new THREE.CircleGeometry(0.225, 32), carbon);
    cover.rotation.y = sx * Math.PI / 2;
    cover.position.x = sx * (w * 0.47);
    rotor.add(cover);
    for (let k = 0; k < 3; k++) {
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.09, 0.025), coverMarks); // makes the spin visible
      mark.position.set(sx * (w * 0.475), Math.cos((k * Math.PI * 2) / 3) * 0.14, Math.sin((k * Math.PI * 2) / 3) * 0.14);
      mark.rotation.x = (k * Math.PI * 2) / 3;
      rotor.add(mark);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.013, 6, 48), stripeMat);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = sx * (w / 2 + 0.002);
    rotor.add(ring);
    pivot.add(rotor);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 24), brakeGlow);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = -sx * w * 0.3;
    pivot.add(disc);
    const duct = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.22), carbon);
    duct.position.set(-sx * (w * 0.55), 0.05, 0);
    pivot.add(duct);
    if (front) {
      const deflector = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.012, 4, 20, Math.PI * 0.5), carbon);
      deflector.rotation.set(0, Math.PI / 2, Math.PI * 0.25);
      pivot.add(deflector);
    }
    add(pivot, root); // wheels stay on the ground; the body moves on its suspension
    spin.push(rotor);
    if (front) steer.push(pivot);
    // wishbones and pushrod from the chassis to the hub
    const hub = V(x * 0.8, 0.36, z);
    for (const [dy, dz] of [[0.08, 0.2], [0.08, -0.2], [-0.06, 0.2], [-0.06, -0.2]]) {
      add(rod(V(sx * 0.24, 0.36 + dy, z + dz * (front ? 1.6 : 1.2)), hub.clone().setY(0.36 + dy), 0.013, carbon), root);
    }
    add(rod(V(sx * 0.2, 0.55, z - 0.05), hub.clone().setY(0.3), 0.015, carbon), root); // pushrod
  }

  if (ghost) {
    const blob = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.scale.set(1.1, 2.9, 1);
    blob.position.y = 0.02;
    root.add(blob);
  }

  setOpacity(baseOpacity);
  return { root, body, spin, steer, drsFlap, brakeGlow, helmet, tcam, wheel, setOpacity, display: { canvas, texture } };
}

/** Redraw the steering-wheel display. */
export function drawDisplay(d: CarRig["display"], gear: number, speed: number, rpm: number, gap: string, drs: boolean): void {
  const g = d.canvas.getContext("2d")!;
  g.fillStyle = "#05070a";
  g.fillRect(0, 0, 256, 128);
  const lights = Math.round(Math.max(0, Math.min(1, (rpm - 9500) / 3000)) * 15);
  for (let i = 0; i < 15; i++) {
    g.fillStyle = i < lights ? (i < 5 ? "#3ddc84" : i < 10 ? "#ff4b4b" : "#5ea0ff") : "#1a1d24";
    g.fillRect(8 + i * 16, 6, 12, 8);
  }
  g.fillStyle = "#ffd400";
  g.font = "bold 64px ui-monospace, monospace";
  g.textAlign = "center";
  g.fillText(gear ? String(gear) : "N", 128, 84);
  g.fillStyle = "#e7e9ee";
  g.font = "bold 22px ui-monospace, monospace";
  g.textAlign = "left";
  g.fillText(String(speed), 12, 64);
  g.font = "12px ui-monospace, monospace";
  g.fillText("KM/H", 12, 80);
  g.textAlign = "right";
  g.font = "bold 18px ui-monospace, monospace";
  g.fillText(gap, 246, 64);
  if (drs) {
    g.fillStyle = "#3ddc84";
    g.fillRect(196, 92, 52, 22);
    g.fillStyle = "#05070a";
    g.font = "bold 14px ui-monospace, monospace";
    g.textAlign = "center";
    g.fillText("DRS", 222, 108);
  }
  d.texture.needsUpdate = true;
}
