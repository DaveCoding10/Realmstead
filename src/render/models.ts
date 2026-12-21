/*
 * Alle 3D-Modelle des Spiels, vorerst aus einfachen Grundformen.
 * Wenn später echte Modelle (zum Beispiel .glb-Dateien) kommen, wird nur
 * diese Datei ausgetauscht: Jede Funktion liefert eine THREE.Group, deren
 * Ursprung unten in der Mitte des Gebäudes liegt.
 */
import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  Matrix4,
  Quaternion,
  Vector3,
  Color,
  LineSegments,
  Material,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Shape,
  MeshBasicMaterial,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import { BUILDINGS, DRILL_LAYOUT } from '../game/config';
import type { JobKind } from '../game/config';
import type { BuildingType } from '../game/types';
import type { TreeDef } from '../game/world';

export const COLORS = {
  background: '#5F8A45',
  grass: '#86AE5A',
  outerGrass: '#6E9A4E',
  water: '#5E9BC0',
  rock: '#8E8A80',
  path: '#C2A06A',
  fencePost: '#6E4B2C',
  fenceRail: '#A47A4C',
  cropGreen: '#7FB347',
  cropGold: '#E2B84A',
  ghostOk: '#7CD15A',
  ghostBad: '#E0533D',
  hover: '#FFF3D6',
  selected: '#F2C14E',
  chip: '#C8A06A',
};

/* ---------- Zwischenspeicher, damit gleiche Formen nur einmal erzeugt werden ---------- */
const geometries = new Map<string, BufferGeometry>();
const materials = new Map<string, MeshLambertMaterial>();

function geo<T extends BufferGeometry>(key: string, make: () => T): T {
  let g = geometries.get(key) as T | undefined;
  if (!g) {
    g = make();
    geometries.set(key, g);
  }
  return g;
}
export const box = (w: number, h: number, d: number) => geo(`b${w},${h},${d}`, () => new BoxGeometry(w, h, d));
export const cyl = (top: number, bottom: number, h: number, seg: number) => geo(`c${top},${bottom},${h},${seg}`, () => new CylinderGeometry(top, bottom, h, seg));
export const cone = (r: number, h: number, seg: number) => geo(`k${r},${h},${seg}`, () => new ConeGeometry(r, h, seg));
export const ico = (r: number) => geo(`i${r}`, () => new IcosahedronGeometry(r, 0));
/** Satteldach: Dreieck, in die Tiefe gezogen */
export const roof = (w: number, h: number, d: number) =>
  geo(`r${w},${h},${d}`, () => {
    const s = new Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(0, h);
    s.closePath();
    const g = new ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
    g.translate(0, 0, -d / 2);
    return g;
  });

export function mat(color: string): MeshLambertMaterial {
  let m = materials.get(color);
  if (!m) {
    m = new MeshLambertMaterial({ color, flatShading: true });
    materials.set(color, m);
  }
  return m;
}

/** Ein Teil eines Modells, wirft und empfängt Schatten */
export function part(g: BufferGeometry, color: string | Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(g, typeof color === 'string' ? mat(color) : color);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/* ---------- Natur ---------- */

export function makeTree(t: TreeDef): Group {
  const g = new Group();
  g.add(part(cyl(0.06, 0.08, 0.3, 6), '#7A5233', 0, 0.15, 0));
  if (t.kind === 'pine') {
    g.add(part(cone(0.36, 0.55, 7), '#3F6E35', 0, 0.52, 0));
    g.add(part(cone(0.27, 0.45, 7), '#4C7F3F', 0, 0.82, 0));
  } else {
    g.add(part(ico(0.36), '#5A8F45', 0, 0.62, 0));
    g.add(part(ico(0.22), '#6CA052', 0.12, 0.84, 0.06));
  }
  return g;
}

export function makeStump(): Mesh {
  return part(cyl(0.1, 0.12, 0.12, 7), '#8B5A35', 0, 0.06, 0);
}

export function makeRock(scale: number, rot: number): Mesh {
  const m = part(ico(0.32), COLORS.rock, 0, 0.12, 0);
  m.scale.set(scale, scale * 0.6, scale);
  m.rotation.y = rot;
  return m;
}

/** Geröll eines abgebauten Felsens: ein paar flache Steine */
export function makeRubble(rot: number): Group {
  const g = new Group();
  g.rotation.y = rot;
  for (const [x, z, r] of [[-0.14, -0.08, 0.1], [0.12, -0.12, 0.08], [0.02, 0.13, 0.09], [0.2, 0.1, 0.06]]) {
    const m = part(ico(r), COLORS.rock, x, r * 0.35, z);
    m.scale.y = 0.55;
    g.add(m);
  }
  return g;
}

/**
 * Die Bergwand am oberen (nördlichen) Rand des Dorfes: eine schroffe Felswand über die ganze
 * Breite, darüber ein Plateau mit Tannen. Wo der Fluss ins Dorf kommt, stürzt er als Wasserfall herab.
 * Nur Grafik: Die Spiellogik kennt nur die oberste Reihe an der Wand (Game.atCliff).
 * edge: z des oberen Kartenrands; falls: x-Mitten der Wasserfälle; rnd: eigener Zufall (nicht MAP_SEED).
 */
export function makeCliff(edge: number, falls: number[], rnd: () => number): Group {
  const g = new Group();
  const height = 2.4;
  const span = 110;
  const deep = 46;
  // Fels-Körper: vorne steil, oben flach (Querschnitt nach Norden, entlang x gezogen)
  const s = new Shape();
  s.moveTo(0, 0);
  s.lineTo(0.3, 0.9);
  s.lineTo(0.55, 1.7);
  s.lineTo(0.95, 2.2);
  s.lineTo(1.5, height);
  s.lineTo(deep, height);
  s.lineTo(deep, 0);
  s.closePath();
  const bodyGeo = new ExtrudeGeometry(s, { depth: span, bevelEnabled: false });
  // Form-x zeigt nach Norden (−z), die Tiefe läuft entlang x
  bodyGeo.rotateY(Math.PI / 2);
  bodyGeo.translate(-span / 2, 0, edge);
  const body = new Mesh(bodyGeo, mat('#857F75'));
  body.receiveShadow = true;
  g.add(body);
  // Wiese oben auf dem Plateau
  const top = new Mesh(new BoxGeometry(span, 0.06, deep - 1.3), mat('#6E9A4E'));
  top.position.set(0, height + 0.02, edge - 1.3 - (deep - 1.3) / 2);
  top.receiveShadow = true;
  g.add(top);
  const nearFall = (x: number, pad: number) => falls.some((f) => Math.abs(x - f) < pad);
  // Schroffe Felsbrocken entlang der Wand; sie ragen kaum ins Dorf hinein
  const rockMat = new MeshLambertMaterial({ color: '#FFFFFF', flatShading: true });
  const rocks = new InstancedMesh(new IcosahedronGeometry(1, 0), rockMat, 420);
  const m = new Matrix4();
  const q = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  const shade = new Color();
  const shades = ['#8E8A80', '#7F7A70', '#9C978C', '#747068'];
  let n = 0;
  const put = (x: number, y: number, z: number, r: number, sy: number) => {
    if (n >= rocks.count) return;
    q.setFromAxisAngle(new Vector3(rnd() - 0.5, 1, rnd() - 0.5).normalize(), rnd() * 6.28);
    m.compose(pos.set(x, y, z), q, scl.set(r, r * sy, r * (0.7 + rnd() * 0.3)));
    rocks.setMatrixAt(n, m);
    rocks.setColorAt(n, shade.set(shades[Math.floor(rnd() * shades.length)]));
    n++;
  };
  for (let x = -span / 2 + 0.3; x < span / 2; x += 0.55 + rnd() * 0.35) {
    if (nearFall(x, 1.05)) continue;
    // Unten große Brocken, darüber kleinere, oben an der Kante ein paar Zacken
    const r1 = 0.45 + rnd() * 0.35;
    put(x, r1 * 0.55, edge - 0.75 * r1 - 0.05, r1, 1 + rnd() * 0.5);
    const r2 = 0.35 + rnd() * 0.3;
    put(x + (rnd() - 0.5) * 0.4, 1.1 + rnd() * 0.5, edge - 0.55 - r2 * 0.6, r2, 0.9 + rnd() * 0.6);
    if (rnd() < 0.6) {
      const r3 = 0.25 + rnd() * 0.25;
      put(x + (rnd() - 0.5) * 0.5, height - 0.1 + rnd() * 0.25, edge - 1.2 - rnd() * 0.4, r3, 1 + rnd() * 0.8);
    }
  }
  rocks.count = n;
  rocks.receiveShadow = true;
  rocks.castShadow = false;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  g.add(rocks);
  // Tannen auf dem Plateau, nach hinten dichter und größer
  const pines = 260;
  const lower = new InstancedMesh(new ConeGeometry(0.36, 0.6, 7), mat('#3F6E35'), pines);
  const upper = new InstancedMesh(new ConeGeometry(0.27, 0.5, 7), mat('#4C7F3F'), pines);
  let k = 0;
  for (let i = 0; i < pines * 3 && k < pines; i++) {
    const x = (rnd() - 0.5) * span;
    const d = 1.9 + rnd() ** 1.6 * 22;
    if (nearFall(x, 1.3) && d < 9) continue;
    const sc = 0.9 + rnd() * 0.5 + d * 0.03;
    const y = height + 0.04;
    q.setFromAxisAngle(new Vector3(0, 1, 0), rnd() * 6.28);
    lower.setMatrixAt(k, m.compose(pos.set(x, y + 0.3 * sc, edge - d), q, scl.set(sc, sc, sc)));
    upper.setMatrixAt(k, m.compose(pos.set(x, y + 0.62 * sc, edge - d), q, scl.set(sc, sc, sc)));
    k++;
  }
  lower.count = upper.count = k;
  for (const t of [lower, upper]) {
    t.castShadow = false;
    g.add(t);
  }
  // Wasserfälle: oben ein Bach auf dem Plateau, dann die Wand hinab (dicht vor dem Fels), unten Gischt
  const profile: [number, number][] = [[0, 0], [0.3, 0.9], [0.55, 1.7], [0.95, 2.2], [1.5, height]];
  for (const x of falls) {
    const water = mat(COLORS.water);
    const brook = part(box(1.5, 0.03, 9), water, x, height + 0.06, edge - 1.4 - 4.5);
    brook.castShadow = false;
    g.add(brook);
    // Je Abschnitt des Querschnitts ein Stück fallendes Wasser, leicht vor der Wand
    for (let i = 0; i < profile.length - 1; i++) {
      const [s0, y0] = profile[i];
      const [s1, y1] = profile[i + 1];
      const dz = -(s1 - s0);
      const dy = y1 - y0;
      const len = Math.hypot(dz, dy);
      const sheet = part(box(1.4, len + 0.06, 0.07), i % 2 ? '#9CCDE4' : '#8CC3DE', x, (y0 + y1) / 2, edge - (s0 + s1) / 2 + 0.07);
      sheet.rotation.x = Math.atan2(dz, dy);
      sheet.castShadow = false;
      g.add(sheet);
    }
    // Helle Streifen im fallenden Wasser
    for (const dx of [-0.42, -0.05, 0.36]) {
      const streak = part(box(0.06, 0.6 + rnd() * 0.2, 0.02), '#CFE8F3', x + dx, 0.45, edge - 0.15 + 0.12);
      streak.rotation.x = Math.atan2(-0.3, 0.9);
      streak.castShadow = false;
      g.add(streak);
    }
    for (const [dx, r] of [[-0.5, 0.18], [0, 0.24], [0.5, 0.17], [-0.25, 0.14], [0.28, 0.14]] as const) {
      const foam = part(ico(r), '#EAF4F8', x + dx, 0.06, edge + 0.12 + rnd() * 0.15);
      foam.scale.y = 0.6;
      foam.castShadow = false;
      g.add(foam);
    }
    // Felsen links und rechts vom Wasserfall
    for (const side of [-1, 1]) {
      const r = 0.55;
      const rock = part(ico(r), '#7F7A70', x + side * 1.15, 0.5, edge - 0.25);
      rock.scale.set(0.9, 1.6, 0.8);
      rock.castShadow = false;
      g.add(rock);
    }
  }
  return g;
}

export function makeWaterTile(): Mesh {
  const m = part(box(1, 0.03, 1), COLORS.water, 0, 0.005, 0);
  m.castShadow = false;
  return m;
}

export function makePathTile(): Mesh {
  const m = part(box(0.98, 0.04, 0.98), COLORS.path, 0, 0.02, 0);
  m.castShadow = false;
  return m;
}

/* ---------- Gebäude ---------- */

/** Zusatzdaten, die die Ansicht für Animationen braucht */
export interface ModelInfo {
  /** Teil, das sich dreht (Mühlenflügel, Sägeblatt) */
  spin?: Object3D;
  spinSpeed?: number;
  /** Getreidehalme eines Feldes */
  crops?: Mesh[];
  cropMaterial?: MeshLambertMaterial;
  /** Brote, die nur zu sehen sind, wenn sie fertig gebacken sind */
  bread?: Object3D;
  /** Glut im Ofen, leuchtet beim Backen */
  glow?: Object3D;
  /** Oberkante des Schornsteins: Hier steigt Rauch auf, wenn jemand zu Hause ist */
  chimney?: Object3D;
  /** Übungsplatz: Strohpuppen, die wackeln, wenn ein Soldat zuschlägt (Index wie DRILL_LAYOUT) */
  dummies?: Object3D[];
  /** Fahne, die im Wind flattert */
  flag?: Object3D;
  /** Stall: Koppel, auf der die Pferde ohne Reiter stehen */
  paddock?: Group;
  /** Bogenschützenturm und Katapult: dreht sich zum Ziel */
  turret?: Group;
  /** Bogenschützenturm: der Schütze oben auf dem Turm */
  archer?: ArcherModel;
  /** Katapult: Wurfarm (dreht sich an der Achse um x) und der Stein im Löffel */
  throwArm?: Group;
  stone?: Object3D;
  /** Hafen: Platz auf der Helling für das Schiff im Bau (vorne = +z, zum Wasser) */
  slip?: Group;
}

/** Katapult: Wurfarm in Ruhe (nach hinten gelegt) und nach dem Wurf (an den Anschlag) */
export const CATAPULT_REST = -1.0;
export const CATAPULT_THROWN = 0.3;

/** Punkt am oberen Ende eines Schornsteins */
function chimneyTop(info: ModelInfo, x: number, y: number, z: number): Object3D {
  const o = new Object3D();
  o.position.set(x, y, z);
  info.chimney = o;
  return o;
}

/** Rauchwölkchen und Staub beim Abreißen */
export const smokeGeometry = (): BufferGeometry => ico(0.07);
export const smokeMaterial = new MeshLambertMaterial({ color: '#D9D4CC', flatShading: true, transparent: true, opacity: 0.7, depthWrite: false });
export const dustMaterial = new MeshLambertMaterial({ color: '#B8A88E', flatShading: true, transparent: true, opacity: 0.8, depthWrite: false });

/** Leuchtende Glut: ohne Licht berechnet, damit sie auch im Schatten hell bleibt */
const glowMat = new MeshBasicMaterial({ color: '#FF8A3D' });

const cropGeo = geo('crop', () => {
  const g = new ConeGeometry(0.12, 0.42, 5);
  g.translate(0, 0.21, 0);
  return g;
});

type Maker = (info: ModelInfo, level: number) => Group;

/** Wimpelfarbe je Stufe (ab Stufe 2) */
const PENNANT = ['#3F6FB0', '#B0413E', '#D9A93B', '#7A4FA0'];

/** Fahnenmast mit Wimpel: zeigt die Stufe eines Gebäudes an */
function pennant(level: number, x: number, z: number): Group {
  const g = new Group();
  g.position.set(x, 0, z);
  g.add(part(cyl(0.02, 0.025, 0.9, 5), '#6B4A2F', 0, 0.45, 0));
  g.add(part(box(0.24, 0.14, 0.015), PENNANT[Math.min(level, PENNANT.length + 1) - 2], 0.13, 0.8, 0));
  return g;
}

function fence(size: number): Group {
  const g = new Group();
  const half = size / 2;
  for (let i = 0; i <= 6; i++) {
    const t = -half + (size * i) / 6;
    for (const [x, z] of [[t, -half], [t, half], [-half, t], [half, t]]) g.add(part(box(0.05, 0.2, 0.05), '#7A5233', x, 0.1, z));
  }
  for (const z of [-half, half]) g.add(part(box(size, 0.03, 0.03), '#8B5E3C', 0, 0.15, z));
  for (const x of [-half, half]) g.add(part(box(0.03, 0.03, size), '#8B5E3C', x, 0.15, 0));
  return g;
}

/** Waren auf einer Theke: Äpfel, Kohl, Brot, Kürbis */
const GOODS = ['#C0392B', '#6CA052', '#D9A55B', '#E08A2E'];

/**
 * Marktstand mit gestreifter Markise, Blick nach vorne (+z).
 * Die Markise fällt nach vorne ab, die hinteren Pfosten sind deshalb höher.
 */
function stall(stripe: string, goods: number): Group {
  const g = new Group();
  const w = 0.7;
  g.add(part(box(w - 0.04, 0.28, 0.26), '#8B5E3C', 0, 0.19, 0.08));
  g.add(part(box(w, 0.03, 0.3), '#A87B4F', 0, 0.345, 0.08));
  for (const [x, z, h] of [[-w / 2 + 0.03, 0.22, 0.6], [w / 2 - 0.03, 0.22, 0.6], [-w / 2 + 0.03, -0.2, 0.78], [w / 2 - 0.03, -0.2, 0.78]]) {
    g.add(part(box(0.045, h, 0.045), '#6B4A2F', x, 0.05 + h / 2, z));
  }
  const awning = new Group();
  awning.position.set(0, 0.76, 0.02);
  awning.rotation.x = 0.38;
  const n = 5;
  for (let i = 0; i < n; i++) awning.add(part(box(w / n + 0.002, 0.025, 0.52), i % 2 ? '#F1E4C6' : stripe, -w / 2 + (w / n) * (i + 0.5), 0, 0));
  g.add(awning);
  for (let i = 0; i < goods; i++) {
    const item = part(ico(0.055), GOODS[i % GOODS.length], -0.22 + i * 0.15, 0.4, 0.1 + (i % 2) * 0.05);
    item.scale.y = 0.85;
    g.add(item);
  }
  return g;
}

/** Wimpelketten für ein Fest im Markt: vier Stangen, zwei Ketten mit bunten Wimpeln (in userData.flags) */
export function makeBunting(): Group {
  const g = new Group();
  const colors = ['#C0392B', '#E8C547', '#3F6FB0', '#5E8F2F'];
  const flags: Mesh[] = [];
  for (const z of [-0.12, 0.86]) {
    for (const x of [-0.88, 0.88]) {
      g.add(part(cyl(0.02, 0.025, 0.92, 5), '#6B4A2F', x, 0.46, z));
      g.add(part(ico(0.035), '#E8C547', x, 0.94, z));
    }
    const n = 11;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = -0.88 + 1.76 * t;
      // Die Kette hängt in der Mitte durch
      const y = 0.88 - Math.sin(t * Math.PI) * 0.14;
      const f = part(cone(0.055, 0.12, 3), colors[i % colors.length], x, y - 0.06, z);
      f.rotation.x = Math.PI;
      f.scale.z = 0.3;
      g.add(f);
      flags.push(f);
    }
  }
  g.userData.flags = flags;
  return g;
}

