/*
 * Ein Überfall von Räubern auf das eigene Dorf. Die Simulation ist rein und gleichbleibend wie
 * der Kampf um fremde Orte: Derselbe Aufbau und derselbe Startwert ergeben immer genau denselben
 * Überfall. Das Spiel rechnet Schritt für Schritt mit der Uhr mit (nach dem Neuladen von vorn bis
 * jetzt), die Grafik zeigt den Stand der Simulation des Spiels.
 *
 * Wie es abläuft:
 * - Die Räuber kommen nacheinander über ein Randfeld herein und gehen auf dem kürzesten Weg zum
 *   Lager. Dort plündern sie ein paar Sekunden und fliehen mit der Beute zurück zum Rand.
 * - Kommt ihnen ein Soldat nahe, kämpfen sie mit ihm; mit Beute rennen sie nur noch.
 * - Die Soldaten laufen von der Kaserne los und greifen den nächsten Räuber an. Wer keine Kraft
 *   mehr hat, ist verwundet und bleibt liegen: Im eigenen Dorf stirbt kein Soldat.
 * - Bogenschützentürme schießen auf den nächsten Räuber in Reichweite. Katapulte werfen Steine
 *   dorthin, wo die meisten Räuber gleich stehen werden, und treffen alle rund um den Einschlag.
 * - Vorbei ist es, wenn kein Räuber mehr im Dorf ist.
 *
 * Koordinaten: Rasterfelder 0 … size−1 wie im Spiel; Figuren stehen auf Kommazahlen
 * (Feldmitte = Feld + 0,5).
 */
import { DEFENSE, RAID, RAIDERS, type FighterStats, type RaiderKind, type TroopKind } from './config';
import { troopStats } from './battle';
import { Heap } from './pathfinding';
import { mulberry32 } from './rng';

/** Sekunden pro Schritt */
export const RAID_STEP = 0.05;
/** Pfeile fliegen so viele Felder pro Sekunde */
const ARROW_SPEED = 9;
/** Bogenschützen bleiben etwas innerhalb ihrer Reichweite stehen */
const RANGE_MARGIN = 0.35;

export interface RaidSetup {
  size: number;
  /** Preis, ein Feld zu betreten (Infinity = gesperrt): Wege sind billiger, Zäune teurer */
  cost: Float32Array;
  /** Das Lager: Ziel der Räuber */
  store: { x0: number; z0: number; x1: number; z1: number };
  /** Hier kommen die Räuber herein */
  entry: { x: number; z: number };
  /** Randfelder, über die sie mit der Beute fliehen */
  edge: { x: number; z: number }[];
  raiders: RaiderKind[];
  /** Soldaten mit ihrem Startpunkt (Rasterfeld als Kommazahl); ohne Startpunkt stehen sie an der Kaserne */
  soldiers: { soldier: number; kind: TroopKind; rank: number; horse?: number; weapon?: boolean; x?: number; z?: number }[];
  /** Hier laufen die Soldaten ohne Startpunkt los (vor der Kaserne); null = keine Kaserne */
  muster: { x: number; z: number } | null;
  /** Mitte der Bogenschützentürme und Katapulte mit ihrer Stufe */
  towers: { x: number; z: number; level: number }[];
  catapults: { x: number; z: number; level: number }[];
  seed: number;
}

/**
 * wait = noch nicht im Dorf, go = unterwegs, plunder = plündert am Lager, flee = flieht mit Beute,
 * gone = entkommen, dead = besiegt (Räuber), down = verwundet (Soldat), idle = Soldat ohne Gegner
 */
export type RaidMode = 'wait' | 'go' | 'plunder' | 'flee' | 'gone' | 'dead' | 'down' | 'idle';

