/*
 * Modelle für fremde Orte aus der Nähe: Langhaus des Jarls, Wachtürme, Palisaden und Mauern,
 * Zelte, Höhlen und die Verteidiger. Maßstab wie im eigenen Dorf: 1 = ein Rasterfeld.
 * Jede Funktion liefert eine Gruppe, deren Ursprung unten in der Mitte liegt; vorne ist +z.
 */
import { Group, Mesh, MeshBasicMaterial, SphereGeometry, type Material, type Object3D } from 'three';
import type { DefenderKind, RaiderKind, TroopKind } from '../game/config';
import type { ResKey } from '../game/types';
import type { SiteThing } from '../game/sites';
import { LOOKS, bear, campfire, cave, tent, treasure, wolf } from './mapModels';
import { box, cone, cyl, ico, makeArcher, makeBuilding, makeRider, makeSoldier, mat, part, roof, showArcherRank, showRank, type ArcherModel, type HorseModel } from './models';

/** Teile, die sich bewegen: Fahnen wehen, Feuer flackern, Schätze glitzern */
export interface SiteAnim {
  flags: Object3D[];
  fires: Mesh[];
  glints: Object3D[];
}

/** Farben eines Ortes: Wände, Dächer, Banner (Räuber und Tiere haben eigene) */
export function siteLook(placeId: string): { wall: string; roof: string; banner: string } {
  return LOOKS[placeId] ?? { wall: '#6B5A3A', roof: '#7A3B2A', banner: '#222222' };
}

/** Höhe der Plattform eines Wachturms: Dort steht der Bogenschütze */
export const TOWER_TOP = { holz: 1.34, stein: 1.58 };

const WOOD = '#7A5233';
const DARK = '#3B2A1C';
const STONE = '#8A847A';
const glintMat = new MeshBasicMaterial({ color: '#FFD84A' });

/**
 * Ein Haufen Beute nach einem Sieg: Goldsack mit Münzen, Holzbündel, Korb mit Brot,
 * Steinhaufen, Eisenbarren oder Kohle. Oben blitzt etwas, damit man ihn antippt.
 */
export function makeSpoil(k: ResKey, seed: number, anim: SiteAnim): Group {
  const g = new Group();
  const s = (i: number) => ((Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1 + 1) % 1;
  if (k === 'gold') {
    // Prall gefüllter Sack, zugebunden, davor verstreute Münzen
    const sack = part(ico(0.16), '#B08850', 0, 0.15, 0);
    sack.scale.set(1, 1.15, 0.95);
    g.add(sack);
    g.add(part(cyl(0.05, 0.08, 0.08, 7), '#9A7442', 0, 0.33, 0));
    g.add(part(cyl(0.055, 0.055, 0.025, 8), '#5C3A1E', 0, 0.3, 0));
    for (let i = 0; i < 5; i++) {
      const a = s(i) * Math.PI * 2;
      const r = 0.17 + s(i + 9) * 0.1;
      g.add(part(cyl(0.035, 0.035, 0.018, 8), '#E8C547', Math.cos(a) * r, 0.01 + (i % 2) * 0.018, Math.sin(a) * r));
    }
  } else if (k === 'wood') {
    // Gebündelte Stämme
    for (const [x, y] of [[-0.09, 0.07], [0.09, 0.07], [0, 0.2], [0, 0.07]]) {
      const log = part(cyl(0.07, 0.07, 0.5, 7), y > 0.1 ? '#8A5E3A' : '#7A5233', x, y, 0);
      log.rotation.x = Math.PI / 2;
      g.add(log);
    }
    g.add(part(box(0.3, 0.29, 0.04), '#5C3A1E', 0, 0.12, 0.12));
    g.add(part(box(0.3, 0.29, 0.04), '#5C3A1E', 0, 0.12, -0.12));
  } else if (k === 'food') {
    // Korb mit Broten und Äpfeln
    g.add(part(cyl(0.2, 0.15, 0.18, 10), '#A9824F', 0, 0.09, 0));
    g.add(part(cyl(0.21, 0.21, 0.03, 10), '#8A6537', 0, 0.18, 0));
    const bread = part(ico(0.09), '#C98E46', -0.05, 0.22, 0.02);
    bread.scale.set(1.4, 0.7, 1);
    g.add(bread);
    for (const [x, z] of [[0.08, -0.05], [0.06, 0.08], [-0.08, -0.08]]) g.add(part(ico(0.05), '#B83A2E', x, 0.22, z));
  } else if (k === 'stone') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + s(i);
      const r = i < 5 ? 0.12 : 0;
      const m = part(ico(0.09 + s(i + 3) * 0.04), i % 2 ? '#9A948A' : '#857F75', Math.cos(a) * r, i < 5 ? 0.07 : 0.17, Math.sin(a) * r);
      m.rotation.set(s(i) * 3, s(i + 1) * 3, 0);
      g.add(m);
    }
  } else {
    // Eisenbarren oder Kohle
    const color = k === 'iron' ? '#6E747C' : '#2E2B29';
    for (let i = 0; i < 5; i++) g.add(part(box(0.22, 0.07, 0.09), color, (i % 2) * 0.05 - 0.02, 0.035 + Math.floor(i / 2) * 0.07, (i % 3) * 0.1 - 0.1));
  }
  const glint = new Mesh(ico(0.035), glintMat);
  glint.position.set(0.06, k === 'gold' ? 0.46 : 0.38, 0.02);
  g.add(glint);
  anim.glints.push(glint);
  return g;
}

