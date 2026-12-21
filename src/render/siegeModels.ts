/*
 * Belagerungsgerät: Rammbock und Sturmleiter. Vorne ist +z, der Ursprung liegt unten in der Mitte.
 * Gebraucht beim Aufstellen, im Kampf und halb gebaut auf der Helling des Hafens.
 */
import { Group } from 'three';
import { box, cone, cyl, part } from './models';

const WOOD = '#7A5233';
const DARK = '#4A3423';
const HIDE = '#8C6B4A';
const IRON = '#55585E';

export interface RamModel {
  root: Group;
  /** Alles außer den Rädern (kippt, wenn der Rammbock zerbricht) */
  body: Group;
  /** Der Stamm, der beim Rammen nach vorne schwingt */
  log: Group;
  /** Räder, die sich beim Rollen drehen */
  wheels: Group[];
}

/**
 * Rammbock: ein schwerer Stamm mit Eisenkopf, an Seilen unter einem Dach aus Fellen,
 * auf vier Rädern. Mit progress < 1 halb gebaut: erst Rahmen und Räder, dann der Stamm, zuletzt das Dach.
 */
export function makeRam(progress = 1): RamModel {
  const root = new Group();
  const body = new Group();
  root.add(body);
  const p = Math.max(0, Math.min(1, progress));
  // Rahmen: zwei Längsbalken und Querhölzer
  for (const x of [-0.2, 0.2]) body.add(part(box(0.06, 0.06, 0.95), WOOD, x, 0.17, 0));
  for (const z of [-0.36, 0.36]) body.add(part(box(0.46, 0.05, 0.06), WOOD, 0, 0.17, z));
  const wheels: Group[] = [];
  for (const x of [-0.27, 0.27]) {
    for (const z of [-0.3, 0.3]) {
      const w = new Group();
      w.position.set(x, 0.12, z);
      const disc = part(cyl(0.12, 0.12, 0.05, 10), DARK);
      disc.rotation.z = Math.PI / 2;
      w.add(disc);
      // Speiche, damit man das Drehen sieht
      w.add(part(box(0.055, 0.2, 0.03), WOOD));
      root.add(w);
      wheels.push(w);
    }
  }
  const log = new Group();
  if (p >= 0.35) {
    // Pfosten und Firstbalken
    for (const x of [-0.2, 0.2]) for (const z of [-0.36, 0.36]) body.add(part(box(0.05, 0.4, 0.05), WOOD, x, 0.38, z));
    body.add(part(box(0.05, 0.05, 0.95), WOOD, 0, 0.66, 0));
  }
  if (p >= 0.6) {
    // Der Stamm hängt an Seilen vom First
    log.position.y = 0.38;
    const trunk = part(cyl(0.065, 0.075, 1.1, 8), '#8A5E3A');
    trunk.rotation.x = Math.PI / 2;
    log.add(trunk);
    const head = part(cone(0.085, 0.16, 8), IRON, 0, 0, 0.6);
    head.rotation.x = Math.PI / 2;
    log.add(head);
    const band = part(cyl(0.08, 0.08, 0.05, 8), IRON, 0, 0, 0.5);
    band.rotation.x = Math.PI / 2;
    log.add(band);
    body.add(log);
    for (const z of [-0.25, 0.25]) body.add(part(box(0.015, 0.26, 0.015), '#C9B48A', 0, 0.53, z));
  }
  if (p >= 0.85) {
    // Dach aus nassen Fellen gegen Pfeile und Feuer
    for (const side of [-1, 1]) {
      const roof = part(box(0.32, 0.03, 1.0), HIDE, side * 0.13, 0.6, 0);
      roof.rotation.z = side * -0.72;
      body.add(roof);
    }
  }
  return { root, body, log, wheels };
}

/**
 * Sturmleiter: zwei Holme und Sprossen, unten im Ursprung, nach oben (+y) so lang wie len.
 * Liegend getragen wird sie mit rotation.x = π/2.
 */
export function makeLadder(len = 1.2): Group {
  const g = new Group();
  for (const x of [-0.1, 0.1]) g.add(part(box(0.03, len, 0.03), WOOD, x, len / 2, 0));
  const rungs = Math.max(2, Math.round(len / 0.2));
  for (let i = 1; i < rungs; i++) g.add(part(box(0.2, 0.022, 0.022), '#9A6A3E', 0, (i * len) / rungs, 0));
  return g;
}

/** Eine Leiter auf der Schulter eines Kriegers: längs zur Laufrichtung */
export function makeCarriedLadder(): Group {
  const g = new Group();
  const l = makeLadder(0.95);
  l.rotation.x = Math.PI / 2;
  l.position.set(0.14, 0.5, -0.5);
  g.add(l);
  return g;
}