export interface RaidFighter {
  id: number;
  /** r = Räuber, s = eigener Soldat */
  side: 'r' | 's';
  kind: RaiderKind | TroopKind;
  /** Nur Soldaten: Id in state.army, Rang, Pferd und Eisenwaffe */
  soldier: number;
  rank: number;
  horse?: number;
  weapon?: boolean;
  x: number;
  z: number;
  /** Lage vor dem letzten Schritt (zum Überblenden und zum Vorhalten des Katapults) */
  px: number;
  pz: number;
  /** Blickrichtung um die Hochachse (0 = nach Süden) */
  rot: number;
  hp: number;
  s: FighterStats;
  cool: number;
  /** Zeitpunkt des letzten Angriffs (−1 = noch nie) */
  struck: number;
  moving: boolean;
  mode: RaidMode;
  /** Wann der jetzige Zustand begann (Eintritt, Plündern, Fall) */
  since: number;
  /** Räuber: kommt zu diesem Zeitpunkt herein */
  enter: number;
  /** Räuber: trägt Beute */
  carry: boolean;
  /** Feld, zu dem die Figur gerade geht, oder −1 */
  next: number;
}

export interface RaidShot {
  /** Pfeil eines Turms, Stein eines Katapults oder Pfeil eines Bogenschützen */
  from: 'tower' | 'catapult' | 'unit';
  /** Nummer des Turms oder Katapults, sonst Id des Schützen */
  src: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  t0: number;
  t1: number;
  dmg: number;
  /** Ziel (Kämpfer-Id); Steine treffen alle rund um den Einschlag (−1) */
  target: number;
  splash: number;
}

export type RaidEvent =
  | { type: 'die' | 'down' | 'escape' | 'steal' | 'enter'; id: number }
  | { type: 'hit'; x: number; z: number }
  /** Ein Stein ist eingeschlagen */
  | { type: 'boom'; x: number; z: number }
  /** Ein Katapult wirft (Nummer), ein Turm schießt (Nummer) */
  | { type: 'throw'; i: number }
  | { type: 'shoot'; i: number };

export interface RaidOutcome {
  seconds: number;
  /** Besiegte Räuber */
  slain: number;
  /** Mit Beute entkommen */
  escaped: number;
  /** Ohne Beute davongelaufen (Zeit abgelaufen) */
  fled: number;
  /** Ids der verwundeten Soldaten */
  down: number[];
}

interface Gun {
  x: number;
  z: number;
  cool: number;
  /** Zeitpunkt des letzten Schusses (−1 = noch nie) und Richtung, in die er zeigt */
  struck: number;
  aim: number;
}

const DIRS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** Entfernung jedes Feldes zum nächsten Ziel; der Preis eines Feldes kommt aus cost */
function distanceField(n: number, cost: Float32Array, src: Map<number, number>): Float32Array {
  const dist = new Float32Array(n * n).fill(Infinity);
  const done = new Uint8Array(n * n);
  const heap = new Heap();
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < n && z < n;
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
      if (!inside(nx, nz)) continue;
      const j = nx * n + nz;
      const c = cost[j];
      if (done[j] || c === Infinity) continue;
      const diag = dx !== 0 && dz !== 0;
      // Schräg nur, wenn beide Nachbarn frei sind
      if (diag && (cost[nx * n + z] === Infinity || cost[x * n + nz] === Infinity)) continue;
      const d = dist[i] + c * (diag ? Math.SQRT2 : 1);
      if (d < dist[j]) {
        dist[j] = d;
        heap.push(j, d);
      }
    }
  }
  return dist;
}

/** Felder rund um das Lager, an denen geplündert wird (x * Größe + z) */
function storeGoals(n: number, cost: Float32Array, st: RaidSetup['store']): Map<number, number> {
  const goal = new Map<number, number>();
  for (let x = st.x0 - 1; x <= st.x1 + 1; x++) {
    for (let z = st.z0 - 1; z <= st.z1 + 1; z++) {
      const inside = x >= st.x0 && x <= st.x1 && z >= st.z0 && z <= st.z1;
      if (!inside && x >= 0 && z >= 0 && x < n && z < n && cost[x * n + z] < Infinity) goal.set(x * n + z, 0);
    }
  }
  return goal;
}

/** Wie weit es von jedem Feld bis zum Lager ist (Infinity = kein Weg); das Spiel wählt damit den Eingang */
export function storeDistances(size: number, cost: Float32Array, store: RaidSetup['store']): Float32Array {
  return distanceField(size, cost, storeGoals(size, cost, store));
}

