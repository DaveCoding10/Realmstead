/*
 * Schiffe: Knarr und Langschiff, fertig im Hafen, unter Segeln auf der Seekarte
 * und halb gebaut auf der Helling. Der Bug zeigt immer nach +z, der Ursprung liegt
 * unten in der Mitte auf der Wasserlinie.
 */
import { Group, Shape, ExtrudeGeometry, type BufferGeometry } from 'three';
import type { ShipKind } from '../game/config';
import { box, cone, cyl, mat, part } from './models';

interface HullDef {
  len: number;
  beam: number;
  /** Höhe der Bordwand über der Wasserlinie */
  h: number;
  wood: string;
  inner: string;
  sail: string;
  stripe: string | null;
  /** Spanten im Bau */
  ribs: number;
}

const HULLS: Record<ShipKind, HullDef> = {
  // Die Knarr ist kurz, breit und hoch: ein Lastschiff mit Fässern an Bord
  knarr: { len: 1.25, beam: 0.44, h: 0.17, wood: '#8A5A34', inner: '#5B3A22', sail: '#EDE3C8', stripe: null, ribs: 6 },
  // Das Langschiff ist lang, schmal und flach, mit Schilden an der Bordwand
  langschiff: { len: 1.75, beam: 0.38, h: 0.13, wood: '#6B4A2F', inner: '#3E2A1E', sail: '#F1EBDD', stripe: '#B23A2E', ribs: 9 },
};

const geos = new Map<string, BufferGeometry>();

/** Rumpf von oben gesehen: vorne und hinten spitz, in der Mitte bauchig; senkrecht hochgezogen */
function hullGeo(len: number, beam: number, h: number): BufferGeometry {
  const key = `${len},${beam},${h}`;
  let g = geos.get(key);
  if (g) return g;
  const L = len / 2;
  const B = beam / 2;
  const s = new Shape();
  s.moveTo(0, L);
  s.bezierCurveTo(B * 0.75, L * 0.8, B, L * 0.35, B, 0);
  s.bezierCurveTo(B, -L * 0.35, B * 0.75, -L * 0.8, 0, -L);
  s.bezierCurveTo(-B * 0.75, -L * 0.8, -B, -L * 0.35, -B, 0);
  s.bezierCurveTo(-B, L * 0.35, -B * 0.75, L * 0.8, 0, L);
  g = new ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 6 });
  // Die Form liegt in x/y, gezogen wird nach oben: y der Form wird zur Länge (z)
  g.rotateX(-Math.PI / 2);
  geos.set(key, g);
  return g;
}

/** Steven an Bug und Heck: ein Holz, das sich nach oben und außen biegt (beim Langschiff mit Drachenkopf) */
function stem(d: HullDef, front: boolean, dragon: boolean): Group {
  const g = new Group();
  const dir = front ? 1 : -1;
  g.position.set(0, d.h, (dir * d.len) / 2 - dir * 0.03);
  const low = part(box(0.04, 0.16, 0.05), d.wood, 0, 0.06, dir * 0.02);
  low.rotation.x = dir * 0.45;
  g.add(low);
  const high = part(box(0.035, 0.12, 0.045), d.wood, 0, 0.17, dir * 0.06);
  high.rotation.x = dir * 0.05;
  g.add(high);
  if (dragon) {
    // Kopf mit Maul nach vorn, zwei gelbe Augen
    g.add(part(box(0.05, 0.06, 0.09), '#4A3524', 0, 0.24, dir * 0.09));
    const snout = part(cone(0.03, 0.07, 4), '#4A3524', 0, 0.24, dir * 0.16);
    snout.rotation.x = (dir * Math.PI) / 2;
    g.add(snout);
    for (const x of [-0.026, 0.026]) g.add(part(box(0.008, 0.016, 0.016), '#E8C547', x, 0.26, dir * 0.1));
  }
  return g;
}

export interface ShipModel {
  root: Group;
  /** Rahsegel, das sich unter Fahrt bläht; gerefft im Hafen */
  sail: Group;
  furled: Group;
  /** Ruder des Langschiffs, die sich beim Rudern bewegen */
  oars: Group[];
}