/** Sack aus Leinen */
function sack(x: number, z: number): Mesh {
  const m = part(ico(0.11), '#D8C8A0', x, 0.13, z);
  m.scale.set(1, 1.25, 1);
  return m;
}

/** Laib Brot */
function loaf(x: number, y: number, z: number): Mesh {
  const m = part(ico(0.06), '#C98A45', x, y, z);
  m.scale.set(1.4, 0.7, 1);
  return m;
}

/** Wehrturm aus Stein mit Zinnen */
function tower(x: number, z: number, h: number): Group {
  const g = new Group();
  g.position.set(x, 0, z);
  g.add(part(box(0.42, h, 0.42), '#9A948A', 0, h / 2, 0));
  g.add(part(box(0.5, 0.06, 0.5), '#8A847A', 0, h, 0));
  for (const [cx, cz] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) g.add(part(box(0.1, 0.1, 0.1), '#9A948A', cx, h + 0.08, cz));
  g.add(part(box(0.06, 0.14, 0.03), '#3B2A1C', 0, h * 0.62, 0.215));
  return g;
}

/** Strohpuppe zum Üben: Pfahl, Querbalken als Arme, Körper und Kopf aus Stroh */
function dummy(x: number, z: number): Group {
  const g = new Group();
  g.position.set(x, 0, z);
  g.add(part(cyl(0.025, 0.03, 0.5, 6), '#6B4A2F', 0, 0.25, 0));
  g.add(part(box(0.34, 0.035, 0.035), '#6B4A2F', 0, 0.36, 0));
  const body = part(cyl(0.085, 0.07, 0.22, 7), '#D9C27A', 0, 0.3, 0);
  g.add(body);
  g.add(part(ico(0.07), '#E2CD8A', 0, 0.48, 0));
  g.add(part(box(0.18, 0.04, 0.02), '#8E2F2F', 0, 0.33, 0.075));
  return g;
}

/** Waffenständer mit Übungsschwertern und Speeren */
function weaponRack(x: number, z: number, rot = 0): Group {
  const g = new Group();
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  g.add(part(box(0.42, 0.035, 0.035), '#6B4A2F', 0, 0.3, 0));
  for (const px of [-0.19, 0.19]) g.add(part(box(0.035, 0.32, 0.035), '#6B4A2F', px, 0.16, 0));
  for (const px of [-0.12, -0.04, 0.04, 0.12]) {
    const w = part(box(0.022, 0.4, 0.022), px < 0 ? '#9A6A3E' : '#C9CDD2', px, 0.22, 0.03);
    w.rotation.x = -0.18;
    g.add(w);
  }
  return g;
}

/** Fahnenmast mit großem Banner */
function banner(info: ModelInfo, x: number, y: number, z: number, color: string): Group {
  const g = new Group();
  g.position.set(x, y, z);
  g.add(part(cyl(0.018, 0.022, 0.7, 5), '#6B4A2F', 0, 0.35, 0));
  const flag = new Group();
  flag.position.set(0, 0.6, 0);
  flag.add(part(box(0.3, 0.18, 0.012), color, 0.16, 0, 0));
  flag.add(part(box(0.06, 0.06, 0.016), '#E8C547', 0.16, 0, 0));
  g.add(flag);
  info.flag = flag;
  return g;
}

/** Farben der Berufe: Fahnen am Zunfthaus und Kleidung der Bewohner */
export const JOB_COLORS = {
  holzfaeller: '#4F7A3A',
  bauer: '#D9A93B',
  steinhauer: '#7D7A86',
  fischer: '#3F6E8C',
  baecker: '#F1E4C6',
  pferdeknecht: '#8A5A34',
  kundschafter: '#3E5F45',
  bergmann: '#4A4744',
  schmied: '#7A3B2C',
  // Jäger am Ende, damit die Fahnen am Zunfthaus (die ersten fünf Farben) bleiben, wie sie waren
  jaeger: '#5C6B3C',
  schiffsbauer: '#2E5A7A',
} as const;

/** Schmales Tuch, das von einer Stange hängt (Zunftfahnen) */
function cloth(color: string, x: number, y: number, z: number): Group {
  const g = new Group();
  g.position.set(x, y, z);
  g.add(part(box(0.13, 0.02, 0.02), '#6B4A2F', 0, 0, 0));
  g.add(part(box(0.1, 0.2, 0.012), color, 0, -0.11, 0));
  const tip = part(cone(0.05, 0.06, 3), color, 0, -0.24, 0);
  tip.rotation.z = Math.PI;
  tip.scale.z = 0.25;
  g.add(tip);
  return g;
}

