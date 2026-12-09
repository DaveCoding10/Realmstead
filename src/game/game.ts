/*
 * Die Spielregeln. Dieser Teil kennt keine 3D-Grafik und keine Knöpfe:
 * Er verwaltet Rohstoffe, Gebäude, Bewohner, Erfahrung und Aufgaben und
 * meldet Änderungen über Ereignisse (GameEvent). So lässt er sich testen und
 * später auch auf einem Server ausführen.
 */
import {
  BONUS,
  BUILDINGS,
  EXTRA_UNLOCKS,
  LEGACY_SAVE_KEY,
  QUESTS,
  RES_NAMES,
  SAVE_KEY,
  START_LAYOUT,
  START_RESOURCES,
  TIMING,
  VILLAGERS_PER_HOUSE,
  XP_LEVELS,
  YIELD,
  slotsFor,
  type QuestDef,
} from './config';
import { formatClock, formatDuration } from './format';
import type { BuildingData, BuildingType, Cost, GameEvent, GameState, ResKey, Task, TreeState, Vec2, Vec3, Villager } from './types';
import { footprintCenter, tileCenter, type World } from './world';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

export interface GameOptions {
  /** Uhr (für Tests austauschbar) */
  now?: () => number;
  /** Zufall (für Tests austauschbar) */
  random?: () => number;
  /** Speicher für den Spielstand; null = nicht speichern */
  storage?: KeyValueStore | null;
}

export type PathResult = 'added' | 'exists' | 'blocked' | 'nowood';

function defaultStorage(): KeyValueStore | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function emptyState(): GameState {
  return { v: 1, res: { ...START_RESOURCES }, xp: 0, level: 1, nextId: 1, buildings: [], paths: [], trees: {}, stats: { chop: 0, harvest: 0, path: 0, built: {} }, quest: 0 };
}

/** Neues Spiel mit dem Startdorf */
export function freshState(now: number): GameState {
  const s = emptyState();
  s.paths = START_LAYOUT.paths.map(([x, z]) => [x, z]);
  for (const b of START_LAYOUT.buildings) {
    const d: BuildingData = { id: s.nextId++, type: b.type, x: b.x, z: b.z, start: now - 1e7, dur: BUILDINGS[b.type].time, done: true };
    if (b.type === 'feld') d.planted = now - TIMING.growMs + (b.ripeInSec ?? 0) * 1000;
    s.buildings.push(d);
  }
  return s;
}

/** Prüft einen geladenen Spielstand und ergänzt fehlende Felder */
export function normalizeState(o: any): GameState | null {
  if (!o || o.v !== 1 || !Array.isArray(o.buildings) || !Array.isArray(o.paths)) return null;
  const base = emptyState();
  return {
    ...base,
    ...o,
    res: { ...base.res, ...(o.res ?? {}) },
    trees: o.trees ?? {},
    stats: { ...base.stats, ...(o.stats ?? {}), built: { ...(o.stats?.built ?? {}) } },
  };
}

/** Spielstand des ersten Browser-Prototyps (Rohstoffe lagen dort direkt im Spielstand) */
function fromPrototype(o: any): GameState | null {
  if (!o || o.v !== 1) return null;
  const { wood, food, stone, gold, ...rest } = o;
  return normalizeState({ ...rest, res: { wood, food, stone, gold } });
}

export class Game {
  state: GameState;
  readonly villagers: Villager[] = [];
  readonly now: () => number;
  private readonly random: () => number;
  private readonly storage: KeyValueStore | null;
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private readonly busyTrees = new Set<number>();
  private readonly busyFields = new Set<number>();
  private bid: number[][] = [];
  private path: boolean[][] = [];
  private villagerSeq = 1;
  private slowAcc = 0;
  private saveAcc = 0;

  constructor(readonly world: World, opts: GameOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.state = this.load() ?? freshState(this.now());
    this.rebuild();
  }