/** Fertiges Schiff; mit sailing = true unter vollem Segel und mit ausgelegten Riemen */
export function makeShip(kind: ShipKind, sailing = false): ShipModel {
  const d = HULLS[kind];
  const root = new Group();
  const hull = new Group();
  // Ein Stück liegt unter Wasser, damit das Schiff nicht schwebt
  hull.position.y = -0.04;
  hull.add(part(hullGeo(d.len, d.beam, d.h), d.wood));
  const inner = part(hullGeo(d.len * 0.86, d.beam * 0.78, 0.01), d.inner, 0, d.h - 0.008, 0);
  inner.castShadow = false;
  hull.add(inner);
  // Planken: dunkle Linien längs der Bordwand
  for (const y of [d.h * 0.35, d.h * 0.7]) {
    for (const side of [-1, 1]) {
      const strake = part(box(0.012, 0.012, d.len * 0.62), '#4A3524', (side * d.beam) / 2 + side * 0.002, y, 0);
      hull.add(strake);
    }
  }
  hull.add(stem(d, true, kind === 'langschiff'), stem(d, false, false));
  // Ruderbank quer über das Schiff und das Steuerruder hinten rechts
  for (const z of kind === 'knarr' ? [-0.25, 0.3] : [-0.45, -0.15, 0.15, 0.45]) hull.add(part(box(d.beam * 0.74, 0.02, 0.05), '#A07A4F', 0, d.h - 0.005, z));
  const rudder = part(box(0.025, 0.2, 0.07), d.inner, d.beam * 0.5, d.h * 0.4, -d.len * 0.4);
  hull.add(rudder);
  if (kind === 'knarr') {
    // Ladung mittschiffs: Fässer und eine Kiste unter einer Plane
    for (const [x, z] of [[-0.08, 0.05], [0.08, 0.05], [0, -0.1]] as const) hull.add(part(cyl(0.055, 0.05, 0.11, 7), '#9A6A3E', x, d.h + 0.045, z));
    hull.add(part(box(0.16, 0.08, 0.14), '#B9A27A', 0, d.h + 0.03, 0.42 - 0.24));
  } else {
    // Schilde an der Bordwand, abwechselnd bunt
    const colors = ['#E8C547', '#B23A2E', '#2F5E8E', '#F1EBDD'];
    const n = 6;
    for (let i = 0; i < n; i++) {
      const z = -d.len * 0.3 + (i * d.len * 0.6) / (n - 1);
      for (const side of [-1, 1]) {
        const s = part(cyl(0.055, 0.055, 0.015, 8), colors[(i + (side > 0 ? 1 : 0)) % colors.length], side * (d.beam / 2 - 0.005), d.h + 0.02, z);
        s.rotation.z = Math.PI / 2;
        hull.add(s);
        hull.add(part(box(0.018, 0.018, 0.018), '#8C9096', side * (d.beam / 2 + 0.004), d.h + 0.02, z));
      }
    }
  }
  root.add(hull);
  // Mast, Rah und das Segel
  const mastH = kind === 'knarr' ? 0.78 : 0.86;
  root.add(part(cyl(0.016, 0.022, mastH, 6), '#5B3A22', 0, mastH / 2, 0.02));
  const sail = new Group();
  const sw = d.beam * 1.35;
  const sh = mastH * 0.55;
  sail.position.set(0, mastH - 0.06, 0.05);
  sail.add(part(box(sw + 0.08, 0.022, 0.022), '#5B3A22'));
  // Das Segel bläht sich: zwei leicht geknickte Hälften
  for (const k of [0, 1]) {
    const half = part(box(sw, sh / 2, 0.012), d.sail, 0, -sh / 4 - (k * sh) / 2, 0.02 + k * 0.02);
    half.rotation.x = k ? -0.18 : 0.12;
    sail.add(half);
  }
  if (d.stripe) {
    for (const x of [-sw / 3, 0, sw / 3]) {
      for (const k of [0, 1]) {
        const st = part(box(sw / 7, sh / 2, 0.014), d.stripe, x, -sh / 4 - (k * sh) / 2, 0.022 + k * 0.02);
        st.rotation.x = k ? -0.18 : 0.12;
        sail.add(st);
      }
    }
  }
  root.add(sail);
  // Gerefft: das Segel liegt aufgerollt an der Rah
  const furled = new Group();
  furled.position.set(0, mastH - 0.1, 0.05);
  furled.add(part(box(sw + 0.08, 0.022, 0.022), '#5B3A22', 0, 0.03, 0));
  const roll = part(cyl(0.035, 0.035, sw, 7), d.sail);
  roll.rotation.z = Math.PI / 2;
  furled.add(roll);
  root.add(furled);
  const oars: Group[] = [];
  if (kind === 'langschiff') {
    for (let i = 0; i < 5; i++) {
      for (const side of [-1, 1]) {
        const oar = new Group();
        oar.position.set(side * d.beam * 0.48, d.h - 0.02, -d.len * 0.25 + i * d.len * 0.12);
        const shaft = part(box(0.34, 0.014, 0.014), '#A07A4F', side * 0.17, 0, 0);
        shaft.rotation.z = side * -0.4;
        oar.add(shaft);
        oar.userData.side = side;
        root.add(oar);
        oars.push(oar);
      }
    }
  }
  showSail({ root, sail, furled, oars }, sailing);
  return { root, sail, furled, oars };
}