const MAKERS: Partial<Record<BuildingType, Maker>> = {
  zunfthaus(_info, level) {
    const g = new Group();
    const wall = '#E6D3AE';
    const beam = '#6B4A2F';
    const tiles = '#8E3B2B';
    // Pflaster, Eingang nach vorne (+z)
    g.add(part(box(1.9, 0.04, 0.92), '#B9A88A', 0, 0.02, 0));
    // Erdgeschoss aus Stein, darüber ein vorkragendes Fachwerkgeschoss
    g.add(part(box(1.5, 0.32, 0.56), '#A39C90', 0, 0.18, -0.1));
    g.add(part(box(1.6, 0.3, 0.64), wall, 0, 0.49, -0.1));
    const front = 0.225;
    for (const y of [0.35, 0.63]) g.add(part(box(1.62, 0.04, 0.02), beam, 0, y, front));
    for (const x of [-0.79, -0.5, -0.24, 0.24, 0.5, 0.79]) g.add(part(box(0.04, 0.3, 0.02), beam, x, 0.49, front));
    for (const [x, r] of [[-0.645, 0.75], [0.645, -0.75]]) {
      const brace = part(box(0.03, 0.36, 0.02), beam, x, 0.49, front + 0.002);
      brace.rotation.z = r;
      g.add(brace);
    }
    for (const x of [-0.37, 0.37]) g.add(part(box(0.13, 0.12, 0.02), '#F3D58A', x, 0.5, front + 0.005));
    // Satteldach entlang der Front, kaum Überstand, damit man das Fachwerk sieht
    const rf = part(roof(0.7, 0.4, 1.72), tiles, 0, 0.64, -0.1);
    rf.rotation.y = Math.PI / 2;
    g.add(rf);
    // Giebel über der Tür mit dem Zunftschild: Hammer und Axt über Kreuz
    g.add(part(box(0.44, 0.24, 0.34), wall, 0, 0.76, 0.055));
    g.add(part(box(0.46, 0.03, 0.02), beam, 0, 0.65, front + 0.002));
    g.add(part(roof(0.54, 0.28, 0.4), tiles, 0, 0.87, 0.045));
    const shield = part(cyl(0.08, 0.08, 0.02, 10), '#2F5E8E', 0, 0.77, front + 0.012);
    shield.rotation.x = Math.PI / 2;
    g.add(shield);
    for (const r of [0.75, -0.75]) {
      const tool = part(box(0.02, 0.12, 0.01), '#E8C547', 0, 0.77, front + 0.026);
      tool.rotation.z = r;
      g.add(tool);
    }
    // Dachreiter mit Glocke
    g.add(part(box(0.15, 0.18, 0.15), wall, 0.5, 0.98, -0.1));
    g.add(part(ico(0.04), '#C9A33A', 0.5, 0.99, -0.02));
    const spire = part(cone(0.14, 0.24, 4), '#5E5A7A', 0.5, 1.19, -0.1);
    spire.rotation.y = Math.PI / 4;
    g.add(spire);
    // Tür mit Treppe, Fenster unten und die vier Zunftfahnen in den Farben der Berufe
    g.add(part(box(0.24, 0.27, 0.03), '#5B3A22', 0, 0.155, 0.19));
    g.add(part(box(0.34, 0.04, 0.12), '#8A847A', 0, 0.06, 0.26));
    for (const x of [-0.5, 0.5]) g.add(part(box(0.14, 0.1, 0.03), '#3B2A1C', x, 0.2, 0.19));
    const colors = Object.values(JOB_COLORS);
    [-0.64, -0.17, 0, 0.17, 0.64].forEach((x, i) => g.add(cloth(colors[i], x, 0.62, front + 0.03)));
    if (level >= 2) {
      // Gaube im Dach (links, gegenüber dem Dachreiter), Bänke vor dem Haus und der Wimpel der Stufe
      g.add(part(box(0.2, 0.15, 0.16), wall, -0.5, 0.74, 0.08));
      g.add(part(box(0.11, 0.08, 0.02), '#F3D58A', -0.5, 0.74, 0.165));
      g.add(part(roof(0.26, 0.14, 0.2), tiles, -0.5, 0.815, 0.07));
      for (const x of [-0.6, 0.6]) {
        g.add(part(box(0.3, 0.04, 0.1), '#8B5E3C', x, 0.13, 0.36));
        for (const dx of [-0.12, 0.12]) g.add(part(box(0.04, 0.11, 0.08), beam, x + dx, 0.06, 0.36));
      }
      g.add(pennant(level, 0.88, -0.36));
    }
    return g;
  },
  fischerhuette(_info, level) {
    const g = new Group();
    const plank = '#7A5A3C';
    const dark = '#4A3524';
    const thatch = '#B8975A';
    // Kleine Bretterhütte links, Eingang nach vorne (+z)
    g.add(part(box(0.98, 0.04, 0.78), '#9C8A70', -0.38, 0.02, 0));
    g.add(part(box(0.86, 0.4, 0.6), plank, -0.38, 0.22, -0.04));
    for (const y of [0.12, 0.22, 0.32]) g.add(part(box(0.88, 0.015, 0.62), dark, -0.38, y, -0.04));
    for (const x of [-0.8, 0.04]) g.add(part(box(0.05, 0.42, 0.05), dark, x, 0.21, 0.26));
    // Schilfdach mit dem Giebel nach vorn, Firstbalken und dunkle Traufkanten
    g.add(part(roof(1.04, 0.42, 0.78), thatch, -0.38, 0.42, -0.04));
    g.add(part(box(0.05, 0.05, 0.82), '#7E6434', -0.38, 0.84, -0.04));
    for (const side of [-1, 1]) {
      const eave = part(box(0.05, 0.03, 0.8), '#8A6E3A', -0.38 + side * 0.5, 0.43, -0.04);
      g.add(eave);
    }
    // Giebelbrett mit gekreuzten Hölzern an der Spitze
    for (const r of [0.6, -0.6]) {
      const x = part(box(0.025, 0.16, 0.02), dark, -0.38, 0.86, 0.36);
      x.rotation.z = r;
      g.add(x);
    }
    g.add(part(box(0.2, 0.28, 0.03), dark, -0.24, 0.16, 0.265));
    g.add(part(box(0.14, 0.1, 0.03), '#F3D58A', -0.58, 0.27, 0.265));
    // Gestell mit einem Netz zum Trocknen und ein paar Fischen
    for (const x of [0.2, 0.82]) g.add(part(box(0.04, 0.56, 0.04), '#6B4A2F', x, 0.28, 0.05));
    g.add(part(box(0.7, 0.04, 0.04), '#6B4A2F', 0.51, 0.55, 0.05));
    const net = '#CDBE93';
    for (const x of [0.28, 0.4, 0.52, 0.64, 0.76]) g.add(part(box(0.012, 0.32, 0.012), net, x, 0.38, 0.06));
    for (const y of [0.26, 0.34, 0.42, 0.5]) g.add(part(box(0.5, 0.012, 0.012), net, 0.52, y, 0.06));
    for (const x of [0.32, 0.5, 0.68]) {
      g.add(part(box(0.012, 0.06, 0.012), '#6B4A2F', x, 0.5, 0.12));
      const fish = part(box(0.035, 0.12, 0.012), '#A9B8C2', x, 0.42, 0.12);
      g.add(fish);
      const tail = part(cone(0.03, 0.04, 3), '#8E9EA8', x, 0.35, 0.12);
      tail.rotation.z = Math.PI;
      g.add(tail);
    }
    // Fass und Korb
    g.add(part(cyl(0.09, 0.08, 0.2, 8), '#8A5A34', 0.12, 0.1, 0.32));
    g.add(part(cyl(0.095, 0.095, 0.02, 8), dark, 0.12, 0.18, 0.32));
    g.add(part(cyl(0.08, 0.06, 0.1, 7), '#C8A86A', 0.86, 0.05, 0.34));
    if (level >= 2) {
      // Räucherkammer mit Rauchfang und der Wimpel der Stufe
      g.add(part(box(0.18, 0.3, 0.18), '#8A847A', -0.72, 0.62, -0.2));
      g.add(part(box(0.22, 0.04, 0.22), '#6E6A62', -0.72, 0.78, -0.2));
      g.add(part(box(0.34, 0.24, 0.24), plank, 0.5, 0.12, -0.3));
      g.add(part(roof(0.3, 0.14, 0.4), thatch, 0.5, 0.24, -0.3));
      g.add(pennant(level, 0.92, -0.38));
    }
    return g;
  },
  jaegerhuette(_info, level) {
    const g = new Group();
    const log = '#7A5233';
    const dark = '#4A3524';
    const shingle = '#5E4B36';
    const pelt = '#8A5E3A';
    // Gestampfte Erde, Eingang nach vorne (+z)
    g.add(part(box(1.92, 0.04, 0.86), '#8E7D62', 0, 0.02, 0));
    // Blockhütte links: Wände aus liegenden Stämmen, an den Ecken kreuzen sie sich
    g.add(part(box(0.9, 0.42, 0.6), log, -0.4, 0.25, -0.06));
    for (const y of [0.09, 0.17, 0.25, 0.33, 0.41]) {
      g.add(part(cyl(0.028, 0.028, 0.96, 6), '#6B4A2F', -0.4, y, 0.245).rotateZ(Math.PI / 2));
      for (const x of [-0.86, 0.06]) g.add(part(cyl(0.028, 0.028, 0.7, 6), '#6B4A2F', x, y + 0.04, -0.06).rotateX(Math.PI / 2));
    }
    // Schindeldach mit dem Giebel nach vorn und ein Kamin aus Feldsteinen
    g.add(part(roof(1.06, 0.38, 0.8), shingle, -0.4, 0.46, -0.06));
    g.add(part(box(0.05, 0.05, 0.84), '#3E3226', -0.4, 0.84, -0.06));
    g.add(part(box(0.13, 0.3, 0.13), '#8A847A', -0.7, 0.78, -0.22));
    g.add(part(box(0.16, 0.03, 0.16), '#6E6A62', -0.7, 0.94, -0.22));
    // Tür, Fenster und ein Hirschgeweih über der Tür
    g.add(part(box(0.2, 0.3, 0.03), dark, -0.26, 0.17, 0.26));
    g.add(part(box(0.14, 0.1, 0.03), '#F3D58A', -0.6, 0.28, 0.26));
    g.add(part(box(0.06, 0.05, 0.03), '#5B3A22', -0.26, 0.6, 0.31));
    const antler = '#E6D8B8';
    for (const side of [-1, 1]) {
      const beam = part(box(0.018, 0.16, 0.018), antler, -0.26 + side * 0.06, 0.68, 0.32);
      beam.rotation.z = -side * 0.55;
      g.add(beam);
      for (const [dy, r] of [[0.03, 0.9], [0.09, 0.4]] as const) {
        const tine = part(box(0.014, 0.07, 0.014), antler, -0.26 + side * (0.08 + dy * 0.4), 0.66 + dy, 0.32);
        tine.rotation.z = side * r;
        g.add(tine);
      }
    }
    // Rechts ein Gestell, auf dem Felle in Rahmen trocknen
    for (const x of [0.22, 0.9]) g.add(part(box(0.045, 0.6, 0.045), '#6B4A2F', x, 0.3, -0.12));
    g.add(part(box(0.76, 0.045, 0.045), '#6B4A2F', 0.56, 0.58, -0.12));
    for (const [x, c] of [[0.39, pelt], [0.73, '#A0703F']] as const) {
      g.add(part(box(0.25, 0.3, 0.018), '#8B5E3C', x, 0.38, -0.1));
      g.add(part(box(0.2, 0.25, 0.02), c, x, 0.38, -0.09));
      // Schnüre zum Querbalken
      for (const dx of [-0.08, 0.08]) g.add(part(box(0.008, 0.06, 0.008), '#CDBE93', x + dx, 0.55, -0.1));
    }
    // Hackklotz mit Beil, ein Bündel Pfeile und ein Hase am Haken
    g.add(part(cyl(0.1, 0.11, 0.14, 8), '#8B6A44', 0.4, 0.09, 0.26));
    g.add(part(cyl(0.1, 0.1, 0.012, 8), '#C9A97A', 0.4, 0.165, 0.26));
    const haft = part(box(0.02, 0.16, 0.02), '#6B4A2F', 0.42, 0.24, 0.26);
    haft.rotation.z = -0.5;
    g.add(haft);
    g.add(part(box(0.06, 0.05, 0.015), '#8C9096', 0.38, 0.19, 0.26));
    g.add(part(cyl(0.045, 0.05, 0.16, 6), '#5B3A22', 0.8, 0.12, 0.26));
    for (const dx of [-0.02, 0, 0.02]) g.add(part(box(0.01, 0.1, 0.01), '#E8E4D8', 0.8 + dx, 0.24, 0.26));
    g.add(part(box(0.02, 0.06, 0.02), '#6B4A2F', 0.08, 0.42, 0.29));
    g.add(part(box(0.06, 0.16, 0.05), '#A8957A', 0.08, 0.31, 0.3));
    if (level >= 2) {
      // Räucherkammer aus Stein hinter dem Gestell, mit Rauchfang, und der Wimpel der Stufe
      g.add(part(box(0.34, 0.32, 0.22), '#8A847A', 0.56, 0.16, -0.32));
      g.add(part(roof(0.4, 0.14, 0.28), shingle, 0.56, 0.32, -0.32));
      g.add(part(box(0.08, 0.16, 0.08), '#6E6A62', 0.66, 0.44, -0.32));
      g.add(pennant(level, 0.94, -0.38));
    }
    return g;
  },
  kaserne(info, level) {
    const g = new Group();
    // Hof aus gestampfter Erde, Eingang nach vorne (+z)
    g.add(part(box(1.86, 0.04, 1.86), '#9C8A70', 0, 0.02, 0));
    // Lange Halle an der Rückseite: unten Stein, oben Fachwerk, Schieferdach
    g.add(part(box(1.4, 0.24, 0.72), '#9A948A', 0.08, 0.12, -0.5));
    g.add(part(box(1.36, 0.32, 0.68), '#D8C3A0', 0.08, 0.4, -0.5));
    for (const x of [-0.58, -0.2, 0.2, 0.74]) g.add(part(box(0.04, 0.32, 0.7), '#6B4A2F', x, 0.4, -0.5));
    const rf = part(roof(0.86, 0.38, 1.52), '#5E5A7A', 0.08, 0.56, -0.5);
    rf.rotation.y = Math.PI / 2;
    g.add(rf);
    // Tor und Fenster zur Hofseite
    g.add(part(box(0.24, 0.34, 0.03), '#5B3A22', 0.08, 0.17, -0.13));
    g.add(part(box(0.28, 0.04, 0.04), '#6B4A2F', 0.08, 0.36, -0.12));
    for (const x of [-0.38, 0.5]) g.add(part(box(0.14, 0.1, 0.03), '#3B2A1C', x, 0.44, -0.145));
    // Schild über dem Tor
    g.add(part(cyl(0.07, 0.07, 0.025, 8), '#8E2F2F', 0.08, 0.5, -0.13).rotateX(Math.PI / 2));
    // Wehrturm hinten links mit Banner
    g.add(tower(-0.66, -0.62, 1.0));
    g.add(banner(info, -0.66, 1.06, -0.62, '#8E2F2F'));
    // Im Hof: Waffenständer und Fässer
    g.add(weaponRack(0.55, 0.45, -Math.PI / 2));
    g.add(part(cyl(0.09, 0.09, 0.2, 8), '#8B5A35', -0.62, 0.12, 0.62));
    g.add(part(cyl(0.09, 0.09, 0.2, 8), '#8B5A35', -0.42, 0.12, 0.7));
    // Stufe 2: zweiter Turm; Stufe 3: Feuerbecken am Eingang
    if (level >= 2) g.add(tower(0.78, -0.62, 0.84));
    if (level >= 3) {
      for (const x of [-0.82, 0.82]) {
        g.add(part(cyl(0.025, 0.03, 0.34, 6), '#4B4B50', x, 0.17, 0.82));
        g.add(part(cyl(0.08, 0.05, 0.07, 8), '#4B4B50', x, 0.37, 0.82));
        const fire = part(cone(0.06, 0.12, 6), glowMat, x, 0.45, 0.82);
        fire.castShadow = false;
        g.add(fire);
      }
    }
    return g;
  },
  uebungsplatz(info, level) {
    const g = new Group();
    // Sandplatz mit niedrigen Pfosten an den Ecken
    const sand = part(box(1.86, 0.04, 1.86), '#D2BC8C', 0, 0.02, 0);
    sand.castShadow = false;
    g.add(sand);
    for (const [x, z] of [[-0.88, -0.88], [0.88, -0.88], [-0.88, 0.88], [0.88, 0.88]]) g.add(part(box(0.06, 0.22, 0.06), '#7A5233', x, 0.11, z));
    // Hinten ein Zaun, davor die Strohpuppen (an den Stellen aus DRILL_LAYOUT)
    g.add(part(box(1.76, 0.03, 0.03), '#8B5E3C', 0, 0.16, -0.88));
    for (const x of [-0.44, 0, 0.44]) g.add(part(box(0.05, 0.2, 0.05), '#7A5233', x, 0.1, -0.88));
    const dummies = [0, 1].map((i) => dummy(DRILL_LAYOUT[i].face[0], DRILL_LAYOUT[i].face[1]));
    for (const d of dummies) g.add(d);
    info.dummies = dummies;
    // Waffenständer an der Seite
    g.add(weaponRack(-0.82, 0.2, Math.PI / 2));
    // Stufe 2: Kampfkreis aus Steinen, in dem zwei gegeneinander üben
    if (level >= 2) {
      const cx = (DRILL_LAYOUT[2].at[0] + DRILL_LAYOUT[3].at[0]) / 2;
      const cz = (DRILL_LAYOUT[2].at[1] + DRILL_LAYOUT[3].at[1]) / 2;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const st = part(ico(0.045), '#9A948A', cx + Math.cos(a) * 0.62, 0.04, cz + Math.sin(a) * 0.3);
        st.scale.y = 0.6;
        g.add(st);
      }
      g.add(pennant(level, 0.82, -0.7));
    }
    return g;
  },
  baeckerei(info, level) {
    const g = new Group();
    // Haus mit Fachwerk, Tür nach vorne (+z)
    g.add(part(box(0.62, 0.5, 0.6), level >= 2 ? '#E8D2A8' : '#EBD9B4', -0.08, 0.25, -0.04));
    for (const x of [-0.39, 0.23]) g.add(part(box(0.04, 0.5, 0.62), '#6B4A2F', x, 0.25, -0.04));
    g.add(part(roof(0.78, 0.36, 0.74), '#A4532E', -0.08, 0.5, -0.04));
    g.add(part(box(0.15, 0.27, 0.03), '#5B3A22', -0.16, 0.135, 0.27));
    g.add(part(box(0.13, 0.12, 0.03), '#F3D58A', 0.06, 0.3, 0.27));
    // Backofen aus Stein an der Seite, mit Glut in der Öffnung
    const oven = part(new SphereGeometry(0.17, 9, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#A39C90', 0.31, 0.02, 0.12);
    oven.scale.y = 1.1;
    g.add(oven);
    g.add(part(box(0.38, 0.04, 0.38), '#8E887E', 0.31, 0.02, 0.12));
    const ember = part(box(0.1, 0.07, 0.02), glowMat, 0.31, 0.07, 0.29);
    ember.castShadow = false;
    ember.visible = false;
    g.add(ember);
    info.glow = ember;
    // Schornstein
    g.add(part(box(0.11, 0.42, 0.11), '#7A746C', 0.12, 0.72, -0.2));
    // Ablage vor dem Haus, darauf das fertige Brot
    g.add(part(box(0.3, 0.04, 0.14), '#8B5E3C', -0.12, 0.24, 0.38));
    for (const x of [-0.25, 0.01]) g.add(part(box(0.03, 0.22, 0.03), '#6B4A2F', x, 0.11, 0.38));
    const bread = new Group();
    bread.add(loaf(-0.2, 0.29, 0.38), loaf(-0.05, 0.29, 0.38), loaf(-0.12, 0.33, 0.37));
    bread.visible = false;
    g.add(bread);
    info.bread = bread;
    // Ab Stufe 2: Mehlsäcke und Wimpel
    if (level >= 2) {
      g.add(sack(0.36, -0.3));
      g.add(pennant(level, -0.4, -0.4));
    }
    return g;
  },
  schmiede(info, level) {
    const g = new Group();
    // Boden aus gestampfter Erde
    g.add(part(box(1.86, 0.04, 0.9), '#9C8A70', 0, 0.02, 0));
    // Rückwand aus Stein, davor eine offene Werkstatt unter einem Pultdach
    g.add(part(box(1.24, 0.6, 0.1), '#A39C90', -0.3, 0.3, -0.38));
    for (const x of [-0.88, 0.28]) g.add(part(box(0.06, 0.44, 0.06), '#6B4A2F', x, 0.24, 0.02));
    const rf = part(box(1.34, 0.05, 0.5), level >= 2 ? '#5E5A7A' : '#8A4A2A', -0.3, 0.55, -0.2);
    rf.rotation.x = 0.3;
    g.add(rf);
    // Werkbank unter dem Dach, Kamin an der Rückwand
    g.add(part(box(0.5, 0.05, 0.16), '#8B5E3C', 0, 0.26, -0.26));
    g.add(part(box(0.15, 0.85, 0.15), '#7A746C', -0.74, 0.62, -0.34));
    // Esse vorne links mit Glut, offen nach oben
    g.add(part(box(0.42, 0.28, 0.3), '#8E887E', -0.62, 0.16, 0.22));
    const coals = part(box(0.3, 0.04, 0.2), glowMat, -0.62, 0.31, 0.22);
    coals.castShadow = false;
    g.add(coals);
    info.glow = coals;
    // Amboss auf einem Holzklotz
    g.add(part(cyl(0.08, 0.09, 0.16, 8), '#7A5233', -0.1, 0.12, 0.24));
    g.add(part(box(0.24, 0.08, 0.11), '#4B4B50', -0.1, 0.24, 0.24));
    g.add(part(box(0.08, 0.05, 0.08), '#4B4B50', 0.04, 0.25, 0.24));
    // Wassertrog zum Abschrecken
    g.add(part(box(0.24, 0.12, 0.14), '#7A5233', 0.2, 0.1, 0.3));
    g.add(part(box(0.2, 0.02, 0.1), COLORS.water, 0.2, 0.16, 0.3));
    // Rechts: Holzstapel und ein Ständer mit fertigen Werkzeugen
    for (const [y, z] of [[0.1, 0.12], [0.1, 0.26], [0.22, 0.19]]) {
      const log = part(cyl(0.06, 0.06, 0.34, 6), '#9A6A3E', 0.66, y, z);
      log.rotation.z = Math.PI / 2;
      g.add(log);
    }
    g.add(part(box(0.36, 0.04, 0.04), '#6B4A2F', 0.62, 0.46, -0.26));
    for (const x of [0.46, 0.78]) g.add(part(box(0.04, 0.46, 0.04), '#6B4A2F', x, 0.23, -0.26));
    for (const x of [0.52, 0.62, 0.72]) g.add(part(box(0.03, 0.22, 0.02), '#4B4B50', x, 0.33, -0.24));
    if (level >= 2) g.add(pennant(level, 0.85, 0.34));
    return g;
  },
  markt(_info, level) {
    const g = new Group();
    // Gepflasterter Platz
    g.add(part(box(1.86, 0.05, 1.86), '#B9A88A', 0, 0.025, 0));
    // Zwei Stände hinten, ein dritter ab Stufe 2 vorne rechts (Blick nach links)
    const a = stall('#B0413E', 3);
    a.position.set(-0.47, 0.025, -0.48);
    g.add(a);
    const b = stall('#3F6FB0', 4);
    b.position.set(0.47, 0.025, -0.48);
    g.add(b);
    if (level >= 2) {
      const c = stall('#4F7A26', 2);
      c.position.set(0.55, 0.025, 0.45);
      c.rotation.y = -Math.PI / 2;
      g.add(c);
    }
    // Fässer, Säcke und Kisten vorne links
    g.add(part(cyl(0.11, 0.11, 0.26, 8), '#8B5A35', -0.72, 0.18, 0.42));
    g.add(part(cyl(0.11, 0.11, 0.26, 8), '#7A4E2E', -0.5, 0.18, 0.62));
    g.add(sack(-0.72, 0.68));
    g.add(sack(-0.28, 0.72));
    g.add(part(box(0.2, 0.18, 0.2), '#C79A5B', -0.3, 0.14, 0.4));
    g.add(part(ico(0.05), GOODS[0], -0.3, 0.27, 0.4));
    // Ab Stufe 3: Handelskarren mit Waren
    if (level >= 3) {
      const cart = new Group();
      cart.position.set(0.05, 0.05, 0.55);
      cart.rotation.y = 0.3;
      cart.add(part(box(0.42, 0.1, 0.28), '#8B5E3C', 0, 0.2, 0));
      for (const z of [-0.16, 0.16]) {
        const wheel = part(cyl(0.12, 0.12, 0.04, 10), '#5B3A22', 0, 0.12, z);
        wheel.rotation.x = Math.PI / 2;
        cart.add(wheel);
      }
      const shaft = part(box(0.36, 0.03, 0.03), '#6B4A2F', -0.36, 0.17, 0);
      shaft.rotation.z = 0.25;
      cart.add(shaft);
      cart.add(part(box(0.16, 0.12, 0.16), '#C79A5B', 0.08, 0.31, 0));
      cart.add(part(ico(0.07), GOODS[3], -0.1, 0.3, 0.02));
      g.add(cart);
    }
    // Wimpel in der Lücke zwischen den beiden hinteren Ständen
    if (level >= 2) g.add(pennant(level, 0, -0.84));
    return g;
  },
  haus(info, level) {
    const g = new Group();
    if (level >= 3) {
      // Steinernes Erdgeschoss, Fachwerk oben, größeres Dach
      g.add(part(box(0.86, 0.4, 0.74), '#A39C90', 0, 0.2, 0));
      g.add(part(box(0.82, 0.42, 0.7), '#EBD9B4', 0, 0.61, 0));
      for (const x of [-0.41, 0.41]) g.add(part(box(0.04, 0.42, 0.72), '#6B4A2F', x, 0.61, 0));
      g.add(part(roof(1.0, 0.46, 0.86), '#8E3F24', 0, 0.82, 0));
      g.add(part(box(0.11, 0.3, 0.11), '#7A746C', 0.25, 1.12, -0.14));
      g.add(chimneyTop(info, 0.25, 1.29, -0.14));
      g.add(part(box(0.16, 0.28, 0.03), '#5B3A22', -0.16, 0.14, 0.375));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.2, 0.24, 0.375));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', -0.18, 0.64, 0.355));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.18, 0.64, 0.355));
      return g;
    }
    if (level === 2) {
      // Zweistöckig
      g.add(part(box(0.8, 0.78, 0.68), '#EBD9B4', 0, 0.39, 0));
      g.add(part(box(0.82, 0.04, 0.7), '#6B4A2F', 0, 0.4, 0));
      g.add(part(roof(0.96, 0.44, 0.82), '#A4532E', 0, 0.78, 0));
      g.add(part(box(0.1, 0.26, 0.1), '#7A746C', 0.23, 1.04, -0.12));
      g.add(chimneyTop(info, 0.23, 1.19, -0.12));
      g.add(part(box(0.16, 0.28, 0.03), '#5B3A22', -0.14, 0.14, 0.34));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.18, 0.24, 0.34));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', -0.16, 0.6, 0.34));
      g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.18, 0.6, 0.34));
      return g;
    }
    g.add(part(box(0.78, 0.5, 0.66), '#EBD9B4', 0, 0.25, 0));
    g.add(part(roof(0.94, 0.42, 0.8), '#A4532E', 0, 0.5, 0));
    g.add(part(box(0.1, 0.24, 0.1), '#7A746C', 0.22, 0.74, -0.12));
    g.add(chimneyTop(info, 0.22, 0.88, -0.12));
    g.add(part(box(0.16, 0.28, 0.03), '#5B3A22', -0.14, 0.14, 0.33));
    g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.18, 0.3, 0.33));
    return g;
  },
  feld(info, level) {
    const g = new Group();
    g.add(part(box(1.86, 0.06, 1.86), '#8A5E3B', 0, 0.03, 0));
    const cm = new MeshLambertMaterial({ color: COLORS.cropGreen, flatShading: true });
    const crops: Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const c = part(cropGeo, cm, -0.66 + i * 0.44, 0.06, -0.66 + j * 0.44);
        g.add(c);
        crops.push(c);
      }
    }
    if (level >= 2) g.add(fence(1.84));
    if (level >= 3) {
      // Vogelscheuche in der Ecke
      const s = new Group();
      s.position.set(0.86, 0, -0.86);
      s.add(part(box(0.04, 0.5, 0.04), '#6B4A2F', 0, 0.25, 0));
      s.add(part(box(0.32, 0.04, 0.04), '#6B4A2F', 0, 0.36, 0));
      s.add(part(box(0.14, 0.18, 0.08), '#7F2F2F', 0, 0.34, 0));
      s.add(part(cone(0.1, 0.1, 6), '#D9B44A', 0, 0.55, 0));
      g.add(s);
    }
    info.crops = crops;
    info.cropMaterial = cm;
    return g;
  },
  lager(_info, level) {
    const g = new Group();
    g.add(part(box(1.86, 0.06, 0.9), '#A87B4F', 0, 0.03, 0));
    const big = level >= 3 ? 1.15 : 1;
    const barn = new Group();
    barn.position.set(-0.35, 0, 0);
    barn.scale.set(big, big, 1);
    barn.add(part(box(1.0, 0.48, 0.7), '#B5835A', 0, 0.3, 0));
    for (const x of [-0.5, 0, 0.5]) barn.add(part(box(0.05, 0.48, 0.72), '#7A5233', x, 0.3, 0));
    const r = part(roof(0.84, 0.36, 1.14), '#8A4A2A', 0, 0.54, 0);
    r.rotation.y = Math.PI / 2;
    barn.add(r);
    barn.add(part(box(0.34, 0.34, 0.03), '#5B3A22', 0, 0.23, 0.36));
    g.add(barn);
    // Kisten und Fässer: je höher die Stufe, desto mehr
    const spots: [number, number][] = [[0.5, 0.2], [0.78, 0.2], [0.5, -0.15], [0.78, -0.15], [0.64, 0.02]];
    spots.slice(0, Math.min(spots.length, level + 1)).forEach(([x, z], i) => {
      if (i % 2) g.add(part(cyl(0.1, 0.1, 0.24, 8), '#8B5A35', x, 0.18, z));
      else g.add(part(box(0.22, 0.22, 0.22), '#C79A5B', x, 0.17, z));
    });
    if (level >= 2) g.add(pennant(level, 0.85, -0.33));
    return g;
  },
  brunnen(_info, level) {
    const g = new Group();
    g.add(part(cyl(0.28, 0.3, 0.26, 10), '#9A948A', 0, 0.13, 0));
    g.add(part(cyl(0.22, 0.22, 0.02, 10), COLORS.water, 0, 0.265, 0));
    g.add(part(box(0.05, 0.5, 0.05), '#6B4A2F', -0.25, 0.5, 0));
    g.add(part(box(0.05, 0.5, 0.05), '#6B4A2F', 0.25, 0.5, 0));
    g.add(part(box(0.6, 0.03, 0.03), '#6B4A2F', 0, 0.62, 0));
    const r = part(roof(0.5, 0.2, 0.72), '#A4532E', 0, 0.74, 0);
    r.rotation.y = Math.PI / 2;
    g.add(r);
    if (level >= 2) g.add(pennant(level, 0.38, -0.38));
    return g;
  },
  saege(info, level) {
    const g = new Group();
    g.add(part(box(1.8, 0.08, 1.7), '#A87B4F', 0, 0.04, 0));
    for (const [x, z] of [[-0.85, -0.7], [0.25, -0.7], [-0.85, 0.2], [0.25, 0.2]]) g.add(part(box(0.08, 0.62, 0.08), '#6B4A2F', x, 0.38, z));
    const rf = part(box(1.3, 0.07, 1.1), '#8A4A2A', -0.3, 0.72, -0.25);
    rf.rotation.x = 0.12;
    g.add(rf);
    const logs: [number, number][] = level >= 2 ? [[0.17, 0.52], [0.17, 0.72], [0.33, 0.62], [0.17, 0.32], [0.33, 0.42]] : [[0.17, 0.52], [0.17, 0.72], [0.33, 0.62]];
    for (const [y, z] of logs) {
      const log = part(cyl(0.09, 0.09, 0.8, 7), '#9A6A3E', 0.45, y, z);
      log.rotation.z = Math.PI / 2;
      g.add(log);
    }
    g.add(part(box(0.9, 0.1, 0.3), '#7A5233', -0.3, 0.22, 0.35));
    const sg = new Group();
    sg.position.set(-0.3, 0.36, 0.35);
    const saw = part(cyl(0.26, 0.26, 0.03, 16), '#BDBDBD');
    saw.rotation.x = Math.PI / 2;
    sg.add(saw);
    g.add(sg);
    info.spin = sg;
    info.spinSpeed = 6;
    if (level >= 2) g.add(pennant(level, 0.82, -0.78));
    return g;
  },
  muehle(info, level) {
    const g = new Group();
    g.add(part(cyl(0.24, 0.32, 0.85, 8), '#EBD9B4', 0, 0.425, 0));
    g.add(part(cone(0.36, 0.36, 8), '#A4532E', 0, 1.03, 0));
    g.add(part(box(0.16, 0.26, 0.03), '#5B3A22', 0, 0.13, 0.31));
    const blades = new Group();
    blades.position.set(0, 0.74, 0.33);
    for (let k = 0; k < 4; k++) {
      const arm = new Group();
      arm.rotation.z = (k * Math.PI) / 2;
      arm.add(part(box(0.07, 0.6, 0.02), '#7A5233', 0, 0.3, 0));
      arm.add(part(box(0.16, 0.44, 0.015), '#F6EBD3', 0.1, 0.36, 0.012));
      blades.add(arm);
    }
    const hub = part(cyl(0.05, 0.05, 0.06, 8), '#5B3A22');
    hub.rotation.x = Math.PI / 2;
    blades.add(hub);
    g.add(blades);
    info.spin = blades;
    info.spinSpeed = 1.2;
    if (level >= 2) g.add(pennant(level, 0.38, -0.38));
    return g;
  },
  steinbruch(_info, level) {
    const g = new Group();
    g.add(part(box(1.86, 0.05, 1.86), '#A39C90', 0, 0.025, 0));
    // Gestapelte Steinblöcke
    const blocks: [number, number, number][] = [[0.45, 0.13, 0.45], [0.75, 0.13, 0.45], [0.6, 0.37, 0.45], [0.45, 0.13, 0.75], [0.75, 0.13, 0.75]];
    if (level >= 2) blocks.push([0.6, 0.37, 0.75], [0.15, 0.13, 0.75], [0.15, 0.13, 0.45]);
    for (const [x, y, z] of blocks) g.add(part(box(0.26, 0.22, 0.26), '#B8B2A6', x, y, z));
    // Hebekran aus Holz
    g.add(part(box(0.08, 1.0, 0.08), '#6B4A2F', -0.6, 0.5, -0.6));
    const arm = part(box(1.0, 0.07, 0.07), '#7A5233', -0.2, 0.95, -0.6);
    arm.rotation.z = -0.15;
    g.add(arm);
    g.add(part(box(0.015, 0.5, 0.015), '#3B2A1C', 0.25, 0.63, -0.6));
    g.add(part(box(0.2, 0.16, 0.2), '#B8B2A6', 0.25, 0.32, -0.6));
    // Werkbank
    g.add(part(box(0.5, 0.06, 0.3), '#8B5E3C', -0.4, 0.3, 0.5));
    for (const [x, z] of [[-0.6, 0.4], [-0.2, 0.4], [-0.6, 0.6], [-0.2, 0.6]]) g.add(part(box(0.04, 0.3, 0.04), '#6B4A2F', x, 0.15, z));
    if (level >= 2) g.add(pennant(level, 0.82, -0.82));
    return g;
  },
  stall(info, level) {
    const g = new Group();
    // Boden: hinten fester Lehm, vorne die Koppel mit Gras
    g.add(part(box(1.86, 0.04, 0.8), '#A08A6A', 0, 0.02, -0.52));
    const grass = part(box(1.86, 0.03, 1.04), '#8DB256', 0, 0.015, 0.4);
    grass.castShadow = false;
    g.add(grass);
    // Stallgebäude an der Rückseite: Holzwände, offene Boxen nach vorne, Satteldach
    g.add(part(box(1.5, 0.42, 0.06), '#8B5E3C', 0, 0.21, -0.86));
    for (const x of [-0.75, -0.25, 0.25, 0.75]) g.add(part(box(0.06, 0.42, 0.56), '#7A5233', x, 0.21, -0.6));
    g.add(part(box(1.5, 0.06, 0.06), '#6B4A2F', 0, 0.42, -0.33));
    const rf = part(roof(0.72, 0.3, 1.62), '#9C5B3A', 0, 0.44, -0.6);
    rf.rotation.y = Math.PI / 2;
    g.add(rf);
    // Heu in den Boxen und ein Heuballen davor
    for (const x of [-0.5, 0, 0.5]) g.add(part(box(0.3, 0.06, 0.2), '#D9B85B', x, 0.06, -0.74));
    g.add(part(cyl(0.11, 0.11, 0.2, 8), '#D9B85B', -0.72, 0.11, -0.12).rotateZ(Math.PI / 2));
    // Tränke
    g.add(part(box(0.36, 0.1, 0.12), '#6B4A2F', 0.6, 0.06, -0.14));
    g.add(part(box(0.32, 0.02, 0.08), '#5E8FBF', 0.6, 0.11, -0.14));
    // Koppelzaun ringsum
    const rail = '#8B5E3C';
    for (const y of [0.12, 0.22]) {
      g.add(part(box(1.8, 0.03, 0.03), rail, 0, y, 0.9));
      for (const x of [-0.9, 0.9]) g.add(part(box(0.03, 0.03, 1.0), rail, x, y, 0.4));
    }
    for (const x of [-0.9, -0.45, 0.45, 0.9]) g.add(part(box(0.05, 0.27, 0.05), '#6B4A2F', x, 0.135, 0.9));
    for (const z of [-0.1, 0.4]) for (const x of [-0.9, 0.9]) g.add(part(box(0.05, 0.27, 0.05), '#6B4A2F', x, 0.135, z));
    const paddock = new Group();
    g.add(paddock);
    info.paddock = paddock;
    if (level >= 2) {
      // Größerer Stall: Sattelkammer an der Seite und ein Wimpel
      g.add(part(box(0.3, 0.34, 0.4), '#D8C3A0', 0.98, 0.17, -0.62));
      g.add(part(roof(0.46, 0.18, 0.44), '#9C5B3A', 0.98, 0.34, -0.62));
      g.add(pennant(level, -0.84, -0.9));
    }
    return g;
  },
  mine(info, level) {
    const g = new Group();
    const beam = '#6B4A2F';
    // Boden aus Geröll und festgetretener Erde; hinten lehnt die Mine an der Bergwand
    g.add(part(box(1.9, 0.04, 1.9), '#8F8172', 0, 0.02, 0));
    const rocks: [number, number, number, number, number, string][] = [
      [-0.72, 0.3, -0.74, 0.42, 1.25, '#8E8A80'],
      [0.72, 0.28, -0.76, 0.4, 1.15, '#7F7A70'],
      [-0.42, 0.72, -0.86, 0.34, 1, '#7F7A70'],
      [0.44, 0.74, -0.86, 0.33, 1, '#8E8A80'],
      [0, 0.98, -0.9, 0.34, 0.75, '#9C978C'],
      [-0.9, 0.12, -0.3, 0.2, 0.8, '#8E8A80'],
    ];
    rocks.forEach(([x, y, z, r, sy, color], i) => {
      const m = part(ico(r), color, x, y, z);
      m.scale.set(1, sy, 0.8);
      m.rotation.y = i * 1.3;
      g.add(m);
    });
    // Stolleneingang: dunkle Öffnung im Fels, gestützt von zwei Pfosten und einem Querbalken
    const hole = part(box(0.44, 0.54, 0.06), '#17110D', 0, 0.29, -0.66);
    hole.castShadow = false;
    g.add(hole);
    for (const x of [-0.25, 0.25]) g.add(part(box(0.08, 0.6, 0.08), beam, x, 0.3, -0.6));
    g.add(part(box(0.68, 0.09, 0.11), '#7A5233', 0, 0.62, -0.6));
    if (level >= 2) for (const x of [-0.25, 0.25]) g.add(part(box(0.07, 0.07, 0.24), beam, x, 0.5, -0.5));
    // Kleines Vordach über dem Eingang
    const rf = part(box(0.84, 0.04, 0.36), '#8A4A2A', 0, 0.72, -0.48);
    rf.rotation.x = 0.35;
    g.add(rf);
    // Laterne am Pfosten (flackert, siehe View)
    g.add(part(box(0.04, 0.52, 0.04), beam, 0.44, 0.26, -0.4));
    g.add(part(box(0.12, 0.03, 0.03), beam, 0.4, 0.5, -0.4));
    const lamp = part(box(0.07, 0.09, 0.07), glowMat, 0.36, 0.44, -0.4);
    lamp.castShadow = false;
    g.add(lamp);
    info.glow = lamp;
    // Schienen aus dem Stollen nach vorne, mit Schwellen
    for (let z = -0.52; z < 0.95; z += 0.19) g.add(part(box(0.3, 0.025, 0.06), '#7A5233', 0, 0.045, z));
    for (const x of [-0.09, 0.09]) g.add(part(box(0.025, 0.025, 1.6), '#55504A', x, 0.065, 0.15));
    // Lore mit Eisenerz auf den Schienen
    const cart = (z: number, ore: string): Group => {
      const c = new Group();
      c.position.set(0, 0, z);
      c.add(part(box(0.28, 0.15, 0.34), '#6B4A2F', 0, 0.17, 0));
      c.add(part(box(0.3, 0.03, 0.36), '#4B4B50', 0, 0.22, 0));
      for (const [x, dz] of [[-0.15, -0.11], [0.15, -0.11], [-0.15, 0.11], [0.15, 0.11]]) {
        const wheel = part(cyl(0.05, 0.05, 0.03, 8), '#3B3B40', x, 0.07, dz);
        wheel.rotation.z = Math.PI / 2;
        c.add(wheel);
      }
      const load = part(ico(0.13), ore, 0, 0.26, 0);
      load.scale.set(1, 0.55, 1.15);
      c.add(load);
      return c;
    };
    g.add(cart(0.3, '#9A5B3E'));
    if (level >= 2) g.add(cart(-0.2, '#2E2C2C'));
    // Haufen: Eisenerz rechts, Kohle links
    const heap = (x: number, z: number, color: string, bits: string): void => {
      const m = part(ico(0.24), color, x, 0.08, z);
      m.scale.set(1, 0.5, 0.9);
      g.add(m);
      for (const [dx, dz] of [[0.2, 0.12], [-0.16, 0.18], [0.05, -0.2]]) g.add(part(ico(0.06), bits, x + dx, 0.05, z + dz));
    };
    heap(0.62, 0.5, '#9A5B3E', '#7A4530');
    heap(-0.62, 0.5, '#2E2C2C', '#1E1D1D');
    // Spitzhacke am Kohlehaufen
    const pick = new Group();
    pick.position.set(-0.36, 0.16, 0.28);
    pick.rotation.z = 0.5;
    pick.add(part(box(0.025, 0.32, 0.025), '#7A5233', 0, 0, 0));
    pick.add(part(box(0.2, 0.03, 0.03), '#6E6E76', 0, 0.15, 0));
    g.add(pick);
    if (level >= 2) g.add(pennant(level, 0.86, 0.86));
    return g;
  },
  bogenturm(info, level) {
    const g = new Group();
    const stone = '#A29B8E';
    const dark = '#7F786D';
    const wood = '#7A5233';
    // Gemauerter Sockel, auf Stufe 2 höher und mit Eisenbändern
    const h = level >= 2 ? 1.08 : 0.82;
    g.add(part(box(0.78, 0.06, 0.78), '#8C857A', 0, 0.03, 0));
    g.add(part(box(0.68, h, 0.68), stone, 0, h / 2, 0));
    // Einzelne Steine heben sich ab
    const blocks: [number, number, number, number][] = [
      [-0.2, 0.18, 0.341, 0.16],
      [0.18, 0.42, 0.341, 0.2],
      [-0.12, 0.64, 0.341, 0.14],
      [0.341, 0.3, -0.15, 0.18],
      [-0.341, 0.52, 0.12, 0.16],
      [0.341, 0.66, 0.18, 0.12],
    ];
    for (const [x, y, z, w] of blocks) {
      if (y > h - 0.1) continue;
      const side = Math.abs(x) > 0.34;
      g.add(part(box(side ? 0.012 : w, 0.08, side ? w : 0.012), dark, x, y, z));
    }
    // Tür vorne und Schießscharten an den Seiten
    g.add(part(box(0.2, 0.34, 0.03), '#3A2A1C', 0, 0.2, 0.34));
    g.add(part(box(0.24, 0.04, 0.035), wood, 0, 0.38, 0.342));
    for (const [x, z, w, d] of [[0.342, 0, 0.012, 0.05], [-0.342, 0, 0.012, 0.05], [0, -0.342, 0.05, 0.012]] as const) {
      g.add(part(box(w, 0.16, d), '#2B1D12', x, h * 0.62, z));
    }
    if (level >= 2) for (const y of [0.3, h - 0.12]) g.add(part(box(0.7, 0.035, 0.7), '#4B4B50', 0, y, 0));
    // Oben: vorkragende Plattform mit Zinnen; der Schütze steht frei und ist gut zu sehen
    g.add(part(box(0.9, 0.08, 0.9), '#8B6A44', 0, h + 0.04, 0));
    for (const [x, z] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
      const brace = part(box(0.06, 0.2, 0.06), wood, x * 0.85, h - 0.08, z * 0.85);
      brace.rotation.set(z > 0 ? 0.5 : -0.5, 0, x > 0 ? -0.5 : 0.5);
      g.add(brace);
    }
    const y = h + 0.08;
    for (let i = 0; i < 4; i++) {
      const side = new Group();
      side.rotation.y = (i * Math.PI) / 2;
      side.add(part(box(0.9, 0.09, 0.07), stone, 0, y + 0.045, 0.415));
      for (const x of [-0.36, 0, 0.36]) side.add(part(box(0.16, 0.14, 0.07), stone, x, y + 0.16, 0.415));
      g.add(side);
    }
    // Der Schütze auf einer Drehscheibe: Sie dreht sich zum Ziel
    const turret = new Group();
    turret.position.y = y;
    const archer = makeArcher();
    showArcherRank(archer, level >= 2 ? 2 : 1);
    archer.root.scale.setScalar(1.12);
    turret.add(archer.root);
    g.add(turret);
    info.turret = turret;
    info.archer = archer;
    // Fahne an einer Ecke; auf Stufe 2 mit Wimpel der Stufe
    const flag = new Group();
    flag.position.set(-0.36, y, -0.36);
    flag.add(part(cyl(0.015, 0.018, 0.62, 5), wood, 0, 0.31, 0));
    const cloth = new Group();
    cloth.position.set(0, 0.55, 0);
    cloth.add(part(box(0.22, 0.13, 0.012), level >= 2 ? PENNANT[Math.min(level, PENNANT.length + 1) - 2] : '#8E2F2F', 0.11, 0, 0));
    flag.add(cloth);
    g.add(flag);
    info.flag = cloth;
    return g;
  },
  katapult(info, level) {
    const g = new Group();
    const wood = '#7A5233';
    const light = '#9A7148';
    const iron = '#4B4B50';
    // Gestampfter Platz mit einem Haufen Wurfsteine
    const ground = part(box(1.86, 0.03, 1.86), '#A8946E', 0, 0.015, 0);
    ground.castShadow = false;
    g.add(ground);
    const rocks: [number, number, number][] = [
      [0.66, 0.62, 0.12],
      [0.5, 0.72, 0.1],
      [0.74, 0.46, 0.09],
      [0.6, 0.55, 0.08],
      [-0.7, 0.66, 0.1],
    ];
    rocks.forEach(([x, z, r], i) => g.add(part(ico(r), i % 2 ? '#8E8A80' : '#9E9A8F', x, r * 0.7, z)));
    // Fahrgestell mit vier Rädern
    const wheelR = level >= 2 ? 0.22 : 0.19;
    for (const x of [-0.42, 0.42]) g.add(part(box(0.11, 0.11, 1.3), wood, x, wheelR, 0));
    for (const z of [-0.5, 0.5]) g.add(part(box(0.96, 0.09, 0.09), wood, 0, wheelR, z));
    for (const x of [-0.52, 0.52]) {
      for (const z of [-0.42, 0.42]) {
        const wheel = part(cyl(wheelR, wheelR, 0.07, 12), '#6B4A2F', x, wheelR, z);
        wheel.rotation.z = Math.PI / 2;
        g.add(wheel);
        const hub = part(cyl(0.05, 0.05, 0.09, 6), iron, x, wheelR, z);
        hub.rotation.z = Math.PI / 2;
        g.add(hub);
      }
    }
    // Drehscheibe mit Gestell, Achse und Wurfarm: Sie dreht sich zum Ziel
    const turret = new Group();
    turret.position.y = wheelR + 0.06;
    turret.add(part(box(0.78, 0.05, 1.1), light, 0, 0, 0));
    for (const x of [-0.3, 0.3]) {
      turret.add(part(box(0.09, 0.72, 0.09), wood, x, 0.38, 0.12));
      const strut = part(box(0.07, 0.62, 0.07), wood, x, 0.3, -0.12);
      strut.rotation.x = -0.55;
      turret.add(strut);
    }
    // Anschlag oben, an den der Arm beim Wurf schlägt (gepolstert)
    turret.add(part(box(0.7, 0.09, 0.09), wood, 0, 0.72, 0.12));
    turret.add(part(box(0.3, 0.1, 0.1), '#B89A6A', 0, 0.72, 0.15));
    // Achse mit Seilbündel unten hinten, Winde ganz hinten
    const axle = part(cyl(0.05, 0.05, 0.62, 8), iron, 0, 0.12, -0.2);
    axle.rotation.z = Math.PI / 2;
    turret.add(axle);
    const rope = part(cyl(0.09, 0.09, 0.28, 10), '#C8B08A', 0, 0.12, -0.2);
    rope.rotation.z = Math.PI / 2;
    turret.add(rope);
    const winch = part(cyl(0.05, 0.05, 0.5, 8), wood, 0, 0.14, -0.48);
    winch.rotation.z = Math.PI / 2;
    turret.add(winch);
    for (const x of [-0.27, 0.27]) turret.add(part(box(0.03, 0.16, 0.03), wood, x, 0.14, -0.48));
    const arm = new Group();
    arm.position.set(0, 0.12, -0.2);
    arm.add(part(box(0.07, 0.95, 0.07), light, 0, 0.47, 0));
    arm.add(part(cyl(0.12, 0.07, 0.07, 10), wood, 0, 0.95, 0.02));
    if (level >= 2) for (const y of [0.3, 0.6]) arm.add(part(box(0.085, 0.03, 0.085), iron, 0, y, 0));
    const ball = part(ico(0.085), '#8E8A80', 0, 1.0, 0.03);
    arm.add(ball);
    arm.rotation.x = CATAPULT_REST;
    turret.add(arm);
    g.add(turret);
    info.turret = turret;
    info.throwArm = arm;
    info.stone = ball;
    if (level >= 2) {
      for (const x of [-0.42, 0.42]) for (const z of [-0.5, 0.5]) g.add(part(box(0.13, 0.13, 0.03), iron, x, wheelR, z));
      g.add(pennant(level, -0.78, -0.78));
    }
    return g;
  },
  hafen(info, level) {
    const g = new Group();
    const plank = '#7A5A3C';
    const dark = '#4A3524';
    const stone = '#9A948A';
    const wall = '#D9C49A';
    const tiles = '#6E4A35';
    // Boden aus Erde, vorne die Kaimauer am Wasser (+z) mit zwei Pollern
    g.add(part(box(1.94, 0.04, 1.94), '#9C8A70', 0, 0.02, 0));
    g.add(part(box(1.94, 0.12, 0.12), stone, 0, 0.05, 0.91));
    for (const x of [-0.82, 0.82]) {
      g.add(part(cyl(0.045, 0.055, 0.14, 7), dark, x, 0.17, 0.9));
      g.add(part(cyl(0.06, 0.06, 0.02, 7), dark, x, 0.24, 0.9));
    }
    // Werkhalle hinten: Fachwerk, Satteldach längs und ein großes Tor zur Helling
    g.add(part(box(1.8, 0.44, 0.48), wall, 0, 0.24, -0.7));
    const front = -0.455;
    for (const x of [-0.88, -0.5, 0.5, 0.88]) g.add(part(box(0.045, 0.44, 0.02), dark, x, 0.24, front));
    g.add(part(box(1.82, 0.04, 0.02), dark, 0, 0.44, front));
    for (const [x, r] of [[-0.69, 0.7], [0.69, -0.7]]) {
      const brace = part(box(0.03, 0.42, 0.02), dark, x, 0.24, front + 0.002);
      brace.rotation.z = r;
      g.add(brace);
    }
    g.add(part(box(0.62, 0.38, 0.03), '#3B2A1C', 0, 0.21, front + 0.01));
    for (const x of [-0.16, 0.16]) g.add(part(box(0.02, 0.36, 0.02), '#6B4A2F', x, 0.2, front + 0.03));
    const rf = part(roof(0.66, 0.36, 1.92), tiles, 0, 0.46, -0.7);
    rf.rotation.y = Math.PI / 2;
    g.add(rf);
    g.add(part(box(1.94, 0.04, 0.04), '#4A3226', 0, 0.82, -0.7));
    // Ein Anker lehnt an der Halle
    g.add(part(box(0.03, 0.26, 0.03), '#55504A', -0.7, 0.15, front + 0.05));
    g.add(part(box(0.16, 0.03, 0.03), '#55504A', -0.7, 0.04, front + 0.05));
    g.add(part(box(0.1, 0.02, 0.02), '#55504A', -0.7, 0.26, front + 0.05));
    // Helling: zwei Gleitbalken mit Querhölzern, die schräg ins Wasser führen
    const tilt = 0.06;
    for (const x of [-0.2, 0.2]) {
      const rail = part(box(0.05, 0.05, 1.7), dark, x, 0.045, 0.5);
      rail.rotation.x = tilt;
      g.add(rail);
    }
    for (const z of [-0.2, 0.15, 0.5, 0.85, 1.2]) g.add(part(box(0.62, 0.03, 0.07), plank, 0, 0.03 - (z - 0.5) * tilt, z));
    const slip = new Group();
    slip.position.set(0, 0.08, 0.45);
    slip.rotation.x = tilt;
    info.slip = slip;
    g.add(slip);
    // Kran rechts vorne: Pfosten, schräger Ausleger und ein Balken am Seil
    g.add(part(box(0.07, 0.95, 0.07), dark, 0.72, 0.48, 0.45));
    g.add(part(box(0.16, 0.05, 0.16), dark, 0.72, 0.04, 0.45));
    const jib = part(box(0.05, 0.05, 0.62), plank, 0.62, 0.9, 0.62);
    jib.rotation.set(0.35, -0.45, 0);
    g.add(jib);
    g.add(part(box(0.008, 0.34, 0.008), '#CDBE93', 0.5, 0.86, 0.85));
    g.add(part(box(0.32, 0.05, 0.05), '#C8A06A', 0.5, 0.68, 0.85));
    const strut = part(box(0.035, 0.4, 0.035), dark, 0.72, 0.64, 0.6);
    strut.rotation.x = 0.7;
    g.add(strut);
    // Holzstapel links vorne und ein Teerkessel
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3 - i; k++) {
        const log = part(cyl(0.05, 0.05, 0.5, 7), i % 2 ? '#8B5E3C' : '#9A6A3E', -0.72, 0.07 + i * 0.085, 0.12 + (k - (2 - i) / 2) * 0.1);
        log.rotation.x = Math.PI / 2;
        log.rotation.z = Math.PI / 2;
        g.add(log);
      }
    }
    for (let i = 0; i < 3; i++) g.add(part(box(0.5, 0.025, 0.09), i % 2 ? '#B8905E' : '#C8A06A', -0.66, 0.055 + i * 0.026, 0.58));
    g.add(part(cyl(0.09, 0.07, 0.12, 8), '#2B2826', -0.4, 0.1, -0.25));
    g.add(part(cyl(0.095, 0.095, 0.015, 8), '#111111', -0.4, 0.165, -0.25));
    for (const x of [-0.49, -0.31]) g.add(part(box(0.02, 0.1, 0.02), '#55504A', x, 0.05, -0.25));
    // Seilrollen am Kai
    for (const x of [0.4, 0.88]) {
      const coil = part(cyl(0.07, 0.07, 0.04, 9), '#CDBE93', x, 0.06, 0.15);
      g.add(coil);
      g.add(part(cyl(0.03, 0.03, 0.045, 7), '#9C8A70', x, 0.065, 0.15));
    }
    if (level >= 2) {
      // Zweiter Ausleger auf dem Dach, Schnitzwerk am Tor und der Wimpel der Stufe
      g.add(part(box(0.06, 0.12, 0.06), '#E8C547', 0, 0.48, front + 0.03));
      g.add(part(box(0.26, 0.04, 0.03), '#B23A2E', 0, 0.44, front + 0.025));
      for (let i = 0; i < 4; i++) g.add(part(box(0.09, 0.09, 0.09), i % 2 ? '#B9A27A' : '#9A7A52', 0.32 + (i % 2) * 0.1, 0.05 + Math.floor(i / 2) * 0.09, -0.22));
      g.add(pennant(level, -0.9, -0.3));
    }
    return g;
  },
  spaeherturm(_info, level) {
    const g = new Group();
    const post = '#6B4A2F';
    const beam = '#8B5E3C';
    // Stufe 2: gemauerter Sockel, der Turm wird höher
    const base = level >= 2 ? 0.24 : 0;
    if (base) g.add(part(box(0.76, base, 0.76), '#A9A49A', 0, base / 2, 0));
    const top = base + 1.15;
    // Vier Pfosten, nach oben etwas enger
    for (const [x, z] of [[-0.28, -0.28], [0.28, -0.28], [-0.28, 0.28], [0.28, 0.28]]) {
      const leg = part(box(0.07, top - base, 0.07), post, x, base + (top - base) / 2, z);
      leg.rotation.z = x > 0 ? 0.03 : -0.03;
      leg.rotation.x = z > 0 ? -0.03 : 0.03;
      g.add(leg);
    }
    // Querstreben an den Seiten
    for (const y of [base + 0.35, base + 0.75]) {
      for (const z of [-0.28, 0.28]) g.add(part(box(0.56, 0.04, 0.04), beam, 0, y, z));
      for (const x of [-0.28, 0.28]) g.add(part(box(0.04, 0.04, 0.56), beam, x, y, 0));
    }
    // Leiter vorne
    for (const x of [-0.08, 0.08]) g.add(part(box(0.03, top - base, 0.03), beam, x, base + (top - base) / 2, 0.34));
    for (let y = base + 0.12; y < top; y += 0.16) g.add(part(box(0.18, 0.02, 0.02), beam, 0, y, 0.34));
    // Plattform mit Geländer
    g.add(part(box(0.78, 0.06, 0.78), '#A07A4F', 0, top, 0));
    for (const [x, z, w, d] of [[0, -0.37, 0.78, 0.03], [0, 0.37, 0.78, 0.03], [-0.37, 0, 0.03, 0.78], [0.37, 0, 0.03, 0.78]] as const) {
      g.add(part(box(w, 0.03, d), beam, x, top + 0.18, z));
    }
    // Dach auf vier kurzen Pfosten
    for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) g.add(part(box(0.04, 0.34, 0.04), post, x, top + 0.17, z));
    const cap = part(cone(0.62, 0.36, 4), '#4F6B45', 0, top + 0.52, 0);
    cap.rotation.y = Math.PI / 4;
    g.add(cap);
    // Fahne oben, mit Stufe 2 ein Wimpel am Sockel
    g.add(part(cyl(0.015, 0.015, 0.3, 5), post, 0, top + 0.82, 0));
    g.add(part(box(0.18, 0.1, 0.012), '#2F5E8E', 0.09, top + 0.9, 0));
    if (level >= 2) g.add(pennant(level, -0.42, 0.42));
    return g;
  },
};

