/*
 * Fremde Orte aus der Nähe: der Plan eines Dorfes, Räuberlagers oder einer Tierhöhle.
 * Wo Häuser, Palisade, Türme und Verteidiger stehen, entsteht immer gleich aus dem Schlüssel
 * des Ortes. So sieht ein Dorf beim zweiten Besuch genauso aus wie beim ersten.
 * Vor einem Angriff stellt der Spieler seine Truppen rund um den Kern (core) auf.
 *
 * Koordinaten: Rasterfelder 0 … size−1 wie im eigenen Dorf. Figuren und Bäume stehen
 * auf Kommazahlen im selben Raster (Feldmitte = Feld + 0,5).
 */
import { SITE, isTarget, placeById, type DefenderKind, type PlaceDef } from './config';
import { mulberry32 } from './rng';

/** Was auf einem Plan stehen kann */
export type SiteThing =
  /** Langhaus des Jarls */
  | 'halle'
  | 'haus'
  | 'feld'
  /** Vorratslager: Hier liegt die Beute */
  | 'lager'
  | 'brunnen'
  | 'markt'
  | 'turm'
  | 'zelt'
  | 'feuer'
  | 'hoehle'
  /** Bergfried der Räuberburg */
  | 'burg'
  /** Haufen mit Beute (Kisten, Säcke) */
  | 'beute'
  /** Holzstapel */
  | 'holz'
  /** Ferne Städte: Kirche mit Turm und Haus aus Stein */
  | 'kirche'
  | 'steinhaus';

export interface SiteBuilding {
  kind: SiteThing;
  x: number;
  z: number;
  w: number;
  h: number;
}

/** Ein Verteidiger; Wachtürme sind Gebäude, auf ihnen steht ein Bogenschütze */
export interface SiteUnit {
  kind: Exclude<DefenderKind, 'turm'>;
  x: number;
  z: number;
  /** Blickrichtung (Drehung um die Hochachse, 0 = nach Süden, zum Betrachter) */
  rot: number;
  /** Steht oben auf einem Wachturm */
  onTower: boolean;
  /** Zweiter Punkt, zwischen dem und x/z er auf und ab geht (Wache, Streife) */
  patrol: { x: number; z: number } | null;
}

export interface SiteLayout {
  id: string;
  size: number;
  /** Palisade aus Holz, Mauer aus Stein oder offen */
  wall: 'holz' | 'stein' | null;
  /** Felder mit Palisade oder Mauer (ohne Tor und ohne Türme) */
  walls: { x: number; z: number }[];
  /** Tor in der Südseite: Felder x … x+w−1 in Reihe z */
  gate: { x: number; z: number; w: number } | null;
  /** Das Tor ist zu (ferne Städte, seit Version 0.0.22): Man muss es einschlagen oder über die Mauer */
  gateClosed?: boolean;
  /** Kern des Ortes (Palisade samt Innerem, bei Höhlen der Platz davor): Hier darf man keine Truppen aufstellen */
  core: Rect;
  buildings: SiteBuilding[];
  paths: { x: number; z: number }[];
  water: { x: number; z: number }[];
  trees: { x: number; z: number; s: number; pine: boolean }[];
  rocks: { x: number; z: number; s: number }[];
  units: SiteUnit[];
}

/** Grundflächen (Breite × Tiefe in Feldern) */
export const SITE_SIZES: Record<SiteThing, [number, number]> = {
  halle: [4, 2],
  haus: [1, 1],
  feld: [2, 2],
  lager: [2, 1],
  brunnen: [1, 1],
  markt: [2, 2],
  turm: [1, 1],
  zelt: [1, 1],
  feuer: [1, 1],
  hoehle: [3, 2],
  burg: [2, 2],
  beute: [1, 1],
  holz: [1, 1],
  kirche: [2, 2],
  steinhaus: [1, 1],
};

/** Inhalt eines Rasterfeldes beim Erzeugen */
const Cell = { Free: 0, Building: 1, Wall: 2, Path: 3, Water: 4 } as const;
type Cell = (typeof Cell)[keyof typeof Cell];

/** Gleicher Name → gleiche Zahl (für den Startwert) */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

class Planner {
  readonly cells: Cell[];
  readonly layout: SiteLayout;
  /** Felder, auf denen schon jemand steht */
  private readonly taken = new Set<number>();

  constructor(
    readonly size: number,
    readonly rnd: () => number,
    id: string,
  ) {
    this.cells = new Array<Cell>(size * size).fill(Cell.Free);
    this.layout = { id, size, wall: null, walls: [], gate: null, core: { x0: 0, z0: 0, x1: -1, z1: -1 }, buildings: [], paths: [], water: [], trees: [], rocks: [], units: [] };
  }

