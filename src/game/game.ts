/*
 * Die Spielregeln. Dieser Teil kennt keine 3D-Grafik und keine Knöpfe:
 * Er verwaltet Rohstoffe, Gebäude, Bewohner, Erfahrung und Aufgaben und
 * meldet Änderungen über Ereignisse (GameEvent). So lässt er sich testen und
 * später auch auf einem Server ausführen.
 */
import {
  BAKERY,
  BUILDINGS,
  BUILD_ORDER,
  DEMOLISH,
  EFFECTS,
  EXTRA_UNLOCKS,
  FOOD,
  IDLE,
  footprint,
  LEGACY_SAVE_KEY,
  MARKET,
  QUESTS,
  QUEST_INSERTS,
  QUEST_VERSION,
  RES_NAMES,
  SAVE_KEY,
  START_LAYOUT,
  START_RESOURCES,
  STORAGE_BASE,
  TIMING,
  XP_LEVELS,
  YIELD,
  atLevel,
  bestLevel,
  builtCount,
  limitFor,
  nextLimitLevel,
  slotsFor,
  type QuestDef,
  type UpgradeDef,
} from './config';
import { formatDuration } from './format';
import { findPath, type Cell, type PathGrid } from './pathfinding';
import type { BuildingData, BuildingType, Cost, GameEvent, GameState, ResKey, RockState, Task, TradeKey, TreeState, Vec2, Vec3, Villager } from './types';
import { footprintCenter, tileCenter, worldToTile, type World } from './world';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

export interface GameOptions {
  /** Uhr (für Tests austauschbar) */
  now?: () => number;
  /** Zufall (für Tests austauschbar) */
  random?: () => number;
  /** Speicher für den Spielstand; null = nicht speichern */
  storage?: KeyValueStore | null;
}

export type PathEdit = 'added' | 'exists' | 'blocked' | 'nowood';

/** Warum etwas gerade nicht geht: kurz für Knöpfe, lang für Hinweise */
export interface Blocker {
  short: string;
  long: string;
}

/** Abstand, in dem Bewohner vor ihrem Ziel stehen bleiben */
const WORK_STANDOFF = 0.3;
/** Höchstens so oft erscheint der Hinweis „Lager voll“ */
const FULL_TOAST_MS = 15000;

function defaultStorage(): KeyValueStore | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function emptyState(): GameState {
  return {
    v: 2,
    res: { ...START_RESOURCES },
    xp: 0,
    level: 1,
    nextId: 1,
    buildings: [],
    paths: [],
    trees: {},
    rocks: {},
    stats: { chop: 0, harvest: 0, mine: 0, path: 0, gold: 0, bread: 0, left: 0, built: {} },
    quest: 0,
    qv: QUEST_VERSION,
    surplus: {},
  };
}

/** Neues Spiel mit dem Startdorf */
export function freshState(now: number): GameState {
  const s = emptyState();
  s.paths = START_LAYOUT.paths.map(([x, z]) => [x, z]);
  for (const b of START_LAYOUT.buildings) {
    const d: BuildingData = { id: s.nextId++, type: b.type, x: b.x, z: b.z, start: now - 1e7, dur: BUILDINGS[b.type].time, done: true, level: 1, rot: 0 };
    if (b.type === 'feld') d.planted = now - TIMING.growMs + (b.ripeInSec ?? 0) * 1000;
    s.buildings.push(d);
  }
  return s;
}

/** Prüft einen geladenen Spielstand, ergänzt fehlende Felder und übernimmt ältere Versionen */
export function normalizeState(o: any): GameState | null {
  if (!o || (o.v !== 1 && o.v !== 2) || !Array.isArray(o.buildings) || !Array.isArray(o.paths)) return null;
  const base = emptyState();
  const s: GameState = {
    ...base,
    ...o,
    v: 2,
    res: { ...base.res, ...(o.res ?? {}) },
    trees: o.trees ?? {},
    rocks: o.rocks ?? {},
    surplus: { ...(o.surplus ?? {}) },
    stats: { ...base.stats, ...(o.stats ?? {}), built: { ...(o.stats?.built ?? {}) } },
    buildings: o.buildings
      .filter((b: BuildingData) => b && b.type in BUILDINGS)
      .map((b: BuildingData) => ({ ...b, level: b.level ?? 1, rot: (((b.rot ?? 0) % 4) + 4) % 4 })),
  };
  if (o.v === 1) migrateFromV1(s);
  else shiftQuests(s, o.qv ?? 1);
  s.qv = QUEST_VERSION;
  return s;
}

/**
 * Neue Aufgaben wurden in die Liste eingefügt: Die gespeicherte Nummer zeigt sonst auf die
 * falsche Aufgabe. Wer schon weiter war, überspringt die neuen; wer genau an der Stelle steht,
 * bekommt sie als Nächstes.
 */
function shiftQuests(s: GameState, from: number): void {
  for (const ins of QUEST_INSERTS) if (from < ins.version && s.quest > ins.at) s.quest += ins.count;
  s.quest = Math.min(s.quest, QUESTS.length);
}

/**
 * Version 1 hatte andere Level-Grenzen und eine kürzere Aufgabenliste.
 * Das erreichte Level bleibt; erledigte Aufgaben werden ohne Belohnung übersprungen.
 */
function migrateFromV1(s: GameState): void {
  s.xp = Math.max(s.xp, XP_LEVELS[s.level - 1] ?? 0);
  s.quest = 0;
  while (s.quest < QUESTS.length && QUESTS[s.quest].progress(s) >= QUESTS[s.quest].goal) s.quest++;
}

/** Spielstand des ersten Browser-Prototyps (Rohstoffe lagen dort direkt im Spielstand) */
function fromPrototype(o: any): GameState | null {
  if (!o || o.v !== 1) return null;
  const { wood, food, stone, gold, ...rest } = o;
  return normalizeState({ ...rest, res: { wood, food, stone, gold } });
}

export class Game {
  state: GameState;
  /** Bewohner, die Rohstoffe holen */
  readonly villagers: Villager[] = [];
  /** Baumeister: so viele, wie gleichzeitig gebaut werden darf */
  readonly builders: Villager[] = [];
  /** Bewohner, die wegen Hunger gerade zum Kartenrand gehen */
  readonly leavers: Villager[] = [];
  readonly now: () => number;
  private readonly random: () => number;
  private readonly storage: KeyValueStore | null;
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private readonly busyTrees = new Set<number>();
  private readonly busyFields = new Set<number>();
  private readonly busyRocks = new Set<number>();
  private readonly grid: PathGrid;
  private bid: number[][] = [];
  private path: boolean[][] = [];
  private villagerSeq = 1;
  private slowAcc = 0;
  private saveAcc = 0;
  private eatAcc = 0;
  private wasHungry = false;
  /** Wie lange schon niemand mehr etwas zu essen hat (nur während das Spiel offen ist) */
  private hungerMs = 0;
  /** Wie lange schon wieder genug Nahrung da ist, damit Fortgezogene zurückkehren */
  private returnMs = 0;
  private lastFullToast = -Infinity;