  /** Auf Ereignisse hören; gibt eine Funktion zum Abmelden zurück */
  on(fn: (e: GameEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: GameEvent): void {
    for (const fn of this.listeners) fn(e);
  }

  private toast(text: string): false {
    this.emit({ type: 'toast', text });
    return false;
  }

  /* ---------------- Abfragen ---------------- */

  get size(): number {
    return this.world.size;
  }
  inBounds(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.size && z < this.size;
  }
  hasPath(x: number, z: number): boolean {
    return this.inBounds(x, z) && this.path[x][z];
  }
  buildingIdAt(x: number, z: number): number {
    return this.inBounds(x, z) ? this.bid[x][z] : 0;
  }
  getBuilding(id: number): BuildingData | undefined {
    return this.state.buildings.find((b) => b.id === id);
  }
  treeAlive(i: number): boolean {
    const s = this.state.trees[i];
    return !s || (!s.gone && s.w > 0);
  }
  isStump(i: number): boolean {
    const s = this.state.trees[i];
    return !!s && !s.gone && s.w <= 0;
  }
  treeWood(i: number): number {
    return this.state.trees[i]?.w ?? YIELD.woodPerTree;
  }
  isTreeBusy(i: number): boolean {
    return this.busyTrees.has(i);
  }
  isFieldBusy(id: number): boolean {
    return this.busyFields.has(id);
  }
  /** Frei zum Bauen: kein Wasser, Fels, Gebäude, Weg oder lebender Baum */
  tileFree(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const t = this.world.tiles[x][z];
    return !t.water && !t.rock && !this.bid[x][z] && !this.path[x][z] && !(t.tree >= 0 && this.treeAlive(t.tree));
  }
  canPlace(type: BuildingType, x: number, z: number): boolean {
    const d = BUILDINGS[type];
    for (let i = 0; i < d.w; i++) for (let j = 0; j < d.h; j++) if (!this.tileFree(x + i, z + j)) return false;
    return true;
  }
  slots(): number {
    return slotsFor(this.state.level);
  }
  activeBuilds(): number {
    return this.state.buildings.filter((b) => !b.done).length;
  }
  canAfford(cost: Cost): boolean {
    return (Object.keys(cost) as ResKey[]).every((k) => this.state.res[k] >= (cost[k] ?? 0));
  }
  missing(cost: Cost): string {
    return (Object.keys(cost) as ResKey[])
      .filter((k) => this.state.res[k] < (cost[k] ?? 0))
      .map((k) => `${(cost[k] ?? 0) - this.state.res[k]} ${RES_NAMES[k]}`)
      .join(', ');
  }
  has(type: BuildingType): boolean {
    return this.state.buildings.some((b) => b.type === type && b.done);
  }
  buildProgress(b: BuildingData, now = this.now()): number {
    return Math.max(0, Math.min(1, (now - b.start) / (b.dur * 1000)));
  }
  buildRemainingMs(b: BuildingData, now = this.now()): number {
    return Math.max(0, b.start + b.dur * 1000 - now);
  }
  fieldProgress(b: BuildingData, now = this.now()): number {
    if (b.planted === undefined) return 0;
    return Math.max(0, Math.min(1, (now - b.planted) / TIMING.growMs));
  }
  workDurationMs(task: Task): number {
    return (task.type === 'chop' ? TIMING.chopMs : TIMING.harvestMs) * (this.has('brunnen') ? BONUS.brunnenWork : 1);
  }
  /** 0…1, solange ein Bewohner an seinem Ziel arbeitet */
  workProgress(v: Villager, now = this.now()): number {
    if (!v.task || v.dest) return 0;
    return Math.min(1, (now - v.workStart) / this.workDurationMs(v.task));
  }
  freeVillagers(): number {
    return this.villagers.filter((v) => !v.task).length;
  }
  xpRange(): { lo: number; hi: number | null } {
    return { lo: XP_LEVELS[this.state.level - 1] ?? 0, hi: XP_LEVELS[this.state.level] ?? null };
  }
  currentQuest(): QuestDef | null {
    return QUESTS[this.state.quest] ?? null;
  }
  /** Punkt über einem Gebäude für Beschriftungen */
  labelAnchor(b: BuildingData): Vec3 {
    const d = BUILDINGS[b.type];
    const c = footprintCenter(b.x, b.z, d.w, d.h, this.size);
    return { x: c.x, y: d.labelHeight, z: c.z };
  }
  unlocksFor(level: number): string[] {
    const list = Object.values(BUILDINGS)
      .filter((d) => d.level === level)
      .map((d) => (d.comingSoon ? `${d.name} (kommt in einer späteren Version)` : `Neues Gebäude: ${d.name}`));
    list.push(...(EXTRA_UNLOCKS[level] ?? []));
    if (!list.length) list.push('Dein Dorf wird bekannter. Bau weiter!');
    return list;
  }

  /* ---------------- Aktionen des Spielers ---------------- */

  tapTree(i: number): boolean {
    if (!this.treeAlive(i)) return this.toast('Hier wächst bald ein neuer Baum.');
    if (this.busyTrees.has(i)) return this.toast('Hier hackt schon jemand Holz.');
    const t = this.world.trees[i];
    if (!this.assign({ type: 'chop', tree: i }, tileCenter(t.x, t.z, this.size), 0.42)) return false;
    this.busyTrees.add(i);
    return true;
  }

  tapBuilding(id: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const def = BUILDINGS[b.type];
    const now = this.now();
    if (!b.done) return this.toast(`${def.name} wird gebaut · noch ${formatClock(this.buildRemainingMs(b, now))}`);
    if (b.type === 'feld') {
      if (this.fieldProgress(b, now) < 1) return this.toast(`Das Getreide wächst noch · ${formatClock(TIMING.growMs - (now - (b.planted ?? now)))}`);
      if (this.busyFields.has(id)) return this.toast('Hier wird schon geerntet.');
      if (!this.assign({ type: 'harvest', building: id }, footprintCenter(b.x, b.z, def.w, def.h, this.size), 1.05)) return false;
      this.busyFields.add(id);
      return true;
    }
    return this.toast(def.info);
  }

  tapRock(): boolean {
    return this.toast('Felsen: Mit einem Steinbruch (ab Level 4) baust du hier Stein ab.');
  }

  placeBuilding(type: BuildingType, x: number, z: number): boolean {
    const def = BUILDINGS[type];
    if (def.comingSoon) return this.toast(`${def.name} kommt in einer späteren Version.`);
    if (this.state.level < def.level) return this.toast(`${def.name} gibt es ab Level ${def.level}.`);
    if (!this.canPlace(type, x, z)) return this.toast('Hier ist kein Platz.');
    if (this.activeBuilds() >= this.slots()) return this.toast('Dein Baumeister ist noch beschäftigt.');
    if (!this.canAfford(def.cost)) return this.toast(`Dir fehlt: ${this.missing(def.cost)}`);
    for (const k of Object.keys(def.cost) as ResKey[]) this.state.res[k] -= def.cost[k] ?? 0;
    this.forFootprint(type, x, z, (tx, tz) => this.clearStump(tx, tz));
    const b: BuildingData = { id: this.state.nextId++, type, x, z, start: this.now(), dur: def.time, done: false };
    this.state.buildings.push(b);
    this.forFootprint(type, x, z, (tx, tz) => {
      this.bid[tx][tz] = b.id;
    });
    this.emit({ type: 'buildingAdded', building: b });
    this.toast(`${def.name} wird gebaut · ${formatDuration(def.time)}`);
    this.save();
    return true;
  }

  addPath(x: number, z: number): PathResult {
    if (this.hasPath(x, z)) return 'exists';
    if (!this.tileFree(x, z)) return 'blocked';
    if (this.state.res.wood < YIELD.pathCost) return 'nowood';
    this.state.res.wood -= YIELD.pathCost;
    this.clearStump(x, z);
    this.path[x][z] = true;
    this.state.paths.push([x, z]);
    this.state.stats.path++;
    this.emit({ type: 'pathAdded', x, z });
    return 'added';
  }

  removePath(x: number, z: number): boolean {
    if (!this.hasPath(x, z)) return false;
    this.path[x][z] = false;
    this.state.paths = this.state.paths.filter(([a, b]) => a !== x || b !== z);
    this.emit({ type: 'pathRemoved', x, z });
    return true;
  }

  reset(): void {
    this.state = freshState(this.now());
    this.rebuild();
    this.save();
    this.emit({ type: 'reset' });
    this.toast('Neues Spiel gestartet.');
  }

  /* ---------------- Zeit ---------------- */

  /** Einmal pro Bild aufrufen; dt in Sekunden */
  update(dt: number): void {
    const now = this.now();
    for (const b of this.state.buildings) if (!b.done && now >= b.start + b.dur * 1000) this.finish(b, now);
    this.updateVillagers(dt, now);
    this.slowAcc += dt;
    if (this.slowAcc >= 0.5) {
      this.slowAcc = 0;
      this.regrow(now);
      this.checkQuest();
    }
    this.saveAcc += dt;
    if (this.saveAcc >= 4) {
      this.saveAcc = 0;
      this.save();
    }
  }

  private finish(b: BuildingData, now: number): void {
    const def = BUILDINGS[b.type];
    b.done = true;
    if (b.type === 'feld') b.planted = now;
    this.state.stats.built[b.type] = (this.state.stats.built[b.type] ?? 0) + 1;
    this.emit({ type: 'buildingDone', building: b });
    this.toast(`${def.name} ist fertig!`);
    const at = this.labelAnchor(b);
    this.gainXP(def.xp, at);
    if (b.type === 'haus') {
      for (let i = 0; i < VILLAGERS_PER_HOUSE; i++) this.spawnVillager(b, false);
      this.emit({ type: 'float', text: `+${VILLAGERS_PER_HOUSE} Bewohner`, at, delay: 450 });
    }
    this.save();
  }

  /* ---------------- Bewohner ---------------- */

  private spawnVillager(b: BuildingData, silent: boolean): void {
    const def = BUILDINGS[b.type];
    const c = footprintCenter(b.x, b.z, def.w, def.h, this.size);
    const home = { x: c.x + this.random() * 0.6 - 0.3, z: c.z + 0.6 + this.random() * 0.2 };
    const v: Villager = { id: this.villagerSeq++, home, pos: { ...home }, dest: null, task: null, workStart: 0, idleUntil: this.random() * 3000, facing: null, heading: 0, walking: false };
    this.villagers.push(v);
    if (!silent) this.emit({ type: 'villagerAdded', villager: v });
  }

  /** Schickt den nächstgelegenen freien Bewohner los */
  private assign(task: Task, target: Vec2, standOff: number): boolean {
    const free = this.villagers.filter((v) => !v.task);
    if (!free.length) {
      return this.toast(this.villagers.length ? 'Alle Bewohner sind beschäftigt. Ein neues Wohnhaus bringt mehr Bewohner.' : 'Du hast noch keine Bewohner.');
    }
    const d2 = (p: Vec2) => (p.x - target.x) ** 2 + (p.z - target.z) ** 2;
    free.sort((a, b) => d2(a.pos) - d2(b.pos));
    const v = free[0];
    let dx = v.pos.x - target.x;
    let dz = v.pos.z - target.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) {
      dx = 0;
      dz = 1;
    } else {
      dx /= len;
      dz /= len;
    }
    v.task = task;
    v.dest = { x: target.x + dx * standOff, z: target.z + dz * standOff };
    v.facing = { ...target };
    return true;
  }