/** Materialien austauschen (Farben aus dem eigenen Dorf → Farben des fremden Volkes) */
function recolor(root: Object3D, swaps: [string, string][]): void {
  const pairs: [Material, Material][] = swaps.map(([from, to]) => [mat(from), mat(to)]);
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    for (const [from, to] of pairs) if (o.material === from) o.material = to;
  });
}

/** Wand- und Dachfarben der Wohnhäuser aus models.ts */
const HOUSE_WALL = '#EBD9B4';
const HOUSE_ROOFS = ['#A4532E', '#8E3F24'];

/** Fahnenmast mit großem Banner */
function banner(g: Group, anim: SiteAnim, x: number, z: number, color: string, h = 1.9, y0 = 0): void {
  g.add(part(cyl(0.035, 0.045, h, 6), '#6B4A2F', x, y0 + h / 2, z));
  const flag = new Group();
  flag.position.set(x, y0 + h - 0.24, z);
  flag.add(part(box(0.6, 0.38, 0.02), color, 0.32, 0, 0));
  g.add(flag);
  anim.flags.push(flag);
}

/**
 * Fahne von Eichenau auf einem besiegten Ort: dunkelrotes Tuch mit goldenem Streifen.
 * Das Tuch weht wie die Banner der Orte.
 */
export function makeConquestBanner(anim: SiteAnim): Group {
  const g = new Group();
  g.add(part(cyl(0.035, 0.05, 1.7, 6), '#5C3D24', 0, 0.85, 0));
  g.add(part(cone(0.06, 0.12, 6), '#C9A63A', 0, 1.76, 0));
  // Ein paar Steine halten den Mast
  for (let i = 0; i < 4; i++) g.add(part(ico(0.07 + (i % 2) * 0.03), '#8C8478', Math.cos(i * 1.7) * 0.13, 0.04, Math.sin(i * 1.7) * 0.13));
  const flag = new Group();
  flag.position.set(0, 1.42, 0);
  flag.add(part(box(0.56, 0.36, 0.02), '#8E2F2F', 0.3, 0, 0));
  flag.add(part(box(0.56, 0.06, 0.024), '#C9A63A', 0.3, -0.07, 0));
  flag.add(part(box(0.1, 0.1, 0.026), '#C9A63A', 0.33, 0.07, 0));
  g.add(flag);
  anim.flags.push(flag);
  return g;
}