/** Plätze der Pferde auf der Koppel des Stalls (Mitte des Stalls = 0, 0) */
export const PADDOCK_SPOTS: [x: number, z: number, rot: number][] = [
  [-0.5, 0.35, 0.6],
  [0.15, 0.6, -0.9],
  [0.55, 0.25, 2.4],
  [-0.15, 0.05, -2.2],
  [-0.6, 0.72, 1.6],
];

/** Platzhalter für Gebäude, die noch kein eigenes Modell haben */
function makePlaceholder(type: BuildingType): Group {
  const d = BUILDINGS[type];
  const g = new Group();
  g.add(part(box(d.w * 0.8, 0.5, d.h * 0.8), '#B8AFA0', 0, 0.25, 0));
  return g;
}

export function makeBuilding(type: BuildingType, level = 1): { model: Group; info: ModelInfo } {
  const info: ModelInfo = {};
  const make = MAKERS[type];
  return { model: make ? make(info, level) : makePlaceholder(type), info };
}

/** Höhe des Baugerüsts je Gebäude; beim Aufwerten etwas höher, weil das Gebäude wächst */
const SCAFFOLD_HEIGHT: Partial<Record<BuildingType, number>> = { haus: 0.95, feld: 0.15, lager: 0.9, brunnen: 0.85, saege: 0.85, muehle: 1.25, steinbruch: 1.05, markt: 0.95, baeckerei: 1.05, schmiede: 1.0, kaserne: 1.15, uebungsplatz: 0.5, zunfthaus: 1.2, fischerhuette: 0.85, jaegerhuette: 0.9, stall: 0.85, spaeherturm: 1.7, mine: 0.9, bogenturm: 1.4, katapult: 0.8, hafen: 1.0 };
const SCAFFOLD_UPGRADE_EXTRA: Partial<Record<BuildingType, number>> = { haus: 0.4, feld: 0.15 };
const scaffoldMat = new LineBasicMaterial({ color: '#4A3524' });

