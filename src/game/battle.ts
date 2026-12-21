/*
 * Ein Kampf um einen fremden Ort. Die Simulation ist rein und gleichbleibend: Derselbe Plan,
 * dieselbe Aufstellung und derselbe Startwert ergeben immer genau denselben Kampf.
 * Das Spiel rechnet einen Kampf beim Angriff einmal ganz durch (für das Ergebnis), die Grafik
 * spielt ihn mit einer eigenen Simulation Schritt für Schritt ab.
 *
 * Wie gekämpft wird:
 * - Angreifer suchen sich selbst den nächsten Gegner. Krieger brechen dabei durch Palisaden
 *   und Mauern, wenn der Weg zum Tor zu weit ist; Bogenschützen gehen außen herum und
 *   schießen über Mauern hinweg.
 * - Verteidiger gehen Streife, bis ein Angreifer in die Nähe kommt, sie getroffen werden oder
 *   ein Nachbar Alarm schlägt. Dann stürmen sie los.
 * - Wachtürme schießen selbst; ein Bogenschütze oben auf dem Turm schießt weiter und fällt,
 *   wenn der Turm einstürzt.
 * - Ein Rammbock rollt zur nächsten Mauer und schlägt ein großes Loch hinein, danach rammt er
 *   Türme. Krieger mit Sturmleitern legen sie an die Mauer; über eine Leiter klettern alle
 *   Krieger hinüber (Reiter nicht).
 * - Gewonnen ist, wenn kein Verteidiger und kein Turm mehr steht; verloren, wenn alle
 *   Angreifer gefallen sind oder die Zeit abläuft. Ein Rammbock allein gewinnt nicht.
 */
import { COMBAT, HORSE_LEVELS, WEAPONS, type DefenderKind, type FighterStats, type TroopKind } from './config';
import { Heap } from './pathfinding';
import { mulberry32 } from './rng';
import type { SiteLayout } from './sites';
import type { TroopData } from './types';

/** Sekunden pro Schritt der Simulation */
export const STEP = 0.05;

/** a = Angreifer (deine Truppen), d = Verteidiger */
export type Side = 'a' | 'd';
export type FighterKind = TroopKind | Exclude<DefenderKind, 'turm'> | 'rammbock';

export interface Fighter {
  id: number;
  side: Side;
  kind: FighterKind;
  /** Nur eigene Truppen: Rang und Id des Soldaten */
  rank: number;
  soldier: number;
  /** Nur Reiter: Stufe des Pferdes */
  horse?: number;
  x: number;
  z: number;
  /** Blickrichtung um die Hochachse (0 = nach Süden) */
  rot: number;
  hp: number;
  s: FighterStats;
  /** Steht oben auf diesem Turm (Index in towers), sonst −1 */
  tower: number;
  /** Verteidiger: hat Alarm geschlagen und kämpft */
  alert: boolean;
  /** Sekunden bis zum nächsten Angriff */
  cool: number;
  /** Zeitpunkt (Sekunden) des letzten Angriffs, für die Ausholbewegung; −1 = noch nie */
  struck: number;
  moving: boolean;
  dead: boolean;
  diedAt: number;
  /** Feld, zu dem die Figur gerade geht, oder −1 */
  next: number;
  /** Streife zwischen home und patrol */
  home: { x: number; z: number };
  patrol: { x: number; z: number } | null;
  leg: number;
  wait: number;
  /** Nur Krieger: trägt noch eine Sturmleiter */
  ladder: boolean;
  /** Legt gerade eine Leiter an: fertig zu diesem Zeitpunkt (−1 = nicht) */
  busy: number;
  /** Nur Rammbock: so viele Löcher hat er schon geschlagen */
  holes: number;
}

export interface TowerState {
  x: number;
  z: number;
  hp: number;
  max: number;
  cool: number;
  struck: number;
  dead: boolean;
  diedAt: number;
}

export interface WallState {
  x: number;
  z: number;
  hp: number;
  max: number;
  dead: boolean;
  diedAt: number;
  /** Angelehnte Sturmleiter: von wo aus sie angelegt wurde und wann */
  ladder: { x: number; z: number; at: number } | null;
  /** Ein Feld des geschlossenen Tores */
  gate?: true;
}

export interface Arrow {
  x0: number;
  z0: number;
  /** Zielpunkt beim Abschuss */
  x1: number;
  z1: number;
  /** Vom Turm aus geschossen (startet höher) */
  high: boolean;
  /** Ziel: Kämpfer-Id oder (tower = true) Turm-Index */
  target: number;
  tower: boolean;
  t0: number;
  t1: number;
  dmg: number;
}

export type BattleEvent =
  | { type: 'die'; id: number }
  | { type: 'wall'; i: number }
  | { type: 'tower'; i: number }
  | { type: 'hit'; x: number; z: number }
  /** Ein Verteidiger hat ins Horn geblasen: Alle kommen */
  | { type: 'horn'; x: number; z: number }
  /** Eine Sturmleiter lehnt jetzt an diesem Mauerfeld */
  | { type: 'ladder'; i: number }
  /** Der Rammbock hat zugeschlagen */
  | { type: 'ram'; id: number; x: number; z: number };

export interface BattleOutcome {
  won: boolean;
  seconds: number;
  /** Ids der gefallenen Soldaten */
  fallen: number[];
  /** Besiegte Verteidiger */
  slain: number;
  /** Rammböcke, die heil geblieben sind, und Löcher, die sie geschlagen haben */
  ramsLeft: number;
  holes: number;
}

/** Ziel eines Angriffs: ein Kämpfer oder ein Turm */
interface Foe {
  f: Fighter | null;
  tower: number;
  x: number;
  z: number;
  r: number;
  d: number;
}

const DIRS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];
/** Bogenschützen bleiben etwas innerhalb ihrer Reichweite stehen */
const RANGE_MARGIN = 0.35;
/** Verteidiger in dieser Nähe schlagen gemeinsam Alarm */
const ALARM_SPREAD = 3;
/** Bogenschützen schießen lieber auf Menschen als auf Türme (so viele Felder Unterschied) */
const TOWER_PENALTY = 2;
/** … und erst recht lieber als auf einen Rammbock */
const RAM_PENALTY = 4;
const ORTHO: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