export class RaidSim {
  readonly n: number;
  readonly fighters: RaidFighter[] = [];
  readonly towers: (Gun & { range: number; dmg: number; every: number })[] = [];
  readonly catapults: (Gun & { range: number; min: number; dmg: number; every: number; splash: number })[] = [];
  readonly shots: RaidShot[] = [];
  /** Was im letzten Schritt passiert ist */
  events: RaidEvent[] = [];
  /** Alles, was bisher passiert ist, mit Zeitpunkt: Die Grafik liest es nach, auch wenn mehrere Schritte in ein Bild fallen */
  readonly log: { t: number; e: RaidEvent }[] = [];
  time = 0;
  done = false;
  private readonly rnd: () => number;
  /** Entfernung jedes Feldes zum Lager und zum Rand (fest) und zu den Räubern (alle halbe Sekunde neu) */
  private readonly toStore: Float32Array;
  private readonly toEdge: Float32Array;
  private toFoe: Float32Array;
  private toFoeRanged: Float32Array;
  private planAt = 0;

  constructor(readonly setup: RaidSetup) {
    const n = (this.n = setup.size);
    this.rnd = mulberry32(setup.seed);
    this.toStore = this.dijkstra(storeGoals(n, setup.cost, setup.store));
    const edge = new Map<number, number>();
    for (const c of setup.edge) if (this.inside(c.x, c.z) && this.open(c.x * n + c.z)) edge.set(c.x * n + c.z, 0);
    this.toEdge = this.dijkstra(edge);
    this.toFoe = new Float32Array(n * n).fill(Infinity);
    this.toFoeRanged = this.toFoe;

    setup.raiders.forEach((kind, i) => {
      const f = this.add('r', kind, RAIDERS[kind].stats, setup.entry.x + 0.5, setup.entry.z + 0.5);
      f.mode = 'wait';
      f.enter = 0.3 + i * RAID.enterGap;
    });
    const m = setup.muster;
    setup.soldiers.forEach((t, i) => {
      let x: number;
      let z: number;
      if (t.x !== undefined && t.z !== undefined && this.inside(t.x, t.z) && this.open(this.idx(t.x, t.z))) {
        x = t.x;
        z = t.z;
      } else if (m) {
        // Nebeneinander vor der Kaserne, damit sie nicht alle auf einem Punkt stehen
        const a = i * 2.399;
        const r = i ? 0.25 + 0.08 * Math.sqrt(i) : 0;
        x = m.x + 0.5 + Math.cos(a) * r;
        z = m.z + 0.5 + Math.sin(a) * r;
        if (!this.inside(x, z) || !this.open(this.idx(x, z))) {
          x = m.x + 0.5;
          z = m.z + 0.5;
        }
      } else return;
      const f = this.add('s', t.kind, troopStats(t.kind, t.rank, t.horse, !!t.weapon), x, z);
      f.soldier = t.soldier;
      f.rank = t.rank;
      if (t.horse !== undefined) f.horse = t.horse;
      if (t.weapon) f.weapon = true;
      f.mode = 'idle';
    });
    for (const t of setup.towers) {
      const d = DEFENSE.bogenturm[Math.max(0, Math.min(t.level, DEFENSE.bogenturm.length) - 1)];
      this.towers.push({ x: t.x, z: t.z, cool: 0.3 + this.rnd() * 0.6, struck: -1, aim: 0, ...d });
    }
    for (const c of setup.catapults) {
      const d = DEFENSE.katapult[Math.max(0, Math.min(c.level, DEFENSE.katapult.length) - 1)];
      this.catapults.push({ x: c.x, z: c.z, cool: 1 + this.rnd(), struck: -1, aim: 0, ...d });
    }
  }

  private add(side: 'r' | 's', kind: RaiderKind | TroopKind, s: FighterStats, x: number, z: number): RaidFighter {
    const f: RaidFighter = {
      id: this.fighters.length,
      side,
      kind,
      soldier: 0,
      rank: 0,
      x,
      z,
      px: x,
      pz: z,
      rot: side === 'r' ? Math.PI : 0,
      hp: s.hp,
      s,
      cool: this.rnd() * s.every,
      struck: -1,
      moving: false,
      mode: 'idle',
      since: 0,
      enter: 0,
      carry: false,
      next: -1,
    };
    this.fighters.push(f);
    return f;
  }