export function makeScaffold(type: BuildingType, upgrade = false): LineSegments {
  const d = BUILDINGS[type];
  const h = (SCAFFOLD_HEIGHT[type] ?? 0.9) + (upgrade ? (SCAFFOLD_UPGRADE_EXTRA[type] ?? 0.1) : 0);
  const l = new LineSegments(geo(`s${type}${h}`, () => new EdgesGeometry(new BoxGeometry(d.w * 0.96, h, d.h * 0.96))), scaffoldMat);
  l.position.y = h / 2;
  return l;
}

/** Baustelle: festgestampfter Boden und ein Stapel Bretter */
export function makeSite(type: BuildingType): Group {
  const d = BUILDINGS[type];
  const g = new Group();
  const plate = part(box(d.w * 0.92, 0.025, d.h * 0.92), '#9C7A55', 0, 0.0125, 0);
  plate.castShadow = false;
  g.add(plate);
  const px = d.w * 0.46 - 0.12;
  const pz = d.h * 0.46 - 0.1;
  for (let i = 0; i < 3; i++) g.add(part(box(0.38, 0.035, 0.08), i % 2 ? '#B8905E' : '#C8A06A', px - 0.12, 0.04 + i * 0.035, pz - i * 0.02));
  return g;
}

/** Rahmen auf dem Boden, der etwas markiert (w × h Felder) */
export function frameGeometry(w: number, h: number): BufferGeometry {
  return geo(`f${w},${h}`, () => {
    const t = 0.07;
    const s = new Shape();
    s.moveTo(-w / 2, -h / 2);
    s.lineTo(w / 2, -h / 2);
    s.lineTo(w / 2, h / 2);
    s.lineTo(-w / 2, h / 2);
    s.closePath();
    const hole = new Shape();
    hole.moveTo(-w / 2 + t, -h / 2 + t);
    hole.lineTo(-w / 2 + t, h / 2 - t);
    hole.lineTo(w / 2 - t, h / 2 - t);
    hole.lineTo(w / 2 - t, -h / 2 + t);
    hole.closePath();
    s.holes.push(hole);
    const g = new ShapeGeometry(s);
    g.rotateX(-Math.PI / 2);
    return g;
  });
}