/** Felder, die immer blockiert sind: Gebäude (außer Äckern und Türmen), Wasser, Bäume, Felsen */
export function blockedCells(layout: SiteLayout): Uint8Array {
  const n = layout.size;
  const b = new Uint8Array(n * n);
  const set = (x: number, z: number): void => {
    if (x >= 0 && z >= 0 && x < n && z < n) b[x * n + z] = 1;
  };
  for (const bl of layout.buildings) {
    if (bl.kind === 'feld' || bl.kind === 'turm') continue;
    for (let x = bl.x; x < bl.x + bl.w; x++) for (let z = bl.z; z < bl.z + bl.h; z++) set(x, z);
  }
  for (const w of layout.water) set(w.x, w.z);
  for (const t of layout.trees) set(Math.floor(t.x), Math.floor(t.z));
  for (const r of layout.rocks) set(Math.floor(r.x), Math.floor(r.z));
  return b;
}

/** Felder, auf denen man vor dem Angriff Truppen aufstellen darf (1 = ja) */
export function deployCells(layout: SiteLayout): Uint8Array {
  const n = layout.size;
  const cells = blockedCells(layout).map((v) => (v ? 0 : 1));
  for (const w of layout.walls) cells[w.x * n + w.z] = 0;
  for (const t of layout.buildings) if (t.kind === 'turm') cells[t.x * n + t.z] = 0;
  const g = COMBAT.deployGap;
  const r = layout.core;
  for (let x = r.x0 - g; x <= r.x1 + g; x++) for (let z = r.z0 - g; z <= r.z1 + g; z++) if (x >= 0 && z >= 0 && x < n && z < n) cells[x * n + z] = 0;
  return cells;
}

/**
 * Plätze für die Beute nach einem Sieg: freie Felder rund um das Vorratslager (oder den
 * Beutehaufen, sonst die Mitte des Ortes), die nächsten zuerst. Immer gleich für denselben Ort.
 */
export function lootSpots(layout: SiteLayout, count: number): { x: number; z: number }[] {
  const n = layout.size;
  const free = blockedCells(layout).map((v) => (v ? 0 : 1));
  for (const w of layout.walls) free[w.x * n + w.z] = 0;
  for (const b of layout.buildings) for (let x = b.x; x < b.x + b.w; x++) for (let z = b.z; z < b.z + b.h; z++) free[x * n + z] = 0;
  const store = layout.buildings.find((b) => b.kind === 'lager') ?? layout.buildings.find((b) => b.kind === 'beute');
  const c = layout.core;
  const cx = store ? store.x + store.w / 2 : (c.x0 + c.x1 + 1) / 2;
  const cz = store ? store.z + store.h / 2 : (c.z0 + c.z1 + 1) / 2;
  const cells: { x: number; z: number; d: number }[] = [];
  for (let x = 1; x < n - 1; x++) for (let z = 1; z < n - 1; z++) if (free[x * n + z]) cells.push({ x, z, d: Math.hypot(x + 0.5 - cx, z + 0.5 - cz) });
  cells.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
  const rnd = mulberry32(layout.id.length * 977 + n);
  return cells.slice(0, count).map((p) => ({ x: p.x + 0.35 + rnd() * 0.3, z: p.z + 0.35 + rnd() * 0.3 }));
}

/** Darf hier eine Truppe stehen? */
export function canDeploy(layout: SiteLayout, x: number, z: number, cells = deployCells(layout)): boolean {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  return cx >= 0 && cz >= 0 && cx < layout.size && cz < layout.size && cells[cx * layout.size + cz] === 1;
}

/**
 * Werte eines eigenen Soldaten; ein Reiter wird mit einem besseren Pferd stärker und schneller.
 * Eine Eisenwaffe aus der Schmiede macht mehr Schaden.
 */
export function troopStats(kind: TroopKind, rank: number, horse = 1, weapon = false): FighterStats {
  const list = COMBAT.troops[kind];
  const base = list[Math.max(0, Math.min(rank, list.length - 1))];
  const s = weapon ? { ...base, dmg: Math.round(base.dmg * WEAPONS[kind].dmg) } : base;
  if (kind !== 'reiter') return s;
  const h = HORSE_LEVELS[Math.max(0, Math.min(horse, HORSE_LEVELS.length) - 1)];
  return { ...s, hp: Math.round(s.hp * h.combat), dmg: Math.round(s.dmg * h.combat), speed: s.speed * h.speed };
}

export class BattleSim {
  readonly n: number;
  readonly fighters: Fighter[] = [];
  readonly towers: TowerState[] = [];
  readonly walls: WallState[] = [];
  readonly arrows: Arrow[] = [];
  /** Was im letzten Schritt passiert ist (für die Grafik) */
  events: BattleEvent[] = [];
  /** Vergangene Sekunden */
  time = 0;
  done = false;
  won = false;
  private readonly rnd: () => number;
  private readonly blocked: Uint8Array;
  private readonly wallAt: Int16Array;
  private readonly towerAt: Int16Array;
  private readonly detour: number;
  /** Feld ohne Ziel (alles unerreichbar) */
  private readonly none: Float32Array;
  /**
   * Entfernungsfelder: Angreifer Nahkampf (Krieger, über angelehnte Leitern) / Reiter / Fernkampf,
   * Rammbock zur Mauer / zum Turm, Verteidiger Nahkampf / Fernkampf / Rückzug in die Mitte
   */
  private fields: Record<'am' | 'ah' | 'ar' | 'rw' | 'rt' | 'dm' | 'dr' | 'dc', Float32Array>;
  private planAt = 0;
  private alertAt = 0;
  /** Zeitpunkt, ab dem alle Verteidiger kommen (−1 = noch kein Alarm) */
  hornAt = -1;
  /** Seit diesem Zeitpunkt kommt kein Angreifer mehr an einen Gegner heran (−1 = es geht noch weiter) */
  private stuckSince = -1;
  private dirty = true;