  /** Ist dieser Räuber gerade im Dorf (und kann getroffen werden)? */
  static active(f: RaidFighter): boolean {
    return f.mode === 'go' || f.mode === 'plunder' || f.mode === 'flee';
  }
  /** Räuber, die noch kommen oder im Dorf sind */
  raidersLeft(): number {
    return this.fighters.filter((f) => f.side === 'r' && (f.mode === 'wait' || RaidSim.active(f))).length;
  }

  /** Den ganzen Überfall durchrechnen */
  run(): RaidOutcome {
    const limit = Math.ceil(RAID.maxSeconds / RAID_STEP) + 2;
    for (let i = 0; i < limit && !this.done; i++) this.step();
    return this.outcome();
  }

  /** Bis zu diesem Zeitpunkt (Sekunden seit Beginn) weiterrechnen */
  advanceTo(seconds: number): void {
    while (!this.done && this.time + RAID_STEP <= seconds + 1e-9) this.step();
  }

  outcome(): RaidOutcome {
    const r = this.fighters.filter((f) => f.side === 'r');
    return {
      seconds: this.time,
      slain: r.filter((f) => f.mode === 'dead').length,
      escaped: r.filter((f) => f.mode === 'gone' && f.carry).length,
      fled: r.filter((f) => f.mode === 'gone' && !f.carry).length,
      down: this.fighters.filter((f) => f.side === 's' && f.mode === 'down').map((f) => f.soldier),
    };
  }

  /** Ein Schritt von RAID_STEP Sekunden */
  step(): void {
    if (this.done) return;
    this.events = [];
    this.time += RAID_STEP;
    for (const f of this.fighters) {
      f.px = f.x;
      f.pz = f.z;
      f.moving = false;
    }
    if (this.time >= this.planAt) this.plan();
    for (const f of this.fighters) {
      if (f.side === 'r') this.actRaider(f);
      else this.actSoldier(f);
    }
    this.towers.forEach((t, i) => this.towerShoot(t, i));
    this.catapults.forEach((c, i) => this.catapultThrow(c, i));
    this.separate();
    this.fly();
    this.checkEnd();
    for (const e of this.events) this.log.push({ t: this.time, e });
  }

  /* ---------------- Raster ---------------- */

  private idx(x: number, z: number): number {
    return Math.floor(x) * this.n + Math.floor(z);
  }
  private inside(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.n && z < this.n;
  }
  private open(i: number): boolean {
    return this.setup.cost[i] < Infinity;
  }

  private dijkstra(src: Map<number, number>): Float32Array {
    return distanceField(this.n, this.setup.cost, src);
  }

  /** Wege der Soldaten zu den Räubern neu berechnen */
  private plan(): void {
    this.planAt = this.time + 0.5;
    const melee = new Map<number, number>();
    const ranged = new Map<number, number>();
    const reach = this.fighters.find((f) => f.side === 's' && f.s.ranged)?.s.range ?? 4.5;
    for (const r of this.fighters) {
      if (r.side !== 'r' || !RaidSim.active(r)) continue;
      melee.set(this.idx(r.x, r.z), 0);
      const rr = reach - RANGE_MARGIN;
      for (let i = Math.floor(r.x - rr); i <= Math.floor(r.x + rr); i++) {
        for (let j = Math.floor(r.z - rr); j <= Math.floor(r.z + rr); j++) {
          if (!this.inside(i, j) || Math.hypot(i + 0.5 - r.x, j + 0.5 - r.z) > rr) continue;
          const k = i * this.n + j;
          if (this.open(k)) ranged.set(k, 0);
        }
      }
    }
    this.toFoe = this.dijkstra(melee);
    this.toFoeRanged = this.dijkstra(ranged);
  }

  /* ---------------- Räuber ---------------- */