/** Segel setzen (auf See) oder reffen (im Hafen) */
export function showSail(m: ShipModel, sailing: boolean): void {
  m.sail.visible = sailing;
  m.furled.visible = !sailing;
  for (const o of m.oars) o.visible = sailing;
}

/** Riemen schlagen im Takt, das Schiff wiegt sich in den Wellen */
export function rowShip(m: ShipModel, now: number, seed = 0): void {
  m.root.rotation.z = Math.sin(now / 700 + seed) * 0.04;
  m.root.position.y = Math.sin(now / 520 + seed) * 0.012;
  const stroke = Math.sin(now / 380 + seed);
  for (const o of m.oars) o.rotation.y = (o.userData.side as number) * stroke * 0.35;
}

/**
 * Schiff im Bau auf der Helling, je nach Fortschritt (0…1): erst der Kiel, dann Bug- und
 * Achtersteven, die Spanten, schließlich die Planken Reihe um Reihe. Ganz zum Schluss der Mast.
 */
export function makeShipFrame(kind: ShipKind, progress: number): Group {
  const d = HULLS[kind];
  const g = new Group();
  const p = Math.max(0, Math.min(1, progress));
  // Kiel auf Pallhölzern
  g.add(part(box(0.06, 0.05, d.len * 0.9), d.wood, 0, 0.025, 0));
  if (p >= 0.08) g.add(stem(d, true, false), stem(d, false, false));
  // Spanten: U-förmige Rippen, eine nach der anderen von der Mitte nach außen
  const ribs = Math.round(Math.min(1, p / 0.45) * d.ribs);
  const order = Array.from({ length: d.ribs }, (_, i) => i).sort((a, c) => Math.abs(a - (d.ribs - 1) / 2) - Math.abs(c - (d.ribs - 1) / 2));
  for (const i of order.slice(0, ribs)) {
    const t = i / (d.ribs - 1) - 0.5;
    const z = t * d.len * 0.8;
    // Zu den Enden hin wird der Rumpf schmaler
    const w = (d.beam / 2) * Math.cos(t * Math.PI * 0.9);
    for (const side of [-1, 1]) {
      const rib = part(box(0.025, d.h + 0.05, 0.025), '#A07A4F', side * w, (d.h + 0.05) / 2, z);
      rib.rotation.z = side * -0.25;
      g.add(rib);
    }
    g.add(part(box(w * 2, 0.025, 0.025), '#A07A4F', 0, 0.04, z));
  }
  // Planken: Der Rumpf wächst von unten nach oben
  if (p > 0.45) {
    const k = Math.min(1, (p - 0.45) / 0.45);
    const rows = Math.max(1, Math.round(k * 4));
    const h = (d.h * rows) / 4;
    const hull = part(hullGeo(d.len, d.beam, d.h), d.wood);
    hull.scale.y = h / d.h;
    g.add(hull);
    for (let r = 1; r < rows; r++) {
      for (const side of [-1, 1]) g.add(part(box(0.01, 0.01, d.len * 0.6), '#4A3524', (side * d.beam) / 2 + side * 0.002, (d.h * r) / 4, 0));
    }
  }
  if (p >= 0.95) g.add(part(cyl(0.016, 0.022, 0.5, 6), '#5B3A22', 0, d.h + 0.25, 0.02));
  return g;
}

/** Länge eines Schiffs (zum Verteilen im Hafen) */
export function shipLength(kind: ShipKind): number {
  return HULLS[kind].len;
}
export function shipBeam(kind: ShipKind): number {
  return HULLS[kind].beam;
}

/** Ein Material für Wasser, das sich vom Fluss abhebt (Kielwasser hinter dem Schiff) */
export const wakeMat = mat('#CFE4EE');