/** Langhaus des Jarls: Steinsockel, dunkle Balken, ein mächtiges Dach mit gekreuzten Giebelbrettern */
function hall(look: { wall: string; roof: string; banner: string }, anim: SiteAnim): Group {
  const g = new Group();
  g.add(part(box(3.8, 0.16, 1.8), STONE, 0, 0.08, 0));
  g.add(part(box(3.56, 0.74, 1.5), look.wall, 0, 0.53, 0));
  for (const x of [-1.74, -0.9, 0.9, 1.74]) g.add(part(box(0.1, 0.74, 1.56), '#4A3524', x, 0.53, 0));
  const r = part(roof(1.96, 1.05, 3.96), look.roof, 0, 0.9, 0);
  r.rotation.y = Math.PI / 2;
  g.add(r);
  for (const x of [-1.98, 1.98]) {
    for (const a of [-0.55, 0.55]) {
      const board = part(box(0.06, 0.5, 0.07), '#4A3524', x, 2.02, 0);
      board.rotation.x = a;
      g.add(board);
    }
  }
  // Tor mit Rahmen, daneben Schilde in den Farben des Dorfes
  g.add(part(box(0.5, 0.6, 0.05), DARK, 0, 0.46, 0.77));
  for (const x of [-0.29, 0.29]) g.add(part(box(0.08, 0.66, 0.08), '#4A3524', x, 0.49, 0.78));
  g.add(part(box(0.66, 0.08, 0.08), '#4A3524', 0, 0.82, 0.78));
  [-1.32, -0.62, 0.62, 1.32].forEach((x, i) => {
    const s = part(cyl(0.15, 0.15, 0.04, 10), i % 2 ? '#C9A63A' : look.banner, x, 0.56, 0.78);
    s.rotation.x = Math.PI / 2;
    g.add(s);
  });
  banner(g, anim, 1.55, 1.05, look.banner);
  return g;
}

/** Wachturm aus Holz (Plattform mit Dach) oder aus Stein (mit Zinnen) */
function watchtower(stone: boolean): Group {
  const g = new Group();
  if (stone) {
    g.add(part(box(0.9, 1.5, 0.9), STONE, 0, 0.75, 0));
    g.add(part(box(1.04, 0.1, 1.04), '#9A948A', 0, 1.53, 0));
    for (const x of [-0.42, 0, 0.42]) {
      for (const z of [-0.42, 0, 0.42]) if (x || z) g.add(part(box(0.18, 0.22, 0.18), '#9A948A', x, 1.69, z));
    }
    g.add(part(box(0.26, 0.4, 0.04), DARK, 0, 0.2, 0.46));
    return g;
  }
  for (const [x, z] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) g.add(part(box(0.09, 1.3, 0.09), WOOD, x, 0.65, z));
  for (const z of [-0.34, 0.34]) {
    const brace = part(box(0.05, 0.9, 0.05), '#6B4A2F', 0, 0.6, z);
    brace.rotation.z = 0.75;
    g.add(brace);
  }
  g.add(part(box(0.96, 0.08, 0.96), '#8B5E3C', 0, TOWER_TOP.holz - 0.04, 0));
  for (const [x, z, w, d] of [[0, -0.46, 0.96, 0.05], [0, 0.46, 0.96, 0.05], [-0.46, 0, 0.05, 0.96], [0.46, 0, 0.05, 0.96]]) {
    g.add(part(box(w, 0.2, d), WOOD, x, TOWER_TOP.holz + 0.1, z));
  }
  for (const [x, z] of [[-0.44, -0.44], [0.44, -0.44], [-0.44, 0.44], [0.44, 0.44]]) g.add(part(box(0.05, 0.6, 0.05), WOOD, x, TOWER_TOP.holz + 0.3, z));
  const top = part(cone(0.72, 0.5, 4), '#6E3B32', 0, TOWER_TOP.holz + 0.85, 0);
  top.rotation.y = Math.PI / 4;
  g.add(top);
  return g;
}

/** Ein Feld Palisade oder Mauer; along = in welche Richtungen sie verläuft */
export function makeWallPiece(stone: boolean, alongX: boolean, alongZ: boolean): Group {
  const g = new Group();
  const dirs: boolean[] = [];
  if (alongX) dirs.push(false);
  if (alongZ) dirs.push(true);
  for (const turn of dirs) {
    const piece = new Group();
    if (turn) piece.rotation.y = Math.PI / 2;
    if (stone) {
      piece.add(part(box(1.0, 0.82, 0.42), STONE, 0, 0.41, 0));
      for (const x of [-0.26, 0.26]) piece.add(part(box(0.3, 0.2, 0.42), '#9A948A', x, 0.92, 0));
    } else {
      for (const x of [-0.33, 0, 0.33]) {
        const h = x ? 0.76 : 0.84;
        piece.add(part(cyl(0.1, 0.11, h, 6), WOOD, x, h / 2, 0));
        piece.add(part(cone(0.11, 0.2, 6), '#6B4A2F', x, h + 0.1, 0));
      }
      piece.add(part(box(1.0, 0.08, 0.06), '#5B3A22', 0, 0.52, -0.11));
    }
    g.add(piece);
  }
  return g;
}