/* ---------- Bewohner ---------- */

const SHIRTS = ['#2F4F7F', '#7F2F2F', '#4F6F2F', '#6F4F8F', '#8F6F2F'];
/** Kragen je Stufe im Beruf: Lehrling ohne, Geselle Silber, Meister Gold */
const RANK_COLLAR = [null, '#C9CDD2', '#E8C547'];

/** Wie ein Bewohner aussieht: Helfer in bunten Hemden, Leute mit Beruf in ihrer Arbeitskleidung */
export interface VillagerLook {
  job?: JobKind;
  /** Stufe im Beruf (Index in JOB_RANKS) */
  rank?: number;
  /** Frau: Rock und Zopf */
  f?: boolean;
}

/** Bootssteg mit kleinem Ruderboot; beginnt am Ursprung und führt nach +z aufs Wasser */
export function makeJetty(): Group {
  const g = new Group();
  const len = 0.95;
  for (let k = 0; k < 6; k++) g.add(part(box(0.36, 0.03, 0.13), '#8A6542', 0, 0.07, 0.08 + k * 0.155));
  for (const x of [-0.16, 0.16]) {
    for (const z of [0.3, len - 0.05]) g.add(part(box(0.05, 0.16, 0.05), '#5B3A22', x, 0, z));
  }
  const boat = new Group();
  boat.position.set(-0.42, 0.02, 0.62);
  boat.add(part(box(0.2, 0.08, 0.5), '#7A5233', 0, 0.03, 0));
  boat.add(part(box(0.14, 0.02, 0.42), '#5B3A22', 0, 0.075, 0));
  boat.add(part(box(0.2, 0.02, 0.06), '#A07A4F', 0, 0.08, 0.05));
  const bow = part(cone(0.1, 0.16, 4), '#7A5233', 0, 0.03, 0.31);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.scale.set(1, 1, 0.55);
  boat.add(bow);
  const oar = part(box(0.02, 0.02, 0.4), '#A07A4F', 0.06, 0.1, -0.02);
  oar.rotation.y = 0.3;
  boat.add(oar);
  g.add(boat);
  return g;
}

/** Neigung der Angelrute in der Hand (zur Rechnung, damit die Schnur senkrecht hängt) */
export const ROD_TILT = 1.75;