  private onPathAt(p: Vec2): boolean {
    return this.hasPath(Math.floor(p.x + this.size / 2), Math.floor(p.z + this.size / 2));
  }

  private updateVillagers(dt: number, now: number): void {
    for (const v of this.villagers) {
      if (v.dest) {
        const dx = v.dest.x - v.pos.x;
        const dz = v.dest.z - v.pos.z;
        const dist = Math.hypot(dx, dz);
        const step = (this.onPathAt(v.pos) ? TIMING.walkSpeedPath : TIMING.walkSpeed) * dt;
        if (dist <= step) {
          v.pos.x = v.dest.x;
          v.pos.z = v.dest.z;
          v.dest = null;
          v.walking = false;
          if (v.task) {
            v.workStart = now;
            if (v.facing) v.heading = Math.atan2(v.facing.x - v.pos.x, v.facing.z - v.pos.z);
          } else {
            v.idleUntil = now + 2000 + this.random() * 4000;
          }
        } else {
          v.pos.x += (dx / dist) * step;
          v.pos.z += (dz / dist) * step;
          v.heading = Math.atan2(dx, dz);
          v.walking = true;
        }
      } else if (v.task) {
        if (now - v.workStart >= this.workDurationMs(v.task)) {
          const task = v.task;
          v.task = null;
          this.complete(task, now);
          v.dest = { ...v.home };
        }
      } else if (now > v.idleUntil) {
        // Ein paar Schritte ums Haus schlendern
        const a = this.random() * Math.PI * 2;
        const r = 0.2 + this.random() * 0.5;
        v.dest = { x: v.home.x + Math.cos(a) * r, z: v.home.z + Math.sin(a) * r };
        v.idleUntil = Infinity;
      }
    }
  }