/**
 * Tor (zwei Felder breit), die Flügel stehen nach innen offen; bei closed sind sie zu (Städte).
 * Die beiden Flügel liegen in userData.doors (links, rechts).
 */
export function makeGate(stone: boolean, closed = false): Group {
  const g = new Group();
  const doors: Group[] = [];
  if (stone) {
    for (const x of [-1.12, 1.12]) g.add(part(box(0.36, 1.5, 0.52), STONE, x, 0.75, 0));
    g.add(part(box(2.6, 0.36, 0.52), STONE, 0, 1.5, 0));
    for (const x of [-1.1, -0.36, 0.36, 1.1]) g.add(part(box(0.26, 0.2, 0.52), '#9A948A', x, 1.78, 0));
  } else {
    for (const x of [-1.06, 1.06]) {
      g.add(part(box(0.2, 1.3, 0.2), WOOD, x, 0.65, 0));
      g.add(part(cone(0.15, 0.24, 4), '#6B4A2F', x, 1.42, 0));
    }
    g.add(part(box(2.3, 0.16, 0.18), '#5B3A22', 0, 1.18, 0));
  }
  // Torflügel, an den Pfosten angeschlagen und nach innen (−z) aufgeschwungen
  for (const side of [-1, 1]) {
    const pivot = new Group();
    pivot.position.set(side * 0.94, 0, -0.05);
    pivot.rotation.y = closed ? 0 : side * -1.25;
    pivot.add(part(box(0.9, 0.9, 0.08), '#6B4A2F', -side * 0.46, 0.5, 0));
    pivot.add(part(box(0.9, 0.08, 0.1), DARK, -side * 0.46, 0.72, 0));
    // Geschlossen: Eisenbeschläge und ein Riegel
    if (closed) {
      pivot.add(part(box(0.9, 0.08, 0.1), DARK, -side * 0.46, 0.28, 0));
      pivot.add(part(box(0.5, 0.07, 0.07), '#4A3423', -side * 0.2, 0.52, -0.08));
    }
    g.add(pivot);
    doors.push(pivot);
  }
  g.userData.doors = doors;
  return g;
}

/** Pfahlhütte des Moorvolks */
function stiltHut(look: { wall: string; roof: string }): Group {
  const g = new Group();
  for (const [x, z] of [[-0.3, -0.26], [0.3, -0.26], [-0.3, 0.26], [0.3, 0.26]]) g.add(part(cyl(0.035, 0.035, 0.42, 5), '#5B3A22', x, 0.21, z));
  g.add(part(box(0.86, 0.06, 0.74), WOOD, 0, 0.42, 0));
  g.add(part(cyl(0.3, 0.34, 0.46, 8), look.wall, 0, 0.68, 0));
  g.add(part(cone(0.52, 0.5, 8), look.roof, 0, 1.16, 0));
  g.add(part(box(0.16, 0.26, 0.03), DARK, 0, 0.6, 0.33));
  return g;
}

/** Holzstapel */
function woodpile(): Group {
  const g = new Group();
  for (const [x, y] of [[-0.18, 0.09], [0, 0.09], [0.18, 0.09], [-0.09, 0.25], [0.09, 0.25], [0, 0.41]]) {
    const log = part(cyl(0.09, 0.09, 0.78, 7), '#9A6A3E', x, y, 0);
    log.rotation.x = Math.PI / 2;
    g.add(log);
  }
  return g;
}

/** Bergfried der Räuberburg */
function castleKeep(anim: SiteAnim, c = '#55504A', top = '#5E5852', flag = '#222222'): Group {
  const g = new Group();
  g.add(part(box(1.7, 2.0, 1.7), c, 0, 1.0, 0));
  g.add(part(box(1.86, 0.14, 1.86), top, 0, 2.03, 0));
  for (const x of [-0.8, 0, 0.8]) for (const z of [-0.8, 0, 0.8]) if (x || z) g.add(part(box(0.28, 0.26, 0.28), top, x, 2.22, z));
  g.add(part(box(0.44, 0.66, 0.05), '#2A2420', 0, 0.33, 0.86));
  for (const x of [-0.5, 0.5]) g.add(part(box(0.14, 0.24, 0.04), '#2A2420', x, 1.4, 0.86));
  banner(g, anim, 0.55, -0.55, flag, 1.5, 2.1);
  return g;
}