  at(x: number, z: number): Cell {
    return x < 0 || z < 0 || x >= this.size || z >= this.size ? Cell.Wall : this.cells[x * this.size + z];
  }
  set(x: number, z: number, c: Cell): void {
    this.cells[x * this.size + z] = c;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.rnd() * (hi - lo + 1));
  }

  /** Passt ein Gebäude hierher? margin = so viele Felder Abstand zu anderen Gebäuden */
  fits(x: number, z: number, w: number, h: number, margin: number): boolean {
    if (x < 1 || z < 1 || x + w > this.size - 1 || z + h > this.size - 1) return false;
    for (let i = x; i < x + w; i++) for (let j = z; j < z + h; j++) if (this.at(i, j) !== Cell.Free) return false;
    for (let i = x - margin; i < x + w + margin; i++) {
      for (let j = z - margin; j < z + h + margin; j++) if (this.at(i, j) === Cell.Building) return false;
    }
    return true;
  }

  put(kind: SiteThing, x: number, z: number): SiteBuilding {
    const [w, h] = SITE_SIZES[kind];
    for (let i = x; i < x + w; i++) for (let j = z; j < z + h; j++) this.set(i, j, Cell.Building);
    const b = { kind, x, z, w, h };
    this.layout.buildings.push(b);
    return b;
  }

  /** Gebäude irgendwo im Bereich [x0, x1] × [z0, z1] (Ecke oben links) abstellen */
  place(kind: SiteThing, x0: number, z0: number, x1: number, z1: number, margin = 1, outside?: Rect): SiteBuilding | null {
    const [w, h] = SITE_SIZES[kind];
    for (let t = 0; t < 120; t++) {
      const x = this.int(x0, x1 - w + 1);
      const z = this.int(z0, z1 - h + 1);
      if (outside && overlaps(outside, x, z, w, h)) continue;
      if (this.fits(x, z, w, h, margin)) return this.put(kind, x, z);
    }
    return null;
  }

  path(x: number, z: number): void {
    if (this.at(x, z) !== Cell.Free) return;
    this.set(x, z, Cell.Path);
    this.layout.paths.push({ x, z });
  }

  /** Palisade oder Mauer um ein Rechteck, Tor (2 Felder) mitten in der Südseite, Türme an den Ecken */
  wallRing(r: Rect, kind: 'holz' | 'stein', towers: number): void {
    const L = this.layout;
    L.wall = kind;
    L.core = { ...r };
    const gx = Math.floor((r.x0 + r.x1) / 2);
    L.gate = { x: gx, z: r.z1, w: 2 };
    // Ecken vorne zuerst: Die sieht man beim Ansehen am besten
    const corners = [
      [r.x0, r.z1],
      [r.x1, r.z1],
      [r.x0, r.z0],
      [r.x1, r.z0],
    ].slice(0, towers);
    for (const [x, z] of corners) this.put('turm', x, z);
    for (let x = r.x0; x <= r.x1; x++) {
      for (const z of [r.z0, r.z1]) {
        if (z === r.z1 && x >= gx && x < gx + 2) continue;
        this.wallAt(x, z);
      }
    }
    for (let z = r.z0 + 1; z < r.z1; z++) for (const x of [r.x0, r.x1]) this.wallAt(x, z);
    for (let x = gx; x < gx + 2; x++) this.set(x, r.z1, Cell.Path);
  }

  private wallAt(x: number, z: number): void {
    if (this.at(x, z) !== Cell.Free) return;
    this.set(x, z, Cell.Wall);
    this.layout.walls.push({ x, z });
  }

  /** Kann man hier stehen (frei oder Weg) und steht dort noch niemand? */
  standable(x: number, z: number): boolean {
    const c = this.at(x, z);
    return (c === Cell.Free || c === Cell.Path) && !this.taken.has(x * this.size + z);
  }

  /** Gerade Reihe oder Spalte von Feld zu Feld, nur über Felder, auf denen man stehen kann */
  clearLine(ax: number, az: number, bx: number, bz: number): boolean {
    const n = Math.max(Math.abs(bx - ax), Math.abs(bz - az));
    for (let i = 0; i <= n; i++) {
      const c = this.at(ax + Math.sign(bx - ax) * i, az + Math.sign(bz - az) * i);
      if (c !== Cell.Free && c !== Cell.Path) return false;
    }
    return true;
  }

  /** Verteidiger auf ein freies Feld im Bereich stellen; walk = so weit geht er Streife */
  unit(kind: SiteUnit['kind'], r: Rect, rot: number | null = null, walk = 0): SiteUnit | null {
    for (let t = 0; t < 200; t++) {
      const x = this.int(r.x0, r.x1);
      const z = this.int(r.z0, r.z1);
      if (!this.standable(x, z)) continue;
      return this.unitAt(kind, x, z, rot ?? (this.rnd() - 0.5) * 2.4, walk);
    }
    return null;
  }

  unitAt(kind: SiteUnit['kind'], x: number, z: number, rot: number, walk = 0, onTower = false): SiteUnit {
    this.taken.add(x * this.size + z);
    const u: SiteUnit = { kind, x: x + 0.5, z: z + 0.5, rot, onTower, patrol: null };
    // Streife geradeaus entlang einer Reihe oder Spalte, damit niemand an einer Ecke durch ein Zelt läuft
    if (walk > 0) {
      for (let t = 0; t < 30 && !u.patrol; t++) {
        const step = (this.rnd() < 0.5 ? -1 : 1) * this.int(2, walk);
        const [tx, tz] = this.rnd() < 0.5 ? [x + step, z] : [x, z + step];
        if (this.standable(tx, tz) && this.clearLine(x, z, tx, tz)) u.patrol = { x: tx + 0.5, z: tz + 0.5 };
      }
    }
    this.layout.units.push(u);
    return u;
  }

  /** Bäume und Felsen außerhalb von keep (Rechteck, um away Felder vergrößert) */
  nature(trees: number, rocks: number, pineShare: number, keep: Rect | null, away = 2): void {
    const L = this.layout;
    const blocked = (x: number, z: number): boolean => {
      if (keep && x >= keep.x0 - away && x <= keep.x1 + away && z >= keep.z0 - away && z <= keep.z1 + away) return true;
      for (let i = x - 1; i <= x + 1; i++) for (let j = z - 1; j <= z + 1; j++) if (this.at(i, j) === Cell.Building || this.at(i, j) === Cell.Path) return true;
      return this.at(x, z) !== Cell.Free;
    };
    const used = new Set<number>();
    const spot = (): [number, number] | null => {
      for (let t = 0; t < 80; t++) {
        const x = this.int(0, this.size - 1);
        const z = this.int(0, this.size - 1);
        if (used.has(x * this.size + z) || blocked(x, z)) continue;
        used.add(x * this.size + z);
        return [x, z];
      }
      return null;
    };
    for (let i = 0; i < trees; i++) {
      const p = spot();
      if (p) L.trees.push({ x: p[0] + 0.3 + this.rnd() * 0.4, z: p[1] + 0.3 + this.rnd() * 0.4, s: 0.8 + this.rnd() * 0.45, pine: this.rnd() < pineShare });
    }
    for (let i = 0; i < rocks; i++) {
      const p = spot();
      if (p) L.rocks.push({ x: p[0] + 0.5, z: p[1] + 0.5, s: 0.7 + this.rnd() * 0.7 });
    }
  }
}

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const overlaps = (r: Rect, x: number, z: number, w: number, h: number): boolean => x <= r.x1 && x + w - 1 >= r.x0 && z <= r.z1 && z + h - 1 >= r.z0;
const inner = (r: Rect): Rect => ({ x0: r.x0 + 1, z0: r.z0 + 1, x1: r.x1 - 1, z1: r.z1 - 1 });