  constructor(
    readonly layout: SiteLayout,
    troops: TroopData[],
    seed: number,
    rams: { x: number; z: number }[] = [],
  ) {
    const n = (this.n = layout.size);
    this.rnd = mulberry32(seed);
    this.blocked = blockedCells(layout);
    this.wallAt = new Int16Array(n * n).fill(-1);
    this.towerAt = new Int16Array(n * n).fill(-1);
    const wall = COMBAT.wall[layout.wall ?? 'holz'];
    this.detour = wall.detour;
    layout.walls.forEach((w, i) => {
      this.walls.push({ x: w.x, z: w.z, hp: wall.hp, max: wall.hp, dead: false, diedAt: -1, ladder: null });
      this.wallAt[w.x * n + w.z] = i;
    });
    // Ein geschlossenes Tor zählt wie Mauer (hinter den Mauerstücken, gate = true), nur fester
    const g = layout.gate;
    if (g && layout.gateClosed) {
      for (let x = g.x; x < g.x + g.w; x++) {
        this.wallAt[x * n + g.z] = this.walls.length;
        this.walls.push({ x, z: g.z, hp: COMBAT.gate.hp, max: COMBAT.gate.hp, dead: false, diedAt: -1, ladder: null, gate: true });
      }
    }
    for (const b of layout.buildings) {
      if (b.kind !== 'turm') continue;
      this.towerAt[b.x * n + b.z] = this.towers.length;
      this.towers.push({ x: b.x, z: b.z, hp: COMBAT.tower.hp, max: COMBAT.tower.hp, cool: 0.5 + this.rnd(), struck: -1, dead: false, diedAt: -1 });
    }
    for (const t of troops) {
      const s = troopStats(t.kind, t.rank, t.horse, !!t.weapon);
      const f = this.add('a', t.kind, s, t.x, t.z, Math.PI);
      f.rank = t.rank;
      f.soldier = t.soldier;
      if (t.horse !== undefined) f.horse = t.horse;
      // Leitern tragen nur Krieger, und nur gegen Orte mit Mauer
      f.ladder = !!t.ladder && t.kind === 'krieger' && layout.walls.length > 0;
      f.alert = true;
    }
    for (const r of rams) {
      const f = this.add('a', 'rammbock', COMBAT.ram, r.x, r.z, Math.PI);
      f.alert = true;
    }
    for (const u of layout.units) {
      const base = COMBAT.defenders[u.kind];
      const tower = u.onTower ? this.towerAt[Math.floor(u.x) * n + Math.floor(u.z)] : -1;
      const s = tower >= 0 ? { ...base, range: base.range + COMBAT.towerRange } : base;
      const f = this.add('d', u.kind, s, u.x, u.z, u.rot);
      f.tower = tower;
      f.patrol = u.patrol ? { ...u.patrol } : null;
    }
    const empty = (this.none = new Float32Array(n * n).fill(Infinity));
    this.fields = { am: empty, ah: empty, ar: empty, rw: empty, rt: empty, dm: empty, dr: empty, dc: empty };
  }

  private add(side: Side, kind: FighterKind, s: FighterStats, x: number, z: number, rot: number): Fighter {
    const f: Fighter = {
      id: this.fighters.length,
      side,
      kind,
      rank: 0,
      soldier: 0,
      x,
      z,
      rot,
      hp: s.hp,
      s,
      tower: -1,
      alert: false,
      cool: this.rnd() * s.every,
      struck: -1,
      moving: false,
      dead: false,
      diedAt: -1,
      next: -1,
      home: { x, z },
      patrol: null,
      leg: 0,
      wait: this.rnd() * COMBAT.patrolPause,
      ladder: false,
      busy: -1,
      holes: 0,
    };
    this.fighters.push(f);
    return f;
  }

  /** Lebende Kämpfer einer Seite (ohne Rammböcke) */
  alive(side: Side): number {
    let n = 0;
    for (const f of this.fighters) if (f.side === side && !f.dead && f.kind !== 'rammbock') n++;
    return n;
  }
  towersLeft(): number {
    return this.towers.filter((t) => !t.dead).length;
  }

  /** Den ganzen Kampf durchrechnen */
  run(): BattleOutcome {
    const limit = Math.ceil(COMBAT.maxSeconds / STEP) + 2;
    for (let i = 0; i < limit && !this.done; i++) this.step();
    return this.outcome();
  }

  outcome(): BattleOutcome {
    return {
      won: this.won,
      seconds: this.time,
      fallen: this.fighters.filter((f) => f.side === 'a' && f.dead && f.kind !== 'rammbock').map((f) => f.soldier),
      slain: this.fighters.filter((f) => f.side === 'd' && f.dead).length,
      // Heim kommt ein Rammbock nur, wenn noch jemand lebt, der ihn zurückschiebt
      ramsLeft: this.fighters.some((f) => f.side === 'a' && !f.dead && f.kind !== 'rammbock')
        ? this.fighters.filter((f) => f.kind === 'rammbock' && !f.dead).length
        : 0,
      holes: this.fighters.reduce((n, f) => n + (f.kind === 'rammbock' ? f.holes : 0), 0),
    };
  }

  /** Ein Schritt von STEP Sekunden */
  step(): void {
    if (this.done) return;
    this.events = [];
    this.time += STEP;
    if (this.dirty || this.time >= this.planAt) this.plan();
    if (this.time >= this.alertAt) this.alarm();
    for (const f of this.fighters) {
      if (f.dead) continue;
      if (f.kind === 'rammbock') this.actRam(f);
      else this.act(f);
    }
    for (const t of this.towers) if (!t.dead) this.towerShoot(t);
    this.separate();
    this.fly();
    this.checkEnd();
  }

  /* ---------------- Raster ---------------- */