/** Steinerne Kirche einer fernen Stadt: Langhaus mit Satteldach, vorne der Glockenturm mit Spitze */
function church(look: { wall: string; roof: string }): Group {
  const g = new Group();
  const wall = '#B8B0A0';
  // Kirchenschiff längs nach hinten, vorne (+z) der Turm
  g.add(part(box(1.0, 0.8, 1.3), wall, 0, 0.4, -0.25));
  g.add(part(roof(1.14, 0.55, 1.38), look.roof, 0, 0.8, -0.25));
  // Chor hinten, halbrund
  g.add(part(cyl(0.42, 0.42, 0.66, 10), wall, 0, 0.33, -0.9));
  g.add(part(cone(0.46, 0.4, 10), look.roof, 0, 0.86, -0.9));
  // Turm mit Schallöffnungen, Spitzdach und goldenem Kreuz
  g.add(part(box(0.56, 1.6, 0.56), wall, 0, 0.8, 0.6));
  g.add(part(box(0.62, 0.06, 0.62), '#9A948A', 0, 1.6, 0.6));
  const spire = part(cone(0.42, 0.85, 4), look.roof, 0, 2.05, 0.6);
  spire.rotation.y = Math.PI / 4;
  g.add(spire);
  g.add(part(box(0.03, 0.22, 0.03), '#E8C547', 0, 2.56, 0.6));
  g.add(part(box(0.13, 0.03, 0.03), '#E8C547', 0, 2.6, 0.6));
  for (const [x, z, ry] of [[0, 0.885, 0], [0.285, 0.6, Math.PI / 2], [-0.285, 0.6, Math.PI / 2]] as const) {
    const w = part(box(0.14, 0.24, 0.03), '#2A2420', x, 1.3, z);
    w.rotation.y = ry;
    g.add(w);
  }
  // Rundbogenportal und ein Rosenfenster darüber
  g.add(part(box(0.26, 0.38, 0.03), '#3B2A1C', 0, 0.19, 0.885));
  g.add(part(cyl(0.13, 0.13, 0.03, 10), '#3B2A1C', 0, 0.38, 0.885).rotateX(Math.PI / 2));
  g.add(part(cyl(0.1, 0.1, 0.03, 10), '#6E8FB0', 0, 0.8, 0.885).rotateX(Math.PI / 2));
  // Hohe Fenster am Schiff
  for (const z of [-0.6, -0.2, 0.15]) for (const x of [-0.505, 0.505]) g.add(part(box(0.03, 0.3, 0.1), '#2A2420', x, 0.45, z));
  return g;
}

/** Steinhaus einer fernen Stadt: zwei Geschosse, Fenster mit Läden, steiles Dach */
function stoneHouse(look: { wall: string; roof: string }, variant: number): Group {
  const g = new Group();
  const tall = variant % 3 !== 1;
  const h = tall ? 0.72 : 0.5;
  g.add(part(box(0.74, h, 0.66), look.wall, 0, h / 2, 0));
  // Sockel aus Bruchstein
  g.add(part(box(0.78, 0.12, 0.7), '#8A847A', 0, 0.06, 0));
  const r = part(roof(0.86, 0.36, 0.74), look.roof, 0, h, 0);
  if (variant % 2) r.rotation.y = Math.PI / 2;
  g.add(r);
  g.add(part(box(0.16, 0.26, 0.03), '#5B3A22', -0.15, 0.13, 0.335));
  g.add(part(box(0.14, 0.12, 0.03), '#F3D58A', 0.17, 0.25, 0.335));
  if (tall) for (const x of [-0.17, 0.17]) g.add(part(box(0.13, 0.12, 0.03), '#F3D58A', x, 0.53, 0.335));
  // Schornstein
  g.add(part(box(0.1, 0.26, 0.1), '#8A847A', 0.22, h + 0.2, -0.12));
  return g;
}

/** Ein Modell aus den Weltkarten-Modellen, vergrößert auf den Maßstab des Dorfes */
function scaled(s: number, fill: (g: Group) => void): Group {
  const outer = new Group();
  const inner = new Group();
  inner.scale.setScalar(s);
  fill(inner);
  outer.add(inner);
  return outer;
}

/**
 * Gebäude eines fremden Ortes. level = Stufe der Wohnhäuser (größere Dörfer haben größere Häuser),
 * variant = laufende Nummer, damit nicht alle Zelte gleich aussehen.
 */