/** Rechteck der Palisade: halbe Breite r Felder um die Mitte */
function ring(size: number, r: number): Rect {
  const c = size / 2;
  return { x0: c - r, z0: c - r, x1: c + r - 1, z1: c + r - 1 };
}

/** Weg vom Tor nach draußen bis zum Rand des Plans */
function roadOut(p: Planner): void {
  const g = p.layout.gate;
  if (!g) return;
  for (let z = g.z + 1; z < p.size; z++) for (let x = g.x; x < g.x + g.w; x++) p.path(x, z);
}

/** Dorf eines fremden Volkes: Palisade, Langhaus des Jarls, Häuser, Felder davor */
function village(p: Planner, place: PlaceDef, d: number, def: Partial<Record<DefenderKind, number>>): void {
  const id = place.id;
  const r = ring(p.size, 3 + d);
  const inside = inner(r);
  const c = p.size / 2;
  p.wallRing(r, id === 'felsenheim' ? 'stein' : 'holz', def.turm ?? 0);
  // Langhaus hinten in der Mitte, davor der Platz und der Weg zum Tor
  const hall = p.put('halle', c - 2, r.z0 + 2);
  for (let z = hall.z + hall.h; z < r.z1; z++) for (let x = c - 1; x <= c; x++) p.path(x, z);
  p.place('lager', hall.x + hall.w + 1, hall.z, inside.x1, hall.z + 2, 0) ?? p.place('lager', inside.x0, inside.z0, inside.x1, inside.z1);
  p.place('brunnen', inside.x0, hall.z + hall.h + 1, inside.x1, inside.z1, 1);
  if (id === 'weidenfurt') p.place('markt', inside.x0, inside.z0, inside.x1, inside.z1);
  if (id === 'tannengrund') for (let i = 0; i < 3; i++) p.place('holz', inside.x0, inside.z0, inside.x1, inside.z1, 0);
  for (let i = 0; i < 3 + d; i++) p.place('haus', inside.x0, inside.z0, inside.x1, inside.z1);
  roadOut(p);
  // Felder links und rechts vor der Palisade
  const fields = 1 + Math.floor(d / 2);
  for (let i = 0; i < fields; i++) p.place('feld', 1, 1, p.size - 2, p.size - 2, 1, { x0: r.x0 - 1, z0: r.z0 - 1, x1: r.x1 + 1, z1: r.z1 + 1 });
  if (id === 'nebelmoor') pools(p, r, 5);

  // Der Jarl steht vor seinem Langhaus, Krieger am Tor und auf Streife, Bogenschützen auf den Türmen
  p.unitAt('jarl', c - 1, hall.z + hall.h, 0);
  let krieger = def.krieger ?? 0;
  for (const x of [c - 2, c + 1]) {
    if (krieger > 0 && p.standable(x, r.z1 - 1)) {
      p.unitAt('krieger', x, r.z1 - 1, 0);
      krieger--;
    }
  }
  for (; krieger > 0; krieger--) p.unit('krieger', inside, null, 3);
  let bogner = def.bogner ?? 0;
  for (const t of p.layout.buildings.filter((b) => b.kind === 'turm')) {
    if (bogner <= 0) break;
    p.unitAt('bogner', t.x, t.z, Math.atan2(t.x + 0.5 - c, t.z + 0.5 - c), 0, true);
    bogner--;
  }
  for (; bogner > 0; bogner--) p.unit('bogner', inside, 0);
  p.nature(id === 'tannengrund' ? 34 : 20, id === 'felsenheim' ? 16 : 5, id === 'tannengrund' ? 0.85 : 0.4, r);
}