  private actRaider(f: RaidFighter): void {
    if (f.mode === 'wait') {
      if (this.time >= f.enter) {
        f.mode = 'go';
        f.since = this.time;
        this.events.push({ type: 'enter', id: f.id });
      }
      return;
    }
    if (!RaidSim.active(f)) return;
    f.cool = Math.max(0, f.cool - RAID_STEP);
    if (f.mode === 'flee') {
      const c = this.idx(f.x, f.z);
      if (this.toEdge[c] <= 0 && Math.hypot(Math.floor(f.x) + 0.5 - f.x, Math.floor(f.z) + 0.5 - f.z) < 0.3) {
        f.mode = 'gone';
        f.since = this.time;
        this.events.push({ type: 'escape', id: f.id });
        return;
      }
      this.follow(f, this.toEdge, f.s.speed * RAID.fleeSpeed);
      return;
    }
    if (f.mode === 'plunder') {
      // Wer plündert, wehrt sich trotzdem gegen Soldaten direkt neben sich
      const foe = this.foeInReach(f);
      if (foe && f.cool <= 0) this.attack(f, foe);
      if (this.time >= f.since + RAID.plunderSec) {
        f.mode = 'flee';
        f.carry = true;
        f.since = this.time;
        f.next = -1;
        this.events.push({ type: 'steal', id: f.id });
      }
      return;
    }
    // Unterwegs zum Lager: Soldaten in der Nähe werden angegriffen
    const foe = this.foeInReach(f);
    if (foe) {
      this.face(f, foe.x, foe.z);
      if (f.cool <= 0) this.attack(f, foe);
      return;
    }
    const near = this.nearest(f, f.s.ranged ? f.s.range + 0.8 : RAID.engage);
    if (near && this.clearLine(f, near.x, near.z)) {
      const stop = f.s.ranged ? f.s.range - 0.15 : f.s.radius + near.s.radius + f.s.range * 0.6;
      if (this.stepToward(f, near.x, near.z, stop, f.s.speed)) return;
    }
    if (this.toStore[this.idx(f.x, f.z)] <= 0) {
      f.mode = 'plunder';
      f.since = this.time;
      f.next = -1;
      return;
    }
    this.follow(f, this.toStore, f.s.speed);
  }

  /* ---------------- Soldaten ---------------- */

  private actSoldier(f: RaidFighter): void {
    if (f.mode === 'down') return;
    f.cool = Math.max(0, f.cool - RAID_STEP);
    const foe = this.foeInReach(f);
    if (foe) {
      f.mode = 'go';
      this.face(f, foe.x, foe.z);
      if (f.cool <= 0) this.attack(f, foe);
      return;
    }
    if (!this.fighters.some((r) => r.side === 'r' && RaidSim.active(r))) {
      f.mode = 'idle';
      return;
    }
    f.mode = 'go';
    const near = this.nearest(f, f.s.ranged ? f.s.range + 1.2 : 2.2);
    if (near && this.clearLine(f, near.x, near.z)) {
      const stop = f.s.ranged ? f.s.range - 0.15 : f.s.radius + near.s.radius + f.s.range * 0.6;
      if (this.stepToward(f, near.x, near.z, stop, f.s.speed)) return;
    }
    this.follow(f, f.s.ranged ? this.toFoeRanged : this.toFoe, f.s.speed);
  }

  /* ---------------- Gemeinsam ---------------- */

  /** Gegner in Reichweite (der nächste), oder null */
  private foeInReach(f: RaidFighter): RaidFighter | null {
    let best: RaidFighter | null = null;
    let bd = Infinity;
    for (const g of this.fighters) {
      if (!this.isFoe(f, g)) continue;
      const d = Math.hypot(g.x - f.x, g.z - f.z);
      const gap = f.s.ranged ? d : d - g.s.radius - f.s.radius;
      if (gap <= f.s.range && d < bd) {
        bd = d;
        best = g;
      }
    }
    return best;
  }
  /** Nächster Gegner innerhalb von max, oder null */
  private nearest(f: RaidFighter, max: number): RaidFighter | null {
    let best: RaidFighter | null = null;
    let bd = max;
    for (const g of this.fighters) {
      if (!this.isFoe(f, g)) continue;
      const d = Math.hypot(g.x - f.x, g.z - f.z);
      if (d <= bd) {
        bd = d;
        best = g;
      }
    }
    return best;
  }
  /** Kämpft f gegen g? Räuber mit Beute kämpfen nicht mehr, sind aber Ziel der Soldaten */
  private isFoe(f: RaidFighter, g: RaidFighter): boolean {
    if (g.side === f.side) return false;
    if (g.side === 'r') return RaidSim.active(g);
    return g.mode !== 'down';
  }