  private idx(x: number, z: number): number {
    return Math.floor(x) * this.n + Math.floor(z);
  }
  private inside(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.n && z < this.n;
  }
  private standingWall(i: number): boolean {
    const w = this.wallAt[i];
    return w >= 0 && !this.walls[w].dead;
  }
  /** Frei begehbar (ohne Mauer, Turm, Gebäude) */
  private open(i: number): boolean {
    if (this.blocked[i]) return false;
    const t = this.towerAt[i];
    if (t >= 0 && !this.towers[t].dead) return false;
    return !this.standingWall(i);
  }
  /** Steht an diesem Mauerfeld eine Leiter, die schon sicher steht? (Bis dahin sammeln sich die Krieger davor) */
  private laddered(i: number): boolean {
    const w = this.wallAt[i];
    if (w < 0 || this.walls[w].dead) return false;
    const l = this.walls[w].ladder;
    return !!l && this.time >= l.at + COMBAT.ladder.gather;
  }
  /** Krieger klettern über Leitern */
  private canClimb(f: Fighter): boolean {
    return f.side === 'a' && f.kind === 'krieger';
  }
  /** Darf diese Figur hier stehen? Krieger auch auf einer Mauer mit Leiter */
  private canStand(f: Fighter, i: number): boolean {
    return this.open(i) || (this.canClimb(f) && this.laddered(i));
  }

  /* ---------------- Wege ---------------- */

  /** Entfernungsfelder neu berechnen (alle halbe Sekunde und wenn etwas eingestürzt oder gefallen ist) */
  private plan(): void {
    this.dirty = false;
    this.planAt = this.time + 0.5;
    const atk = this.fighters.filter((f) => f.side === 'a' && !f.dead);
    const def = this.fighters.filter((f) => f.side === 'd' && !f.dead);
    const reach = COMBAT.troops.bogner[0].range - RANGE_MARGIN;
    const meleeSrc = new Map<number, number>();
    for (const d of def) if (d.tower < 0) meleeSrc.set(this.idx(d.x, d.z), 0);
    this.towers.forEach((t) => {
      if (t.dead) return;
      for (const [dx, dz] of DIRS) {
        const x = t.x + dx;
        const z = t.z + dz;
        if (this.inside(x, z) && this.open(x * this.n + z)) meleeSrc.set(x * this.n + z, 0);
      }
    });
    const rangedSrc = new Map<number, number>();
    for (const d of def) this.ringCells(rangedSrc, d.x, d.z, reach, 0);
    this.towers.forEach((t) => {
      if (!t.dead) this.ringCells(rangedSrc, t.x + 0.5, t.z + 0.5, reach, TOWER_PENALTY);
    });
    const defMelee = new Map<number, number>();
    const defRanged = new Map<number, number>();
    for (const a of atk) {
      defMelee.set(this.idx(a.x, a.z), 0);
      this.ringCells(defRanged, a.x, a.z, COMBAT.defenders.bogner.range - RANGE_MARGIN, 0);
    }
    const solid = (i: number): boolean => !!this.blocked[i] || (this.towerAt[i] >= 0 && !this.towers[this.towerAt[i]].dead);
    const climb = 1 + COMBAT.ladder.climb;
    const breaker = (i: number): number => (solid(i) ? Infinity : this.standingWall(i) ? 1 + this.detour : 1);
    // Krieger klettern über angelehnte Leitern. Leiterträger gehen denselben Weg; wo die anderen
    // eine Mauer einschlagen würden, legen sie stattdessen ihre Leiter an.
    const climber = (i: number): number => (solid(i) ? Infinity : this.laddered(i) ? climb : this.standingWall(i) ? 1 + this.detour : 1);
    const plain = (i: number): number => (this.open(i) ? 1 : Infinity);
    const ah = this.dijkstra(meleeSrc, breaker);
    const ladders = this.walls.some((w) => !w.dead && w.ladder && this.time >= w.ladder.at + COMBAT.ladder.gather);
    const rams = atk.filter((f) => f.kind === 'rammbock');
    const empty = this.none;
    this.fields = {
      am: ladders ? this.dijkstra(meleeSrc, climber) : ah,
      ah,
      ar: this.dijkstra(rangedSrc, plain),
      rw: rams.some((f) => !f.holes) ? this.dijkstra(this.targetCells('wall'), plain) : empty,
      rt: rams.some((f) => f.holes) ? this.dijkstra(this.targetCells('tower'), plain) : empty,
      dm: this.dijkstra(defMelee, plain),
      dr: this.dijkstra(defRanged, plain),
      dc: this.layout.gateClosed ? this.dijkstra(this.centerCells(), plain) : empty,
    };
  }

  /** Mitte des Ortes: Dort sammeln sich die Verteidiger, solange Tor und Mauer halten */
  private centerCells(): Map<number, number> {
    const src = new Map<number, number>();
    const c = this.layout.core;
    const cx = Math.floor((c.x0 + c.x1) / 2);
    const cz = Math.floor((c.z0 + c.z1) / 2);
    for (let r = 0; r < 6 && !src.size; r++) {
      for (let x = cx - r; x <= cx + r + 1; x++) for (let z = cz - r; z <= cz + r + 1; z++) if (this.inside(x, z) && this.open(x * this.n + z)) src.set(x * this.n + z, 0);
    }
    return src;
  }

  /** Ziele für den Rammbock: alle stehenden Mauerfelder oder Türme */
  private targetCells(kind: 'wall' | 'tower'): Map<number, number> {
    const src = new Map<number, number>();
    if (kind === 'wall') this.walls.forEach((w) => !w.dead && src.set(w.x * this.n + w.z, 0));
    else this.towers.forEach((t) => !t.dead && src.set(t.x * this.n + t.z, 0));
    return src;
  }