  private complete(task: Task, now: number): void {
    if (task.type === 'chop') {
      const i = task.tree;
      this.busyTrees.delete(i);
      const s = this.treeState(i);
      if (s.gone || s.w <= 0) return;
      const gain = Math.round(YIELD.woodPerChop * (this.has('saege') ? BONUS.saegeWood : 1));
      this.state.res.wood += gain;
      s.w--;
      if (s.w <= 0) s.re = now + TIMING.regrowMs;
      this.state.stats.chop++;
      this.emit({ type: 'treeChanged', index: i });
      const t = this.world.trees[i];
      const c = tileCenter(t.x, t.z, this.size);
      const at = { x: c.x, y: 1.15, z: c.z };
      this.emit({ type: 'float', text: `+${gain} Holz`, at });
      this.gainXP(YIELD.xpChop, at, 380);
    } else {
      this.busyFields.delete(task.building);
      const b = this.getBuilding(task.building);
      if (!b) return;
      const gain = Math.round(YIELD.foodPerHarvest * (this.has('muehle') ? BONUS.muehleFood : 1));
      this.state.res.food += gain;
      b.planted = now;
      this.state.stats.harvest++;
      const at = this.labelAnchor(b);
      this.emit({ type: 'float', text: `+${gain} Nahrung`, at });
      this.gainXP(YIELD.xpHarvest, at, 380);
    }
    this.save();
  }

