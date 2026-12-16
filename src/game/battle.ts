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
 * - Gewonnen ist, wenn kein Verteidiger und kein Turm mehr steht; verloren, wenn alle
 *   Angreifer gefallen sind oder die Zeit abläuft.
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
export type FighterKind = TroopKind | Exclude<DefenderKind, 'turm'>;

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
  | { type: 'horn'; x: number; z: number };

export interface BattleOutcome {
  won: boolean;
  seconds: number;
  /** Ids der gefallenen Soldaten */
  fallen: number[];
  /** Besiegte Verteidiger */
  slain: number;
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
  /** Entfernungsfelder: Angreifer Nahkampf / Fernkampf, Verteidiger Nahkampf / Fernkampf */
  private fields: Record<'am' | 'ar' | 'dm' | 'dr', Float32Array>;
  private planAt = 0;
  private alertAt = 0;
  /** Zeitpunkt, ab dem alle Verteidiger kommen (−1 = noch kein Alarm) */
  hornAt = -1;
  private dirty = true;

  constructor(
    readonly layout: SiteLayout,
    troops: TroopData[],
    seed: number,
  ) {
    const n = (this.n = layout.size);
    this.rnd = mulberry32(seed);
    this.blocked = blockedCells(layout);
    this.wallAt = new Int16Array(n * n).fill(-1);
    this.towerAt = new Int16Array(n * n).fill(-1);
    const wall = COMBAT.wall[layout.wall ?? 'holz'];
    this.detour = wall.detour;
    layout.walls.forEach((w, i) => {
      this.walls.push({ x: w.x, z: w.z, hp: wall.hp, max: wall.hp, dead: false, diedAt: -1 });
      this.wallAt[w.x * n + w.z] = i;
    });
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
    const empty = new Float32Array(n * n).fill(Infinity);
    this.fields = { am: empty, ar: empty, dm: empty, dr: empty };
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
    };
    this.fighters.push(f);
    return f;
  }

  /** Lebende Kämpfer einer Seite */
  alive(side: Side): number {
    let n = 0;
    for (const f of this.fighters) if (f.side === side && !f.dead) n++;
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
      fallen: this.fighters.filter((f) => f.side === 'a' && f.dead).map((f) => f.soldier),
      slain: this.fighters.filter((f) => f.side === 'd' && f.dead).length,
    };
  }

  /** Ein Schritt von STEP Sekunden */
  step(): void {
    if (this.done) return;
    this.events = [];
    this.time += STEP;
    if (this.dirty || this.time >= this.planAt) this.plan();
    if (this.time >= this.alertAt) this.alarm();
    for (const f of this.fighters) if (!f.dead) this.act(f);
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
    const breaker = (i: number): number => (this.blocked[i] || (this.towerAt[i] >= 0 && !this.towers[this.towerAt[i]].dead) ? Infinity : this.standingWall(i) ? 1 + this.detour : 1);
    const plain = (i: number): number => (this.open(i) ? 1 : Infinity);
    this.fields = {
      am: this.dijkstra(meleeSrc, breaker),
      ar: this.dijkstra(rangedSrc, plain),
      dm: this.dijkstra(defMelee, plain),
      dr: this.dijkstra(defRanged, plain),
    };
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
      const sc = d + (tower >= 0 && f.s.ranged ? TOWER_PENALTY : 0);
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
    if (this.inside(nx, nz) && this.open(this.idx(nx, nz))) {
      f.x = nx;
      f.z = nz;
      f.moving = true;
      return true;
    }
    return false;
  }

  /** Dem Entfernungsfeld folgen: immer zum Nachbarfeld, das dem Ziel am nächsten ist */
  private followField(f: Fighter): void {
    const field = f.side === 'a' ? (f.s.ranged ? this.fields.ar : this.fields.am) : f.s.ranged ? this.fields.dr : this.fields.dm;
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
    if (w >= 0 && !this.walls[w].dead) {
      // Eine Mauer im Weg: Krieger schlagen sie ein
      if (f.side === 'a' && !f.s.ranged) {
        this.face(f, tx, tz);
        if (Math.hypot(tx - f.x, tz - f.z) > 1.1) this.stepToward(f, Math.floor(c / n) + 0.5, (c % n) + 0.5, 0, f.s.speed);
        else if (f.cool <= 0) this.hitWall(f, w);
      }
      return;
    }
    if (!this.stepToward(f, tx, tz, 0, f.s.speed)) f.next = -1;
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
    for (const a of this.fighters) {
      if (a.side !== 'a' || a.dead) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      if (d <= bd) {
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
      else this.hurt(this.fighters[a.target], a.dmg);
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
        const push = (min - d) / 2;
        this.nudge(a, -ux * push, -uz * push);
        this.nudge(b, ux * push, uz * push);
      }
    }
  }

  private nudge(f: Fighter, dx: number, dz: number): void {
    const x = f.x + dx;
    const z = f.z + dz;
    if (this.inside(x, z) && this.open(this.idx(x, z))) {
      f.x = x;
      f.z = z;
    }
  }

  private checkEnd(): void {
    const defenders = this.fighters.some((f) => f.side === 'd' && !f.dead) || this.towers.some((t) => !t.dead);
    if (!defenders) {
      this.done = true;
      this.won = true;
    } else if (!this.fighters.some((f) => f.side === 'a' && !f.dead) || this.time >= COMBAT.maxSeconds) {
      this.done = true;
      this.won = false;
    }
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