/** Wasserlöcher außerhalb der Palisade (Nebelmoor) */
function pools(p: Planner, r: Rect, count: number): void {
  for (let i = 0; i < count; i++) {
    for (let t = 0; t < 40; t++) {
      const x = p.int(1, p.size - 3);
      const z = p.int(1, p.size - 3);
      if (overlaps({ x0: r.x0 - 1, z0: r.z0 - 1, x1: r.x1 + 1, z1: r.z1 + 1 }, x, z, 2, 2)) continue;
      if (![0, 1].every((a) => [0, 1].every((b) => p.at(x + a, z + b) === Cell.Free))) continue;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        p.set(x + a, z + b, Cell.Water);
        p.layout.water.push({ x: x + a, z: z + b });
      }
      break;
    }
  }
}

/** Räuberlager: Palisade, Zelte um ein Lagerfeuer, Beutehaufen; die Räuberburg hat einen Bergfried */
function camp(p: Planner, place: PlaceDef, d: number, def: Partial<Record<DefenderKind, number>>): void {
  const id = place.id;
  const castle = id === 'raeuberburg';
  const r = ring(p.size, 3 + d);
  const inside = inner(r);
  const c = p.size / 2;
  p.wallRing(r, castle ? 'stein' : 'holz', def.turm ?? 0);
  if (castle) p.put('burg', c - 1, r.z0 + 1);
  const fire = p.put('feuer', c - 1, c);
  for (let z = fire.z + 1; z < r.z1; z++) p.path(c - 1, z);
  for (let i = 0; i < (castle ? 1 : 2); i++) p.place('beute', inside.x0, inside.z0, inside.x1, c - 1, 0);
  for (let i = 0; i < (castle ? 4 : 2 + 2 * d); i++) p.place('zelt', inside.x0, inside.z0, inside.x1, inside.z1);
  roadOut(p);
  // Der Hauptmann wärmt sich am Feuer, die Räuber lungern herum oder gehen Streife
  p.unitAt('hauptmann', fire.x + 1, fire.z, -Math.PI / 2);
  for (let n = def.raeuber ?? 0; n > 0; n--) p.unit('raeuber', inside, null, n % 2 ? 3 : 0);
  p.nature(id === 'dornwald' ? 44 : 26, castle ? 14 : 6, 0.3, r);
}