  /* ---------------- Bäume, Erfahrung, Aufgaben ---------------- */

  private treeState(i: number): TreeState {
    return (this.state.trees[i] ??= { w: YIELD.woodPerTree, re: 0, gone: false });
  }

  /** Ein Baumstumpf verschwindet, wenn darauf gebaut wird */
  private clearStump(x: number, z: number): void {
    const t = this.world.tiles[x]?.[z];
    if (t && t.tree >= 0 && !this.treeAlive(t.tree)) {
      this.treeState(t.tree).gone = true;
      this.emit({ type: 'treeChanged', index: t.tree });
    }
  }

  private regrow(now: number): void {
    for (const key of Object.keys(this.state.trees)) {
      const i = Number(key);
      const s = this.state.trees[i];
      if (s.gone || s.w > 0 || !s.re || now < s.re) continue;
      const t = this.world.trees[i];
      if (this.bid[t.x][t.z] || this.path[t.x][t.z]) s.gone = true;
      else {
        s.w = YIELD.woodPerTree;
        s.re = 0;
      }
      this.emit({ type: 'treeChanged', index: i });
    }
  }

  private gainXP(n: number, at?: Vec3, delay = 0): void {
    if (n <= 0) return;
    this.state.xp += n;
    if (at) this.emit({ type: 'float', text: `+${n} EP`, at, delay });
    while (this.state.level < XP_LEVELS.length && this.state.xp >= XP_LEVELS[this.state.level]) {
      this.state.level++;
      this.emit({ type: 'levelUp', level: this.state.level, unlocks: this.unlocksFor(this.state.level) });
    }
  }

  private checkQuest(): void {
    const q = this.currentQuest();
    if (!q || q.progress(this.state) < q.goal) return;
    this.state.quest++;
    this.toast(`Aufgabe erfüllt: ${q.title}${q.xp ? ` · +${q.xp} EP` : ''}`);
    this.gainXP(q.xp);
    this.save();
  }

  /* ---------------- Laden und Speichern ---------------- */

  private forFootprint(type: BuildingType, x: number, z: number, fn: (x: number, z: number) => void): void {
    const d = BUILDINGS[type];
    for (let i = 0; i < d.w; i++) for (let j = 0; j < d.h; j++) if (this.inBounds(x + i, z + j)) fn(x + i, z + j);
  }

  /** Belegung des Rasters und Bewohner aus dem Spielstand neu aufbauen */
  private rebuild(): void {
    const n = this.size;
    this.bid = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    this.path = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
    for (const [x, z] of this.state.paths) if (this.inBounds(x, z)) this.path[x][z] = true;
    for (const b of this.state.buildings) {
      this.forFootprint(b.type, b.x, b.z, (x, z) => {
        this.bid[x][z] = b.id;
      });
    }
    this.villagers.length = 0;
    this.busyTrees.clear();
    this.busyFields.clear();
    for (const b of this.state.buildings) {
      if (b.done && b.type === 'haus') for (let i = 0; i < VILLAGERS_PER_HOUSE; i++) this.spawnVillager(b, true);
    }
  }

  save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.state));
    } catch {
      // Speicher voll oder gesperrt: Das Spiel läuft trotzdem weiter
    }
  }

  private load(): GameState | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(SAVE_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
      const legacy = this.storage.getItem(LEGACY_SAVE_KEY);
      if (legacy) return fromPrototype(JSON.parse(legacy));
    } catch {
      // Beschädigter Spielstand: neues Spiel
    }
    return null;
  }
}