/** Werkzeug am rechten Arm: Axt, Heugabel, Spitzhacke oder Angelrute */
function tool(job: JobKind): Group | null {
  if (job === 'baecker') return null;
  const t = new Group();
  if (job === 'fischer') {
    // Rute nach vorn; Schnur und Pose (name 'line') hängen nur beim Angeln an der Spitze
    const rod = new Group();
    rod.name = 'rod';
    rod.position.set(0, -0.15, 0);
    rod.rotation.x = ROD_TILT;
    rod.add(part(cyl(0.011, 0.02, 0.62, 5), '#5B3A22', 0, 0.31, 0));
    rod.add(part(cyl(0.022, 0.022, 0.04, 6), '#55504A', 0, 0.08, 0.02));
    const line = new Group();
    line.name = 'line';
    line.position.set(0, 0.62, 0);
    line.add(part(box(0.009, 0.5, 0.009), '#F4F1E6', 0, -0.25, 0));
    line.add(part(ico(0.04), '#D2412F', 0, -0.5, 0));
    line.visible = false;
    rod.add(line);
    t.add(rod);
    return t;
  }
  if (job === 'jaeger') {
    // Langbogen, an der Mitte gefasst, mit Sehne
    const bow = new Group();
    bow.position.set(0, -0.17, 0.02);
    // Die Wurfarme biegen sich vom Griff zur Sehne hin, die Sehne liegt hinten
    for (const [y, r] of [[0.11, -0.22], [-0.11, 0.22]] as const) {
      const limb = part(box(0.018, 0.23, 0.022), '#6B4A2F', 0, y, -0.025);
      limb.rotation.x = r;
      bow.add(limb);
    }
    bow.add(part(box(0.026, 0.06, 0.03), '#3E2A1E', 0, 0, 0));
    bow.add(part(box(0.006, 0.44, 0.006), '#E8E4D8', 0, 0, -0.05));
    t.add(bow);
    return t;
  }
  if (job === 'kundschafter') {
    // Fernrohr aus Messing
    t.add(part(cyl(0.022, 0.03, 0.2, 7), '#C9A04A', 0, -0.17, 0.02));
    t.add(part(cyl(0.032, 0.032, 0.03, 7), '#8A6A2A', 0, -0.27, 0.02));
    return t;
  }
  if (job === 'schmied') {
    // Schmiedehammer: kurzer Stiel, schwerer Kopf
    t.add(part(box(0.022, 0.18, 0.022), '#7A5233', 0, -0.18, 0));
    t.add(part(box(0.05, 0.055, 0.11), '#4B4B50', 0, -0.28, 0.02));
    return t;
  }
  if (job === 'schiffsbauer') {
    // Dechsel: Stiel mit einer quer stehenden Klinge, mit der man Planken glatt haut
    t.add(part(box(0.022, 0.2, 0.022), '#7A5233', 0, -0.18, 0));
    const blade = part(box(0.05, 0.018, 0.1), '#8C9096', 0, -0.285, 0.04);
    blade.rotation.x = 0.35;
    t.add(blade);
    return t;
  }
  if (job === 'pferdeknecht') {
    // Striegelbürste mit kurzem Griff
    t.add(part(box(0.02, 0.1, 0.02), '#7A5233', 0, -0.14, 0));
    t.add(part(box(0.05, 0.035, 0.1), '#A0703F', 0, -0.2, 0.02));
    t.add(part(box(0.045, 0.02, 0.09), '#E2CD8A', 0, -0.225, 0.02));
    return t;
  }
  t.add(part(box(0.022, 0.22, 0.022), '#7A5233', 0, -0.2, 0));
  if (job === 'holzfaeller') t.add(part(box(0.02, 0.07, 0.09), '#8C9096', 0, -0.29, 0.045));
  else if (job === 'steinhauer') {
    const head = part(box(0.02, 0.025, 0.2), '#6E6E76', 0, -0.3, 0);
    head.rotation.x = 0.15;
    t.add(head);
  } else if (job === 'bergmann') {
    // Spitzhacke mit zwei gebogenen Spitzen
    for (const [z, r] of [[0.055, -0.35], [-0.055, 0.35]] as const) {
      const half = part(box(0.022, 0.026, 0.12), '#6E6E76', 0, -0.31 + Math.abs(r) * 0.03, z);
      half.rotation.x = r;
      t.add(half);
    }
  } else {
    t.add(part(box(0.02, 0.02, 0.08), '#8C9096', 0, -0.31, 0));
    for (const z of [-0.03, 0, 0.03]) t.add(part(box(0.012, 0.06, 0.012), '#8C9096', 0, -0.35, z));
  }
  return t;
}

/** Kopfbedeckung je Beruf */
function headwear(body: Group, job: JobKind | undefined, color: string): void {
  if (job === 'holzfaeller') {
    body.add(part(cone(0.1, 0.16, 7), '#3F6230', 0, 0.47, -0.01));
    body.add(part(box(0.15, 0.05, 0.1), '#3F6230', 0, 0.3, -0.04));
  } else if (job === 'bauer') {
    body.add(part(cyl(0.17, 0.17, 0.015, 10), '#E2C56A', 0, 0.42, 0));
    body.add(part(cone(0.085, 0.09, 8), '#D9B44A', 0, 0.47, 0));
  } else if (job === 'steinhauer') {
    body.add(part(geo('cap', () => new SphereGeometry(0.09, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2)), '#55525C', 0, 0.38, 0));
    body.add(part(box(0.1, 0.015, 0.06), '#55525C', 0, 0.385, 0.08));
  } else if (job === 'fischer') {
    // Gestrickte Mütze mit Bommel
    body.add(part(cyl(0.088, 0.09, 0.07, 8), '#2F4C66', 0, 0.42, 0));
    body.add(part(geo('cap', () => new SphereGeometry(0.09, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2)), '#2F4C66', 0, 0.45, 0));
    body.add(part(ico(0.03), '#E8E4D8', 0, 0.55, 0));
  } else if (job === 'pferdeknecht') {
    // Flache Schirmmütze
    body.add(part(cyl(0.09, 0.09, 0.05, 8), '#5B3A22', 0, 0.43, 0));
    body.add(part(box(0.1, 0.015, 0.07), '#5B3A22', 0, 0.41, 0.08));
  } else if (job === 'kundschafter') {
    // Kapuze mit Feder
    body.add(part(cone(0.105, 0.2, 7), '#2F4A36', 0, 0.45, -0.015));
    const feather = part(box(0.015, 0.14, 0.03), '#C9452F', 0.07, 0.5, -0.03);
    feather.rotation.z = -0.4;
    body.add(feather);
  } else if (job === 'bergmann') {
    // Schachthut aus Filz mit einer kleinen Grubenlampe vorne
    body.add(part(cyl(0.085, 0.095, 0.1, 8), '#2B2826', 0, 0.45, 0));
    body.add(part(cyl(0.12, 0.12, 0.015, 10), '#2B2826', 0, 0.41, 0));
    const lamp = part(box(0.04, 0.045, 0.03), glowMat, 0, 0.44, 0.1);
    lamp.castShadow = false;
    body.add(lamp);
  } else if (job === 'jaeger') {
    // Filzhut mit breiter Krempe und einer Feder
    body.add(part(cyl(0.14, 0.14, 0.015, 10), '#3E4A2A', 0, 0.42, 0));
    body.add(part(cyl(0.065, 0.085, 0.1, 8), '#3E4A2A', 0, 0.47, 0));
    const feather = part(box(0.012, 0.13, 0.03), '#8C9096', -0.08, 0.5, -0.02);
    feather.rotation.z = 0.5;
    body.add(feather);
  } else if (job === 'schiffsbauer') {
    // Rote Wollmütze mit umgeschlagenem Rand
    body.add(part(cyl(0.09, 0.092, 0.035, 9), '#7E2F26', 0, 0.41, 0));
    const top = part(ico(0.085), '#9E3B2E', 0, 0.45, -0.01);
    top.scale.y = 0.75;
    body.add(top);
  } else if (job === 'schmied') {
    // Lederkappe
    body.add(part(geo('cap', () => new SphereGeometry(0.09, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2)), '#3E2A1E', 0, 0.39, 0));
  } else if (job === 'baecker') {
    body.add(part(cyl(0.075, 0.07, 0.08, 8), '#FAF6EC', 0, 0.45, 0));
    const puff = part(ico(0.09), '#FAF6EC', 0, 0.51, 0);
    puff.scale.y = 0.6;
    body.add(puff);
  } else body.add(part(cone(0.1, 0.1, 7), color, 0, 0.46, 0));
}

/**
 * Bewohner; der Körper sitzt in einer eigenen Gruppe, damit er wippen kann.
 * Wer einen Beruf hat, trägt Arbeitskleidung und hält sein Werkzeug am Arm (arm),
 * ab Geselle mit farbigem Kragen.
 */
export function makeVillager(seed: number, look: VillagerLook = {}): { root: Group; body: Group; arm: Group | null } {
  const root = new Group();
  const body = new Group();
  const { job, rank = 0, f } = look;
  const shirt = job ? JOB_COLORS[job] : SHIRTS[seed % SHIRTS.length];
  body.add(part(cyl(0.07, f ? 0.13 : 0.11, 0.28, 7), shirt, 0, 0.14, 0));
  if (job === 'baecker' || job === 'bauer') body.add(part(box(0.12, 0.16, 0.02), job === 'baecker' ? '#FAF6EC' : '#8B6A3E', 0, 0.12, f ? 0.105 : 0.095));
  if (job === 'holzfaeller' || job === 'steinhauer') body.add(part(box(0.15, 0.03, 0.15), '#4A3524', 0, 0.12, 0));
  // Fischer: Fischkorb auf dem Rücken
  if (job === 'fischer') body.add(part(box(0.13, 0.15, 0.08), '#B08B55', 0, 0.2, -0.11));
  // Pferdeknecht: Lederschürze; Kundschafter: Umhang und Tasche
  if (job === 'pferdeknecht') body.add(part(box(0.13, 0.17, 0.02), '#5B3A22', 0, 0.12, f ? 0.105 : 0.095));
  // Schmied: lange Lederschürze bis über die Brust; Bergmann: Arschleder hinten und ein Gürtel
  if (job === 'schmied') body.add(part(box(0.14, 0.24, 0.02), '#3E2A1E', 0, 0.15, f ? 0.105 : 0.093));
  // Schiffsbauer: kurze Lederschürze und ein Gürtel mit Nagelbeutel
  if (job === 'schiffsbauer') {
    body.add(part(box(0.13, 0.13, 0.02), '#8B6A3E', 0, 0.09, f ? 0.105 : 0.095));
    body.add(part(box(0.15, 0.03, 0.15), '#4A3524', 0, 0.15, 0));
    body.add(part(box(0.05, 0.06, 0.04), '#6B4A2F', 0.1, 0.11, 0.04));
  }
  if (job === 'bergmann') {
    body.add(part(box(0.16, 0.11, 0.02), '#3E2A1E', 0, 0.08, f ? -0.115 : -0.1));
    body.add(part(box(0.15, 0.03, 0.15), '#2B2826', 0, 0.13, 0));
  }
  if (job === 'kundschafter') {
    body.add(part(box(0.2, 0.24, 0.03), '#2F4A36', 0, 0.17, -0.1));
    body.add(part(box(0.07, 0.08, 0.05), '#8A5A34', -0.11, 0.1, 0.02));
  }
  // Jäger: Lederweste, Köcher mit Pfeilen auf dem Rücken und die Jagdbeute (name 'game'),
  // die er nur auf dem Heimweg über den Schultern trägt
  if (job === 'jaeger') {
    body.add(part(box(0.15, 0.15, 0.02), '#6B4A2F', 0, 0.16, f ? 0.105 : 0.095));
    const quiver = part(cyl(0.035, 0.03, 0.2, 6), '#5B3A22', 0.05, 0.22, -0.1);
    quiver.rotation.z = -0.35;
    body.add(quiver);
    for (const dx of [-0.012, 0.012]) {
      const fletch = part(box(0.012, 0.05, 0.012), '#E8E4D8', 0.1 + dx, 0.34, -0.1);
      fletch.rotation.z = -0.35;
      body.add(fletch);
    }
    const game = new Group();
    game.name = 'game';
    // Ein Reh quer über den Schultern hinter dem Kopf: Rumpf, heller Bauch, Kopf mit Ohren, die Läufe vorn gebunden
    game.add(part(box(0.44, 0.1, 0.11), '#9A6B42', 0, 0.31, -0.1));
    game.add(part(box(0.3, 0.04, 0.09), '#E2CDA8', 0, 0.26, -0.1));
    game.add(part(box(0.09, 0.08, 0.08), '#8A5E3A', -0.26, 0.33, -0.08));
    for (const dz of [-0.025, 0.025]) game.add(part(box(0.02, 0.05, 0.02), '#7A5233', -0.28, 0.39, -0.08 + dz));
    for (const x of [-0.13, 0.15]) game.add(part(box(0.025, 0.13, 0.025), '#7A5233', x, 0.26, 0.04));
    game.visible = false;
    body.add(game);
  }
  const collar = RANK_COLLAR[job ? rank : 0];
  if (collar) body.add(part(cyl(0.075, 0.08, 0.03, 8), collar, 0, 0.28, 0));
  body.add(part(geo('head', () => new SphereGeometry(0.085, 8, 6)), '#F1D2B0', 0, 0.36, 0));
  if (f) body.add(part(box(0.04, 0.16, 0.04), '#8A5A34', 0, 0.3, -0.08));
  headwear(body, job, '#6B4A2F');
  let arm: Group | null = null;
  const held = job ? tool(job) : null;
  if (held) {
    arm = new Group();
    arm.position.set(0.1, 0.26, 0);
    arm.add(part(box(0.045, 0.14, 0.045), shirt, 0, -0.06, 0));
    arm.add(held);
    body.add(arm);
  }
  root.add(body);
  return { root, body, arm };
}

/**
 * Baumeister: orangefarbener Kittel, Lederschürze, gelber Hut mit Krempe
 * und ein Hammer am Arm. Der Arm dreht sich an der Schulter (Hämmern),
 * das Brett auf der Schulter trägt er nur auf dem Weg zur Baustelle.
 */
export function makeBuilder(): { root: Group; body: Group; arm: Group; plank: Mesh } {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.075, 0.115, 0.28, 7), '#D9822B', 0, 0.14, 0));
  body.add(part(box(0.12, 0.17, 0.02), '#6B4A2F', 0, 0.12, 0.1));
  body.add(part(geo('head', () => new SphereGeometry(0.085, 8, 6)), '#F1D2B0', 0, 0.36, 0));
  body.add(part(cyl(0.15, 0.15, 0.02, 10), '#E8C547', 0, 0.42, 0));
  body.add(part(cyl(0.07, 0.09, 0.09, 8), '#E8C547', 0, 0.47, 0));
  const arm = new Group();
  arm.position.set(0.1, 0.26, 0);
  arm.add(part(box(0.045, 0.14, 0.045), '#D9822B', 0, -0.06, 0));
  arm.add(part(box(0.022, 0.2, 0.022), '#7A5233', 0, -0.2, 0));
  arm.add(part(box(0.05, 0.05, 0.11), '#55504A', 0, -0.3, 0));
  body.add(arm);
  const plank = part(box(0.05, 0.03, 0.55), '#C8A06A', -0.1, 0.33, 0.02);
  body.add(plank);
  root.add(body);
  root.scale.setScalar(1.06);
  return { root, body, arm, plank };
}