  /** Alle freien Felder, deren Mitte höchstens r von (x, z) entfernt ist */
  private ringCells(into: Map<number, number>, x: number, z: number, r: number, cost: number): void {
    for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++) {
      for (let j = Math.floor(z - r); j <= Math.floor(z + r); j++) {
        if (!this.inside(i, j) || Math.hypot(i + 0.5 - x, j + 0.5 - z) > r) continue;
        const k = i * this.n + j;
        if (this.open(k) && (into.get(k) ?? Infinity) > cost) into.set(k, cost);
      }
    }
  }

  /** Entfernung jedes Feldes zum nächsten Ziel; cost = Preis, ein Feld zu betreten (Infinity = gesperrt) */
  private dijkstra(src: Map<number, number>, cost: (i: number) => number): Float32Array {
    const n = this.n;
    const dist = new Float32Array(n * n).fill(Infinity);
    const done = new Uint8Array(n * n);
    const heap = new Heap();
    for (const [i, v] of src) {
      dist[i] = v;
      heap.push(i, v);
    }
    while (heap.size) {
      const i = heap.pop();
      if (done[i]) continue;
      done[i] = 1;
      const x = (i / n) | 0;
      const z = i % n;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        if (!this.inside(nx, nz)) continue;
        const j = nx * n + nz;
        if (done[j]) continue;
        const c = cost(j);
        if (c === Infinity) continue;
        const diag = dx !== 0 && dz !== 0;
        // Diagonal nur, wenn beide Nachbarn frei sind, und nie schräg in eine Mauer
        if (diag && (c > 1 || cost(nx * n + z) > 1 || cost(x * n + nz) > 1)) continue;
        const d = dist[i] + c * (diag ? Math.SQRT2 : 1);
        if (d < dist[j]) {
          dist[j] = d;
          heap.push(j, d);
        }
      }
    }
    return dist;
  }

  /* ---------------- Alarm ---------------- */

  private alarm(): void {
    this.alertAt = this.time + 0.25;
    const atk = this.fighters.filter((f) => f.side === 'a' && !f.dead);
    const alerted = this.fighters.filter((f) => f.side === 'd' && !f.dead && f.alert);
    const horn = this.hornAt >= 0 && this.time >= this.hornAt;
    for (const d of this.fighters) {
      if (d.side !== 'd' || d.dead || d.alert) continue;
      if (horn || d.hp < d.s.hp || atk.some((a) => Math.hypot(a.x - d.x, a.z - d.z) <= d.s.aggro) || alerted.some((o) => Math.hypot(o.x - d.x, o.z - d.z) <= ALARM_SPREAD)) d.alert = true;
    }
    if (this.hornAt < 0) {
      const first = this.fighters.find((d) => d.side === 'd' && !d.dead && d.alert);
      if (first) {
        this.hornAt = this.time + COMBAT.hornDelay;
        this.events.push({ type: 'horn', x: first.x, z: first.z });
      }
    }
  }

  /* ---------------- Kämpfer ---------------- */

  private act(f: Fighter): void {
    f.cool = Math.max(0, f.cool - STEP);
    f.moving = false;
    const foe = this.foeInReach(f);
    if (foe) {
      f.alert = true;
      this.face(f, foe.x, foe.z);
      if (f.cool <= 0) this.attack(f, foe);
      return;
    }
    if (f.tower >= 0) return;
    if (!f.alert) {
      this.walkPatrol(f);
      return;
    }
    // Ganz nah am Gegner: direkt hingehen
    const near = this.nearestFoe(f, f.s.ranged ? f.s.range + 1.2 : 1.8);
    if (near && (f.s.ranged || near.f) && this.clearLine(f, near.x, near.z)) {
      const stop = f.s.ranged ? f.s.range - 0.15 : f.s.radius + near.r + f.s.range * 0.6;
      if (this.stepToward(f, near.x, near.z, stop, f.s.speed)) return;
    }
    this.followField(f);
  }

  /** Nächster Gegner in Reichweite, oder null */
  private foeInReach(f: Fighter): Foe | null {
    let best: Foe | null = null;
    let score = Infinity;
    const consider = (g: Fighter | null, tower: number, x: number, z: number, r: number): void => {
      const d = Math.hypot(x - f.x, z - f.z);
      const gap = f.s.ranged ? d : d - r - f.s.radius;
      if (gap > f.s.range) return;
      const sc = d + (tower >= 0 && f.s.ranged ? TOWER_PENALTY : 0) + (g?.kind === 'rammbock' && f.s.ranged ? RAM_PENALTY : 0);
      if (sc < score) {
        score = sc;
        best = { f: g, tower, x, z, r, d };
      }
    };
    for (const g of this.fighters) {
      if (g.dead || g.side === f.side) continue;
      if (!f.s.ranged && g.tower >= 0) continue;
      consider(g, -1, g.x, g.z, g.s.radius);
    }
    if (f.side === 'a') {
      this.towers.forEach((t, i) => {
        if (!t.dead) consider(null, i, t.x + 0.5, t.z + 0.5, 0.5);
      });
    }
    return best;
  }

  /** Nächster Gegner (am Boden, für den Nahkampf) innerhalb von max, oder null */
  private nearestFoe(f: Fighter, max: number): Foe | null {
    let best: Foe | null = null;
    for (const g of this.fighters) {
      if (g.dead || g.side === f.side || (!f.s.ranged && g.tower >= 0)) continue;
      const d = Math.hypot(g.x - f.x, g.z - f.z);
      if (d <= max && (!best || d < best.d)) best = { f: g, tower: -1, x: g.x, z: g.z, r: g.s.radius, d };
    }
    return best;
  }

  /** Liegt zwischen f und dem Punkt nichts im Weg? */
  private clearLine(f: Fighter, x: number, z: number): boolean {
    const d = Math.hypot(x - f.x, z - f.z);
    const k = Math.ceil(d / 0.2);
    for (let i = 1; i < k; i++) {
      const px = f.x + ((x - f.x) * i) / k;
      const pz = f.z + ((z - f.z) * i) / k;
      if (!this.inside(px, pz) || !this.open(this.idx(px, pz))) return false;
    }
    return true;
  }

  private face(f: Fighter, x: number, z: number): void {
    if (Math.abs(x - f.x) + Math.abs(z - f.z) > 1e-6) f.rot = Math.atan2(x - f.x, z - f.z);
  }

  /** Ein Stück auf einen Punkt zugehen; true, wenn sich die Figur bewegt hat oder schon da ist */
  private stepToward(f: Fighter, x: number, z: number, stop: number, speed: number): boolean {
    const dx = x - f.x;
    const dz = z - f.z;
    const d = Math.hypot(dx, dz);
    if (d <= stop + 1e-3) return true;
    const s = Math.min(speed * STEP, d - stop);
    const nx = f.x + (dx / d) * s;
    const nz = f.z + (dz / d) * s;
    this.face(f, x, z);
    if (this.inside(nx, nz) && this.canStand(f, this.idx(nx, nz))) {
      f.x = nx;
      f.z = nz;
      f.moving = true;
      return true;
    }
    return false;
  }

  /** Dem Entfernungsfeld folgen: immer zum Nachbarfeld, das dem Ziel am nächsten ist */
  private followField(f: Fighter): void {
    const field =
      f.side === 'a'
        ? f.s.ranged
          ? this.fields.ar
          : f.kind === 'reiter'
            ? this.fields.ah
            : this.fields.am
        : f.s.ranged
          ? this.fields.dr
          : // Hinter geschlossenem Tor: Wer keinen Angreifer erreicht, zieht sich in die Mitte zurück (weg von den Pfeilen)
            this.layout.gateClosed && this.fields.dm[this.idx(f.x, f.z)] === Infinity
            ? this.fields.dc
            : this.fields.dm;
    const n = this.n;
    const c = this.idx(f.x, f.z);
    if (f.next >= 0) {
      const nx = Math.floor(f.next / n) + 0.5;
      const nz = (f.next % n) + 0.5;
      if (f.next === c || Math.hypot(nx - f.x, nz - f.z) < 0.08 || !(field[f.next] < field[c])) f.next = -1;
    }
    if (f.next < 0) {
      const x = (c / n) | 0;
      const z = c % n;
      let best = -1;
      let bv = field[c];
      for (const [dx, dz] of DIRS) {
        const tx = x + dx;
        const tz = z + dz;
        if (!this.inside(tx, tz)) continue;
        const j = tx * n + tz;
        if (field[j] >= bv - 1e-4) continue;
        const diag = dx !== 0 && dz !== 0;
        if (diag && (!this.open(j) || !this.open(tx * n + z) || !this.open(x * n + tz))) continue;
        bv = field[j];
        best = j;
      }
      if (best < 0) {
        // Am Ziel, aber noch nicht in Reichweite (zum Beispiel neben einem Turm): direkt hin
        const near = this.nearestTarget(f);
        if (near) this.stepToward(f, near.x, near.z, f.s.ranged ? f.s.range - 0.15 : f.s.radius + near.r + f.s.range * 0.6, f.s.speed);
        return;
      }
      f.next = best;
    }
    const tx = Math.floor(f.next / n) + 0.5;
    const tz = (f.next % n) + 0.5;
    const w = this.wallAt[f.next];
    // Auf der Mauer und an der Leiter geht es langsamer
    const speed = this.standingWall(c) || this.standingWall(f.next) ? f.s.speed * COMBAT.ladder.climbSpeed : f.s.speed;
    if (w >= 0 && !this.walls[w].dead) {
      if (this.laddered(f.next) && this.canClimb(f)) {
        // Über die Leiter hinüber
        if (!this.stepToward(f, tx, tz, 0, speed)) f.next = -1;
        return;
      }
      // Eine Mauer im Weg: Krieger legen ihre Leiter an oder schlagen sie ein
      if (f.side === 'a' && !f.s.ranged) {
        this.face(f, tx, tz);
        if (Math.hypot(tx - f.x, tz - f.z) > 1.1) {
          f.busy = -1;
          this.stepToward(f, Math.floor(c / n) + 0.5, (c % n) + 0.5, 0, f.s.speed);
        } else if (this.walls[w].ladder) {
          // An einer frisch angelehnten Leiter warten, bis sich alle gesammelt haben
        } else if (f.ladder) this.setLadder(f, w);
        else if (f.cool <= 0) this.hitWall(f, w);
      }
      return;
    }
    f.busy = -1;
    if (!this.stepToward(f, tx, tz, 0, speed)) f.next = -1;
  }

  /** Ein Krieger legt seine Sturmleiter an die Mauer; das dauert einen Moment */
  private setLadder(f: Fighter, i: number): void {
    if (f.busy < 0) {
      f.busy = this.time + COMBAT.ladder.set;
      f.struck = this.time;
      return;
    }
    if (this.time < f.busy) return;
    const w = this.walls[i];
    f.busy = -1;
    f.ladder = false;
    w.ladder = { x: f.x, z: f.z, at: this.time };
    this.events.push({ type: 'ladder', i });
    // Die Wachen auf der anderen Seite sehen es
    for (const d of this.fighters) if (d.side === 'd' && !d.dead && Math.hypot(d.x - w.x, d.z - w.z) < 5) d.alert = true;
    this.dirty = true;
  }

  /** Der Rammbock rollt zur nächsten Mauer, nach seinem Loch zum nächsten Turm, und rammt */
  private actRam(f: Fighter): void {
    f.cool = Math.max(0, f.cool - STEP);
    f.moving = false;
    const n = this.n;
    const field = f.holes ? this.fields.rt : this.fields.rw;
    const c = this.idx(f.x, f.z);
    if (f.next >= 0) {
      const nx = Math.floor(f.next / n) + 0.5;
      const nz = (f.next % n) + 0.5;
      // Nur ein Nachbarfeld taugt als nächstes Ziel (sonst ist der Rammbock abgekommen)
      const far = Math.abs(Math.floor(f.next / n) - ((c / n) | 0)) > 1 || Math.abs((f.next % n) - (c % n)) > 1;
      if (far || f.next === c || Math.hypot(nx - f.x, nz - f.z) < 0.08 || !(field[f.next] < field[c])) f.next = -1;
    }
    if (f.next < 0) {
      const x = (c / n) | 0;
      const z = c % n;
      let best = -1;
      let bv = field[c];
      for (const [dx, dz] of DIRS) {
        const tx = x + dx;
        const tz = z + dz;
        if (!this.inside(tx, tz)) continue;
        const j = tx * n + tz;
        if (field[j] >= bv - 1e-4) continue;
        const diag = dx !== 0 && dz !== 0;
        if (diag && (!this.open(j) || !this.open(tx * n + z) || !this.open(x * n + tz))) continue;
        bv = field[j];
        best = j;
      }
      if (best < 0) return;
      f.next = best;
    }
    const tx = Math.floor(f.next / n) + 0.5;
    const tz = (f.next % n) + 0.5;
    const w = this.wallAt[f.next];
    const t = this.towerAt[f.next];
    const target = w >= 0 && !this.walls[w].dead ? 'wall' : t >= 0 && !this.towers[t].dead ? 'tower' : null;
    if (!target) {
      if (!this.stepToward(f, tx, tz, 0, f.s.speed)) f.next = -1;
      return;
    }
    this.face(f, tx, tz);
    // Erst in die Mitte des eigenen Feldes, dann zustoßen
    if (Math.hypot(tx - f.x, tz - f.z) > 1.1) {
      this.stepToward(f, Math.floor(c / n) + 0.5, (c % n) + 0.5, 0, f.s.speed);
      return;
    }
    if (f.cool > 0) return;
    f.cool = f.s.every;
    f.struck = this.time;
    const dmg = this.roll(f.s.dmg);
    this.events.push({ type: 'ram', id: f.id, x: tx, z: tz });
    if (target === 'tower') {
      this.hurtTower(t, dmg);
      return;
    }
    const wall = this.walls[w];
    wall.hp -= dmg;
    this.events.push({ type: 'hit', x: tx, z: tz });
    if (wall.hp > 0) return;
    // Ein großes Loch: Die Nachbarfelder der Mauer stürzen mit ein
    this.breakWall(w);
    for (const [dx, dz] of ORTHO) {
      const x = wall.x + dx;
      const z = wall.z + dz;
      if (!this.inside(x, z)) continue;
      const j = this.wallAt[x * n + z];
      if (j >= 0 && !this.walls[j].dead) this.breakWall(j);
    }
    f.holes++;
    f.next = -1;
  }

  /** Nächstes Ziel überhaupt (auch Türme), für das letzte Stück */
  private nearestTarget(f: Fighter): Foe | null {
    let best = this.nearestFoe(f, 2.5);
    if (f.side === 'a') {
      this.towers.forEach((t, i) => {
        if (t.dead) return;
        const d = Math.hypot(t.x + 0.5 - f.x, t.z + 0.5 - f.z);
        if (d <= 2.5 && (!best || d < best.d)) best = { f: null, tower: i, x: t.x + 0.5, z: t.z + 0.5, r: 0.5, d };
      });
    }
    return best;
  }

  /** Unaufmerksame Verteidiger gehen langsam zwischen zwei Punkten auf und ab */
  private walkPatrol(f: Fighter): void {
    if (!f.patrol || this.time < f.wait) return;
    const goal = f.leg ? f.home : f.patrol;
    const speed = (COMBAT.patrolSpeed * f.s.speed) / 1.5;
    this.stepToward(f, goal.x, goal.z, 0, speed);
    if (Math.hypot(goal.x - f.x, goal.z - f.z) < 0.02) {
      f.leg = 1 - f.leg;
      f.wait = this.time + COMBAT.patrolPause;
    }
  }

  private roll(dmg: number): number {
    return dmg * (0.8 + 0.4 * this.rnd());
  }

  private attack(f: Fighter, foe: Foe): void {
    f.cool = f.s.every;
    f.struck = this.time;
    const dmg = this.roll(f.s.dmg);
    if (f.s.ranged) {
      const t = foe.f ? foe.f.id : foe.tower;
      this.arrows.push({ x0: f.x, z0: f.z, x1: foe.x, z1: foe.z, high: f.tower >= 0, target: t, tower: !foe.f, t0: this.time, t1: this.time + Math.max(0.12, foe.d / COMBAT.arrowSpeed), dmg });
      return;
    }
    if (foe.f) this.hurt(foe.f, dmg);
    else this.hurtTower(foe.tower, dmg);
    this.events.push({ type: 'hit', x: foe.x, z: foe.z });
  }

  private hitWall(f: Fighter, i: number): void {
    const w = this.walls[i];
    f.cool = f.s.every;
    f.struck = this.time;
    w.hp -= this.roll(f.s.dmg);
    this.events.push({ type: 'hit', x: w.x + 0.5, z: w.z + 0.5 });
    if (w.hp > 0) return;
    this.breakWall(i);
  }

  /** Ein Mauerfeld stürzt ein */
  private breakWall(i: number): void {
    const w = this.walls[i];
    w.hp = 0;
    w.dead = true;
    w.diedAt = this.time;
    this.events.push({ type: 'wall', i });
    // Wer drinnen steht, merkt es
    for (const d of this.fighters) if (d.side === 'd' && !d.dead && Math.hypot(d.x - w.x, d.z - w.z) < 6) d.alert = true;
    this.dirty = true;
  }

  private hurt(f: Fighter, dmg: number): void {
    if (f.dead) return;
    f.hp -= dmg;
    if (f.side === 'd') f.alert = true;
    if (f.hp > 0) return;
    f.hp = 0;
    f.dead = true;
    f.diedAt = this.time;
    f.moving = false;
    this.events.push({ type: 'die', id: f.id });
    this.dirty = true;
  }

  private hurtTower(i: number, dmg: number): void {
    const t = this.towers[i];
    if (t.dead) return;
    t.hp -= dmg;
    if (t.hp > 0) return;
    t.hp = 0;
    t.dead = true;
    t.diedAt = this.time;
    this.events.push({ type: 'tower', i });
    // Der Bogenschütze oben stürzt mit
    for (const f of this.fighters) if (f.tower === i) this.hurt(f, Infinity);
    this.dirty = true;
  }

  private towerShoot(t: TowerState): void {
    t.cool = Math.max(0, t.cool - STEP);
    if (t.cool > 0) return;
    const x = t.x + 0.5;
    const z = t.z + 0.5;
    let best: Fighter | null = null;
    let bd = COMBAT.tower.range;
    let score = Infinity;
    for (const a of this.fighters) {
      if (a.side !== 'a' || a.dead) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      // Lieber auf Menschen als auf einen Rammbock
      const sc = d + (a.kind === 'rammbock' ? RAM_PENALTY * 2 : 0);
      if (d <= COMBAT.tower.range && sc < score) {
        score = sc;
        bd = d;
        best = a;
      }
    }
    if (!best) return;
    t.cool = COMBAT.tower.every;
    t.struck = this.time;
    this.arrows.push({ x0: x, z0: z, x1: best.x, z1: best.z, high: true, target: best.id, tower: false, t0: this.time, t1: this.time + Math.max(0.12, bd / COMBAT.arrowSpeed), dmg: this.roll(COMBAT.tower.dmg) });
  }

  /** Pfeile, die angekommen sind, treffen ihr Ziel (wenn es noch steht) */
  private fly(): void {
    let k = 0;
    for (const a of this.arrows) {
      if (a.t1 > this.time) {
        this.arrows[k++] = a;
        continue;
      }
      if (a.tower) this.hurtTower(a.target, a.dmg);
      else {
        const f = this.fighters[a.target];
        // Unter dem Dach des Rammbocks prallen die meisten Pfeile ab
        this.hurt(f, f.kind === 'rammbock' ? a.dmg * COMBAT.ramArrow : a.dmg);
      }
      this.events.push({ type: 'hit', x: a.x1, z: a.z1 });
    }
    this.arrows.length = k;
  }

  /** Figuren, die zu dicht stehen, schieben sich auseinander */
  private separate(): void {
    const list = this.fighters.filter((f) => !f.dead && f.tower < 0);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        const min = a.s.radius + b.s.radius;
        if (d >= min) continue;
        // Genau übereinander: in eine feste, von den Nummern abhängige Richtung schieben
        const ang = (a.id * 2.399 + b.id) % (Math.PI * 2);
        const ux = d > 1e-6 ? (b.x - a.x) / d : Math.cos(ang);
        const uz = d > 1e-6 ? (b.z - a.z) / d : Math.sin(ang);
        // Den schweren Rammbock schiebt keiner weg: Die anderen weichen ihm ganz aus
        const heavyA = a.kind === 'rammbock';
        const heavyB = b.kind === 'rammbock';
        const share = heavyA === heavyB ? 0.5 : 1;
        const push = (min - d) * share;
        if (!heavyA || heavyB) this.nudge(a, -ux * push, -uz * push);
        if (!heavyB || heavyA) this.nudge(b, ux * push, uz * push);
      }
    }
  }

  private nudge(f: Fighter, dx: number, dz: number): void {
    const x = f.x + dx;
    const z = f.z + dz;
    if (this.inside(x, z) && this.canStand(f, this.idx(x, z))) {
      f.x = x;
      f.z = z;
    }
  }

  private checkEnd(): void {
    const defenders = this.fighters.some((f) => f.side === 'd' && !f.dead) || this.towers.some((t) => !t.dead);
    if (!defenders) {
      this.done = true;
      this.won = true;
    } else if (!this.fighters.some((f) => f.side === 'a' && !f.dead && f.kind !== 'rammbock') || this.time >= COMBAT.maxSeconds || this.stuck()) {
      this.done = true;
      this.won = false;
    }
  }

  /**
   * Hinter geschlossenem Tor: Bleiben nur Bogenschützen übrig, die niemanden mehr treffen und
   * keinen Platz zum Schießen erreichen (und keiner kommt heraus), ziehen sie bald ab.
   */
  private stuck(): boolean {
    if (!this.layout.gateClosed) return false;
    const atk = this.fighters.filter((f) => f.side === 'a' && !f.dead);
    const busy = atk.some(
      (f) => !f.s.ranged || this.arrows.length > 0 || this.foeInReach(f) !== null || this.fields.ar[this.idx(f.x, f.z)] < Infinity,
    );
    const coming = this.fighters.some((d) => d.side === 'd' && !d.dead && d.tower < 0 && this.fields.dm[this.idx(d.x, d.z)] < Infinity);
    if (busy || coming) {
      this.stuckSince = -1;
      return false;
    }
    if (this.stuckSince < 0) this.stuckSince = this.time;
    return this.time - this.stuckSince >= COMBAT.stuckSeconds;
  }
}