  constructor(
    readonly world: World,
    opts: GameOptions = {},
  ) {
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.grid = {
      size: world.size,
      minCost: 1 / TIMING.pathBonus,
      walkable: (x, z) => this.walkable(x, z),
      cost: (x, z) => (this.path[x][z] ? 1 / TIMING.pathBonus : 1),
    };
    const loaded = this.load();
    this.state = loaded ?? freshState(this.now());
    this.rebuild();
    // Alte Spielstände (vor Version 0.2) hatten kein Lager: eines schenken
    if (loaded && !this.countOf('lager')) this.giftStorage();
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

  /* ---------------- Abfragen: Karte ---------------- */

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
  /** Felsen steht noch (nicht ganz abgebaut) */
  rockAlive(i: number): boolean {
    const s = this.state.rocks[i];
    return !s || (!s.gone && s.s > 0);
  }
  /** Nur noch Geröll: abgebaut, aber weder überbaut noch nachgewachsen */
  isRubble(i: number): boolean {
    const s = this.state.rocks[i];
    return !!s && !s.gone && s.s <= 0;
  }
  /** Wie oft man an einem Felsen noch Stein abbauen kann */
  rockTrips(i: number): number {
    return this.state.rocks[i]?.s ?? YIELD.tripsPerRock;
  }
  isTreeBusy(i: number): boolean {
    return this.busyTrees.has(i);
  }
  isFieldBusy(id: number): boolean {
    return this.busyFields.has(id);
  }
  isRockBusy(i: number): boolean {
    return this.busyRocks.has(i);
  }
  /** Frei zum Bauen: kein Wasser, Fels, Gebäude, Weg oder lebender Baum */
  tileFree(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const t = this.world.tiles[x][z];
    return !t.water && !(t.rock >= 0 && this.rockAlive(t.rock)) && !this.bid[x][z] && !this.path[x][z] && !(t.tree >= 0 && this.treeAlive(t.tree));
  }
  /** Begehbar für Bewohner: wie frei, aber Wege sind erlaubt */
  walkable(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const t = this.world.tiles[x][z];
    return !t.water && !(t.rock >= 0 && this.rockAlive(t.rock)) && !this.bid[x][z] && !(t.tree >= 0 && this.treeAlive(t.tree));
  }
  canPlace(type: BuildingType, x: number, z: number, rot = 0): boolean {
    const d = footprint(type, rot);
    for (let i = 0; i < d.w; i++) for (let j = 0; j < d.h; j++) if (!this.tileFree(x + i, z + j)) return false;
    return true;
  }
  /** Kann ein Gebäude hierhin verschoben (und gedreht) werden? Seine eigenen Felder zählen als frei. */
  canMove(id: number, x: number, z: number, rot?: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const d = footprint(b.type, rot ?? b.rot);
    for (let i = 0; i < d.w; i++) {
      for (let j = 0; j < d.h; j++) {
        const tx = x + i;
        const tz = z + j;
        if (!(this.inBounds(tx, tz) && this.bid[tx][tz] === id) && !this.tileFree(tx, tz)) return false;
      }
    }
    return true;
  }

  /* ---------------- Abfragen: Rohstoffe und Lager ---------------- */

  /** Wie viel von einem Rohstoff ins Lager passt */
  capacity(k: ResKey): number {
    if (k === 'gold') return Infinity;
    const lager = bestLevel(this.state, 'lager');
    return lager ? atLevel(EFFECTS.storage, lager) : STORAGE_BASE;
  }
  isFull(k: ResKey): boolean {
    return this.state.res[k] >= this.capacity(k);
  }
  canAfford(cost: Cost): boolean {
    return (Object.keys(cost) as ResKey[]).every((k) => this.state.res[k] >= (cost[k] ?? 0));
  }
  /** Passen die Kosten überhaupt ins Lager? */
  fitsStorage(cost: Cost): boolean {
    return (Object.keys(cost) as ResKey[]).every((k) => (cost[k] ?? 0) <= this.capacity(k));
  }
  missing(cost: Cost): string {
    return (Object.keys(cost) as ResKey[])
      .filter((k) => this.state.res[k] < (cost[k] ?? 0))
      .map((k) => `${(cost[k] ?? 0) - this.state.res[k]} ${RES_NAMES[k]}`)
      .join(', ');
  }
  /* ---------------- Abfragen: Markt ---------------- */

  /** Stufe des fertigen Marktes, 0 ohne Markt */
  marketLevel(): number {
    return bestLevel(this.state, 'markt');
  }
  /** Wie viel einer Ware man für 1 Gold hergibt (sell) oder bekommt (buy) */
  rate(k: TradeKey, side: 'sell' | 'buy'): number {
    return atLevel(MARKET[side][k], Math.max(1, this.marketLevel()));
  }
  /** Lässt sich so oft (je 1 Gold) verkaufen? */
  canSell(k: TradeKey, lots = 1): boolean {
    return this.marketLevel() > 0 && lots > 0 && this.state.res[k] >= lots * this.rate(k, 'sell');
  }
  /** Lässt sich so oft (je 1 Gold) kaufen, und passt die Ware ins Lager? */
  canBuy(k: TradeKey, lots = 1): boolean {
    return this.marketLevel() > 0 && lots > 0 && this.state.res.gold >= lots && this.state.res[k] + lots * this.rate(k, 'buy') <= this.capacity(k);
  }

  /** Nahrungsverbrauch aller Bewohner pro Minute */
  foodPerMinute(): number {
    return this.villagers.length * FOOD.perVillagerPerMin;
  }
  /** Ohne Nahrung arbeiten und laufen die Bewohner langsamer */
  isHungry(): boolean {
    return this.villagers.length > 0 && this.state.res.food <= 0;
  }

  /* ---------------- Abfragen: Gebäude ---------------- */

  slots(): number {
    return slotsFor(this.state.level);
  }
  /** Laufende Bauten und Aufwertungen */
  activeBuilds(): number {
    return this.state.buildings.filter((b) => !b.done || b.up).length;
  }
  /** Wird an diesem Gebäude gerade gebaut oder ausgebaut? */
  isConstructing(id: number): boolean {
    const b = this.getBuilding(id);
    return !!b && (!b.done || !!b.up);
  }
  countOf(type: BuildingType): number {
    return this.state.buildings.filter((b) => b.type === type).length;
  }
  /** Wie viele Bewohner gerade drinnen in diesem Haus sind */
  insideCount(id: number): number {
    return this.villagers.filter((v) => v.house === id && v.inside).length;
  }
  /** Was man beim Abreißen zurückbekommt: von einer Baustelle alles, sonst die Hälfte */
  refundOf(b: BuildingData): Cost {
    const d = BUILDINGS[b.type];
    const sum: Cost = {};
    const add = (c: Cost, share: number) => {
      for (const k of Object.keys(c) as ResKey[]) sum[k] = (sum[k] ?? 0) + (c[k] ?? 0) * share;
    };
    if (!b.done) add(d.cost, 1);
    else {
      add(d.cost, DEMOLISH.refund);
      for (const u of d.upgrades.slice(0, b.level - 1)) add(u.cost, DEMOLISH.refund);
      // Eine laufende Aufwertung wird abgebrochen: Ihre Kosten gibt es ganz zurück
      if (b.up && d.upgrades[b.level - 1]) add(d.upgrades[b.level - 1].cost, 1);
    }
    const out: Cost = {};
    for (const k of Object.keys(sum) as ResKey[]) {
      const n = Math.floor(sum[k] ?? 0);
      if (n > 0) out[k] = n;
    }
    return out;
  }
  /** Warum ein Gebäude nicht abgerissen werden kann, oder null */
  demolishBlocker(b: BuildingData): Blocker | null {
    if (b.type === 'lager') {
      return { short: 'Lager kann nicht abgerissen werden', long: 'Das Lager kann man nicht abreißen: Dort liegen deine Vorräte, und die Baumeister wohnen dort.' };
    }
    if (b.done && (b.type === 'haus' || b.type === 'feld') && !this.state.buildings.some((o) => o !== b && o.type === b.type && o.done)) {
      const what = b.type === 'haus' ? 'Wohnhaus' : 'Feld';
      return { short: `Letztes ${what}`, long: `Das ist dein letztes ${what}. Dein Dorf braucht mindestens eins.` };
    }
    return null;
  }
  buildProgress(b: BuildingData, now = this.now()): number {
    return Math.max(0, Math.min(1, (now - b.start) / (b.dur * 1000)));
  }
  buildRemainingMs(b: BuildingData, now = this.now()): number {
    return Math.max(0, b.start + b.dur * 1000 - now);
  }
  upgradeProgress(b: BuildingData, now = this.now()): number {
    return b.up ? Math.max(0, Math.min(1, (now - b.up.start) / (b.up.dur * 1000))) : 0;
  }
  upgradeRemainingMs(b: BuildingData, now = this.now()): number {
    return b.up ? Math.max(0, b.up.start + b.up.dur * 1000 - now) : 0;
  }
  /** Nächste Aufwertung oder null auf der höchsten Stufe */
  nextUpgrade(b: BuildingData): UpgradeDef | null {
    return BUILDINGS[b.type].upgrades[b.level - 1] ?? null;
  }
  fieldGrowMs(b: BuildingData): number {
    return TIMING.growMs * atLevel(EFFECTS.fieldGrow, b.level);
  }
  fieldProgress(b: BuildingData, now = this.now()): number {
    if (b.planted === undefined) return 0;
    return Math.max(0, Math.min(1, (now - b.planted) / this.fieldGrowMs(b)));
  }
  fieldRemainingMs(b: BuildingData, now = this.now()): number {
    return b.planted === undefined ? 0 : Math.max(0, b.planted + this.fieldGrowMs(b) - now);
  }
  /** Faktor eines Bonus-Gebäudes; 1, wenn es keins gibt */
  private bonus(type: BuildingType, values: number[]): number {
    const lvl = bestLevel(this.state, type);
    return lvl ? atLevel(values, lvl) : 1;
  }
  /** Schmiede: Faktor auf Arbeits- und Bauzeiten, 1 ohne Schmiede */
  toolFactor(): number {
    return this.bonus('schmiede', EFFECTS.smithTools);
  }
  /** Bauzeit in Sekunden, mit Werkzeugen aus der Schmiede kürzer */
  buildSeconds(sec: number): number {
    return Math.max(1, Math.round(sec * this.toolFactor()));
  }
  bakeMs(b: BuildingData): number {
    return atLevel(BAKERY.bakeMs, b.level);
  }
  bakeProgress(b: BuildingData, now = this.now()): number {
    if (b.baking === undefined) return 0;
    return Math.max(0, Math.min(1, (now - b.baking) / this.bakeMs(b)));
  }
  bakeRemainingMs(b: BuildingData, now = this.now()): number {
    return b.baking === undefined ? 0 : Math.max(0, b.baking + this.bakeMs(b) - now);
  }
  /** Fertiges Brot in der Bäckerei, das abgeholt werden kann */
  breadReady(b: BuildingData, now = this.now()): boolean {
    return b.type === 'baeckerei' && b.done && b.baking !== undefined && this.bakeProgress(b, now) >= 1;
  }
  /** Bewohner, die in einem Wohnhaus leben (ohne die Fortgezogenen) */
  residentsOf(b: BuildingData): number {
    return b.type === 'haus' && b.done ? Math.max(0, atLevel(EFFECTS.houseVillagers, b.level) - (b.away ?? 0)) : 0;
  }
  stonePerTrip(): number {
    const lvl = bestLevel(this.state, 'steinbruch');
    return lvl ? atLevel(EFFECTS.quarryStone, lvl) : 0;
  }
  /** Grundfläche eines gebauten Gebäudes, mit Drehung */
  dims(b: BuildingData): { w: number; h: number } {
    return footprint(b.type, b.rot);
  }
  /** Mitte eines Gebäudes in Welt-Koordinaten */
  centerOf(b: BuildingData): Vec2 {
    const { w, h } = this.dims(b);
    return footprintCenter(b.x, b.z, w, h, this.size);
  }
  /** Punkt über einem Gebäude für Beschriftungen */
  labelAnchor(b: BuildingData): Vec3 {
    const d = BUILDINGS[b.type];
    const c = this.centerOf(b);
    return { x: c.x, y: d.labelHeight + (d.labelRise ?? 0) * (b.level - 1), z: c.z };
  }
  /** Warum ein Gebäude gerade nicht gebaut werden kann, oder null */
  buildBlocker(type: BuildingType): Blocker | null {
    const d = BUILDINGS[type];
    if (d.comingSoon) return { short: 'Kommt bald', long: `${d.name} kommt in einer späteren Version.` };
    if (this.state.level < d.level) return { short: `ab Level ${d.level}`, long: `${d.name} gibt es ab Level ${d.level}.` };
    if (d.requires && !builtCount(this.state, d.requires)) {
      const req = BUILDINGS[d.requires].name;
      return { short: `Braucht ${req}`, long: `${d.name}: Baue zuerst das Gebäude „${req}“.` };
    }
    if (d.maxCount !== undefined && this.countOf(type) >= d.maxCount) {
      return { short: 'Schon vorhanden', long: `${d.name}: Davon kannst du nur ${d.maxCount === 1 ? 'eins' : d.maxCount} bauen. Werte es stattdessen auf.` };
    }
    const limit = limitFor(type, this.state.level);
    if (limit !== undefined && this.countOf(type) >= limit) {
      const more = nextLimitLevel(type, this.state.level);
      return {
        short: more ? `Mehr ab Level ${more}` : 'Höchstzahl erreicht',
        long: `Auf Level ${this.state.level} kannst du höchstens ${limit} ${d.plural ?? d.name} haben.${more ? ` Ab Level ${more} darfst du mehr bauen.` : ''} ${d.limitTip ?? ''}`.trim(),
      };
    }
    return this.costBlocker(d.cost);
  }
  /** Warum ein Gebäude gerade nicht aufgewertet werden kann, oder null */
  upgradeBlocker(b: BuildingData): Blocker | null {
    const d = BUILDINGS[b.type];
    if (!b.done) return { short: 'Wird gebaut', long: `${d.name} wird noch gebaut.` };
    if (b.up) return { short: 'Wird ausgebaut', long: `${d.name} wird gerade ausgebaut.` };
    const next = this.nextUpgrade(b);
    if (!next) return { short: 'Höchste Stufe', long: `${d.name} hat schon die höchste Stufe.` };
    if (this.state.level < next.level) return { short: `ab Level ${next.level}`, long: `Stufe ${b.level + 1} gibt es ab Level ${next.level}.` };
    return this.costBlocker(next.cost);
  }
  private costBlocker(cost: Cost): Blocker | null {
    if (this.activeBuilds() >= this.slots()) {
      return this.slots() > 1
        ? { short: 'Alle Baumeister beschäftigt', long: 'Alle Baumeister sind beschäftigt.' }
        : { short: 'Baumeister beschäftigt', long: 'Dein Baumeister ist noch beschäftigt.' };
    }
    if (!this.fitsStorage(cost)) return { short: 'Lager zu klein', long: 'Dein Lager ist zu klein dafür. Baue es zuerst aus.' };
    if (!this.canAfford(cost)) {
      const m = this.missing(cost);
      const goldTip = this.state.res.gold < (cost.gold ?? 0) ? '. Gold bekommst du am Markt.' : '';
      return { short: `Fehlt: ${m}`, long: `Dir fehlt: ${m}${goldTip}` };
    }
    return null;
  }

  /* ---------------- Abfragen: Bewohner, Erfahrung ---------------- */

  workDurationMs(task: Task): number {
    const base = task.type === 'chop' ? TIMING.chopMs : task.type === 'mine' ? TIMING.mineMs : TIMING.harvestMs;
    return base * this.bonus('brunnen', EFFECTS.wellWork) * this.toolFactor() * (this.isHungry() ? FOOD.hungerWork : 1);
  }
  /** Steht der Bewohner an seinem Ziel und arbeitet? */
  isWorking(v: Villager): boolean {
    return !!v.task && v.route.length === 0;
  }
  /** 0…1, solange ein Bewohner an seinem Ziel arbeitet */
  workProgress(v: Villager, now = this.now()): number {
    if (!v.task || v.route.length) return 0;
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
  unlocksFor(level: number): string[] {
    const list: string[] = [];
    for (const type of BUILD_ORDER) {
      const d = BUILDINGS[type];
      if (d.level === level) list.push(d.comingSoon ? `${d.name} (kommt in einer späteren Version)` : `Neues Gebäude: ${d.name}`);
      d.upgrades.forEach((u, i) => {
        if (u.level === level) list.push(`Aufwertung: ${d.name} Stufe ${i + 2}`);
      });
    }
    for (const type of BUILD_ORDER) {
      const now = limitFor(type, level);
      const before = limitFor(type, level - 1);
      if (now !== undefined && before !== undefined && now > before) list.push(`Jetzt bis zu ${now} ${BUILDINGS[type].plural ?? BUILDINGS[type].name}`);
    }
    list.push(...(EXTRA_UNLOCKS[level] ?? []));
    if (!list.length) list.push('Dein Dorf wird bekannter. Bau weiter!');
    return list;
  }

  /* ---------------- Aktionen des Spielers ---------------- */

  tapTree(i: number): boolean {
    if (!this.treeAlive(i)) return this.toast('Hier wächst bald ein neuer Baum.');
    if (this.busyTrees.has(i)) return this.toast('Hier hackt schon jemand Holz.');
    if (this.isFull('wood') && !this.marketLevel()) return this.fullHint('wood');
    if (!this.assign({ type: 'chop', tree: i })) return false;
    this.busyTrees.add(i);
    return true;
  }

  tapRock(i: number): boolean {
    if (!this.rockAlive(i)) {
      return this.toast('Hier liegt nur noch Geröll. Baue etwas darauf oder lege einen Weg, dann bleibt der Platz frei. Sonst wird daraus mit der Zeit ein neuer Felsen.');
    }
    if (!this.stonePerTrip()) {
      return this.toast(`Felsen: Baue zuerst einen Steinbruch (ab Level ${BUILDINGS.steinbruch.level}), dann bauen deine Bewohner hier Stein ab.`);
    }
    if (this.busyRocks.has(i)) return this.toast('Hier arbeitet schon jemand.');
    if (this.isFull('stone') && !this.marketLevel()) return this.fullHint('stone');
    if (!this.assign({ type: 'mine', rock: i })) return false;
    this.busyRocks.add(i);
    return true;
  }

  /** Reifes Feld: ernten. Sonst: Gebäude genauer ansehen (Ereignis „inspect“). */
  tapBuilding(id: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    if (b.type === 'feld' && b.done && this.fieldProgress(b) >= 1) {
      if (this.busyFields.has(id)) return this.toast('Hier wird schon geerntet.');
      if (this.isFull('food') && !this.marketLevel()) return this.fullHint('food');
      if (!this.assign({ type: 'harvest', building: id })) return false;
      this.busyFields.add(id);
      return true;
    }
    if (this.breadReady(b)) {
      if (this.busyFields.has(id)) return this.toast('Das Brot wird schon abgeholt.');
      if (this.isFull('food') && !this.marketLevel()) return this.fullHint('food');
      if (!this.assign({ type: 'harvest', building: id })) return false;
      this.busyFields.add(id);
      return true;
    }
    this.emit({ type: 'inspect', building: b });
    return false;
  }

  placeBuilding(type: BuildingType, x: number, z: number, rot = 0): boolean {
    const def = BUILDINGS[type];
    const blocker = this.buildBlocker(type);
    if (blocker) return this.toast(blocker.long);
    rot = ((rot % 4) + 4) % 4;
    if (!this.canPlace(type, x, z, rot)) return this.toast('Hier ist kein Platz.');
    this.pay(def.cost);
    const b: BuildingData = { id: this.state.nextId++, type, x, z, start: this.now(), dur: this.buildSeconds(def.time), done: false, level: 1, rot };
    this.forFootprint(b, (tx, tz) => this.clearRemains(tx, tz));
    this.state.buildings.push(b);
    this.forFootprint(b, (tx, tz) => {
      this.bid[tx][tz] = b.id;
    });
    this.emit({ type: 'buildingAdded', building: b });
    this.toast(`${def.name} wird gebaut · ${formatDuration(b.dur)}`);
    this.dispatchBuilders();
    this.save();
    return true;
  }

  upgradeBuilding(id: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const blocker = this.upgradeBlocker(b);
    if (blocker) return this.toast(blocker.long);
    const next = this.nextUpgrade(b);
    if (!next) return false;
    this.pay(next.cost);
    b.up = { start: this.now(), dur: this.buildSeconds(next.time) };
    this.emit({ type: 'upgradeStarted', building: b });
    this.toast(`${BUILDINGS[b.type].name} wird auf Stufe ${b.level + 1} ausgebaut · ${formatDuration(b.up.dur)}`);
    this.dispatchBuilders();
    this.save();
    return true;
  }

  /** Am Markt verkaufen: Jedes Mal gibt es 1 Gold */
  sell(k: TradeKey, lots = 1): boolean {
    if (!this.marketLevel()) return this.toast('Baue zuerst einen Markt.');
    if (!this.canSell(k, lots)) return this.toast(`Dafür hast du nicht genug ${RES_NAMES[k]}.`);
    this.state.res[k] -= lots * this.rate(k, 'sell');
    this.earnGold(lots);
    this.save();
    return true;
  }

  /** Am Markt kaufen: Jedes Mal kostet es 1 Gold */
  buy(k: TradeKey, lots = 1): boolean {
    if (!this.marketLevel()) return this.toast('Baue zuerst einen Markt.');
    if (lots <= 0 || this.state.res.gold < lots) return this.toast('Dafür hast du nicht genug Gold.');
    if (!this.canBuy(k, lots)) return this.toast(`Dafür ist im Lager kein Platz mehr (${RES_NAMES[k]}).`);
    this.state.res.gold -= lots;
    this.state.res[k] += lots * this.rate(k, 'buy');
    this.save();
    return true;
  }

  /** Gebäude an eine neue Stelle setzen und/oder drehen; kostet nichts, Bauzeit und Felder laufen weiter */
  moveBuilding(id: number, x: number, z: number, rot?: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const r = (((rot ?? b.rot) % 4) + 4) % 4;
    if (b.x === x && b.z === z && b.rot === r) return true;
    if (!this.canMove(id, x, z, r)) return this.toast('Hier ist kein Platz.');
    this.forFootprint(b, (tx, tz) => {
      this.bid[tx][tz] = 0;
    });
    b.x = x;
    b.z = z;
    b.rot = r;
    this.forFootprint(b, (tx, tz) => {
      this.clearRemains(tx, tz);
      this.bid[tx][tz] = id;
    });
    this.emit({ type: 'buildingMoved', building: b });
    const now = this.now();
    const builderBase = this.builderBase();
    for (const v of this.walkers()) {
      if (v.task && 'building' in v.task && v.task.building === id) {
        // Wer dort arbeitet, geht zum neuen Platz
        this.reroute(v, now);
      } else if (v.inside && v.house === id) {
        // Wer drinnen ist, zieht mit dem Haus um
        const home = this.homeCell(v);
        if (home) v.pos = this.homeSpot(v, home);
      } else if (!v.task && (v.house === id || (v.role === 'builder' && builderBase === b))) {
        // Das Zuhause ist umgezogen
        v.entering = false;
        this.goHome(v, now);
      } else if (this.blockedOnRoute(v) || !this.walkableAt(v.pos)) {
        // Weg verbaut oder steht jetzt mitten im Gebäude: neu losgehen
        this.reroute(v, now);
      }
    }
    this.dispatchBuilders();
    this.save();
    return true;
  }

  /**
   * Gebäude abreißen. Eine Baustelle gibt alle Kosten zurück, ein fertiges Gebäude die Hälfte.
   * Wer dort arbeitet, hört auf; die Bewohner eines Wohnhauses ziehen fort.
   */
  demolish(id: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const blocker = this.demolishBlocker(b);
    if (blocker) return this.toast(blocker.long);
    const d = BUILDINGS[b.type];
    const refund = this.refundOf(b);
    const at = this.labelAnchor(b);
    const now = this.now();
    this.forFootprint(b, (tx, tz) => {
      this.bid[tx][tz] = 0;
    });
    this.state.buildings.splice(this.state.buildings.indexOf(b), 1);
    this.busyFields.delete(id);
    this.emit({ type: 'buildingRemoved', building: b });
    for (const v of this.walkers()) {
      if (v.task && 'building' in v.task && v.task.building === id) {
        this.release(v.task);
        v.task = null;
        v.face = null;
        this.goHome(v, now);
      }
    }
    const residents = this.villagers.filter((v) => v.house === id);
    for (const v of residents) this.sendAway(v);
    if (residents.length) this.emit({ type: 'float', text: `−${residents.length} Bewohner`, at });
    // Kosten zurück ins Lager; was nicht hineinpasst, verkauft ein Markt
    let delay = residents.length ? 250 : 0;
    for (const k of Object.keys(refund) as ResKey[]) {
      const n = refund[k] ?? 0;
      const got = k === 'gold' ? ((this.state.res.gold += n), n) : this.store(k, n).stored;
      if (got) this.emit({ type: 'float', text: `+${got} ${RES_NAMES[k]}`, at, delay });
      delay += 200;
    }
    const back = Object.keys(refund).length ? ` Zurück: ${costText(refund)}.` : '';
    this.toast(b.done ? `${d.name} abgerissen.${back}${residents.length ? ' Die Bewohner sind fortgezogen.' : ''}` : `Bau abgebrochen: ${d.name}.${back}`);
    this.dispatchBuilders();
    this.save();
    return true;
  }

  /**
   * Eine Vierteldrehung im Uhrzeigersinn (von oben gesehen). Ist ein längliches Gebäude gedreht
   * zu breit für seinen Platz, rückt es ein Feld zur Seite, wenn dort Platz ist.
   */
  rotateBuilding(id: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const rot = (b.rot + 1) % 4;
    const tries: [number, number][] = [[0, 0], [0, -1], [-1, 0], [1, -1], [-1, 1], [0, 1], [1, 0], [-1, -1], [1, 1]];
    for (const [dx, dz] of tries) {
      if (this.canMove(id, b.x + dx, b.z + dz, rot)) return this.moveBuilding(id, b.x + dx, b.z + dz, rot);
    }
    return this.toast('Zum Drehen ist hier zu wenig Platz.');
  }

  /** Ein Wegfeld auf ein freies Feld verlegen; kostet nichts */
  movePath(fx: number, fz: number, tx: number, tz: number): boolean {
    if (!this.hasPath(fx, fz)) return false;
    if (fx === tx && fz === tz) return true;
    if (!this.tileFree(tx, tz)) return false;
    const p = this.state.paths.find(([a, b]) => a === fx && b === fz);
    if (!p) return false;
    p[0] = tx;
    p[1] = tz;
    this.path[fx][fz] = false;
    this.path[tx][tz] = true;
    this.clearRemains(tx, tz);
    this.emit({ type: 'pathRemoved', x: fx, z: fz });
    this.emit({ type: 'pathAdded', x: tx, z: tz });
    return true;
  }

  addPath(x: number, z: number): PathEdit {
    if (this.hasPath(x, z)) return 'exists';
    if (!this.tileFree(x, z)) return 'blocked';
    if (this.state.res.wood < YIELD.pathCost) return 'nowood';
    this.state.res.wood -= YIELD.pathCost;
    this.clearRemains(x, z);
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
    for (const b of this.state.buildings) {
      if (!b.done && now >= b.start + b.dur * 1000) this.finish(b, now);
      else if (b.up && now >= b.up.start + b.up.dur * 1000) this.finishUpgrade(b);
    }
    this.eat(dt);
    this.migrate(dt);
    this.updateVillagers(dt, now);
    this.slowAcc += dt;
    if (this.slowAcc >= 0.5) {
      this.slowAcc = 0;
      this.regrow(now);
      for (const b of this.state.buildings) this.startBaking(b, now);
      this.checkQuest();
      this.dispatchBuilders();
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
    this.startBaking(b, now);
    this.emit({ type: 'buildingDone', building: b });
    this.toast(`${def.name} ist fertig!`);
    const at = this.labelAnchor(b);
    this.gainXP(def.xp, at);
    if (b.type === 'haus') this.addVillagers(b, atLevel(EFFECTS.houseVillagers, b.level), at);
    this.save();
  }

  private finishUpgrade(b: BuildingData): void {
    const def = BUILDINGS[b.type];
    const up = def.upgrades[b.level - 1];
    const before = atLevel(EFFECTS.houseVillagers, b.level);
    b.level++;
    delete b.up;
    this.emit({ type: 'buildingUpgraded', building: b });
    this.toast(`${def.name} ist jetzt Stufe ${b.level}!`);
    const at = this.labelAnchor(b);
    this.gainXP(up?.xp ?? 0, at);
    if (b.type === 'haus') this.addVillagers(b, atLevel(EFFECTS.houseVillagers, b.level) - before, at);
    this.save();
  }

  /** Nahrung wird laufend gegessen; ohne Nahrung hungern die Bewohner */
  private eat(dt: number): void {
    if (!this.villagers.length) return;
    this.eatAcc += (dt * this.foodPerMinute()) / 60;
    while (this.eatAcc >= 1 && this.state.res.food > 0) {
      this.state.res.food--;
      this.eatAcc--;
    }
    this.eatAcc = Math.min(this.eatAcc, 1);
    const hungry = this.isHungry();
    if (hungry && !this.wasHungry) this.toast('Deine Bewohner hungern und arbeiten langsamer. Ernte deine Felder, sonst verlassen sie das Dorf!');
    else if (!hungry && this.wasHungry) this.toast('Deine Bewohner sind wieder satt.');
    this.wasHungry = hungry;
  }

  /** Die Bäckerei nimmt sich Getreide für das nächste Blech, wenn genug für die Bewohner bleibt */
  private startBaking(b: BuildingData, now: number): void {
    if (b.type !== 'baeckerei' || !b.done || b.baking !== undefined) return;
    if (this.state.res.food < BAKERY.grain + BAKERY.reserve) return;
    this.state.res.food -= BAKERY.grain;
    b.baking = now;
    this.emit({ type: 'float', text: `−${BAKERY.grain} Nahrung`, at: this.labelAnchor(b) });
  }

  /**
   * Ohne Nahrung ziehen Bewohner nach und nach fort (ein paar bleiben immer).
   * Ist wieder genug Nahrung da, kehren sie einer nach dem anderen zurück.
   */
  private migrate(dt: number): void {
    if (this.isHungry()) {
      this.returnMs = 0;
      this.hungerMs += dt * 1000;
      if (this.hungerMs >= FOOD.leaveAfterMs && this.villagers.length > FOOD.minVillagers) {
        this.leaveVillage();
        // Der Nächste geht erst nach einer weiteren Weile
        this.hungerMs = FOOD.leaveAfterMs - FOOD.leaveEveryMs;
      }
      return;
    }
    this.hungerMs = 0;
    const house = this.state.buildings.find((b) => b.type === 'haus' && b.done && (b.away ?? 0) > 0);
    if (!house || this.state.res.food < FOOD.returnFood) {
      this.returnMs = 0;
      return;
    }
    this.returnMs += dt * 1000;
    if (this.returnMs >= FOOD.returnEveryMs) {
      this.returnMs = 0;
      this.returnHome(house);
    }
  }

  /** Ein Bewohner verlässt das Dorf: Wer nichts zu tun hat, geht zuerst */
  private leaveVillage(): void {
    const v = this.villagers.find((w) => !w.task) ?? this.villagers[this.villagers.length - 1];
    if (!v) return;
    const house = this.getBuilding(v.house);
    if (house) {
      house.away = (house.away ?? 0) + 1;
      this.emit({ type: 'float', text: '−1 Bewohner', at: this.labelAnchor(house) });
    }
    this.state.stats.left++;
    this.sendAway(v);
    this.toast('Ein Bewohner hat das Dorf verlassen, weil es nichts zu essen gab.');
    this.save();
  }

  /** Bewohner verlässt das Dorf und läuft zum Kartenrand */
  private sendAway(v: Villager): void {
    if (v.task) this.release(v.task);
    v.task = null;
    v.face = null;
    v.inside = false;
    v.entering = false;
    const i = this.villagers.indexOf(v);
    if (i >= 0) this.villagers.splice(i, 1);
    v.leaving = true;
    if (this.exitRoute(v)) this.leavers.push(v);
    else this.emit({ type: 'villagerRemoved', id: v.id });
  }

  /** Ein Fortgezogener kommt vom Kartenrand zurück nach Hause */
  private returnHome(b: BuildingData): void {
    b.away = Math.max(0, (b.away ?? 0) - 1);
    if (!b.away) delete b.away;
    const v = this.newWalker('worker', b.id);
    const home = this.homeCell(v);
    const r = home ? findPath(this.grid, home, this.edgeCells()) : null;
    if (home && r) {
      v.pos = this.beyondEdge(r.cells[r.cells.length - 1]);
      this.villagers.push(v);
      this.goHome(v, this.now());
    } else {
      v.pos = home ? this.homeSpot(v, home) : this.centerOf(b);
      this.villagers.push(v);
    }
    this.emit({ type: 'villagerAdded', villager: v });
    this.emit({ type: 'float', text: '+1 Bewohner', at: this.labelAnchor(b) });
    this.toast('Ein Bewohner ist ins Dorf zurückgekehrt.');
    this.save();
  }

  /** Begehbare Felder am Kartenrand */
  private edgeCells(): Cell[] {
    const n = this.size;
    const cells: Cell[] = [];
    for (let i = 0; i < n; i++) {
      for (const [x, z] of [[i, 0], [i, n - 1], [0, i], [n - 1, i]]) if (this.walkable(x, z)) cells.push({ x, z });
    }
    return cells;
  }

  /** Punkt knapp außerhalb der Karte, vor einem Randfeld */
  private beyondEdge(c: Cell): Vec2 {
    const p = tileCenter(c.x, c.z, this.size);
    const out = 1.2;
    if (c.x === 0) p.x -= out;
    else if (c.x === this.size - 1) p.x += out;
    else if (c.z === 0) p.z -= out;
    else p.z += out;
    return p;
  }

  /** Weg zum nächsten Kartenrand für einen Fortziehenden */
  private exitRoute(v: Villager): boolean {
    const r = findPath(this.grid, this.cellOf(v.pos), this.edgeCells());
    if (!r) return false;
    const exit = this.beyondEdge(r.cells[r.cells.length - 1]);
    v.route = r.cells.length > 1 ? [...this.routeFrom(r.cells, tileCenter(r.cells[r.cells.length - 1].x, r.cells[r.cells.length - 1].z, this.size)), exit] : [exit];
    v.idleUntil = Infinity;
    return true;
  }

  /* ---------------- Bewohner ---------------- */

  private addVillagers(b: BuildingData, n: number, at: Vec3): void {
    if (n <= 0) return;
    for (let i = 0; i < n; i++) this.spawnVillager(b, false);
    this.emit({ type: 'float', text: n === 1 ? '+1 Bewohner' : `+${n} Bewohner`, at, delay: 450 });
  }

  private spawnVillager(b: BuildingData, silent: boolean): void {
    const v = this.newWalker('worker', b.id);
    const home = this.homeCell(v);
    v.pos = home ? this.homeSpot(v, home) : this.centerOf(b);
    this.villagers.push(v);
    if (!silent) this.emit({ type: 'villagerAdded', villager: v });
  }

  private newWalker(role: Villager['role'], house: number): Villager {
    return {
      id: this.villagerSeq++,
      role,
      house,
      jitter: { x: (this.random() - 0.5) * 0.5, z: (this.random() - 0.5) * 0.3 },
      pos: { x: 0, z: 0 },
      route: [],
      task: null,
      workStart: 0,
      idleUntil: this.now() + this.random() * 3000,
      face: null,
      heading: 0,
      walking: false,
    };
  }

  /** Alle Figuren, die herumlaufen */
  private walkers(): Villager[] {
    return [...this.villagers, ...this.builders];
  }

  /* ---------------- Baumeister ---------------- */

  /** Wo die Baumeister wohnen: am Lager, sonst am ersten Wohnhaus */
  private builderBase(): BuildingData | undefined {
    const list = this.state.buildings;
    return list.find((b) => b.type === 'lager' && b.done) ?? list.find((b) => b.type === 'haus' && b.done) ?? list[0];
  }

  /** So viele Baumeister, wie gleichzeitig gebaut werden darf */
  private syncBuilders(silent: boolean): void {
    while (this.builders.length < this.slots()) {
      const v = this.newWalker('builder', 0);
      this.builders.push(v);
      const home = this.homeCell(v);
      const base = this.builderBase();
      if (home) v.pos = this.homeSpot(v, home);
      else if (base) v.pos = this.centerOf(base);
      if (!silent) this.emit({ type: 'villagerAdded', villager: v });
    }
  }

  /** Freie Baumeister zu Baustellen ohne Baumeister schicken; instant = gleich dort hinstellen (beim Laden) */
  private dispatchBuilders(instant = false): void {
    const now = this.now();
    for (const b of this.state.buildings) {
      if (b.done && !b.up) continue;
      if (this.builders.some((v) => v.task?.type === 'build' && v.task.building === b.id)) continue;
      const free = this.builders.filter((v) => !v.task);
      if (!free.length) return;
      const task: Task = { type: 'build', building: b.id };
      const target = this.taskTarget(task);
      if (!target || !target.goals.length) continue;
      let best: { v: Villager; cells: Cell[]; cost: number } | null = null;
      for (const v of free) {
        const r = findPath(this.grid, this.cellOf(v.pos), target.goals);
        if (r && (!best || r.cost < best.cost)) best = { v, cells: r.cells, cost: r.cost };
      }
      if (!best && instant) best = { v: free[0], cells: [target.goals[0]], cost: 0 };
      if (!best) continue;
      const { v, cells } = best;
      v.task = task;
      v.face = target.face;
      const spot = this.workSpot(cells[cells.length - 1], target.face);
      if (instant) {
        v.pos = spot;
        v.route = [];
        v.workStart = now;
        v.heading = Math.atan2(target.face.x - spot.x, target.face.z - spot.z);
      } else {
        v.route = this.routeFrom(cells, spot);
      }
    }
  }

  private cellOf(p: Vec2): Cell {
    const c = worldToTile(p, this.size);
    return { x: Math.max(0, Math.min(this.size - 1, c.x)), z: Math.max(0, Math.min(this.size - 1, c.z)) };
  }

  /** Felder rund um ein Rechteck (für Ziele neben Bäumen, Felsen und Gebäuden) */
  private ring(x: number, z: number, w: number, h: number): Cell[] {
    const cells: Cell[] = [];
    for (let i = x - 1; i <= x + w; i++) {
      for (let j = z - 1; j <= z + h; j++) {
        const inside = i >= x && i < x + w && j >= z && j < z + h;
        if (!inside && this.walkable(i, j)) cells.push({ x: i, z: j });
      }
    }
    return cells;
  }

  /** Wo ein Bewohner für eine Aufgabe stehen kann und wohin er dabei schaut */
  private taskTarget(task: Task): { goals: Cell[]; face: Vec2 } | null {
    if (task.type === 'chop') {
      const t = this.world.trees[task.tree];
      return { goals: this.ring(t.x, t.z, 1, 1), face: tileCenter(t.x, t.z, this.size) };
    }
    if (task.type === 'mine') {
      const r = this.world.rocks[task.rock];
      return { goals: this.ring(r.x, r.z, 1, 1), face: tileCenter(r.x, r.z, this.size) };
    }
    const b = this.getBuilding(task.building);
    if (!b) return null;
    const d = this.dims(b);
    return { goals: this.ring(b.x, b.z, d.w, d.h), face: this.centerOf(b) };
  }

  /** Gebäude, vor dem eine Figur zu Hause ist (Baumeister: das Lager) */
  private homeOf(v: Villager): BuildingData | undefined {
    return v.role === 'builder' ? this.builderBase() : this.getBuilding(v.house);
  }

  /** Feld vor der Tür des eigenen Hauses (Baumeister: vor dem Lager), auf dem eine Figur wartet */
  private homeCell(v: Villager): Cell | null {
    const b = this.homeOf(v);
    if (!b) return null;
    const { w, h } = this.dims(b);
    // Baumeister verteilen sich auf die Felder vor dem Lager
    const n = b.rot % 2 ? h : w;
    const i = v.role === 'builder' ? Math.max(0, this.builders.indexOf(v)) % n : 0;
    const front =
      b.rot === 0 ? { x: b.x + i, z: b.z + h } : b.rot === 1 ? { x: b.x - 1, z: b.z + i } : b.rot === 2 ? { x: b.x + i, z: b.z - 1 } : { x: b.x + w, z: b.z + i };
    if (this.walkable(front.x, front.z)) return front;
    return this.ring(b.x, b.z, w, h)[0] ?? null;
  }

  /** Standpunkt im Feld vor dem Haus, etwas zum Haus hin */
  private homeSpot(v: Villager, cell: Cell): Vec2 {
    const c = tileCenter(cell.x, cell.z, this.size);
    const b = this.homeOf(v);
    let ox = 0;
    let oz = -0.15;
    if (b) {
      const m = this.centerOf(b);
      const len = Math.hypot(m.x - c.x, m.z - c.z) || 1;
      ox = ((m.x - c.x) / len) * 0.15;
      oz = ((m.z - c.z) / len) * 0.15;
    }
    return { x: c.x + ox + v.jitter.x, z: c.z + oz + v.jitter.z };
  }

  /** Wegpunkte aus einer Feldfolge; das letzte Feld endet am gewünschten Punkt */
  private routeFrom(cells: Cell[], end: Vec2): Vec2[] {
    const pts = cells.slice(1, -1).map((c) => tileCenter(c.x, c.z, this.size));
    pts.push(end);
    return pts;
  }

  /** Standpunkt im Zielfeld, etwas zum Ziel hin verschoben */
  private workSpot(cell: Cell, face: Vec2): Vec2 {
    const c = tileCenter(cell.x, cell.z, this.size);
    const dx = face.x - c.x;
    const dz = face.z - c.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: c.x + (dx / len) * WORK_STANDOFF, z: c.z + (dz / len) * WORK_STANDOFF };
  }

  /** Schickt den Bewohner mit dem kürzesten Weg los */
  private assign(task: Task): boolean {
    const free = this.villagers.filter((v) => !v.task);
    if (!free.length) {
      return this.toast(this.villagers.length ? 'Alle Bewohner sind beschäftigt. Ein neues Wohnhaus bringt mehr Bewohner.' : 'Du hast noch keine Bewohner.');
    }
    const target = this.taskTarget(task);
    if (!target) return false;
    let best: { v: Villager; cells: Cell[]; cost: number } | null = null;
    for (const v of free) {
      const r = findPath(this.grid, this.cellOf(v.pos), target.goals);
      if (r && (!best || r.cost < best.cost)) best = { v, cells: r.cells, cost: r.cost };
    }
    if (!best) return this.toast('Dorthin führt kein Weg. Vielleicht stehen Bäume oder Wasser im Weg.');
    const { v, cells } = best;
    v.inside = false;
    v.entering = false;
    v.task = task;
    v.face = target.face;
    v.route = this.routeFrom(cells, this.workSpot(cells[cells.length - 1], target.face));
    return true;
  }

  /** Bewohner geht nach Hause */
  private goHome(v: Villager, now: number): void {
    const home = this.homeCell(v);
    const r = home ? findPath(this.grid, this.cellOf(v.pos), [home]) : null;
    if (home && r) {
      v.route = this.routeFrom(r.cells, this.homeSpot(v, home));
      v.idleUntil = Infinity;
    } else {
      v.route = [];
      v.idleUntil = now + 5000;
    }
  }

  /** Neuer Weg, wenn unterwegs etwas gebaut wurde oder ein Baum nachgewachsen ist */
  private reroute(v: Villager, now: number): void {
    if (v.leaving) {
      if (!this.exitRoute(v)) v.route = [];
      return;
    }
    if (v.task) {
      const target = this.taskTarget(v.task);
      const r = target ? findPath(this.grid, this.cellOf(v.pos), target.goals) : null;
      if (target && r) {
        v.route = this.routeFrom(r.cells, this.workSpot(r.cells[r.cells.length - 1], target.face));
        return;
      }
      this.release(v.task);
      v.task = null;
      v.face = null;
    }
    this.goHome(v, now);
  }

  private release(task: Task): void {
    if (task.type === 'chop') this.busyTrees.delete(task.tree);
    else if (task.type === 'mine') this.busyRocks.delete(task.rock);
    else if (task.type === 'harvest') this.busyFields.delete(task.building);
  }

  private onPathAt(p: Vec2): boolean {
    const c = this.cellOf(p);
    return this.path[c.x][c.z];
  }

  private walkableAt(p: Vec2): boolean {
    const c = this.cellOf(p);
    return this.walkable(c.x, c.z);
  }

  /** Liegt auf dem restlichen Weg ein Feld, das nicht mehr begehbar ist? */
  private blockedOnRoute(v: Villager): boolean {
    return v.route.some((p) => {
      const c = this.cellOf(p);
      return !this.walkable(c.x, c.z);
    });
  }

  private updateVillagers(dt: number, now: number): void {
    const slow = this.isHungry() ? FOOD.hungerWalk : 1;
    for (const v of this.villagers) this.updateWalker(v, dt, now, slow);
    // Baumeister essen nicht mit und werden deshalb auch nicht langsamer
    for (const v of this.builders) this.updateWalker(v, dt, now, 1);
    // Fortziehende verschwinden am Kartenrand
    for (let i = this.leavers.length - 1; i >= 0; i--) {
      const v = this.leavers[i];
      this.updateWalker(v, dt, now, slow);
      if (!v.route.length) {
        this.leavers.splice(i, 1);
        this.emit({ type: 'villagerRemoved', id: v.id });
      }
    }
  }

  private updateWalker(v: Villager, dt: number, now: number, slow: number): void {
    // Baustelle fertig, während der Baumeister noch unterwegs war oder dort arbeitete
    if (v.task?.type === 'build' && !this.isConstructing(v.task.building)) {
      v.task = null;
      v.face = null;
      this.goHome(v, now);
    }
    // Wer losgeht, kommt aus dem Haus
    if (v.inside && v.route.length) v.inside = false;
    if (v.route.length) {
      const target = v.route[0];
      const dx = target.x - v.pos.x;
      const dz = target.z - v.pos.z;
      const dist = Math.hypot(dx, dz);
      // Zur Arbeit zügig, sonst gemütlich; auf Wegen geht es schneller
      const speed = (v.task ? TIMING.walkWork : TIMING.walkIdle) * (this.onPathAt(v.pos) ? TIMING.pathBonus : 1);
      const step = speed * slow * dt;
      if (dist <= step) {
        v.pos = { x: target.x, z: target.z };
        v.route.shift();
        if (v.route.length) {
          const next = this.cellOf(v.route[0]);
          if (!this.walkable(next.x, next.z)) this.reroute(v, now);
        } else if (v.task) {
          v.workStart = now;
          if (v.face) v.heading = Math.atan2(v.face.x - v.pos.x, v.face.z - v.pos.z);
        } else if (v.entering) {
          // An der Haustür angekommen: eine Weile drinnen bleiben
          v.entering = false;
          v.inside = true;
          v.idleUntil = now + IDLE.homeMinMs + this.random() * (IDLE.homeMaxMs - IDLE.homeMinMs);
        } else {
          v.idleUntil = now + IDLE.pauseMinMs + this.random() * (IDLE.pauseMaxMs - IDLE.pauseMinMs);
        }
      } else {
        v.pos = { x: v.pos.x + (dx / dist) * step, z: v.pos.z + (dz / dist) * step };
        v.heading = Math.atan2(dx, dz);
      }
    } else if (v.task) {
      // Baumeister arbeiten, bis der Bau fertig ist (siehe oben)
      if (v.task.type !== 'build' && now - v.workStart >= this.workDurationMs(v.task)) {
        const task = v.task;
        v.task = null;
        v.face = null;
        this.complete(task, now);
        this.goHome(v, now);
      }
    } else if (now > v.idleUntil) {
      if (v.inside) {
        // Wieder heraus: kurz vor der Tür stehen, dann weiter
        v.inside = false;
        v.idleUntil = now + IDLE.pauseMinMs + this.random() * (IDLE.pauseMaxMs - IDLE.pauseMinMs);
      } else this.wander(v, now);
    }
    v.walking = v.route.length > 0;
  }

  /** Freie Bewohner gehen eine Weile ins Haus, spazieren über die Wege oder schlendern vor dem Haus */
  private wander(v: Villager, now: number): void {
    v.entering = false;
    if (v.role === 'worker' && this.random() < IDLE.homeChance && this.goInside(v, now)) return;
    if (v.role === 'worker' && this.state.paths.length && this.random() < IDLE.strollChance && this.stroll(v)) return;
    const home = this.homeCell(v);
    if (!home) {
      v.idleUntil = now + 5000;
      return;
    }
    const here = this.cellOf(v.pos);
    if (here.x !== home.x || here.z !== home.z) {
      this.goHome(v, now);
      return;
    }
    const c = tileCenter(home.x, home.z, this.size);
    v.route = [{ x: c.x + (this.random() - 0.5) * 0.6, z: c.z + (this.random() - 0.5) * 0.6 }];
    v.idleUntil = Infinity;
  }

  /** Zur Haustür gehen und hinein; false, wenn kein Weg nach Hause führt */
  private goInside(v: Villager, now: number): boolean {
    const b = this.homeOf(v);
    if (!b?.done) return false;
    const home = this.homeCell(v);
    if (!home) return false;
    this.goHome(v, now);
    if (!v.route.length) {
      // Kein Weg nach Hause; steht er schon im Feld vor der Tür, sind es nur noch ein paar Schritte
      const here = this.cellOf(v.pos);
      if (here.x !== home.x || here.z !== home.z) return false;
      v.route = [this.homeSpot(v, home)];
      v.idleUntil = Infinity;
    }
    v.entering = true;
    return true;
  }

  /** Zu einem zufälligen erreichbaren Wegfeld gehen */
  private stroll(v: Villager): boolean {
    const here = this.cellOf(v.pos);
    const paths = this.state.paths;
    for (let tries = 0; tries < 4; tries++) {
      const [x, z] = paths[Math.floor(this.random() * paths.length)];
      if ((x === here.x && z === here.z) || !this.walkable(x, z)) continue;
      const r = findPath(this.grid, here, [{ x, z }]);
      if (!r) continue;
      const c = tileCenter(x, z, this.size);
      v.route = this.routeFrom(r.cells, { x: c.x + (this.random() - 0.5) * 0.5, z: c.z + (this.random() - 0.5) * 0.5 });
      v.idleUntil = Infinity;
      return true;
    }
    return false;
  }

  /**
   * Rohstoff einlagern, so weit Platz ist. Steht ein Markt, verkauft er den Rest gegen Gold;
   * was noch kein ganzes Gold ergibt, merkt er sich für das nächste Mal.
   */
  private store(k: TradeKey, n: number): { stored: number; sold: number; gold: number } {
    const stored = Math.max(0, Math.min(n, this.capacity(k) - this.state.res[k]));
    this.state.res[k] += stored;
    const sold = this.marketLevel() ? n - stored : 0;
    if (sold <= 0) return { stored, sold: 0, gold: 0 };
    const rate = this.rate(k, 'sell');
    const total = (this.state.surplus[k] ?? 0) + sold;
    const gold = Math.floor(total / rate);
    this.state.surplus[k] = total - gold * rate;
    this.earnGold(gold);
    return { stored, sold, gold };
  }

  private earnGold(n: number): void {
    this.state.res.gold += n;
    this.state.stats.gold += n;
  }

  /** Zeigt über der Arbeitsstelle, was eingelagert und was verkauft wurde */
  private showGain(k: TradeKey, r: { stored: number; sold: number; gold: number }, at: Vec3): void {
    if (r.stored) this.emit({ type: 'float', text: `+${r.stored} ${RES_NAMES[k]}`, at });
    if (!r.sold) return;
    this.emit({ type: 'float', text: r.gold ? `+${r.gold} Gold` : `${r.sold} ${RES_NAMES[k]} verkauft`, at, delay: r.stored ? 200 : 0 });
    const now = this.now();
    if (now - this.lastFullToast > FULL_TOAST_MS) {
      this.lastFullToast = now;
      this.toast(`Lager voll (${RES_NAMES[k]}): Dein Markt verkauft den Überschuss gegen Gold.`);
    }
  }

  private fullHint(k: ResKey): false {
    const market = this.state.level >= BUILDINGS.markt.level && !this.countOf('markt');
    return this.toast(`Dein Lager ist voll (${RES_NAMES[k]}). Baue es aus, damit mehr hineinpasst${market ? ', oder baue einen Markt: Er verkauft den Überschuss.' : '.'}`);
  }

  private storageFull(k: ResKey, at: Vec3): void {
    this.emit({ type: 'float', text: 'Lager voll', at });
    const now = this.now();
    if (now - this.lastFullToast > FULL_TOAST_MS) {
      this.lastFullToast = now;
      this.fullHint(k);
    }
  }

  private complete(task: Task, now: number): void {
    this.release(task);
    if (task.type === 'chop') {
      const s = this.treeState(task.tree);
      if (s.gone || s.w <= 0) return;
      const t = this.world.trees[task.tree];
      const c = tileCenter(t.x, t.z, this.size);
      const at = { x: c.x, y: 1.15, z: c.z };
      const r = this.store('wood', Math.round(YIELD.woodPerChop * this.bonus('saege', EFFECTS.sawWood)));
      if (!r.stored && !r.sold) return this.storageFull('wood', at);
      s.w--;
      if (s.w <= 0) s.re = now + TIMING.regrowMs;
      this.state.stats.chop++;
      this.emit({ type: 'treeChanged', index: task.tree });
      this.showGain('wood', r, at);
      this.gainXP(YIELD.xpChop, at, 380);
    } else if (task.type === 'mine') {
      const s = this.rockState(task.rock);
      if (s.gone || s.s <= 0) return;
      const rock = this.world.rocks[task.rock];
      const c = tileCenter(rock.x, rock.z, this.size);
      const at = { x: c.x, y: 0.9, z: c.z };
      const r = this.store('stone', this.stonePerTrip());
      if (!r.stored && !r.sold) return this.storageFull('stone', at);
      s.s--;
      if (s.s <= 0) {
        s.re = now + TIMING.rockRegrowMs;
        this.emit({ type: 'float', text: 'Felsen abgebaut', at: { ...at, y: 0.5 }, delay: 700 });
      }
      this.emit({ type: 'rockChanged', index: task.rock });
      this.state.stats.mine++;
      this.showGain('stone', r, at);
      this.gainXP(YIELD.xpMine, at, 380);
    } else {
      const b = this.getBuilding(task.building);
      if (!b) return;
      const at = this.labelAnchor(b);
      if (b.type === 'baeckerei') {
        if (!this.breadReady(b, now)) return;
        const r = this.store('food', atLevel(BAKERY.bread, b.level));
        if (!r.stored && !r.sold) return this.storageFull('food', at);
        delete b.baking;
        this.state.stats.bread++;
        this.showGain('food', r, at);
        this.gainXP(YIELD.xpHarvest, at, 380);
        this.startBaking(b, now);
        this.save();
        return;
      }
      const r = this.store('food', Math.round(YIELD.foodPerHarvest * this.bonus('muehle', EFFECTS.millFood)));
      if (!r.stored && !r.sold) return this.storageFull('food', at);
      b.planted = now;
      this.state.stats.harvest++;
      this.showGain('food', r, at);
      this.gainXP(YIELD.xpHarvest, at, 380);
    }
    this.save();
  }

  /* ---------------- Bäume, Erfahrung, Aufgaben ---------------- */

  private treeState(i: number): TreeState {
    return (this.state.trees[i] ??= { w: YIELD.woodPerTree, re: 0, gone: false });
  }

  private rockState(i: number): RockState {
    return (this.state.rocks[i] ??= { s: YIELD.tripsPerRock, re: 0, gone: false });
  }

  /** Ein Baumstumpf oder Geröll verschwindet für immer, wenn darauf gebaut oder ein Weg gelegt wird */
  private clearRemains(x: number, z: number): void {
    const t = this.world.tiles[x]?.[z];
    if (t && t.tree >= 0 && !this.treeAlive(t.tree)) {
      this.treeState(t.tree).gone = true;
      this.emit({ type: 'treeChanged', index: t.tree });
    }
    if (t && t.rock >= 0 && this.isRubble(t.rock)) {
      this.rockState(t.rock).gone = true;
      this.emit({ type: 'rockChanged', index: t.rock });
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
    for (const key of Object.keys(this.state.rocks)) {
      const i = Number(key);
      const s = this.state.rocks[i];
      if (s.gone || s.s > 0 || !s.re || now < s.re) continue;
      const r = this.world.rocks[i];
      if (this.bid[r.x][r.z] || this.path[r.x][r.z]) s.gone = true;
      else if (this.walkers().some((v) => this.cellOf(v.pos).x === r.x && this.cellOf(v.pos).z === r.z)) {
        // Steht gerade jemand auf dem Geröll, wächst der Felsen etwas später nach
        s.re = now + 5000;
        continue;
      } else {
        s.s = YIELD.tripsPerRock;
        s.re = 0;
      }
      this.emit({ type: 'rockChanged', index: i });
    }
  }

  private pay(cost: Cost): void {
    for (const k of Object.keys(cost) as ResKey[]) this.state.res[k] -= cost[k] ?? 0;
  }

  private gainXP(n: number, at?: Vec3, delay = 0): void {
    if (n <= 0) return;
    this.state.xp += n;
    if (at) this.emit({ type: 'float', text: `+${n} EP`, at, delay });
    while (this.state.level < XP_LEVELS.length && this.state.xp >= XP_LEVELS[this.state.level]) {
      this.state.level++;
      this.emit({ type: 'levelUp', level: this.state.level, unlocks: this.unlocksFor(this.state.level) });
    }
    this.syncBuilders(false);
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

  /** Alle Felder unter einem Gebäude (mit Drehung) */
  private forFootprint(b: BuildingData, fn: (x: number, z: number) => void): void {
    const d = this.dims(b);
    for (let i = 0; i < d.w; i++) for (let j = 0; j < d.h; j++) if (this.inBounds(b.x + i, b.z + j)) fn(b.x + i, b.z + j);
  }

  /** Fertiges Lager möglichst nah am Startplatz aufstellen (für übernommene Spielstände) */
  private giftStorage(): void {
    const home = START_LAYOUT.buildings.find((b) => b.type === 'lager');
    if (!home) return;
    for (let r = 0; r < 8; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = home.x + dx;
          const z = home.z + dz;
          if (!this.canPlace('lager', x, z)) continue;
          const b: BuildingData = { id: this.state.nextId++, type: 'lager', x, z, start: this.now() - 1e7, dur: BUILDINGS.lager.time, done: true, level: 1, rot: 0 };
          this.forFootprint(b, (tx, tz) => {
            this.clearRemains(tx, tz);
            this.bid[tx][tz] = b.id;
          });
          this.state.buildings.push(b);
          this.save();
          return;
        }
      }
    }
  }

  /** Belegung des Rasters und Bewohner aus dem Spielstand neu aufbauen */
  private rebuild(): void {
    const n = this.size;
    this.bid = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    this.path = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
    for (const [x, z] of this.state.paths) if (this.inBounds(x, z)) this.path[x][z] = true;
    for (const b of this.state.buildings) {
      this.forFootprint(b, (x, z) => {
        this.bid[x][z] = b.id;
      });
    }
    this.villagers.length = 0;
    this.builders.length = 0;
    this.leavers.length = 0;
    this.hungerMs = 0;
    this.returnMs = 0;
    this.busyTrees.clear();
    this.busyFields.clear();
    this.busyRocks.clear();
    this.eatAcc = 0;
    this.wasHungry = false;
    for (const b of this.state.buildings) {
      const count = this.residentsOf(b);
      for (let i = 0; i < count; i++) this.spawnVillager(b, true);
    }
    this.syncBuilders(true);
    this.dispatchBuilders(true);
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

/** Kosten als Text, zum Beispiel „15 Holz · 7 Nahrung“ */
function costText(c: Cost): string {
  return (Object.keys(c) as ResKey[]).map((k) => `${c[k]} ${RES_NAMES[k]}`).join(' · ');
}