/**
 * Ferne Stadt: Steinmauer mit Türmen, die Burg des Stadtherrn, Kirchen, Steinhäuser und ein Markt.
 * Vorne liegt das Ufer, an dem die Schiffe landen.
 */
function city(p: Planner, place: PlaceDef, d: number, def: Partial<Record<DefenderKind, number>>): void {
  const id = place.id;
  // Zwei Reihen Wasser am unteren Rand: Fluss oder Meer
  for (let x = 0; x < p.size; x++) {
    for (let z = p.size - 2; z < p.size; z++) {
      p.set(x, z, Cell.Water);
      p.layout.water.push({ x, z });
    }
  }
  const r = ring(p.size, 3 + d);
  const inside = inner(r);
  const c = p.size / 2;
  p.wallRing(r, 'stein', def.turm ?? 0);
  p.layout.gateClosed = true;
  // Die Burg hinten in der Mitte, davor der Weg zum Tor
  const keep = p.put('burg', c - 1, r.z0 + 1);
  for (let z = keep.z + keep.h; z < r.z1; z++) for (let x = c - 1; x <= c; x++) p.path(x, z);
  for (let i = 0; i < (id === 'rom' ? 2 : 1); i++) p.place('kirche', inside.x0, inside.z0, inside.x1, inside.z1, 1);
  p.place('lager', inside.x0, inside.z0, inside.x1, inside.z1, 0);
  p.place('markt', inside.x0, inside.z0, inside.x1, inside.z1);
  p.place('brunnen', inside.x0, keep.z + keep.h + 1, inside.x1, inside.z1, 1);
  for (let i = 0; i < 4 + d; i++) p.place('steinhaus', inside.x0, inside.z0, inside.x1, inside.z1, 0);
  roadOut(p);
  // Gärten vor der Mauer
  for (let i = 0; i < d - 2; i++) p.place('feld', 1, 1, p.size - 2, p.size - 3, 1, { x0: r.x0 - 1, z0: r.z0 - 1, x1: r.x1 + 1, z1: r.z1 + 1 });

  // Der Stadtherr steht vor seiner Burg, Krieger am Tor und auf Streife, Bogenschützen auf den Türmen
  p.unitAt('herr', c - 1, keep.z + keep.h, 0);
  let krieger = def.krieger ?? 0;
  for (const x of [c - 2, c + 1]) {
    if (krieger > 0 && p.standable(x, r.z1 - 1)) {
      p.unitAt('krieger', x, r.z1 - 1, 0);
      krieger--;
    }
  }
  for (; krieger > 0; krieger--) p.unit('krieger', inside, null, 3);
  let bogner = def.bogner ?? 0;
  for (const t of p.layout.buildings.filter((b) => b.kind === 'turm')) {
    if (bogner <= 0) break;
    p.unitAt('bogner', t.x, t.z, Math.atan2(t.x + 0.5 - c, t.z + 0.5 - c), 0, true);
    bogner--;
  }
  for (; bogner > 0; bogner--) p.unit('bogner', inside, 0);
  p.nature(14, 4, 0.25, r);
}

/** Tierhöhle: Felshügel mit Höhle, ringsum Wald und Felsen, kein Zaun */
function den(p: Planner, def: Partial<Record<DefenderKind, number>>): void {
  const c = p.size / 2;
  p.layout.core = { x0: c - 4, z0: c - 4, x1: c + 3, z1: c + 4 };
  const cave = p.put('hoehle', c - 2, c - 3);
  p.put('beute', cave.x + cave.w, cave.z + 1);
  const front: Rect = { x0: c - 4, z0: cave.z + cave.h, x1: c + 3, z1: cave.z + cave.h + 4 };
  for (let n = def.wolf ?? 0; n > 0; n--) p.unit('wolf', front, null, n % 2 ? 2 : 0);
  if (def.baer) p.unitAt('baer', c - 1, cave.z + cave.h + 1, 0, 3);
  p.nature(38, 14, 0.45, p.layout.core, 1);
}

/** Plan eines Ortes, den man angreifen kann; null für alle anderen */
export function createSite(id: string): SiteLayout | null {
  const place = placeById(id);
  if (!isTarget(place)) return null;
  const p = new Planner(SITE.size, mulberry32(SITE.seed + hash(id)), id);
  if (place.kind === 'volk') village(p, place, place.difficulty, place.defense);
  else if (place.kind === 'stadt') city(p, place, place.difficulty, place.defense);
  else if (place.kind === 'raeuber') camp(p, place, place.difficulty, place.defense);
  else den(p, place.defense);
  return p.layout;
}