export function makeSiteBuilding(kind: SiteThing, placeId: string, stone: boolean, level: number, anim: SiteAnim, variant = 0): Group {
  const look = siteLook(placeId);
  switch (kind) {
    case 'halle':
      return hall(look, anim);
    case 'turm':
      return watchtower(stone);
    case 'haus': {
      if (placeId === 'nebelmoor') return stiltHut(look);
      const m = makeBuilding('haus', level).model;
      recolor(m, [[HOUSE_WALL, look.wall], ...HOUSE_ROOFS.map((r): [string, string] => [r, look.roof])]);
      return m;
    }
    case 'feld':
    case 'lager':
    case 'brunnen':
    case 'markt':
      return makeBuilding(kind, kind === 'lager' ? 2 : 1).model;
    case 'zelt':
      return scaled(2.1, (g) => tent(g, 0, 0, ['#7A3B2A', '#5C4632', '#6B5A3A'][variant % 3], Math.PI / 4));
    case 'feuer':
      return scaled(2.6, (g) => campfire(g, anim.fires, 0, 0));
    case 'beute': {
      const t = treasure(0, 0, 'gold');
      const glint = t.getObjectByName('glint');
      if (glint) {
        (glint as Mesh).material = glintMat;
        anim.glints.push(glint);
      }
      return scaled(2.3, (g) => g.add(t));
    }
    case 'holz':
      return woodpile();
    case 'hoehle':
      return scaled(2.2, (g) => cave(g, 0, -0.1, 1));
    case 'burg':
      // Die Burg einer fernen Stadt ist heller und trägt das Banner des Stadtherrn
      return LOOKS[placeId] ? castleKeep(anim, '#A39C90', '#8E877C', look.banner) : castleKeep(anim);
    case 'kirche':
      return church(look);
    case 'steinhaus':
      return stoneHouse(look, variant);
  }
}

/* ---------- Verteidiger ---------- */

/** Figur: Der Körper sitzt in einer eigenen Gruppe, damit er beim Gehen wippen kann */
export interface SiteFigure {
  root: Group;
  body: Group;
  /** Schwertarm (Krieger und Jarl), dreht sich beim Zuschlagen */
  arm?: Group;
  /** Bogenschützen: Bogen, Pfeil und Zugarm */
  bow?: ArcherModel;
  /** Reiter: das Pferd, dessen Beine beim Reiten galoppieren */
  horse?: HorseModel;
}

const SKIN = '#F1D2B0';
const headGeo = new SphereGeometry(0.085, 8, 6);

/** Eigene Truppen im Kampf: Waffenrock wie zu Hause, Ausrüstung je Rang, Reiter auf ihrem Pferd */
export function makeTroop(kind: TroopKind, rank: number, horse = 1): SiteFigure {
  if (kind === 'reiter') {
    const m = makeRider(horse);
    showRank(m, rank);
    return { root: m.root, body: m.seat, arm: m.arm, horse: m.horse };
  }
  if (kind === 'bogner') {
    const m = makeArcher();
    showArcherRank(m, rank);
    return { root: m.root, body: m.body, bow: m };
  }
  const m = makeSoldier();
  showRank(m, rank);
  return { root: m.root, body: m.body, arm: m.arm };
}

/** Krieger: Waffenrock in der Farbe des Dorfes, Schwert und Schild */
function warrior(color: string): SiteFigure {
  const m = makeSoldier();
  showRank(m, 1);
  recolor(m.root, [['#8E2F2F', color]]);
  return { root: m.root, body: m.body, arm: m.arm };
}

/** Jarl: größer, mit Pelzumhang, rotem Bart und goldenem Reif auf dem Helm */
function jarl(color: string): SiteFigure {
  const m = makeSoldier();
  showRank(m, 2);
  recolor(m.root, [['#8E2F2F', color]]);
  m.body.add(part(box(0.26, 0.3, 0.035), '#5B3A22', 0, 0.2, -0.11));
  m.body.add(part(cyl(0.125, 0.125, 0.06, 9), '#8A7A62', 0, 0.29, 0));
  m.body.add(part(cyl(0.1, 0.1, 0.035, 10), '#E8C547', 0, 0.405, 0));
  m.body.add(part(box(0.11, 0.09, 0.05), '#B5652E', 0, 0.3, 0.075));
  m.root.scale.setScalar(1.45);
  return { root: m.root, body: m.body, arm: m.arm };
}