/**
 * Truppen automatisch aufstellen: auf freie Felder nahe einer Seite (Süden, Osten, Norden
 * oder Westen), Krieger und Reiter vorne, Bogenschützen dahinter.
 */
export function autoDeploy(layout: SiteLayout, troops: Omit<TroopData, 'x' | 'z'>[], side: 0 | 1 | 2 | 3 = 0, cells = deployCells(layout)): TroopData[] {
  const n = layout.size;
  const c = n / 2;
  const [ax, az] = [
    [c, n - 1],
    [n - 1, c],
    [c, 0],
    [0, c],
  ][side];
  const free: { x: number; z: number; d: number }[] = [];
  for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) if (cells[x * n + z]) free.push({ x, z, d: Math.hypot(x + 0.5 - ax, z + 0.5 - az) });
  // Nach Nähe zum Kern sortiert: vorne die Felder, die am weitesten innen liegen
  const core = layout.core;
  const toCore = (p: { x: number; z: number }): number => Math.hypot(Math.max(core.x0 - p.x, 0, p.x - core.x1), Math.max(core.z0 - p.z, 0, p.z - core.z1));
  const near = free.sort((a, b) => a.d - b.d).slice(0, Math.max(troops.length * 2, 12));
  near.sort((a, b) => toCore(a) - toCore(b) || a.d - b.d);
  const rows: Record<TroopKind, number> = { krieger: 0, reiter: 1, bogner: 2 };
  const order = [...troops].sort((a, b) => rows[a.kind] - rows[b.kind]);
  const front = order.filter((t) => t.kind !== 'bogner');
  const back = order.filter((t) => t.kind === 'bogner');
  const spots = [...near];
  const out: TroopData[] = [];
  const take = (t: Omit<TroopData, 'x' | 'z'>, fromBack: boolean): void => {
    const p = (fromBack ? spots.pop() : spots.shift()) ?? near[out.length % near.length];
    const k = out.filter((o) => Math.floor(o.x) === p.x && Math.floor(o.z) === p.z).length;
    out.push({ ...t, x: p.x + 0.3 + (k % 2) * 0.4, z: p.z + 0.3 + (Math.floor(k / 2) % 2) * 0.4 });
  };
  for (const t of front) take(t, false);
  for (const t of back) take(t, true);
  return out;
}