/** Teile eines Soldaten, die sich je nach Rang zeigen */
export interface SoldierModel {
  root: Group;
  body: Group;
  /** Schwertarm, dreht sich an der Schulter */
  arm: Group;
  /** Übungsschwert aus Holz (Rekrut) und echtes Schwert (ab Kämpfer) */
  woodBlade: Mesh;
  steelBlade: Mesh;
  /** Schild am linken Arm (ab Kämpfer) */
  shield: Group;
  /** Roter Helmbusch (Veteran) */
  plume: Mesh;
  /** Eisenschwert aus der Schmiede: länger und heller, mit goldener Parierstange */
  forged: Group;
}

/**
 * Soldat: roter Waffenrock, Helm aus Eisen, Schwert am rechten Arm.
 * Rekruten üben mit Holzschwertern, Kämpfer tragen Schwert und Schild, Veteranen einen Helmbusch.
 */
export function makeSoldier(): SoldierModel {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.075, 0.115, 0.28, 7), '#8E2F2F', 0, 0.14, 0));
  body.add(part(box(0.16, 0.03, 0.17), '#4A3524', 0, 0.12, 0));
  body.add(part(geo('head', () => new SphereGeometry(0.085, 8, 6)), '#F1D2B0', 0, 0.36, 0));
  body.add(part(geo('helmet', () => new SphereGeometry(0.095, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2)), '#8C9096', 0, 0.38, 0));
  body.add(part(box(0.02, 0.07, 0.03), '#8C9096', 0, 0.36, 0.085));
  const plume = part(box(0.03, 0.065, 0.15), '#C0392B', 0, 0.49, -0.02);
  body.add(plume);
  const arm = new Group();
  arm.position.set(0.1, 0.26, 0);
  arm.add(part(box(0.045, 0.14, 0.045), '#8E2F2F', 0, -0.06, 0));
  arm.add(part(box(0.08, 0.025, 0.03), '#6B4A2F', 0, -0.14, 0.02));
  const woodBlade = part(box(0.026, 0.026, 0.26), '#9A6A3E', 0, -0.14, 0.15);
  const steelBlade = part(box(0.022, 0.03, 0.28), '#C9CDD2', 0, -0.14, 0.16);
  const forged = new Group();
  forged.add(part(box(0.024, 0.034, 0.34), '#EEF1F4', 0, -0.14, 0.19));
  forged.add(part(box(0.12, 0.03, 0.03), '#D9A93B', 0, -0.14, 0.03));
  arm.add(woodBlade, steelBlade, forged);
  body.add(arm);
  const shield = new Group();
  shield.position.set(-0.12, 0.2, 0.05);
  shield.add(part(cyl(0.085, 0.085, 0.025, 9), '#6B4A2F', 0, 0, 0).rotateZ(Math.PI / 2));
  shield.add(part(cyl(0.03, 0.03, 0.03, 6), '#8C9096', -0.012, 0, 0).rotateZ(Math.PI / 2));
  body.add(shield);
  root.add(body);
  root.scale.setScalar(1.06);
  showRank({ root, body, arm, woodBlade, steelBlade, shield, plume, forged }, 0);
  return { root, body, arm, woodBlade, steelBlade, shield, plume, forged };
}

/** Ausrüstung je Rang: 0 Rekrut, 1 Kämpfer, 2 Veteran; mit Eisenwaffe aus der Schmiede das Eisenschwert */
export function showRank(m: SoldierModel, rank: number, weapon = false): void {
  m.forged.visible = weapon;
  m.woodBlade.visible = rank < 1 && !weapon;
  m.steelBlade.visible = rank >= 1 && !weapon;
  m.shield.visible = rank >= 1;
  m.plume.visible = rank >= 2;
}

/** Teile eines Bogenschützen, die sich bewegen oder je nach Rang zeigen */
export interface ArcherModel {
  root: Group;
  body: Group;
  /** Bogenarm (links), dreht sich an der Schulter nach vorne zum Zielen */
  arm: Group;
  /** Hält den Bogen in der Hand und dreht ihn so, dass er immer aufrecht steht */
  bowPivot: Group;
  /** Zugarm (rechts), greift beim Zielen an die Sehne */
  drawArm: Group;
  /** Eingelegter Pfeil, rutscht beim Spannen zurück */
  nock: Mesh;
  /** Lederweste (ab Schütze) */
  vest: Mesh;
  /** Feder an der Kapuze (Meisterschütze) */
  feather: Mesh;
}

/** Halber Radius des Bogens: Von der Hand bis zur Sehne */
const BOW_R = 0.16;
/** So weit hängt der Bogenarm in Ruhe nach vorne */
const BOW_REST = 0.5;

/**
 * Bogenschütze: Waffenrock, grüne Kapuze, Köcher auf dem Rücken und ein Bogen in der linken Hand.
 * Der Jungschütze hat nur das Nötigste, der Schütze eine Lederweste, der Meisterschütze eine Feder.
 */
export function makeArcher(tunic = '#8E2F2F', hood = '#3F5A35'): ArcherModel {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.07, 0.11, 0.28, 7), tunic, 0, 0.14, 0));
  body.add(part(box(0.16, 0.03, 0.17), '#4A3524', 0, 0.12, 0));
  const vest = part(cyl(0.085, 0.1, 0.14, 7), '#6B4A2F', 0, 0.2, 0);
  body.add(vest);
  body.add(part(geo('head', () => new SphereGeometry(0.085, 8, 6)), '#F1D2B0', 0, 0.36, 0));
  body.add(part(cone(0.11, 0.17, 7), hood, 0, 0.48, -0.01));
  body.add(part(box(0.15, 0.05, 0.1), hood, 0, 0.3, -0.04));
  const feather = part(box(0.018, 0.16, 0.05), '#C0392B', 0.07, 0.5, -0.05);
  feather.rotation.z = -0.35;
  body.add(feather);
  // Köcher mit Pfeilen auf dem Rücken
  const quiver = new Group();
  quiver.position.set(0.05, 0.24, -0.1);
  quiver.rotation.z = 0.3;
  quiver.add(part(cyl(0.035, 0.03, 0.22, 6), '#6B4A2F', 0, 0, 0));
  for (const x of [-0.015, 0.015]) quiver.add(part(box(0.012, 0.06, 0.03), '#E8E0D0', x, 0.13, 0));
  body.add(quiver);
  // Bogenarm: Bogen an der Hand, die Sehne liegt auf der Seite des Schützen
  const arm = new Group();
  arm.position.set(-0.1, 0.26, 0);
  arm.add(part(box(0.045, 0.14, 0.045), tunic, 0, -0.06, 0));
  const bowPivot = new Group();
  bowPivot.position.set(0, -0.15, 0);
  const limb = new Mesh(geo('bow', () => new TorusGeometry(BOW_R, 0.014, 4, 12, Math.PI)), mat('#7A5233'));
  limb.castShadow = true;
  limb.position.y = BOW_R;
  limb.rotation.set(0, Math.PI / 2, Math.PI);
  bowPivot.add(limb);
  bowPivot.add(part(box(0.005, 0.005, BOW_R * 2), '#E8E0D0', 0, BOW_R, 0));
  const nock = part(box(0.012, 0.3, 0.012), '#D9C8A6', 0, BOW_R - 0.15, 0);
  const tip = part(box(0.024, 0.03, 0.024), '#55504A', 0, -0.15, 0);
  tip.name = 'tip';
  nock.add(tip);
  bowPivot.add(nock);
  arm.add(bowPivot);
  body.add(arm);
  const drawArm = new Group();
  drawArm.position.set(0.1, 0.26, 0);
  drawArm.add(part(box(0.045, 0.14, 0.045), tunic, 0, -0.06, 0));
  body.add(drawArm);
  root.add(body);
  root.scale.setScalar(1.06);
  const m = { root, body, arm, bowPivot, drawArm, nock, vest, feather };
  showArcherRank(m, 0);
  aimArcher(m, 0, 0, false);
  return m;
}

/** Ausrüstung je Rang: 0 Jungschütze, 1 Schütze, 2 Meisterschütze; Eisenpfeile haben helle Spitzen */
export function showArcherRank(m: ArcherModel, rank: number, weapon = false): void {
  m.vest.visible = rank >= 1;
  m.feather.visible = rank >= 2;
  const tip = m.nock.getObjectByName('tip') as Mesh | undefined;
  if (tip) tip.material = mat(weapon ? '#EEF1F4' : '#55504A');
}

/**
 * Haltung beim Schießen: aim 0 = Bogen locker in der Hand, 1 = Arm nach vorne gestreckt;
 * pull 0…1 = wie weit die Sehne gespannt ist; nocked = ein Pfeil liegt auf.
 */
export function aimArcher(m: ArcherModel, aim: number, pull: number, nocked: boolean): void {
  const lift = Math.PI / 2 - BOW_REST;
  m.arm.rotation.x = -BOW_REST - lift * aim;
  // Der Bogen bleibt aufrecht, egal wie hoch der Arm ist
  m.bowPivot.rotation.x = -lift * (1 - aim);
  m.drawArm.rotation.x = -0.3 - 1.15 * aim + 0.25 * pull;
  m.drawArm.rotation.z = -0.45 * aim;
  m.nock.visible = nocked;
  m.nock.position.y = BOW_R - 0.15 + 0.09 * pull;
}

/* ---------- Pferde und Reiter ---------- */

/** Fellfarbe je Stufe: Wildpferd, Reitpferd, Schlachtross */
const HORSE_COATS = ['#9A6E46', '#7A4A2A', '#3E2C22'];

/** Teile eines Pferdes, die sich bewegen oder je nach Stufe zeigen */
export interface HorseModel {
  root: Group;
  /** Beine, drehen sich an der Hüfte beim Laufen */
  legs: Group[];
  /** Hals mit Kopf, senkt sich beim Grasen */
  neck: Group;
  coat: MeshLambertMaterial;
  /** Satteldecke (ab Reitpferd) */
  blanket: Mesh;
  /** Rote Schabracke und Stirnschutz (Schlachtross) */
  barding: Group;
}

/** Ein Pferd mit Blick nach +z; Höhe des Rückens etwa 0.38 */
export function makeHorse(level = 1): HorseModel {
  const root = new Group();
  const coat = new MeshLambertMaterial({ color: HORSE_COATS[0], flatShading: true });
  const dark = '#2A1E16';
  root.add(part(box(0.15, 0.15, 0.4), coat, 0, 0.3, 0));
  const neck = new Group();
  neck.position.set(0, 0.34, 0.16);
  const n = part(box(0.08, 0.22, 0.1), coat, 0, 0.09, 0.03);
  n.rotation.x = 0.55;
  neck.add(n);
  neck.add(part(box(0.075, 0.08, 0.17), coat, 0, 0.18, 0.12));
  neck.add(part(box(0.025, 0.16, 0.06), dark, 0, 0.12, -0.01).rotateX(0.55));
  neck.add(part(box(0.02, 0.04, 0.02), dark, 0.025, 0.24, 0.06), part(box(0.02, 0.04, 0.02), dark, -0.025, 0.24, 0.06));
  root.add(neck);
  const legs: Group[] = [];
  for (const [x, z] of [[0.05, 0.15], [-0.05, 0.15], [0.05, -0.15], [-0.05, -0.15]]) {
    const leg = new Group();
    leg.position.set(x, 0.25, z);
    leg.add(part(box(0.045, 0.23, 0.045), coat, 0, -0.115, 0));
    leg.add(part(box(0.05, 0.03, 0.055), dark, 0, -0.235, 0.005));
    root.add(leg);
    legs.push(leg);
  }
  const tail = part(box(0.035, 0.2, 0.04), dark, 0, 0.24, -0.23);
  tail.rotation.x = -0.35;
  root.add(tail);
  const blanket = part(box(0.17, 0.02, 0.15), '#3F6FB0', 0, 0.385, -0.02);
  root.add(blanket);
  const barding = new Group();
  barding.add(part(box(0.165, 0.13, 0.42), '#8E2F2F', 0, 0.27, 0));
  barding.add(part(box(0.168, 0.02, 0.43), '#E8C547', 0, 0.205, 0));
  const chanfron = part(box(0.08, 0.06, 0.1), '#9AA0A6', 0, 0.2, 0.15);
  neck.add(chanfron);
  barding.userData.chanfron = chanfron;
  root.add(barding);
  const m = { root, legs, neck, coat, blanket, barding };
  showHorseLevel(m, level);
  return m;
}

/** Fell und Zaumzeug je Stufe */
export function showHorseLevel(m: HorseModel, level: number): void {
  m.coat.color.set(HORSE_COATS[Math.max(0, Math.min(HORSE_COATS.length - 1, level - 1))]);
  m.blanket.visible = level >= 2;
  m.barding.visible = level >= 3;
  (m.barding.userData.chanfron as Object3D).visible = level >= 3;
}

/** Beine im Galopp (gait 0 = steht) */
export function gallop(m: HorseModel, now: number, gait: number): void {
  const t = now / 85;
  m.legs.forEach((leg, i) => (leg.rotation.x = Math.sin(t + (i < 2 ? 0 : Math.PI) + (i % 2) * 0.6) * 0.6 * gait));
}

/** Bewohner zu Pferd, etwa der Kundschafter auf dem Weg hinaus */
export function makeHorseman(seed: number, look: VillagerLook, level = 1): { root: Group; body: Group; arm: Group | null; horse: HorseModel } {
  const root = new Group();
  const horse = makeHorse(level);
  root.add(horse.root);
  const saddle = new Group();
  saddle.position.set(0, 0.28, -0.03);
  const v = makeVillager(seed, look);
  v.root.scale.setScalar(0.9);
  saddle.add(v.root);
  root.add(saddle);
  return { root, body: v.body, arm: v.arm, horse };
}

/** Reiter: ein Soldat auf seinem Pferd */
export interface RiderModel extends SoldierModel {
  horse: HorseModel;
  /** Sitzt auf dem Pferd und wippt beim Reiten */
  seat: Group;
}

/** Reiter: Soldat im blauen Waffenrock auf einem Pferd; Rang wie bei den Kriegern, mit Eisenwaffe eine Lanze */
export function makeRider(level = 1): RiderModel {
  const root = new Group();
  const horse = makeHorse(level);
  root.add(horse.root);
  const saddle = new Group();
  saddle.position.set(0, 0.28, -0.03);
  const seat = new Group();
  saddle.add(seat);
  const s = makeSoldier();
  s.root.scale.setScalar(0.9);
  // Blauer Waffenrock statt Rot
  const tunic = mat('#2F4F7F');
  s.body.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && mesh.material === mat('#8E2F2F')) mesh.material = tunic;
  });
  // Eisenlanze aus der Schmiede statt Eisenschwert: langer Schaft, helle Spitze, goldene Brechscheibe
  s.forged.clear();
  s.forged.add(part(box(0.022, 0.022, 0.66), '#7A5233', 0, -0.14, 0.25));
  s.forged.add(part(cone(0.03, 0.15, 6), '#EEF1F4', 0, -0.14, 0.65).rotateX(Math.PI / 2));
  s.forged.add(part(cone(0.055, 0.07, 8), '#D9A93B', 0, -0.14, 0.07).rotateX(Math.PI / 2));
  seat.add(s.root);
  root.add(saddle);
  return { ...s, root, horse, seat };
}