/** Stadtherr: groß, mit Krone, langem Umhang in der Farbe der Stadt und Brustpanzer */
function lord(color: string): SiteFigure {
  const m = makeSoldier();
  showRank(m, 2);
  recolor(m.root, [['#8E2F2F', color]]);
  m.body.add(part(box(0.27, 0.34, 0.035), color, 0, 0.17, -0.11));
  m.body.add(part(box(0.15, 0.16, 0.03), '#C9CDD2', 0, 0.2, 0.095));
  m.body.add(part(cyl(0.11, 0.11, 0.04, 10), '#7A5A8A', 0, 0.28, 0));
  // Krone mit Zacken
  m.body.add(part(cyl(0.085, 0.085, 0.05, 10), '#E8C547', 0, 0.455, 0));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    m.body.add(part(cone(0.02, 0.05, 4), '#E8C547', Math.cos(a) * 0.075, 0.5, Math.sin(a) * 0.075));
  }
  m.root.scale.setScalar(1.5);
  return { root: m.root, body: m.body, arm: m.arm };
}

/** Bogenschütze: Waffenrock in der Farbe des Dorfes, Kapuze, Köcher und Bogen */
function archer(color: string): SiteFigure {
  const m = makeArcher(color);
  showArcherRank(m, 1);
  return { root: m.root, body: m.body, bow: m };
}

/** Räuber: braune Kapuze, Tuch vor dem Gesicht, Knüppel; der Hauptmann trägt Hut mit Feder und Schwert */
function robber(captain: boolean): SiteFigure {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.07, 0.11, 0.28, 7), captain ? '#7A2A28' : '#5C4632', 0, 0.14, 0));
  body.add(part(box(0.16, 0.03, 0.17), '#2B1D12', 0, 0.12, 0));
  body.add(part(headGeo, SKIN, 0, 0.36, 0));
  body.add(part(box(0.14, 0.05, 0.03), '#2B1D12', 0, 0.33, 0.08));
  if (captain) {
    body.add(part(cyl(0.17, 0.17, 0.02, 10), '#2B1D12', 0, 0.45, 0));
    body.add(part(cyl(0.08, 0.1, 0.11, 8), '#2B1D12', 0, 0.51, 0));
    body.add(part(box(0.02, 0.16, 0.05), '#E8C547', 0.08, 0.57, -0.03));
    body.add(part(box(0.022, 0.03, 0.28), '#C9CDD2', 0.12, 0.13, 0.14));
  } else {
    body.add(part(cone(0.11, 0.19, 7), '#3B2A1C', 0, 0.47, -0.01));
    const club = part(box(0.045, 0.3, 0.045), '#6B4A2F', 0.13, 0.2, 0.04);
    club.rotation.x = 0.5;
    body.add(club);
  }
  root.add(body);
  root.scale.setScalar(captain ? 1.2 : 1.0);
  return { root, body };
}

/** Tier aus der Weltkarte, vergrößert */
function animal(make: (g: Group) => void, s: number): SiteFigure {
  const root = new Group();
  const body = new Group();
  body.scale.setScalar(s);
  make(body);
  root.add(body);
  return { root, body };
}

/** Räuber, die das eigene Dorf überfallen; der mit Bogen trägt Kapuze und Tuch wie die anderen */
export function makeRaider(kind: RaiderKind): SiteFigure {
  if (kind !== 'schuetze') return robber(kind === 'hauptmann');
  const m = makeArcher('#5C4632', '#3B2A1C');
  m.body.add(part(box(0.14, 0.05, 0.03), '#2B1D12', 0, 0.33, 0.08));
  showArcherRank(m, 0);
  return { root: m.root, body: m.body, bow: m };
}

export function makeDefender(kind: Exclude<DefenderKind, 'turm'>, placeId: string): SiteFigure {
  const color = siteLook(placeId).banner;
  switch (kind) {
    case 'jarl':
      return jarl(color);
    case 'herr':
      return lord(color);
    case 'krieger':
      return warrior(color);
    case 'bogner':
      return archer(color);
    case 'hauptmann':
      return robber(true);
    case 'raeuber':
      return robber(false);
    case 'wolf':
      return animal((g) => wolf(g, 0, 0, 0), 2.4);
    case 'baer':
      return animal((g) => bear(g, 0, 0, 0), 2.7);
  }
}