  private clearLine(f: RaidFighter, x: number, z: number): boolean {
    const d = Math.hypot(x - f.x, z - f.z);
    const k = Math.ceil(d / 0.2);
    for (let i = 1; i < k; i++) {
      const px = f.x + ((x - f.x) * i) / k;
      const pz = f.z + ((z - f.z) * i) / k;
      if (!this.inside(px, pz) || !this.open(this.idx(px, pz))) return false;
    }
    return true;
  }

  private face(f: RaidFighter, x: number, z: number): void {
    if (Math.abs(x - f.x) + Math.abs(z - f.z) > 1e-6) f.rot = Math.atan2(x - f.x, z - f.z);
  }

  /** Ein Stück auf einen Punkt zugehen; true, wenn die Figur gegangen oder schon da ist */
  private stepToward(f: RaidFighter, x: number, z: number, stop: number, speed: number): boolean {
    const dx = x - f.x;
    const dz = z - f.z;
    const d = Math.hypot(dx, dz);
    if (d <= stop + 1e-3) return true;
    const s = Math.min(speed * RAID_STEP, d - stop);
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

  /** Einem Entfernungsfeld folgen: immer zum Nachbarfeld, das dem Ziel am nächsten ist */
  private follow(f: RaidFighter, field: Float32Array, speed: number): void {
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
        if (dx !== 0 && dz !== 0 && (!this.open(tx * n + z) || !this.open(x * n + tz))) continue;
        bv = field[j];
        best = j;
      }
      if (best < 0) {
        // Am Ziel: zur Mitte des Feldes
        this.stepToward(f, x + 0.5, z + 0.5, 0, speed);
        return;
      }
      f.next = best;
    }
    // Über einen Zaun klettert man langsamer
    const slow = this.setup.cost[f.next] > 1.5 ? 0.5 : 1;
    if (!this.stepToward(f, Math.floor(f.next / n) + 0.5, (f.next % n) + 0.5, 0, speed * slow)) f.next = -1;
  }

  private roll(dmg: number): number {
    return dmg * (0.8 + 0.4 * this.rnd());
  }

  private attack(f: RaidFighter, foe: RaidFighter): void {
    f.cool = f.s.every;
    f.struck = this.time;
    const dmg = this.roll(f.s.dmg);
    if (f.s.ranged) {
      const d = Math.hypot(foe.x - f.x, foe.z - f.z);
      this.shots.push({ from: 'unit', src: f.id, x0: f.x, z0: f.z, x1: foe.x, z1: foe.z, t0: this.time, t1: this.time + Math.max(0.12, d / ARROW_SPEED), dmg, target: foe.id, splash: 0 });
      return;
    }
    this.hurt(foe, dmg);
    this.events.push({ type: 'hit', x: foe.x, z: foe.z });
  }

  private hurt(f: RaidFighter, dmg: number): void {
    if (f.side === 'r' ? !RaidSim.active(f) : f.mode === 'down') return;
    f.hp -= dmg;
    if (f.hp > 0) return;
    f.hp = 0;
    f.mode = f.side === 'r' ? 'dead' : 'down';
    f.since = this.time;
    f.moving = false;
    this.events.push({ type: f.side === 'r' ? 'die' : 'down', id: f.id });
  }

  /* ---------------- Türme und Katapulte ---------------- */

  private towerShoot(t: RaidSim['towers'][number], i: number): void {
    t.cool = Math.max(0, t.cool - RAID_STEP);
    if (t.cool > 0) return;
    let best: RaidFighter | null = null;
    let bd = t.range;
    for (const r of this.fighters) {
      if (r.side !== 'r' || !RaidSim.active(r)) continue;
      const d = Math.hypot(r.x - t.x, r.z - t.z);
      if (d <= bd) {
        bd = d;
        best = r;
      }
    }
    if (!best) return;
    t.cool = t.every;
    t.struck = this.time;
    t.aim = Math.atan2(best.x - t.x, best.z - t.z);
    this.shots.push({ from: 'tower', src: i, x0: t.x, z0: t.z, x1: best.x, z1: best.z, t0: this.time, t1: this.time + Math.max(0.15, bd / ARROW_SPEED), dmg: this.roll(t.dmg), target: best.id, splash: 0 });
    this.events.push({ type: 'shoot', i });
  }

  /** Das Katapult wirft dorthin, wo gleich die meisten Räuber stehen */
  private catapultThrow(c: RaidSim['catapults'][number], i: number): void {
    c.cool = Math.max(0, c.cool - RAID_STEP);
    if (c.cool > 0) return;
    const live = this.fighters.filter((r) => r.side === 'r' && RaidSim.active(r));
    let best: { x: number; z: number; d: number; score: number } | null = null;
    for (const r of live) {
      const d = Math.hypot(r.x - c.x, r.z - c.z);
      if (d < c.min || d > c.range) continue;
      // Vorhalten: dorthin, wo er beim Einschlag sein wird
      const flight = DEFENSE.stoneWindup + d / DEFENSE.stoneSpeed;
      const x = r.x + ((r.x - r.px) / RAID_STEP) * flight;
      const z = r.z + ((r.z - r.pz) / RAID_STEP) * flight;
      const score = live.filter((o) => Math.hypot(o.x - x, o.z - z) <= c.splash).length;
      if (!best || score > best.score || (score === best.score && d < best.d)) best = { x, z, d, score };
    }
    if (!best) return;
    c.cool = c.every;
    c.struck = this.time;
    c.aim = Math.atan2(best.x - c.x, best.z - c.z);
    const d = Math.hypot(best.x - c.x, best.z - c.z);
    this.shots.push({ from: 'catapult', src: i, x0: c.x, z0: c.z, x1: best.x, z1: best.z, t0: this.time + DEFENSE.stoneWindup, t1: this.time + DEFENSE.stoneWindup + d / DEFENSE.stoneSpeed, dmg: this.roll(c.dmg), target: -1, splash: c.splash });
    this.events.push({ type: 'throw', i });
  }

  /** Pfeile und Steine, die angekommen sind, treffen */
  private fly(): void {
    let k = 0;
    for (const s of this.shots) {
      if (s.t1 > this.time) {
        this.shots[k++] = s;
        continue;
      }
      if (s.target >= 0) {
        this.hurt(this.fighters[s.target], s.dmg);
        this.events.push({ type: 'hit', x: s.x1, z: s.z1 });
      } else {
        // Stein: volle Wucht in der Mitte, halbe am Rand
        for (const r of this.fighters) {
          if (r.side !== 'r' || !RaidSim.active(r)) continue;
          const d = Math.hypot(r.x - s.x1, r.z - s.z1);
          if (d <= s.splash) this.hurt(r, s.dmg * (1 - 0.5 * (d / s.splash)));
        }
        this.events.push({ type: 'boom', x: s.x1, z: s.z1 });
      }
    }
    this.shots.length = k;
  }

  /** Figuren, die zu dicht stehen, schieben sich auseinander */
  private separate(): void {
    const list = this.fighters.filter((f) => (f.side === 'r' ? RaidSim.active(f) : f.mode !== 'down'));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        const min = a.s.radius + b.s.radius;
        if (d >= min) continue;
        const ang = (a.id * 2.399 + b.id) % (Math.PI * 2);
        const ux = d > 1e-6 ? (b.x - a.x) / d : Math.cos(ang);
        const uz = d > 1e-6 ? (b.z - a.z) / d : Math.sin(ang);
        const push = (min - d) / 2;
        this.nudge(a, -ux * push, -uz * push);
        this.nudge(b, ux * push, uz * push);
      }
    }
  }

  private nudge(f: RaidFighter, dx: number, dz: number): void {
    const x = f.x + dx;
    const z = f.z + dz;
    if (this.inside(x, z) && this.open(this.idx(x, z))) {
      f.x = x;
      f.z = z;
    }
  }

  private checkEnd(): void {
    if (this.raidersLeft() > 0 && this.time < RAID.maxSeconds) return;
    // Die Zeit ist um: Wer noch da ist, läuft davon (mit Beute, wenn er welche trägt)
    for (const f of this.fighters) {
      if (f.side === 'r' && (f.mode === 'wait' || RaidSim.active(f))) {
        f.mode = 'gone';
        f.since = this.time;
      }
    }
    this.done = true;
  }
}
