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
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Shape,
  SphereGeometry,
} from 'three';
import { BUILDINGS } from '../game/config';
import type { BuildingType } from '../game/types';
import type { TreeDef } from '../game/world';

export const COLORS = {
  background: '#5F8A45',
  grass: '#86AE5A',
  outerGrass: '#6E9A4E',
  water: '#5E9BC0',
  rock: '#8E8A80',
  path: '#C2A06A',
  cropGreen: '#7FB347',
  cropGold: '#E2B84A',
  ghostOk: '#7CD15A',
  ghostBad: '#E0533D',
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
const cyl = (top: number, bottom: number, h: number, seg: number) => geo(`c${top},${bottom},${h},${seg}`, () => new CylinderGeometry(top, bottom, h, seg));
const cone = (r: number, h: number, seg: number) => geo(`k${r},${h},${seg}`, () => new ConeGeometry(r, h, seg));
const ico = (r: number) => geo(`i${r}`, () => new IcosahedronGeometry(r, 0));
/** Satteldach: Dreieck, in die Tiefe gezogen */
const roof = (w: number, h: number, d: number) =>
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
}

const cropGeo = geo('crop', () => {
  const g = new ConeGeometry(0.12, 0.42, 5);
  g.translate(0, 0.21, 0);
  return g;
});

type Maker = (info: ModelInfo) => Group;

const MAKERS: Partial<Record<BuildingType, Maker>> = {
  haus() {
    const g = new Group();
    g.add(part(box(0.78, 0.5, 0.66), '#EBD9B4', 0, 0.25, 0));
    g.add(part(roof(0.94, 0.42, 0.8), '#A4532E', 0, 0.5, 0));
    g.add(part(box(0.1, 0.24, 0.1), '#7A746C', 0.22, 0.74, -0.12));
    g.add(part(box(0.16, 0.28, 0.03), '#5B3A22', -0.14, 0.14, 0.33));
    g.add(part(box(0.15, 0.13, 0.03), '#F3D58A', 0.18, 0.3, 0.33));
    return g;
  },
  feld(info) {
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
    info.crops = crops;
    info.cropMaterial = cm;
    return g;
  },
  brunnen() {
    const g = new Group();
    g.add(part(cyl(0.28, 0.3, 0.26, 10), '#9A948A', 0, 0.13, 0));
    g.add(part(cyl(0.22, 0.22, 0.02, 10), COLORS.water, 0, 0.265, 0));
    g.add(part(box(0.05, 0.5, 0.05), '#6B4A2F', -0.25, 0.5, 0));
    g.add(part(box(0.05, 0.5, 0.05), '#6B4A2F', 0.25, 0.5, 0));
    g.add(part(box(0.6, 0.03, 0.03), '#6B4A2F', 0, 0.62, 0));
    const r = part(roof(0.5, 0.2, 0.72), '#A4532E', 0, 0.74, 0);
    r.rotation.y = Math.PI / 2;
    g.add(r);
    return g;
  },
  saege(info) {
    const g = new Group();
    g.add(part(box(1.8, 0.08, 1.7), '#A87B4F', 0, 0.04, 0));
    for (const [x, z] of [[-0.85, -0.7], [0.25, -0.7], [-0.85, 0.2], [0.25, 0.2]]) g.add(part(box(0.08, 0.62, 0.08), '#6B4A2F', x, 0.38, z));
    const rf = part(box(1.3, 0.07, 1.1), '#8A4A2A', -0.3, 0.72, -0.25);
    rf.rotation.x = 0.12;
    g.add(rf);
    for (const [y, z] of [[0.17, 0.52], [0.17, 0.72], [0.33, 0.62]]) {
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
    return g;
  },
  muehle(info) {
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
    return g;
  },
};

/** Platzhalter für Gebäude, die noch kein eigenes Modell haben */
function makePlaceholder(type: BuildingType): Group {
  const d = BUILDINGS[type];
  const g = new Group();
  g.add(part(box(d.w * 0.8, 0.5, d.h * 0.8), '#B8AFA0', 0, 0.25, 0));
  return g;
}

export function makeBuilding(type: BuildingType): { model: Group; info: ModelInfo } {
  const info: ModelInfo = {};
  const make = MAKERS[type];
  return { model: make ? make(info) : makePlaceholder(type), info };
}

/** Höhe des Baugerüsts je Gebäude */
const SCAFFOLD_HEIGHT: Partial<Record<BuildingType, number>> = { haus: 0.95, feld: 0.15, brunnen: 0.85, saege: 0.85, muehle: 1.25 };
const scaffoldMat = new LineBasicMaterial({ color: '#4A3524' });

export function makeScaffold(type: BuildingType): LineSegments {
  const d = BUILDINGS[type];
  const h = SCAFFOLD_HEIGHT[type] ?? 0.9;
  const l = new LineSegments(geo(`s${type}`, () => new EdgesGeometry(new BoxGeometry(d.w * 0.96, h, d.h * 0.96))), scaffoldMat);
  l.position.y = h / 2;
  return l;
}

/* ---------- Bewohner ---------- */

const SHIRTS = ['#2F4F7F', '#7F2F2F', '#4F6F2F', '#6F4F8F', '#8F6F2F'];

/** Bewohner; der Körper sitzt in einer eigenen Gruppe, damit er wippen kann */
export function makeVillager(seed: number): { root: Group; body: Group } {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.07, 0.11, 0.28, 7), SHIRTS[seed % SHIRTS.length], 0, 0.14, 0));
  body.add(part(geo('head', () => new SphereGeometry(0.085, 8, 6)), '#F1D2B0', 0, 0.36, 0));
  body.add(part(cone(0.1, 0.1, 7), '#6B4A2F', 0, 0.46, 0));
  root.add(body);
  return { root, body };
}
