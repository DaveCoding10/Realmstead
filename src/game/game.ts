/*
 * Die Spielregeln. Dieser Teil kennt keine 3D-Grafik und keine Knöpfe:
 * Er verwaltet Rohstoffe, Gebäude, Bewohner, Erfahrung und Aufgaben und
 * meldet Änderungen über Ereignisse (GameEvent). So lässt er sich testen und
 * später auch auf einem Server ausführen.
 */
import {
  ARMY,
  isSiegeKind,
  yardDef,
  BAKERY,
  BATTLE,
  BUILDER_NAMES,
  BUILDINGS,
  BUILD_ORDER,
  battleXp,
  DEMOLISH,
  DRILL_LAYOUT,
  EFFECTS,
  EXTRA_UNLOCKS,
  FENCE,
  FISHING,
  HUNTING,
  FOOD,
  GUILD,
  HOME_PLACE,
  HORSES,
  HORSE_LEVELS,
  HORSE_NAMES,
  IDLE,
  JOBS,
  JOB_ORDER,
  JOB_RANKS,
  NAMES,
  footprint,
  LEGACY_SAVE_KEY,
  MARKET,
  MOOD_NAMES,
  PLACES,
  QUESTS,
  QUEST_INSERTS,
  QUEST_VERSION,
  RAID,
  RAIDERS,
  raidBand,
  RANKS,
  RES_NAMES,
  SPOILS,
  SAVE_KEY,
  SCOUT,
  SEA,
  SHIPS,
  SHIPYARD,
  SHIP_NAMES,
  START_LAYOUT,
  START_RESOURCES,
  STORAGE_BASE,
  TIMING,
  TROOPS,
  TROOP_ORDER,
  FORGE,
  MINE,
  WEAPONS,
  weaponCount,
  FEASTS,
  LUXURY,
  LUXURY_KEYS,
  SIEGE,
  SIEGE_ORDER,
  TRADE,
  isLuxury,
  moodOf,
  trustOf,
  ORE_KEYS,
  WAGES,
  WAGE_MINUTES,
  WORLD_MAP,
  XP_LEVELS,
  workUnit,
  YIELD,
  isTradeKey,
  resName,
  armyPower,
  atLevel,
  isHerd,
  isSeaPlace,
  isTarget,
  promoteGold,
  winPercent,
  bestLevel,
  builtCount,
  limitFor,
  nextLimitLevel,
  placeById,
  rankName,
  rankOf,
  slotsFor,
  jobRankOf,
  titleFor,
  type JobKind,
  type QuestDef,
  type FeastKind,
  type Mood,
  type RaiderKind,
  type ShipKind,
  type SiegeKind,
  type TroopKind,
  type UpgradeDef,
} from './config';
import { BattleSim, canDeploy, deployCells, lootSpots } from './battle';
import { formatDuration } from './format';
import { findPath, type Cell, type PathGrid } from './pathfinding';
import { RaidSim, storeDistances, type RaidSetup } from './raid';
import { mulberry32 } from './rng';
import { createSite } from './sites';
import type {
  BattleData,
  BuildingData,
  CatchTrip,
  BuildingType,
  Cost,
  FeastData,
  FleetData,
  GameEvent,
  GameState,
  HorseData,
  Identity,
  MapNews,
  MapState,
  NewsKind,
  OreKey,
  PersonData,
  RaidData,
  RaidResult,
  LuxuryKey,
  ResKey,
  RockState,
  ScoutTrip,
  ShipData,
  ShipOrder,
  SoldierData,
  SpoilPile,
  Strip,
  Task,
  TradeKey,
  TradePlan,
  TradeTrip,
  TreeState,
  TroopData,
  Vec2,
  Vec3,
  Villager,
} from './types';
import { footprintCenter, tileCenter, worldToTile, type World } from './world';
import { fleetState, sailMs, type FleetPhase } from './seachart';
import { HOME_STRIP, catchMs, catchOutMs, catchPhase, catchPos, inStrips, onMap, scoutOutMs, scoutPhase, scoutPos, scoutRoute, tripMs, tripRoute, tripStrips, type ScoutPhase } from './worldmap';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

/** „a, b und c“ */
function listText(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

export interface GameOptions {
  /** Uhr (für Tests austauschbar) */
  now?: () => number;
  /** Zufall (für Tests austauschbar) */
  random?: () => number;
  /** Speicher für den Spielstand; null = nicht speichern */
  storage?: KeyValueStore | null;
}

export type PathEdit = 'added' | 'exists' | 'blocked' | 'nowood';
/** Wie Wege, dazu: Zäune gibt es erst ab einem Level */
export type FenceEdit = PathEdit | 'locked';

/** Warum etwas gerade nicht geht: kurz für Knöpfe, lang für Hinweise */
export interface Blocker {
  short: string;
  long: string;
}

/** Was die Oberfläche über eine angetippte Figur zeigt */
export interface FigureInfo {
  id: number;
  name: string;
  /** z. B. „Holzfällerin · Gesellin“, „Helfer“, „Baumeister“, „Krieger · Kämpfer“ */
  title: string;
  /** Was die Figur gerade tut, z. B. „hackt Holz“ */
  doing: string;
  /** Fortschritt bis zur nächsten Stufe (0 bis 1) mit Text, z. B. „Noch 12 Arbeiten bis Geselle“ */
  progress?: { value: number; text: string; /** Bereit für den Aufstieg gegen Gold */ ready?: boolean };
}

/** Abstand, in dem Bewohner vor ihrem Ziel stehen bleiben */
const WORK_STANDOFF = 0.3;
/** Arbeit, bei der die Figur verschwindet: Bergleute im Stollen, Jäger draußen im Wald */
const goesAway = (t: Task | null): boolean => t?.type === 'dig' || t?.type === 'hunt';
/** Höchstens so oft erscheint der Hinweis „Lager voll“ */
const FULL_TOAST_MS = 15000;
/** Hinweis, wenn ein Gebäude nicht an einem Weg stehen würde */
export const PATH_RULE = 'Gebäude stehen nur direkt an einem Weg. Lege zuerst einen Weg an.';
/** Hinweis, wenn ein Gebäude am Wasser stehen muss (Fischerhütte) */
export const shoreRule = (type: BuildingType): string => `${type === 'hafen' ? 'Der' : 'Die'} ${BUILDINGS[type].name} steht direkt am Wasser. Suche einen Platz am Ufer.`;
/** Hinweis, wenn ein Gebäude an der Bergwand stehen muss (Mine) */
export const cliffRule = (type: BuildingType): string => `Die ${BUILDINGS[type].name} steht direkt an der Bergwand am oberen Rand deines Dorfes.`;
/** Hinweis, wenn man ein Gebäude an der Bergwand drehen will */
export const cliffTurn = (type: BuildingType): string => `Die ${BUILDINGS[type].name} lässt sich nicht drehen: Ihr Stollen führt immer in die Bergwand.`;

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
    army: [],
    horses: [],
    promo: 1,
    people: [],
    paths: [],
    fences: [],
    gates: [],
    trees: {},
    rocks: {},
    stats: { chop: 0, harvest: 0, mine: 0, path: 0, fence: 0, gold: 0, bread: 0, left: 0, recruited: 0, drill: 0, scouts: 0, wins: 0, losses: 0, fallen: 0, archers: 0, jarls: 0, jobs: 0, promoted: 0, fish: 0, wages: 0, horses: 0, riders: 0, horseUps: 0, ranked: 0, iron: 0, coal: 0, forged: 0, hunts: 0, furs: 0, spoils: 0, repelled: 0, raided: 0, robbers: 0, ships: 0, voyages: 0, cities: 0, trades: 0, feasts: 0, siege: 0, breaches: 0, built: {} },
    map: { opened: false, seen: [], known: [], looted: [], viewed: [], conquered: [], scout: null, catch: null, shy: {}, news: [], spoils: {} },
    battle: null,
    quest: 0,
    qv: QUEST_VERSION,
    surplus: {},
    forge: [],
    armory: {},
    raid: null,
    raidNext: 0,
    ships: [],
    shipyard: [],
    fleet: null,
    trust: {},
    siege: {},
    feast: null,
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
  // Vor Version 0.0.16 stieg man von selbst auf: Stufen und Ränge ergeben sich dann aus Erfahrung und Übungen
  const legacy = o.promo !== 1;
  const s: GameState = {
    ...base,
    ...o,
    v: 2,
    res: { ...base.res, ...(o.res ?? {}) },
    trees: o.trees ?? {},
    rocks: o.rocks ?? {},
    // Zäune gibt es seit Version 0.0.14
    fences: cellPairs(o.fences),
    // Tore seit Version 0.0.17; nur auf Feldern, auf denen noch ein Zaun steht
    gates: cellPairs(o.gates).filter(([x, z]) => cellPairs(o.fences).some(([a, b]) => a === x && b === z)),
    surplus: { ...(o.surplus ?? {}) },
    stats: { ...base.stats, ...(o.stats ?? {}), built: { ...(o.stats?.built ?? {}) } },
    buildings: o.buildings
      .filter((b: BuildingData) => b && b.type in BUILDINGS)
      .map((b: BuildingData) => ({
        ...b,
        level: b.level ?? 1,
        rot: (((b.rot ?? 0) % 4) + 4) % 4,
        // Vor Version 0.0.11 gab es nur Krieger, vor 0.0.12 keine Namen
        ...(b.training ? { training: normalizeTraining(b.training, legacy) } : {}),
      })),
    army: Array.isArray(o.army)
      ? o.army
          .filter((a: SoldierData) => a && typeof a.id === 'number')
          .map((a: SoldierData) => {
            const kind = troopKind(a.kind);
            const drills = isNum(a.drills) ? Math.max(0, Math.floor(a.drills)) : 0;
            const top = TROOPS[kind].ranks.length - 1;
            const rank = legacy ? Math.min(rankOf(drills), top) : isNum(a.rank) ? Math.max(0, Math.min(top, Math.floor(a.rank))) : 0;
            return { id: a.id, house: a.house ?? 0, drills, rank, kind, ...(a.weapon ? { weapon: true } : {}), ...(normalizeIdentity(a, legacy) ?? {}) };
          })
      : [],
    // Vor Version 0.0.12 hatten Bewohner keine Namen: Sie bekommen beim Laden welche (siehe syncPeople)
    people: normalizePeople(o.people, legacy),
    map: normalizeMap(o.map),
    battle: null,
    promo: 1,
    // Waffen gibt es seit Version 0.0.18
    forge: Array.isArray(o.forge) ? o.forge.filter((k: unknown) => k === 'krieger' || k === 'bogner' || k === 'reiter').slice(0, FORGE.queue) : [],
    armory: normalizeArmory(o.armory),
    // Überfälle gibt es seit Version 0.0.19
    raid: null,
    raidNext: isNum(o.raidNext) ? Math.max(0, o.raidNext) : 0,
  };
  // Ohne Kaserne gibt es keine Soldaten: Sie sind wieder Bewohner ihrer Häuser
  if (!s.buildings.some((b) => b.type === 'kaserne')) s.army = [];
  // Pferde gibt es seit Version 0.0.16, und nur mit Stall
  s.horses = s.buildings.some((b) => b.type === 'stall') ? normalizeHorses(o.horses, s.army) : [];
  normalizeRiders(s);
  s.battle = normalizeBattle(o.battle, s.army);
  s.raid = normalizeRaid(o.raid, s.army);
  // Schiffe gibt es seit Version 0.0.21, und nur mit Hafen
  const harbor = s.buildings.some((b) => b.type === 'hafen');
  s.ships = harbor ? normalizeShips(o.ships) : [];
  s.shipyard = harbor ? normalizeShipyard(o.shipyard) : [];
  s.fleet = normalizeFleet(o.fleet, s.ships, s.army, s.battle);
  if (s.battle?.sea && !s.fleet) delete s.battle.sea;
  // Handel, Feste und Belagerungsgerät gibt es seit Version 0.0.22
  s.trust = normalizeTrust(o.trust);
  s.siege = normalizeSiege(o.siege);
  s.feast = normalizeFeast(o.feast);
  if (o.v === 1) migrateFromV1(s);
  else shiftQuests(s, o.qv ?? 1);
  // Vor Version 0.0.14 arbeiteten Bewohner ohne Lohn: Wer schon ein Zunfthaus hat, bekommt dessen Kasse
  if (!isNum(o.stats?.wages) && ((s.stats.built.zunfthaus ?? 0) > 0 || s.buildings.some((b) => b.type === 'zunfthaus' && b.done))) {
    s.res.gold += WAGES.startGold;
  }
  s.qv = QUEST_VERSION;
  // Neue Nummern dürfen keiner vorhandenen gleichen
  const ids = [...s.buildings.map((b) => b.id), ...s.army.map((a) => a.id), ...s.people.map((p) => p.id), ...s.horses.map((h) => h.id), ...s.ships.map((sh) => sh.id)];
  s.nextId = Math.max(isNum(s.nextId) ? s.nextId : 1, ...ids.map((id) => id + 1));
  return s;
}

const JOB_KEYS = new Set<string>(JOB_ORDER);

/** Name, Geschlecht, Erfahrung und Stufen aus einem geladenen Spielstand */
function normalizeIdentity(o: any, legacy = false): Identity | null {
  if (!o || typeof o.name !== 'string' || !o.name.trim()) return null;
  const raw = o.exp && typeof o.exp === 'object' ? o.exp : {};
  const exp = Object.fromEntries(Object.entries(raw).filter(([k, v]) => JOB_KEYS.has(k) && isNum(v) && v > 0)) as Partial<Record<JobKind, number>>;
  const top = JOB_RANKS.length - 1;
  const stored = o.ranks && typeof o.ranks === 'object' ? o.ranks : {};
  // Ältere Stände: Die Stufe ergibt sich aus der Erfahrung, wie früher
  const pairs = legacy
    ? Object.entries(exp).map(([k, e]) => [k, jobRankOf(e ?? 0)] as const)
    : Object.entries(stored).filter(([k, r]) => JOB_KEYS.has(k) && isNum(r)).map(([k, r]) => [k, Math.min(top, Math.floor(r as number))] as const);
  const ranks = Object.fromEntries(pairs.filter(([, r]) => r > 0)) as Partial<Record<JobKind, number>>;
  return { name: o.name.trim().slice(0, 40), ...(o.f ? { f: true } : {}), ...(Object.keys(exp).length ? { exp } : {}), ...(Object.keys(ranks).length ? { ranks } : {}) };
}

/** Name, Geschlecht, Erfahrung und Stufen eines Bewohners oder Soldaten, zum Mitnehmen */
function identityOf(p: Partial<Identity> & { name: string }): Identity {
  return { name: p.name, ...(p.f ? { f: true } : {}), ...(p.exp ? { exp: { ...p.exp } } : {}), ...(p.ranks ? { ranks: { ...p.ranks } } : {}) };
}

function normalizePeople(list: unknown, legacy: boolean): PersonData[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<number>();
  return list.flatMap((p: any) => {
    const who = normalizeIdentity(p, legacy);
    if (!who || !isNum(p.id) || !isNum(p.house) || seen.has(p.id)) return [];
    seen.add(p.id);
    const job = JOB_KEYS.has(p.job) ? { job: p.job as JobKind, ...(isNum(p.paid) ? { paid: p.paid } : {}) } : {};
    return [{ ...who, id: p.id, house: p.house, ...job, ...(p.away ? { away: true } : {}) }];
  });
}

function normalizeTraining(t: any, legacy: boolean): NonNullable<BuildingData['training']> {
  const who = normalizeIdentity(t.who, legacy);
  return { start: t.start, house: t.house ?? 0, kind: troopKind(t.kind), ...(who ? { who } : {}), ...(isNum(t.horse) ? { horse: t.horse } : {}) };
}

/** Pferde aus einem geladenen Spielstand; ein Reiter, den es nicht mehr gibt, steigt ab */
function normalizeHorses(list: unknown, army: SoldierData[]): HorseData[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<number>();
  const ridden = new Set<number>();
  let steed = false;
  return list.flatMap((h: any) => {
    if (!h || !isNum(h.id) || seen.has(h.id)) return [];
    seen.add(h.id);
    const name = typeof h.name === 'string' && h.name.trim() ? h.name.trim().slice(0, 40) : HORSE_NAMES[h.id % HORSE_NAMES.length];
    const level = isNum(h.level) ? Math.max(1, Math.min(HORSE_LEVELS.length, Math.floor(h.level))) : 1;
    const rider = isNum(h.rider) && !ridden.has(h.rider) && army.some((a) => a.id === h.rider && a.kind === 'reiter') ? h.rider : undefined;
    if (rider !== undefined) ridden.add(rider);
    // Höchstens ein Späherpferd, und nie eines mit Reiter
    const scout = h.scout === true && rider === undefined && !steed;
    if (scout) steed = true;
    return [{ id: h.id, name, level, ...(rider !== undefined ? { rider } : {}), ...(scout ? { scout: true as const } : {}) }];
  });
}

/** Fertige Waffen in der Waffenkammer aus einem geladenen Spielstand */
function normalizeArmory(o: unknown): Partial<Record<TroopKind, number>> {
  const out: Partial<Record<TroopKind, number>> = {};
  if (!o || typeof o !== 'object') return out;
  for (const k of TROOP_ORDER) {
    const n = (o as Record<string, unknown>)[k];
    if (isNum(n) && n >= 1) out[k] = Math.floor(n);
  }
  return out;
}

/** Reiter ohne Pferd kämpfen wieder zu Fuß (seine Lanze kommt in die Waffenkammer); ein Reiter in Ausbildung braucht ein freies Pferd */
function normalizeRiders(s: GameState): void {
  for (const sol of s.army) {
    if (sol.kind !== 'reiter' || s.horses.some((h) => h.rider === sol.id)) continue;
    sol.kind = 'krieger';
    if (sol.weapon) {
      delete sol.weapon;
      s.armory.reiter = (s.armory.reiter ?? 0) + 1;
    }
  }
  for (const b of s.buildings) {
    const t = b.training;
    if (!t || t.horse === undefined) continue;
    if (t.kind !== 'reiter' || !s.horses.some((h) => h.id === t.horse && h.rider === undefined)) delete t.horse;
  }
}

/** Erfahrung in einem Beruf */
export const expIn = (p: Identity | undefined, k: JobKind): number => p?.exp?.[k] ?? 0;
const totalExp = (p: Identity): number => Object.values(p.exp ?? {}).reduce((n: number, e) => n + (e ?? 0), 0);

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
/** Liste von Feldern [x, z] aus einem alten Spielstand; Ungültiges fällt weg */
const cellPairs = (list: unknown): [number, number][] =>
  Array.isArray(list) ? list.filter((f: unknown) => Array.isArray(f) && f.length === 2 && isNum(f[0]) && isNum(f[1])).map(([x, z]: [number, number]) => [x, z]) : [];
/** „zum Krieger“, „zur Bogenschützin“, „zum Reiter“ */
const toTroop = (k: TroopKind, f?: boolean): string => (f ? `zur ${titleFor(TROOPS[k].name, true)}` : `zum ${k === 'bogner' ? 'Bogenschützen' : TROOPS[k].name}`);
/** „zum Kämpfer“, „zur Meisterschützin“ */
const toRank = (k: TroopKind, rank: number, f?: boolean): string => {
  const def = TROOPS[k].ranks[rank];
  return f ? `zur ${titleFor(def.name, true)}` : `zum ${def.dative}`;
};
const troopKind = (k: unknown): TroopKind => (k === 'bogner' || k === 'reiter' ? k : 'krieger');

/** Laufender Kampf aus einem geladenen Spielstand; Soldaten, die es nicht mehr gibt, fallen weg */
function normalizeBattle(o: any, army: SoldierData[]): BattleData | null {
  if (!o || typeof o !== 'object' || typeof o.place !== 'string' || !isTarget(placeById(o.place)) || !isNum(o.seed) || !isNum(o.start) || !isNum(o.dur) || !Array.isArray(o.troops)) return null;
  const ids = new Set(army.map((a) => a.id));
  const troops: TroopData[] = o.troops
    .filter((t: any) => t && ids.has(t.soldier) && isNum(t.x) && isNum(t.z) && isNum(t.rank))
    .map((t: TroopData) => ({ soldier: t.soldier, kind: troopKind(t.kind), rank: t.rank, ...(isNum(t.horse) ? { horse: t.horse } : {}), ...(t.weapon ? { weapon: true } : {}), ...(t.ladder && troopKind(t.kind) === 'krieger' ? { ladder: true } : {}), x: t.x, z: t.z }));
  if (!troops.length) return null;
  const fallen = Array.isArray(o.fallen) ? o.fallen.filter((id: unknown) => troops.some((t) => t.soldier === id)) : [];
  // Rammböcke gibt es seit Version 0.0.22
  const rams = Array.isArray(o.rams) ? o.rams.filter((r: any) => r && isNum(r.x) && isNum(r.z)).slice(0, SIEGE.rammbock.max).map((r: any) => ({ x: r.x, z: r.z })) : [];
  const siege = rams.length ? { rams, ramsLeft: isNum(o.ramsLeft) ? Math.max(0, Math.min(rams.length, Math.floor(o.ramsLeft))) : 0, holes: isNum(o.holes) ? Math.max(0, Math.floor(o.holes)) : 0 } : {};
  return { place: o.place, seed: o.seed, start: o.start, dur: Math.max(0, o.dur), troops, won: !!o.won, fallen, slain: isNum(o.slain) ? o.slain : 0, ...(o.sea ? { sea: true as const } : {}), ...siege };
}

const isShipKind = (k: unknown): k is ShipKind => typeof k === 'string' && k in SHIPS;
/** „keinen Wein“, „kein Salz“, „keine Gewürze“ */
const NONE: Record<LuxuryKey, string> = { wine: 'keinen Wein', salt: 'kein Salz', spice: 'keine Gewürze' };

/** Vertrauen der fernen Städte aus einem geladenen Spielstand */
function normalizeTrust(o: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!o || typeof o !== 'object') return out;
  for (const [id, n] of Object.entries(o as Record<string, unknown>)) {
    if (isSeaPlace(placeById(id)) && isNum(n)) out[id] = Math.max(0, Math.min(TRADE.maxTrust, Math.floor(n)));
  }
  return out;
}

/** Rammböcke und Sturmleitern im Dorf aus einem geladenen Spielstand */
function normalizeSiege(o: any): Partial<Record<SiegeKind, number>> {
  const out: Partial<Record<SiegeKind, number>> = {};
  if (!o || typeof o !== 'object') return out;
  for (const k of SIEGE_ORDER) if (isNum(o[k]) && o[k] > 0) out[k] = Math.min(SIEGE[k].max, Math.floor(o[k]));
  return out;
}

/** Das laufende Fest aus einem geladenen Spielstand, oder null */
function normalizeFeast(o: any): FeastData | null {
  if (!o || typeof o !== 'object' || !(typeof o.kind === 'string' && o.kind in FEASTS) || !isNum(o.start) || !isNum(o.until)) return null;
  return { kind: o.kind as FeastKind, start: o.start, until: o.until };
}

/** Eine Handelsfahrt aus einem geladenen Spielstand, oder undefined */
function normalizeTrade(o: any): TradeTrip | undefined {
  if (!o || typeof o !== 'object' || !o.sell || typeof o.sell !== 'object') return undefined;
  const count = (n: unknown) => (isNum(n) ? Math.max(0, Math.floor(n)) : 0);
  const buy: Partial<Record<LuxuryKey, number>> = {};
  for (const k of LUXURY_KEYS) if (count(o.buy?.[k]) > 0) buy[k] = count(o.buy[k]);
  return { sell: { furs: count(o.sell.furs), wood: count(o.sell.wood) }, buy, gold: count(o.gold), value: count(o.value), ...(o.done ? { done: true } : {}) };
}

/** Schiffe aus einem geladenen Spielstand */
function normalizeShips(o: unknown): ShipData[] {
  const out: ShipData[] = [];
  if (!Array.isArray(o)) return out;
  for (const sh of o) {
    if (!sh || !isNum(sh.id) || !isShipKind(sh.kind) || out.some((q) => q.id === sh.id)) continue;
    const kind: ShipKind = sh.kind;
    out.push({ id: sh.id, kind, name: typeof sh.name === 'string' && sh.name ? sh.name : SHIPS[kind].name });
  }
  return out;
}

/** Bestellte Schiffe aus einem geladenen Spielstand */
function normalizeShipyard(o: unknown): ShipOrder[] {
  if (!Array.isArray(o)) return [];
  return o
    .filter((q) => q && (isShipKind(q.kind) || isSiegeKind(q.kind)))
    .map((q) => ({ kind: q.kind as ShipKind | SiegeKind, work: isNum(q.work) ? Math.max(0, Math.min(yardDef(q.kind).steps - 1, Math.floor(q.work))) : 0 }));
}

/** Die Flotte auf See aus einem geladenen Spielstand, oder null */
function normalizeFleet(o: any, ships: ShipData[], army: SoldierData[], battle: BattleData | null): FleetData | null {
  if (!o || typeof o !== 'object' || typeof o.place !== 'string' || !isSeaPlace(placeById(o.place))) return null;
  if (!isNum(o.depart) || !isNum(o.sail) || !Array.isArray(o.ships) || !Array.isArray(o.soldiers)) return null;
  const own = o.ships.filter((id: unknown) => ships.some((sh) => sh.id === id));
  if (!own.length) return null;
  const soldiers = o.soldiers.filter((id: unknown) => army.some((a) => a.id === id));
  const f: FleetData = { place: o.place, ships: own, soldiers, depart: o.depart, sail: Math.max(0, o.sail) };
  const trade = normalizeTrade(o.trade);
  if (trade) f.trade = trade;
  if (isNum(o.rams) && o.rams > 0) f.rams = Math.min(SIEGE.rammbock.max, Math.floor(o.rams));
  if (isNum(o.back)) f.back = o.back;
  // Eine Handelsfahrt steht von Anfang an fest
  else if (trade) f.back = o.depart + 2 * f.sail + TRADE.stayMs;
  // Ohne laufenden Kampf steht die Heimkehr fest: gleich nach der Ankunft wieder zurück
  else if (battle?.place !== o.place) f.back = o.depart + 2 * f.sail;
  return f;
}

/** Laufender Überfall aus einem geladenen Spielstand, oder null */
function normalizeRaid(o: any, army: SoldierData[]): RaidData | null {
  if (!o || typeof o !== 'object' || (o.phase !== 'warn' && o.phase !== 'fight') || !isNum(o.at) || !isNum(o.seed)) return null;
  if (!o.entry || !isNum(o.entry.x) || !isNum(o.entry.z) || !Array.isArray(o.band)) return null;
  const band = o.band.filter((k: unknown): k is RaiderKind => typeof k === 'string' && k in RAIDERS);
  if (!band.length) return null;
  const ids = new Set(army.map((a) => a.id));
  const troops = Array.isArray(o.troops)
    ? o.troops.filter((t: any) => t && ids.has(t.soldier) && isNum(t.x) && isNum(t.z)).map((t: { soldier: number; x: number; z: number }) => ({ soldier: t.soldier, x: t.x, z: t.z }))
    : [];
  return {
    phase: o.phase,
    at: o.at,
    seed: o.seed,
    entry: { x: Math.floor(o.entry.x), z: Math.floor(o.entry.z) },
    side: o.side === 'ost' ? 'ost' : 'sued',
    band,
    ...(o.phase === 'fight' ? { troops } : {}),
  };
}

/** Weltkarte aus einem geladenen Spielstand; ältere Stände (vor Version 0.0.9) haben noch keine */
function normalizeMap(o: any): MapState {
  const m = o && typeof o === 'object' ? o : {};
  const ids = (list: unknown): string[] =>
    Array.isArray(list) ? [...new Set(list.filter((id): id is string => typeof id === 'string' && id !== HOME_PLACE.id && !!placeById(id)))] : [];
  const t = m.scout;
  // Weg um fremde Orte herum (seit Version 0.0.13); ältere Reisen gehen geradeaus
  const route = (r: unknown): { route?: Vec2[] } => {
    if (!Array.isArray(r) || r.length < 2 || !r.every((p) => p && isNum(p.x) && isNum(p.z))) return {};
    return { route: r.map((p: Vec2) => ({ x: p.x, z: p.z })) };
  };
  // Kundschafter mit Namen, Pferd und Sichtweite gibt es seit Version 0.0.17; ältere Reisen enden wie bisher
  const scout: ScoutTrip | null =
    t && isNum(t.x) && isNum(t.z) && isNum(t.start) && isNum(t.out)
      ? {
          x: t.x,
          z: t.z,
          start: t.start,
          out: Math.max(0, t.out),
          seen: !!t.seen,
          carry: ids(t.carry),
          ...route(t.route),
          ...(isNum(t.who) ? { who: t.who } : {}),
          ...(isNum(t.horse) ? { horse: t.horse } : {}),
          ...(isNum(t.sight) && t.sight > 0 ? { sight: t.sight } : {}),
          ...(isNum(t.trail) && t.trail > 0 ? { trail: t.trail } : {}),
        }
      : null;
  // Pferdeknechte gibt es seit Version 0.0.16
  const c = m.catch;
  const herd = c && typeof c.place === 'string' ? placeById(c.place) : undefined;
  const trip: CatchTrip | null =
    c && isHerd(herd) && isNum(c.start) && isNum(c.out)
      ? {
          place: herd.id,
          start: c.start,
          out: Math.max(0, c.out),
          route: route(c.route).route ?? [{ x: HOME_PLACE.x, z: HOME_PLACE.z }, { x: herd.x, z: herd.z }],
          ...(Array.isArray(c.who) ? { who: [...new Set<number>(c.who.filter(isNum))] } : {}),
          ...(isNum(c.max) && c.max >= 0 ? { max: Math.floor(c.max) } : {}),
        }
      : null;
  return {
    opened: !!m.opened,
    seen: Array.isArray(m.seen) ? m.seen.filter((a: unknown): a is Strip => Array.isArray(a) && a.length === 5 && a.every(isNum)).map((a: Strip) => [...a] as Strip) : [],
    known: ids(m.known),
    looted: ids(m.looted),
    viewed: ids(m.viewed),
    // Bis Version 0.0.19 waren besiegte Orte nur eine halbe Stunde geplündert („raided“); jetzt bleiben sie besiegt
    conquered: [
      ...new Set([...ids(m.conquered), ...ids(Object.entries(m.raided && typeof m.raided === 'object' ? m.raided : {}).filter(([, t]) => isNum(t)).map(([id]) => id))]),
    ].filter((id) => isTarget(placeById(id))),
    scout,
    catch: trip,
    shy: Object.fromEntries(Object.entries(m.shy && typeof m.shy === 'object' ? m.shy : {}).filter(([id, t]) => isHerd(placeById(id)) && isNum(t))) as Record<string, number>,
    // Seit Version 0.0.17
    news: Array.isArray(m.news) ? [...new Set<NewsKind>(m.news.filter((n: unknown) => n === 'scout' || n === 'catch' || n === 'spoils'))] : [],
    // Seit Version 0.0.19
    spoils: normalizeSpoils(m.spoils),
  };
}

/** Beute, die noch an Kampforten liegt, aus einem geladenen Spielstand */
function normalizeSpoils(o: unknown): Record<string, SpoilPile[]> {
  const out: Record<string, SpoilPile[]> = {};
  if (!o || typeof o !== 'object') return out;
  for (const [id, list] of Object.entries(o as Record<string, unknown>)) {
    if (!isTarget(placeById(id)) || !Array.isArray(list)) continue;
    const piles = list
      .filter((q: any) => q && SPOILS.order.includes(q.k) && isNum(q.n) && q.n >= 1 && isNum(q.x) && isNum(q.z))
      .slice(0, SPOILS.maxPiles)
      .map((q: any): SpoilPile => ({ k: q.k, n: Math.floor(q.n), x: q.x, z: q.z }));
    if (piles.length) out[id] = piles;
  }
  return out;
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
  /** Soldaten: wohnen in der Kaserne und üben auf den Übungsplätzen */
  readonly soldiers: Villager[] = [];
  /** Bewohner auf dem Weg zur Kaserne, wo sie ausgebildet werden */
  readonly recruits: Villager[] = [];
  readonly now: () => number;
  private readonly random: () => number;
  private readonly storage: KeyValueStore | null;
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private readonly busyTrees = new Set<number>();
  private readonly busyFields = new Set<number>();
  /** Randfelder am Waldrand (die Bäume der Karte stehen fest, deshalb nur einmal gesucht) */
  private forestCells: Cell[] | null = null;
  /** Wasserfelder, an denen gerade ein Fischer angelt (x * Größe + z) */
  private readonly busyWater = new Set<number>();
  private readonly busyRocks = new Set<number>();
  private readonly grid: PathGrid;
  /** Wie grid, nur dürfen Soldaten zusätzlich über Übungsplätze gehen */
  private readonly soldierGrid: PathGrid;
  private bid: number[][] = [];
  private path: boolean[][] = [];
  private fence: boolean[][] = [];
  /** Zaunfelder mit Tor */
  private gate: boolean[][] = [];
  private villagerSeq = 1;
  /** Der Überfall, der gerade im Dorf tobt (nur im Kampf; die Grafik liest daraus) */
  raidSim: RaidSim | null = null;
  /** Letzter Aufruf von update (für Überfälle: Lange Pausen gelten wie neu geöffnet) */
  private lastTick = 0;
  private slowAcc = 0;
  /** Für welche Fahrt die Ankunft schon gemeldet ist (Ort und Abfahrt) */
  private landed = '';
  private saveAcc = 0;
  private eatAcc = 0;
  private wasHungry = false;
  /** Wie lange schon niemand mehr etwas zu essen hat (nur während das Spiel offen ist) */
  private hungerMs = 0;
  /** Wie lange schon wieder genug Nahrung da ist, damit Fortgezogene zurückkehren */
  private returnMs = 0;
  /** Wie lange schon ein Wohnhaus leer steht, weil sein Soldat gefallen ist */
  private newcomerMs = 0;
  /** Wie lange die Pferde schon nichts zu fressen haben (nur während das Spiel offen ist) */
  private horseHungerMs = 0;
  private lastFullToast = -Infinity;
  /** Bewohner ohne Lohn, über die schon eine Meldung kam */
  private readonly unpaidShown = new Set<number>();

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
      // Über Zäune steigen sie nur, wenn es nicht anders geht; durch ein Tor gehen sie wie über die Wiese
      cost: (x, z) => (this.fence[x][z] && !this.gate[x][z] ? FENCE.climb : this.path[x][z] ? 1 / TIMING.pathBonus : 1),
    };
    this.soldierGrid = { ...this.grid, walkable: (x, z) => this.walkable(x, z) || this.isYard(x, z) };
    const loaded = this.load();
    this.state = loaded ?? freshState(this.now());
    this.rebuild();
    // Alte Spielstände (vor Version 0.2) hatten kein Lager: eines schenken
    if (loaded && !this.countOf('lager')) this.giftStorage();
    // Räuber kommen nur, während gespielt wird: frühestens eine Weile nach dem Öffnen
    if (loaded) this.raidPause(this.now());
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
  hasFence(x: number, z: number): boolean {
    return this.inBounds(x, z) && this.fence[x][z];
  }

  /** Steht auf diesem Zaunfeld ein Tor? */
  hasGate(x: number, z: number): boolean {
    return this.inBounds(x, z) && this.gate[x][z];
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
  /** Frei zum Bauen: kein Wasser, Fels, Gebäude, Weg, Zaun oder lebender Baum */
  tileFree(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const t = this.world.tiles[x][z];
    return !t.water && !(t.rock >= 0 && this.rockAlive(t.rock)) && !this.bid[x][z] && !this.path[x][z] && !this.fence[x][z] && !(t.tree >= 0 && this.treeAlive(t.tree));
  }
  /** Begehbar für Bewohner: wie frei, aber Wege sind erlaubt */
  walkable(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const t = this.world.tiles[x][z];
    return !t.water && !(t.rock >= 0 && this.rockAlive(t.rock)) && !this.bid[x][z] && !(t.tree >= 0 && this.treeAlive(t.tree));
  }
  /** Ist auf diesen Feldern Platz für das Gebäude (ohne die Regel mit dem Weg)? */
  fits(type: BuildingType, x: number, z: number, rot = 0): boolean {
    const d = footprint(type, rot);
    for (let i = 0; i < d.w; i++) for (let j = 0; j < d.h; j++) if (!this.tileFree(x + i, z + j)) return false;
    return true;
  }
  /** Grenzt das Gebäude an dieser Stelle mit einer Seite direkt an einen Weg? */
  touchesPath(type: BuildingType, x: number, z: number, rot = 0): boolean {
    const d = footprint(type, rot);
    const at = (tx: number, tz: number) => this.inBounds(tx, tz) && this.path[tx][tz];
    for (let i = 0; i < d.w; i++) if (at(x + i, z - 1) || at(x + i, z + d.h)) return true;
    for (let j = 0; j < d.h; j++) if (at(x - 1, z + j) || at(x + d.w, z + j)) return true;
    return false;
  }
  /** Grenzt das Gebäude an dieser Stelle mit einer Seite direkt an Wasser? */
  touchesWater(type: BuildingType, x: number, z: number, rot = 0): boolean {
    const d = footprint(type, rot);
    const at = (tx: number, tz: number) => this.inBounds(tx, tz) && this.world.tiles[tx][tz].water;
    for (let i = 0; i < d.w; i++) if (at(x + i, z - 1) || at(x + i, z + d.h)) return true;
    for (let j = 0; j < d.h; j++) if (at(x - 1, z + j) || at(x + d.w, z + j)) return true;
    return false;
  }
  /** Freie Felder direkt an einem Weg (own: die Felder dieses Gebäudes zählen als frei) */
  pathSideCells(own = 0): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    const at = (tx: number, tz: number) => this.inBounds(tx, tz) && this.path[tx][tz];
    for (let x = 0; x < this.size; x++) {
      for (let z = 0; z < this.size; z++) {
        if (!this.tileFree(x, z) && !(own && this.bid[x][z] === own)) continue;
        if (at(x - 1, z) || at(x + 1, z) || at(x, z - 1) || at(x, z + 1)) out.push({ x, z });
      }
    }
    return out;
  }
  /**
   * Liegt diese Reihe direkt an der Bergwand? Die Bergwand begrenzt das Dorf oben (Norden):
   * Wer in der obersten Reihe steht, lehnt mit der Rückseite am Fels.
   */
  atCliff(z: number): boolean {
    return z === 0;
  }
  /** Freie Felder direkt an der Bergwand (für die Hinweise beim Bauen der Mine) */
  cliffCells(own = 0): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (let x = 0; x < this.size; x++) if (this.tileFree(x, 0) || (own && this.bid[x][0] === own)) out.push({ x, z: 0 });
    return out;
  }
  /** Warum das Gebäude hier nicht stehen kann, oder null, wenn es passt */
  placeBlocker(type: BuildingType, x: number, z: number, rot = 0): string | null {
    if (!this.fits(type, x, z, rot)) return 'Hier ist kein Platz.';
    if (BUILDINGS[type].shore && !this.touchesWater(type, x, z, rot)) return shoreRule(type);
    if (BUILDINGS[type].cliff && rot !== 0) return cliffTurn(type);
    if (BUILDINGS[type].cliff && !this.atCliff(z)) return cliffRule(type);
    if (!this.touchesPath(type, x, z, rot)) return PATH_RULE;
    return null;
  }
  /** Gebäude stehen auf freien Feldern und direkt an einem Weg */
  canPlace(type: BuildingType, x: number, z: number, rot = 0): boolean {
    return this.placeBlocker(type, x, z, rot) === null;
  }
  /** Warum ein Gebäude nicht hierhin verschoben werden kann, oder null. Seine eigenen Felder zählen als frei. */
  moveBlocker(id: number, x: number, z: number, rot?: number): string | null {
    const b = this.getBuilding(id);
    if (!b) return 'Hier ist kein Platz.';
    const r = rot ?? b.rot;
    const d = footprint(b.type, r);
    for (let i = 0; i < d.w; i++) {
      for (let j = 0; j < d.h; j++) {
        const tx = x + i;
        const tz = z + j;
        if (!(this.inBounds(tx, tz) && this.bid[tx][tz] === id) && !this.tileFree(tx, tz)) return 'Hier ist kein Platz.';
      }
    }
    if (BUILDINGS[b.type].shore && !this.touchesWater(b.type, x, z, r)) return shoreRule(b.type);
    if (BUILDINGS[b.type].cliff && r !== 0) return cliffTurn(b.type);
    if (BUILDINGS[b.type].cliff && !this.atCliff(z)) return cliffRule(b.type);
    if (!this.touchesPath(b.type, x, z, r)) return PATH_RULE;
    return null;
  }
  /** Kann ein Gebäude hierhin verschoben (und gedreht) werden? */
  canMove(id: number, x: number, z: number, rot?: number): boolean {
    return this.moveBlocker(id, x, z, rot) === null;
  }

  /* ---------------- Abfragen: Rohstoffe und Lager ---------------- */

  /** Wie viel von einem Rohstoff ins Lager passt */
  capacity(k: ResKey): number {
    if (k === 'gold') return Infinity;
    const lager = bestLevel(this.state, 'lager');
    // Wein, Salz und Gewürze haben im Lager ihren eigenen, kleineren Platz
    if (isLuxury(k)) return lager ? atLevel(LUXURY.store, lager) : LUXURY.base;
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
    const values = MARKET[side][k];
    // Felle kauft man nicht: Für 1 Gold gibt es keine
    return values ? atLevel(values, Math.max(1, this.marketLevel())) : Infinity;
  }
  /** Lässt sich diese Ware am Markt kaufen? (Felle nicht, die bringt nur der Jäger) */
  buyable(k: TradeKey): boolean {
    return !!MARKET.buy[k];
  }
  /** Lässt sich so oft (je 1 Gold) verkaufen? */
  canSell(k: TradeKey, lots = 1): boolean {
    return this.marketLevel() > 0 && lots > 0 && this.state.res[k] >= lots * this.rate(k, 'sell');
  }
  /** Lässt sich so oft (je 1 Gold) kaufen, und passt die Ware ins Lager? */
  canBuy(k: TradeKey, lots = 1): boolean {
    return this.buyable(k) && this.marketLevel() > 0 && lots > 0 && this.state.res.gold >= lots && this.state.res[k] + lots * this.rate(k, 'buy') <= this.capacity(k);
  }
  /** So oft lässt sich gerade höchstens verkaufen (je 1 Gold) */
  maxSell(k: TradeKey): number {
    return this.marketLevel() ? Math.floor(this.state.res[k] / this.rate(k, 'sell')) : 0;
  }
  /** So oft lässt sich gerade höchstens kaufen: so viel Gold da ist und ins Lager passt */
  maxBuy(k: TradeKey): number {
    if (!this.marketLevel() || !this.buyable(k)) return 0;
    const room = Math.floor(Math.max(0, this.capacity(k) - this.state.res[k]) / this.rate(k, 'buy'));
    return Math.max(0, Math.min(this.state.res.gold, room));
  }

  /** Wer mitisst: Bewohner und Soldaten (Baumeister essen nicht mit) */
  eaters(): number {
    return this.villagers.length + this.soldiers.length;
  }
  /** Nahrungsverbrauch aller Bewohner, Soldaten und Pferde pro Minute */
  foodPerMinute(): number {
    return this.eaters() * FOOD.perVillagerPerMin + this.homeHorses().length * HORSES.food;
  }
  /** Ohne Nahrung arbeiten und laufen die Bewohner langsamer, Soldaten üben nicht */
  isHungry(): boolean {
    return this.eaters() > 0 && this.state.res.food <= 0;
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
    return this.walkers().filter((v) => v.house === id && v.inside).length;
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
    if (b.type === 'kaserne' && b.training) {
      return { short: 'Ausbildung läuft', long: 'In der Kaserne wird gerade ein Soldat ausgebildet. Warte, bis er fertig ist, und entlasse dann alle Soldaten.' };
    }
    if (b.type === 'kaserne' && this.state.army.length) {
      return { short: 'Soldaten wohnen hier', long: 'In der Kaserne wohnen Soldaten. Entlasse sie zuerst, dann kannst du sie abreißen.' };
    }
    if (b.type === 'stall' && this.state.horses.length) {
      return { short: 'Pferde wohnen hier', long: 'Im Stall stehen Pferde. Entlasse zuerst ihre Reiter und lass die Pferde frei.' };
    }
    if (b.type === 'stall' && this.state.map.catch) {
      return { short: 'Pferdeknechte unterwegs', long: 'Deine Pferdeknechte bringen gleich Pferde. Warte, bis sie zurück sind.' };
    }
    if (b.type === 'schmiede' && this.state.forge.length) {
      return { short: 'Waffen bestellt', long: 'In der Schmiede sind noch Waffen bestellt. Warte, bis sie fertig sind, oder bestelle sie ab.' };
    }
    if (b.type === 'spaeherturm' && this.state.map.scout?.who !== undefined) {
      return { short: 'Kundschafter unterwegs', long: 'Dein Kundschafter ist auf der Weltkarte unterwegs. Warte, bis er zurück ist.' };
    }
    if (b.type === 'hafen' && this.state.fleet) return { short: 'Flotte auf See', long: 'Deine Flotte ist auf See. Warte, bis sie zurück im Hafen ist.' };
    if (b.type === 'hafen' && (this.state.ships.length || this.state.shipyard.length)) {
      return { short: 'Schiffe liegen hier', long: 'Im Hafen liegen Schiffe oder sind welche bestellt. Ohne Hafen hätten sie keinen Liegeplatz.' };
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
    return b.type === 'haus' && b.done ? Math.max(0, atLevel(EFFECTS.houseVillagers, b.level) - (b.away ?? 0) - (b.vacant ?? 0)) : 0;
  }
  /** Bewohner eines Wohnhauses, die gerade Soldat sind oder ausgebildet werden */
  draftedFrom(houseId: number): number {
    const k = this.barracks();
    return this.state.army.filter((sol) => sol.house === houseId).length + (k?.training?.house === houseId ? 1 : 0);
  }
  /** Bewohner eines Wohnhauses, die für dich arbeiten (ohne Soldaten) */
  workersOf(b: BuildingData): number {
    return Math.max(0, this.residentsOf(b) - this.draftedFrom(b.id));
  }

  /* ---------------- Abfragen: Kaserne und Soldaten ---------------- */

  /** Die Kaserne (es gibt höchstens eine) */
  barracks(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'kaserne');
  }
  /** Platz für Soldaten; 0 ohne fertige Kaserne */
  armyCapacity(): number {
    const k = this.barracks();
    return k?.done ? atLevel(ARMY.capacity, k.level) : 0;
  }
  /** Kampfkraft aller Soldaten */
  armyPower(): number {
    return armyPower(this.state);
  }
  /** Soldaten je Rang (Index wie RANKS), auf Wunsch nur einer Truppenart */
  rankCounts(kind?: TroopKind): number[] {
    const counts = RANKS.map(() => 0);
    for (const sol of this.state.army) if (!kind || sol.kind === kind) counts[Math.min(sol.rank, counts.length - 1)]++;
    return counts;
  }
  /** Ist dieser Soldat gerade im Kampf (oder mit der Flotte auf See)? */
  inBattle(soldier: number): boolean {
    return !!this.state.battle?.troops.some((t) => t.soldier === soldier) || this.atSea(soldier);
  }
  /** Ist dieser Soldat mit der Flotte unterwegs (hin, dort oder auf der Heimfahrt)? */
  atSea(soldier: number): boolean {
    return !!this.state.fleet?.soldiers.includes(soldier);
  }
  /** Wo ein Soldat gerade ist, der nicht im Dorf ist: „auf See“, solange die Flotte segelt, sonst „im Kampf“ */
  awayWord(soldier: number): string {
    return this.atSea(soldier) && this.fleetPhase() !== 'there' ? 'auf See' : 'im Kampf';
  }
  /** Verteidigt dieser Soldat gerade das Dorf gegen Räuber? */
  inRaid(soldier: number): boolean {
    const r = this.state.raid;
    return r?.phase === 'fight' && !!r.troops?.some((t) => t.soldier === soldier);
  }
  /** Soldaten, die zu Hause sind und in den Kampf ziehen können */
  readyTroops(): SoldierData[] {
    return this.state.army.filter((sol) => !this.inBattle(sol.id) && !this.inRaid(sol.id));
  }
  trainMs(b: BuildingData): number {
    return atLevel(ARMY.trainMs, b.level);
  }
  trainProgress(b: BuildingData, now = this.now()): number {
    return b.training ? Math.max(0, Math.min(1, (now - b.training.start) / this.trainMs(b))) : 0;
  }
  trainRemainingMs(b: BuildingData, now = this.now()): number {
    return b.training ? Math.max(0, b.training.start + this.trainMs(b) - now) : 0;
  }
  /** Warum gerade kein Soldat ausgebildet werden kann, oder null */
  trainBlocker(b: BuildingData, kind: TroopKind = 'krieger'): Blocker | null {
    if (!b.done) return { short: 'Wird gebaut', long: 'Die Kaserne wird noch gebaut.' };
    const need = TROOPS[kind].minLevel;
    if (b.level < need) {
      return { short: `Ab Kaserne Stufe ${need}`, long: `${TROOPS[kind].plural} bildest du erst ab Kaserne Stufe ${need} aus. Werte deine Kaserne auf.` };
    }
    if (TROOPS[kind].horse) {
      const stall = this.stall();
      if (!stall?.done) {
        const when = this.state.level < BUILDINGS.stall.level ? ` (ab Level ${BUILDINGS.stall.level})` : '';
        return { short: 'Braucht einen Stall', long: `Jeder Reiter braucht ein Pferd aus dem Stall. Baue zuerst einen Stall${when}.` };
      }
      if (!this.freeHorses().length) {
        const steed = this.scoutSteed() ? ' Das Späherpferd bleibt für deinen Kundschafter.' : '';
        return {
          short: 'Kein freies Pferd',
          long: this.state.horses.length ? `Alle Pferde im Stall sind schon vergeben.${steed} Fange auf der Weltkarte neue Wildpferde.` : 'Im Stall steht noch kein Pferd. Fange auf der Weltkarte Wildpferde.',
        };
      }
    }
    if (b.training) return { short: 'Ausbildung läuft', long: 'In der Kaserne wird gerade ein Soldat ausgebildet. Warte, bis er fertig ist.' };
    const cap = this.armyCapacity();
    if (this.state.army.length >= cap) {
      const more = this.nextUpgrade(b) ? ' Werte sie auf, dann passen mehr hinein.' : '';
      return { short: 'Kaserne voll', long: `In deiner Kaserne ist Platz für ${cap} Soldaten.${more}` };
    }
    if (this.villagers.length <= ARMY.minWorkers) {
      return { short: 'Zu wenig Bewohner', long: `Mindestens ${ARMY.minWorkers} Bewohner müssen weiter für dich arbeiten. Baue mehr Wohnhäuser.` };
    }
    if (!this.helperCount()) return { short: 'Keine Helfer', long: 'Nur Helfer werden Soldat, und alle Bewohner haben einen Beruf. Im Zunfthaus machst du einen wieder zum Helfer.' };
    if (!this.villagers.some((v) => !v.task && !v.job)) return { short: 'Alle beschäftigt', long: 'Alle Helfer sind gerade beschäftigt. Warte, bis einer frei ist.' };
    const cost = TROOPS[kind].cost;
    if (!this.canAfford(cost)) {
      const m = this.missing(cost);
      return { short: `Fehlt: ${m}`, long: `Für die Ausrüstung fehlt dir: ${m}` };
    }
    return null;
  }
  /** Soldaten, die gerade auf diesem Übungsplatz üben (oder auf dem Weg dorthin sind) */
  drillersAt(id: number): number {
    return this.soldiers.filter((v) => v.task?.type === 'drill' && v.task.building === id).length;
  }
  /** Plätze auf einem Übungsplatz */
  drillSpots(b: BuildingData): number {
    return Math.min(DRILL_LAYOUT.length, atLevel(ARMY.drillSpots, b.level));
  }
  /** Gespeicherte Daten zu einer Soldaten-Figur */
  soldierOf(v: Villager): SoldierData | undefined {
    return this.state.army.find((sol) => sol.id === v.soldier);
  }
  /** Hat er genug geübt für den nächsten Rang? Befördert wird er dann gegen Gold. */
  soldierReady(sol: SoldierData): boolean {
    const next = TROOPS[sol.kind].ranks[sol.rank + 1];
    return !!next && sol.drills >= next.drills;
  }
  /** Soldaten, die befördert werden können (genug Übungen, nur das Gold fehlt vielleicht) */
  readySoldiers(): SoldierData[] {
    return this.state.army.filter((sol) => this.soldierReady(sol));
  }
  /** So viele Übungen noch bis zum nächsten Rang; null beim höchsten Rang */
  drillsToNextRank(sol: SoldierData): number | null {
    const next = TROOPS[sol.kind].ranks[sol.rank + 1];
    return next ? Math.max(0, next.drills - sol.drills) : null;
  }
  /** Fortschritt der Übungen bis zum nächsten Rang (0 bis 1); 1 beim höchsten Rang */
  drillProgress(sol: SoldierData): number {
    const ranks = TROOPS[sol.kind].ranks;
    const next = ranks[sol.rank + 1];
    if (!next) return 1;
    const from = ranks[sol.rank]?.drills ?? 0;
    return Math.max(0, Math.min(1, (sol.drills - from) / Math.max(1, next.drills - from)));
  }
  /** Warum dieser Soldat gerade nicht befördert werden kann, oder null */
  promoteSoldierBlocker(sol: SoldierData): Blocker | null {
    const name = sol.name ?? titleFor(TROOPS[sol.kind].name, sol.f);
    const left = this.drillsToNextRank(sol);
    if (left === null) return { short: 'Höchster Rang', long: `${name} hat schon den höchsten Rang.` };
    if (left > 0) {
      const er = sol.f ? 'sie' : 'ihn';
      return { short: `Noch ${left} ${left === 1 ? 'Übung' : 'Übungen'}`, long: `${name} braucht noch ${left} ${left === 1 ? 'Übung' : 'Übungen'} auf dem Übungsplatz. Dann kannst du ${er} befördern.` };
    }
    if (this.atSea(sol.id)) return { short: 'Auf See', long: `${name} ist mit der Flotte unterwegs.` };
    if (this.inBattle(sol.id)) return { short: 'Im Kampf', long: `${name} ist gerade im Kampf.` };
    if (this.inRaid(sol.id)) return { short: 'Verteidigt', long: `${name} verteidigt gerade das Dorf gegen Räuber.` };
    return this.goldBlocker(promoteGold('troop', sol.rank + 1));
  }

  /* ---------------- Abfragen: Stall und Pferde ---------------- */

  /** Der Stall (es gibt höchstens einen) */
  stall(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'stall');
  }
  /** Plätze im Stall; 0 ohne fertigen Stall */
  stallCapacity(): number {
    const b = this.stall();
    return b?.done ? atLevel(HORSES.stalls, b.level) : 0;
  }
  /** Freie Plätze im Stall */
  stallRoom(): number {
    return Math.max(0, this.stallCapacity() - this.state.horses.length);
  }
  /** Pferde ohne Reiter, die auch keinem Reiter in Ausbildung versprochen sind und kein Späherpferd sind; die besten zuerst */
  freeHorses(): HorseData[] {
    const promised = this.barracks()?.training?.horse;
    return this.state.horses.filter((h) => h.rider === undefined && !h.scout && h.id !== promised && !this.horseOut(h.id)).sort((a, c) => c.level - a.level || a.id - c.id);
  }
  /** Das Späherpferd: Darauf reitet nur der Kundschafter */
  scoutSteed(): HorseData | undefined {
    return this.state.horses.find((h) => h.scout);
  }
  /** Warum dieses Pferd gerade nicht zum Späherpferd werden kann, oder null */
  scoutSteedBlocker(h: HorseData): Blocker | null {
    if (h.scout) return null;
    if (!this.state.buildings.some((b) => b.type === 'spaeherturm')) {
      return { short: 'Braucht Späherturm', long: 'Ein Späherpferd braucht einen Kundschafter. Baue zuerst einen Späherturm.' };
    }
    if (h.rider !== undefined) return { short: 'Hat Reiter', long: `${h.name} hat einen Reiter. Nur ein Pferd ohne Reiter kann Späherpferd werden.` };
    if (this.barracks()?.training?.horse === h.id) return { short: 'Versprochen', long: `${h.name} ist einem Reiter in Ausbildung versprochen.` };
    const old = this.scoutSteed();
    if (old && this.horseOut(old.id)) {
      return { short: 'Unterwegs', long: `${old.name} ist gerade mit deinem Kundschafter unterwegs. Wechsle das Späherpferd, wenn er zurück ist.` };
    }
    return null;
  }
  /** Ist dieses Pferd gerade nicht im Stall, weil der Kundschafter darauf reitet? */
  horseOut(id: number): boolean {
    return this.state.map.scout?.horse === id || this.villagers.some((v) => v.mount === id) || this.leavers.some((v) => v.mount === id);
  }
  /** Das Pferd, auf dem dieser Soldat reitet */
  horseOf(soldier: number): HorseData | undefined {
    return this.state.horses.find((h) => h.rider === soldier);
  }
  /** Pferde im Dorf (ohne die, deren Reiter gerade im Kampf ist) */
  homeHorses(): HorseData[] {
    const out = this.state.map.scout?.horse;
    return this.state.horses.filter((h) => h.id !== out && (h.rider === undefined || !this.inBattle(h.rider)));
  }
  /** Warum dieses Pferd gerade nicht verbessert werden kann, oder null */
  horseUpgradeBlocker(h: HorseData): Blocker | null {
    const next = HORSE_LEVELS[h.level];
    if (!next) return { short: 'Bestes Pferd', long: `${h.name} ist schon ein ${HORSE_LEVELS[h.level - 1].name}. Besser wird kein Pferd.` };
    if (this.horseOut(h.id)) return { short: 'Unterwegs', long: `${h.name} ist mit deinem Kundschafter unterwegs.` };
    const stall = this.stall();
    if (!stall?.done) return { short: 'Stall wird gebaut', long: 'Dein Stall wird noch gebaut.' };
    if (stall.level < next.stall) {
      return { short: `Ab Stall Stufe ${next.stall}`, long: `Zum ${next.name} verbesserst du ein Pferd erst ab Stall Stufe ${next.stall}. Werte deinen Stall auf.` };
    }
    if (h.rider !== undefined && this.inBattle(h.rider)) return { short: 'Im Kampf', long: `${h.name} ist mit seinem Reiter im Kampf.` };
    return this.goldBlocker(next.gold);
  }

  /* ---------------- Abfragen: Pferde fangen ---------------- */

  /** Was die Pferdeknechte gerade tun; 'home' = sie sind zu Hause */
  catchPhase(now = this.now()): ScoutPhase {
    const t = this.state.map.catch;
    return t ? catchPhase(t, now) : 'home';
  }
  /** Wo die Pferdeknechte sind; null = zu Hause */
  catchPos(now = this.now()): Vec2 | null {
    const t = this.state.map.catch;
    return t ? catchPos(t, now) : null;
  }
  /** Bis die Pferdeknechte wieder zu Hause sind */
  catchRemainingMs(now = this.now()): number {
    const t = this.state.map.catch;
    return t ? Math.max(0, t.start + catchMs(t) - now) : 0;
  }
  /** Ganze Reise zu einer Herde: hin, einfangen und zurück (mit den Pferdeknechten, die jetzt losziehen würden) */
  catchTripMs(id: string): number {
    const p = placeById(id);
    return isHerd(p) ? catchOutMs(p.x, p.z, this.catchFactor()) * 2 + HORSES.catchMs : 0;
  }
  /** Ganze Dauer der laufenden Reise der Pferdeknechte; 0 = zu Hause */
  catchTotalMs(): number {
    const t = this.state.map.catch;
    return t ? catchMs(t) : 0;
  }
  /** Namen der Pferdeknechte, die gerade unterwegs sind (leer bei älteren Reisen) */
  catchNames(): string[] {
    const ids = this.state.map.catch?.who ?? [];
    return ids.map((id) => this.state.people.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
  }
  /** Pferdeknechte, die jetzt zu einer Herde losziehen würden (alle, die im Dorf sind und Lohn bekommen) */
  catchCrew(): PersonData[] {
    return this.readyFor('pferdeknecht');
  }
  /** So viele Pferde können diese Pferdeknechte nach Hause führen */
  catchLead(crew = this.catchCrew()): number {
    return crew.reduce((n, p) => n + atLevel(HORSES.lead, this.jobRank(p, 'pferdeknecht') + 1), 0);
  }
  /** Faktor auf die Reisezeit: Der erfahrenste Pferdeknecht führt die anderen */
  catchFactor(crew = this.catchCrew()): number {
    return crew.reduce((f, p) => Math.min(f, JOB_RANKS[this.jobRank(p, 'pferdeknecht')].work), 1);
  }
  /** Wie viele Pferde die Pferdeknechte gerade von dieser Herde mitbringen würden */
  catchCount(id: string): number {
    const p = placeById(id);
    return isHerd(p) ? Math.min(p.herd, this.stallRoom(), this.catchLead()) : 0;
  }
  /** Bis zu diesem Zeitpunkt ist eine Herde scheu; 0 = nicht scheu */
  shyUntil(id: string, now = this.now()): number {
    const t = this.state.map.shy[id] ?? 0;
    return t > now ? t : 0;
  }
  /** Warum man bei dieser Herde gerade keine Pferde fangen kann, oder null */
  catchBlocker(id: string): Blocker | null {
    const p = placeById(id);
    if (!this.mapUnlocked() || !this.isKnown(id) || !isHerd(p)) return { short: 'Nicht möglich', long: 'Hier gibt es keine Wildpferde.' };
    const stall = this.stall();
    if (!stall) {
      const when = this.state.level < BUILDINGS.stall.level ? ` (ab Level ${BUILDINGS.stall.level})` : '';
      return { short: 'Braucht einen Stall', long: `Baue zuerst einen Stall in deinem Dorf${when}. Dort wohnen die Pferde, die du fängst.` };
    }
    if (!stall.done) return { short: 'Stall wird gebaut', long: 'Dein Stall wird noch gebaut. Sobald er fertig ist, kannst du Pferde fangen.' };
    if (this.state.map.catch) {
      return { short: 'Unterwegs', long: `Deine Pferdeknechte sind noch unterwegs. In ${formatDuration(this.catchRemainingMs() / 1000)} sind sie zurück.` };
    }
    if (!this.stallRoom()) {
      const cap = this.stallCapacity();
      const more = this.nextUpgrade(stall) ? ' Werte ihn auf, dann passen mehr hinein.' : '';
      return { short: 'Stall voll', long: `In deinem Stall ist Platz für ${cap} Pferde.${more}` };
    }
    const shy = this.shyUntil(id);
    if (shy) return { short: 'Herde ist scheu', long: `Die Pferde sind noch scheu. In ${formatDuration((shy - this.now()) / 1000)} kannst du hier wieder welche fangen.` };
    return this.travelBlocker('pferdeknecht') ?? this.resourceBlocker(HORSES.catchCost);
  }

  /* ---------------- Abfragen: Bewohner und Berufe ---------------- */

  /** Gespeicherte Daten (Name, Beruf) zu einer Bewohner-Figur */
  personOf(v: Villager): PersonData | undefined {
    return v.person === undefined ? undefined : this.state.people.find((p) => p.id === v.person);
  }
  /** Das fertige Zunfthaus (es gibt höchstens eines) */
  guildHall(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'zunfthaus' && b.done);
  }
  /** Fertige Arbeitsstätte eines Berufs (Sägewerk, Mühle …) */
  workplaceOf(k: JobKind): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === JOBS[k].work && b.done);
  }
  /** Plätze für einen Beruf: Es braucht das Zunfthaus und die Arbeitsstätte, deren Stufe zählt */
  jobSlots(k: JobKind): number {
    if (!this.guildHall()) return 0;
    const w = this.workplaceOf(k);
    return w ? atLevel(JOBS[k].slots, w.level) : 0;
  }
  /** Wer gerade diesen Beruf hat (ohne Fortgezogene), die Erfahrensten zuerst */
  jobHolders(k: JobKind): PersonData[] {
    return this.state.people.filter((p) => p.job === k && !p.away).sort((a, c) => expIn(c, k) - expIn(a, k));
  }
  /** Bewohner ohne Beruf, die im Dorf sind */
  helpers(): PersonData[] {
    return this.state.people.filter((p) => !p.job && !p.away);
  }
  /** Stufe im Beruf (Index in JOB_RANKS); sie steigt nur durch einen Aufstieg gegen Gold */
  jobRank(p: PersonData, k: JobKind | undefined = p.job): number {
    return k ? Math.max(0, Math.min(JOB_RANKS.length - 1, p.ranks?.[k] ?? 0)) : 0;
  }
  /** Hat er genug Erfahrung für die nächste Stufe? Aufsteigen kostet dann Gold. */
  jobReady(p: PersonData, k: JobKind | undefined = p.job): boolean {
    if (!k) return false;
    const next = JOB_RANKS[this.jobRank(p, k) + 1];
    return !!next && expIn(p, k) >= next.exp;
  }
  /** Bewohner mit Beruf, die aufsteigen können */
  readyWorkers(): PersonData[] {
    return this.state.people.filter((p) => p.job && !p.away && this.jobReady(p));
  }
  /** Warum dieser Bewohner gerade nicht in seinem Beruf aufsteigen kann, oder null */
  promoteWorkerBlocker(p: PersonData): Blocker | null {
    const k = p.job;
    if (!k) return { short: 'Kein Beruf', long: `${p.name} hat keinen Beruf.` };
    if (!this.guildHall()) return { short: 'Kein Zunfthaus', long: 'Aufsteigen kann man nur im Zunfthaus.' };
    const next = JOB_RANKS[this.jobRank(p, k) + 1];
    if (!next) return { short: 'Ausgelernt', long: `${p.name} hat ausgelernt.` };
    const left = this.worksToNextRank(p, k) ?? 0;
    if (left > 0) {
      const er = p.f ? 'sie' : 'er';
      return { short: `Noch ${left} ${workUnit(k, left)}`, long: `${p.name} braucht noch ${left} ${workUnit(k, left)}. Dann kann ${er} ${titleFor(next.name, p.f)} werden.` };
    }
    if (p.away) return { short: 'Fortgezogen', long: `${p.name} ist gerade nicht im Dorf.` };
    return this.goldBlocker(promoteGold('job', this.jobRank(p, k) + 1));
  }
  /** Fortschritt bis zur nächsten Stufe im Beruf (0 bis 1); 1, wenn ausgelernt */
  jobProgress(p: PersonData, k: JobKind | undefined = p.job): number {
    if (!k) return 0;
    const r = this.jobRank(p, k);
    const next = JOB_RANKS[r + 1];
    if (!next) return 1;
    const from = JOB_RANKS[r].exp;
    return Math.max(0, Math.min(1, (expIn(p, k) - from) / Math.max(1e-6, next.exp - from)));
  }
  /** Faktor auf die Erfahrung (ein besseres Zunfthaus lehrt schneller) */
  learnFactor(): number {
    const hall = this.guildHall();
    return hall ? atLevel(GUILD.learn, hall.level) : 1;
  }
  /** So viele Arbeiten noch bis zur nächsten Stufe; null, wenn ausgelernt */
  worksToNextRank(p: PersonData, k: JobKind | undefined = p.job): number | null {
    if (!k) return null;
    const next = JOB_RANKS[this.jobRank(p, k) + 1];
    if (!next) return null;
    return Math.max(0, Math.ceil((next.exp - expIn(p, k) - 1e-6) / (JOBS[k].exp * this.learnFactor())));
  }
  /** Figur im Dorf (Bewohner, Baumeister oder Soldat) */
  figure(id: number): Villager | undefined {
    return this.villagers.find((v) => v.id === id) ?? this.builders.find((v) => v.id === id) ?? this.soldiers.find((v) => v.id === id);
  }
  /** Name, Beruf, Stufe und Tätigkeit einer Figur, für das Schild beim Antippen */
  figureInfo(id: number): FigureInfo | null {
    const v = this.figure(id);
    if (!v) return null;
    const now = this.now();
    const site = (b: number) => this.getBuilding(b);
    const there = !v.route.length;
    if (v.role === 'builder') {
      const i = this.builders.indexOf(v);
      const b = v.task?.type === 'build' ? site(v.task.building) : undefined;
      const doing = b ? (there ? `${b.done ? 'wertet' : 'baut'} ${BUILDINGS[b.type].name} ${b.done ? 'auf' : ''}`.trim() : 'geht zur Baustelle') : v.inside ? 'ist im Lager' : 'wartet auf den nächsten Bau';
      return { id, name: BUILDER_NAMES[i] ?? `Baumeister ${i + 1}`, title: 'Baumeister', doing };
    }
    if (v.role === 'soldier') {
      const sol = this.soldierOf(v);
      if (!sol) return null;
      const r = sol.rank;
      const ranks = TROOPS[sol.kind].ranks;
      const title = `${titleFor(TROOPS[sol.kind].name, sol.f)} · ${titleFor(ranks[r].name, sol.f)}`;
      const practise = sol.kind === 'bogner' ? 'übt Schießen' : sol.kind === 'reiter' ? 'übt Reiten' : 'übt Kämpfen';
      const ready = this.soldierReady(sol);
      const doing =
        this.state.raid?.phase === 'warn'
          ? 'wartet auf die Räuber'
          : v.task?.type === 'drill'
            ? there
              ? practise
              : 'geht zum Übungsplatz'
            : now < (v.restUntil ?? 0)
              ? v.wounded
                ? 'ist verwundet und ruht sich aus'
                : 'ruht sich aus'
              : ready
                ? 'wartet auf die Beförderung'
                : 'steht vor der Kaserne';
      const next = ranks[r + 1];
      const left = next ? Math.max(0, next.drills - sol.drills) : 0;
      const progress = !next
        ? { value: 1, text: 'Hat ausgelernt' }
        : ready
          ? { value: 1, text: `Bereit: ${titleFor(next.name, sol.f)} für ${promoteGold('troop', r + 1)} Gold`, ready: true }
          : { value: Math.max(0, (sol.drills - ranks[r].drills) / (next.drills - ranks[r].drills)), text: `Noch ${left} ${left === 1 ? 'Übung' : 'Übungen'} bis ${titleFor(next.name, sol.f)}` };
      return { id, name: sol.name ?? titleFor(TROOPS[sol.kind].name, sol.f), title, doing, progress };
    }
    const p = this.personOf(v);
    const k = p?.job;
    const f = p?.f;
    let doing: string;
    const t = v.task;
    if (v.recruit) doing = 'geht zur Kaserne';
    else if (v.leaving) doing = 'zieht fort';
    else if (t?.type === 'chop') doing = there ? 'hackt Holz' : 'geht Holz hacken';
    else if (t?.type === 'mine') doing = there ? 'haut Stein' : 'geht zum Felsen';
    else if (t?.type === 'fish') doing = there ? 'angelt' : 'geht angeln';
    else if (t?.type === 'hunt') doing = there ? 'jagt draußen im Wald' : 'geht auf die Jagd';
    else if (t?.type === 'haul') doing = there ? 'lädt Fleisch und Felle ab' : 'bringt Fleisch und Felle heim';
    else if (t?.type === 'groom') doing = there ? 'striegelt die Pferde' : 'geht zum Stall';
    else if (t?.type === 'dig') doing = there ? 'arbeitet im Stollen' : 'geht zur Mine';
    else if (t?.type === 'forge') doing = there ? 'schmiedet eine Waffe' : 'geht zur Schmiede';
    else if (t?.type === 'shipwork') doing = there ? `baut ${yardDef(this.state.shipyard[0]?.kind ?? 'knarr').a}` : 'geht zum Hafen';
    else if (v.mount !== undefined) doing = 'bringt das Pferd in den Stall';
    else if (t?.type === 'harvest') {
      const bakery = site(t.building)?.type === 'baeckerei';
      doing = there ? (bakery ? 'holt Brot' : 'erntet das Feld') : bakery ? 'geht zur Bäckerei' : 'geht zum Feld';
    } else if (k && p && !this.isPaid(p, now)) doing = 'wartet auf Lohn';
    else if (v.inside) doing = 'ist zu Hause';
    else if (v.entering) doing = 'geht nach Hause';
    else if (k && now < (v.restUntil ?? 0)) doing = 'macht eine Pause';
    else if (k === 'kundschafter') doing = 'wartet auf die nächste Reise';
    else if (k === 'schmied' && !this.state.forge.length) doing = 'wartet auf eine Bestellung';
    else if (k === 'schiffsbauer' && !this.state.shipyard.length) doing = 'wartet auf eine Bestellung';
    else if (k === 'bergmann' && !this.nextOre()) doing = 'wartet: Das Lager ist voll';
    else if (k === 'jaeger' && this.isFull('food') && this.isFull('furs') && !this.marketLevel()) doing = 'wartet: Das Lager ist voll';
    else if (k) doing = 'sucht Arbeit';
    else doing = v.route.length ? 'spaziert durchs Dorf' : 'wartet auf deinen Auftrag';
    const name = p?.name ?? 'Bewohner';
    if (!p || !k) return { id, name, title: titleFor('Helfer', f), doing };
    const r = this.jobRank(p, k);
    const title = `${titleFor(JOBS[k].name, f)} · ${titleFor(JOB_RANKS[r].name, f)}`;
    const next = JOB_RANKS[r + 1];
    const left = this.worksToNextRank(p, k);
    const progress =
      !next || left === null
        ? { value: 1, text: 'Hat ausgelernt' }
        : left === 0
          ? { value: 1, text: `Bereit: ${titleFor(next.name, f)} für ${promoteGold('job', r + 1)} Gold`, ready: true }
          : { value: Math.max(0, Math.min(1, (expIn(p, k) - JOB_RANKS[r].exp) / (next.exp - JOB_RANKS[r].exp))), text: `Noch ${left} ${workUnit(k, left)} bis ${titleFor(next.name, f)}` };
    return { id, name, title, doing, progress };
  }
  /** Warum gerade niemand diesen Beruf bekommen kann */
  jobBlocker(k: JobKind): Blocker | null {
    const def = JOBS[k];
    if (!this.guildHall()) return { short: 'Kein Zunfthaus', long: 'Baue zuerst ein Zunfthaus. Dort vergibst du Berufe.' };
    if (def.level && this.state.level < def.level) {
      return { short: `Ab Level ${def.level}`, long: `${def.plural} gibt es ab Level ${def.level}. Dann schmieden sie Waffen aus Eisen und Kohle.` };
    }
    if (!this.workplaceOf(k)) return { short: `Braucht ${BUILDINGS[def.work].name}`, long: `${def.plural} arbeiten ${def.at.in}. Baue zuerst ${def.at.a}.` };
    const slots = this.jobSlots(k);
    if (this.jobHolders(k).length >= slots) {
      const w = this.workplaceOf(k);
      const more = w && this.nextUpgrade(w) && atLevel(def.slots, w.level + 1) > slots ? ` Werte ${def.at.the} auf, dann gibt es mehr Plätze.` : '';
      return { short: 'Alle Plätze besetzt', long: `Für ${def.plural} gibt es ${slots === 1 ? 'einen Platz' : `${slots} Plätze`}.${more}` };
    }
    if (this.helpers().length <= GUILD.minHelpers) {
      return { short: 'Zu wenig Helfer', long: `Mindestens ${GUILD.minHelpers} Bewohner bleiben Helfer für das, was du antippst. Baue mehr Wohnhäuser.` };
    }
    const p = this.jobCandidate(k);
    const wage = p ? this.wageOf(p, k) : 0;
    if (p && this.state.res.gold < wage) {
      return { short: 'Kein Gold für Lohn', long: `${p.name} bekommt als ${titleFor(def.name, p.f)} ${wage} Gold Lohn für ${WAGE_MINUTES} Minuten. ${this.goldHint()}` };
    }
    return null;
  }

  /** Wer als Nächstes diesen Beruf bekommt: Wer darin schon Erfahrung hat, sonst wer gerade nichts tut */
  private jobCandidate(k: JobKind): PersonData | undefined {
    const busy = (p: PersonData) => Number(!this.villagers.some((v) => v.person === p.id && !v.task));
    return this.helpers().sort((a, c) => expIn(c, k) - expIn(a, k) || busy(a) - busy(c))[0];
  }

  /* ---------------- Lohn ---------------- */

  /** Lohn für die nächsten Minuten, nach der Stufe im Beruf */
  wageOf(p: PersonData, k: JobKind | undefined = p.job): number {
    return k ? atLevel(WAGES.gold, this.jobRank(p, k) + 1) : 0;
  }
  /** Ist sein Lohn gerade bezahlt? */
  isPaid(p: PersonData, now = this.now()): boolean {
    return now < (p.paid ?? 0);
  }
  /** Bewohner mit Beruf im Dorf, die gerade keinen Lohn haben und deshalb nicht arbeiten */
  unpaidWorkers(now = this.now()): PersonData[] {
    return this.state.people.filter((p) => p.job && !p.away && !this.isPaid(p, now));
  }
  /** Lohn aller Bewohner mit Beruf zusammen, je Lohnzeit */
  wageTotal(): number {
    return this.state.people.reduce((n, p) => (p.job && !p.away ? n + this.wageOf(p) : n), 0);
  }
  /** Woher das Gold für den Lohn kommt */
  goldHint(): string {
    if (this.countOf('markt')) return 'Verkaufe Holz, Nahrung oder Stein am Markt.';
    if (this.state.level >= BUILDINGS.markt.level) return 'Baue einen Markt und verkaufe dort Holz, Nahrung oder Stein.';
    return `Ab Level ${BUILDINGS.markt.level} baust du einen Markt und verdienst dort Gold.`;
  }

  /** Einen Lohn zahlen, wenn genug Gold da ist */
  private payWage(p: PersonData, now: number): boolean {
    const wage = this.wageOf(p);
    if (!wage || this.state.res.gold < wage) return false;
    this.state.res.gold -= wage;
    this.state.stats.wages += wage;
    p.paid = now + WAGES.periodMs;
    this.unpaidShown.delete(p.id);
    const v = this.villagers.find((w) => w.person === p.id);
    const home = v && v.inside ? this.homeOf(v) : undefined;
    const at = home ? this.labelAnchor(home) : v ? { x: v.pos.x, y: 1.15, z: v.pos.z } : null;
    if (at) this.emit({ type: 'float', text: `Lohn −${wage} Gold`, at });
    return true;
  }

  /**
   * Ist die bezahlte Zeit um, zahlt das Dorf den nächsten Lohn, die Günstigsten zuerst.
   * Wer leer ausgeht, arbeitet nicht weiter, bis wieder Gold da ist.
   */
  private payWages(now: number): void {
    const due = this.state.people.filter((p) => p.job && !p.away && !this.isPaid(p, now));
    if (!due.length && !this.unpaidShown.size) return;
    const waiting = due.filter((p) => this.unpaidShown.has(p.id));
    for (const p of due.sort((a, c) => this.wageOf(a) - this.wageOf(c))) this.payWage(p, now);
    const unpaid = due.filter((p) => !this.isPaid(p, now));
    // Wer keinen Beruf mehr hat oder fortgezogen ist, wartet nicht mehr auf Lohn
    const ids = new Set(unpaid.map((p) => p.id));
    for (const id of this.unpaidShown) if (!ids.has(id)) this.unpaidShown.delete(id);
    const fresh = unpaid.filter((p) => !this.unpaidShown.has(p.id));
    if (fresh.length) {
      for (const p of fresh) this.unpaidShown.add(p.id);
      const names = listText(fresh.map((p) => p.name));
      this.toast(`Kein Gold für den Lohn: ${names} ${fresh.length === 1 ? 'arbeitet' : 'arbeiten'} nicht weiter, bis du wieder zahlen kannst. ${this.goldHint()}`);
      return;
    }
    const back = waiting.filter((p) => this.isPaid(p, now));
    if (back.length && !unpaid.length) this.toast('Der Lohn ist bezahlt. Alle arbeiten wieder.');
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
      return d.maxCount === 1
        ? { short: 'Schon vorhanden', long: `${d.name}: Davon kannst du nur eins bauen. Werte es stattdessen auf.` }
        : { short: 'Höchstzahl erreicht', long: `${d.plural ?? d.name}: Davon kannst du nur ${d.maxCount} bauen. Werte sie stattdessen auf.` };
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

  /** Fehlen Rohstoffe für etwas, das nicht gebaut wird (Kundschafter, Pferde, Aufstieg)? */
  private resourceBlocker(cost: Cost): Blocker | null {
    if (this.canAfford(cost)) return null;
    const m = this.missing(cost);
    const goldTip = this.state.res.gold < (cost.gold ?? 0) ? ` ${this.goldHint()}` : '';
    return { short: `Fehlt: ${m}`, long: `Dir fehlt: ${m}.${goldTip}` };
  }
  private goldBlocker(gold: number): Blocker | null {
    return this.resourceBlocker({ gold });
  }

  /* ---------------- Abfragen: Mine und Schmiede ---------------- */

  /** Die Mine, wenn es eine gibt (auch im Bau) */
  mine(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'mine');
  }
  /**
   * Welches Erz der nächste Bergmann holt: das knappere, gemessen am Bedarf
   * (MINE.ironPerCoal Eisen auf 1 Kohle). Ist für beide kein Platz mehr, null.
   */
  nextOre(): OreKey | null {
    const room = ORE_KEYS.filter((k) => !this.isFull(k));
    if (room.length < 2) return room[0] ?? null;
    return this.state.res.coal * MINE.ironPerCoal < this.state.res.iron ? 'coal' : 'iron';
  }
  /** Eingang des Stollens: hinten in der Mine, wo sie an der Bergwand lehnt */
  minePortal(b: BuildingData): Vec2 {
    const c = this.centerOf(b);
    const { h } = this.dims(b);
    return { x: c.x, z: c.z - h / 2 + 0.45 };
  }
  /** Bergleute, die gerade im Stollen sind */
  diggers(): Villager[] {
    return this.villagers.filter((v) => v.task?.type === 'dig' && v.inside);
  }
  /** Schmiede, die gerade an einer Waffe arbeiten (oder auf dem Weg dorthin sind) */
  forgingCount(): number {
    return this.villagers.filter((v) => v.task?.type === 'forge').length;
  }
  /** Der Schmied, der gerade am Amboss die erste bestellte Waffe schmiedet, mit Fortschritt (0 bis 1) */
  forging(now = this.now()): { v: Villager; progress: number }[] {
    return this.villagers.filter((v) => v.task?.type === 'forge' && !v.route.length).map((v) => ({ v, progress: this.workProgress(v, now) }));
  }
  /** Fertige Waffen in der Waffenkammer, die auf einen Soldaten warten */
  armoryCount(k: TroopKind): number {
    return this.state.armory[k] ?? 0;
  }
  /** Soldaten dieser Art ohne Eisenwaffe */
  unarmed(k: TroopKind): SoldierData[] {
    return this.state.army.filter((a) => a.kind === k && !a.weapon);
  }
  /** Warum gerade keine Waffe bestellt werden kann, oder null */
  orderBlocker(k: TroopKind): Blocker | null {
    const smithy = this.state.buildings.find((b) => b.type === 'schmiede' && b.done);
    if (!smithy) return { short: 'Braucht Schmiede', long: 'Baue zuerst eine Schmiede.' };
    if (this.state.level < BUILDINGS.mine.level) {
      return { short: `Ab Level ${BUILDINGS.mine.level}`, long: `Waffen gibt es ab Level ${BUILDINGS.mine.level}: Dann holen Bergleute Eisen und Kohle aus der Mine.` };
    }
    if (this.state.forge.length >= FORGE.queue) {
      return { short: 'Genug bestellt', long: `Es sind schon ${FORGE.queue} Waffen bestellt. Warte, bis der Schmied eine fertig hat.` };
    }
    return this.resourceBlocker(WEAPONS[k].cost);
  }
  /** Bestellte Waffen, die noch niemand angefangen hat (nur diese lassen sich abbestellen) */
  openOrders(): number {
    return Math.max(0, this.state.forge.length - this.forgingCount());
  }

  /* ---------------- Abfragen: Bewohner, Erfahrung ---------------- */

  /** Dauer einer Arbeit; wer im Beruf aufgestiegen ist, braucht etwas weniger */
  workDurationMs(task: Task, v?: Villager): number {
    if (task.type === 'drill') {
      const b = this.getBuilding(task.building);
      return atLevel(ARMY.drillMs, b?.level ?? 1);
    }
    const base =
      task.type === 'chop'
        ? TIMING.chopMs
        : task.type === 'mine'
          ? TIMING.mineMs
          : task.type === 'fish'
            ? FISHING.fishMs
            : task.type === 'hunt'
              ? HUNTING.huntMs
              : task.type === 'haul'
                ? HUNTING.unloadMs
            : task.type === 'groom'
              ? HORSES.groomMs
              : task.type === 'dig'
                ? MINE.digMs
                : task.type === 'forge'
                  ? FORGE.forgeMs
                  : task.type === 'shipwork'
                    ? SHIPYARD.workMs
                    : TIMING.harvestMs;
    const skill = v?.job ? (JOB_RANKS[v.jobRank ?? 0]?.work ?? 1) : 1;
    return base * skill * this.bonus('brunnen', EFFECTS.wellWork) * this.toolFactor() * this.feastFactor() * (this.isHungry() ? FOOD.hungerWork : 1);
  }
  /** Steht der Bewohner an seinem Ziel und arbeitet? */
  isWorking(v: Villager): boolean {
    return !!v.task && v.route.length === 0;
  }
  /** 0…1, solange ein Bewohner an seinem Ziel arbeitet */
  workProgress(v: Villager, now = this.now()): number {
    if (!v.task || v.route.length) return 0;
    return Math.min(1, (now - v.workStart) / this.workDurationMs(v.task, v));
  }
  /** Helfer (Bewohner ohne Beruf), die gerade nichts zu tun haben */
  freeVillagers(): number {
    return this.villagers.filter((v) => !v.task && !v.job).length;
  }
  /** Alle Helfer im Dorf, ob beschäftigt oder nicht */
  helperCount(): number {
    return this.villagers.filter((v) => !v.job).length;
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

  /* ---------------- Abfragen: Weltkarte ---------------- */

  mapUnlocked(): boolean {
    return this.state.level >= WORLD_MAP.level;
  }
  /** Entdeckter Ort? Eichenau kennt man immer. */
  isKnown(id: string): boolean {
    if (isSeaPlace(placeById(id))) return this.seaUnlocked();
    return id === HOME_PLACE.id || this.state.map.known.includes(id);
  }
  isLooted(id: string): boolean {
    return this.state.map.looted.includes(id);
  }
  /** Bringt der Kundschafter den Schatz dieses Fundorts gerade nach Hause? */
  isCarried(id: string): boolean {
    return !!this.state.map.scout?.carry.includes(id);
  }
  /** Siegchance der eigenen Armee gegen einen Ort in ganzen Prozent */
  winPercent(id: string): number {
    const p = placeById(id);
    return isTarget(p) ? winPercent(this.armyPower(), p.power) : 0;
  }
  /** Lässt sich dieser Ort gerade aus der Nähe ansehen? */
  canViewSite(id: string): boolean {
    return this.mapUnlocked() && this.isKnown(id) && isTarget(placeById(id));
  }
  /** Hat man diesen Ort schon besiegt? Dann bleibt er besiegt und lässt sich nicht mehr angreifen. */
  isConquered(id: string): boolean {
    return this.state.map.conquered.includes(id);
  }
  /** Millisekunden, bis der laufende Kampf entschieden ist */
  battleRemainingMs(now = this.now()): number {
    const b = this.state.battle;
    return b ? Math.max(0, b.start + b.dur - now) : 0;
  }
  /** Warum man diesen Ort gerade nicht angreifen kann, oder null */
  attackBlocker(id: string): Blocker | null {
    const p = placeById(id);
    if (!this.canViewSite(id) || !isTarget(p)) return { short: 'Nicht möglich', long: 'Diesen Ort kannst du nicht angreifen.' };
    if (this.isConquered(id)) return { short: 'Besiegt', long: `${p.name} hast du schon besiegt. Dort wehrt sich niemand mehr.` };
    const f = this.state.fleet;
    if (f?.trade) {
      // Eine Handelsfahrt hält nur Angriffe übers Meer auf: Es fährt immer nur eine Flotte
      if (isSeaPlace(p)) return { short: 'Flotte auf See', long: `Deine Schiffe sind auf Handelsfahrt nach ${placeById(f.place)?.name ?? 'einer fernen Stadt'}. Warte, bis sie zurück sind.` };
    } else if (f) {
      const where = placeById(f.place)?.name ?? 'einer fernen Stadt';
      const phase = this.fleetPhase();
      if (phase === 'out') return { short: 'Flotte auf See', long: `Deine Flotte segelt gerade nach ${where}. Warte, bis sie zurück ist.` };
      if (phase === 'back') return { short: 'Flotte auf See', long: `Deine Flotte ist auf der Heimfahrt von ${where}. Warte, bis sie zurück ist.` };
    }
    const b = this.state.battle;
    if (b) {
      const where = placeById(b.place)?.name ?? 'einen Ort';
      return { short: 'Kampf läuft', long: b.place === id ? `Deine Truppen kämpfen gerade um ${where}.` : `Deine Truppen kämpfen gerade um ${where}. Warte, bis sie zurück sind.` };
    }
    const raid = this.state.raid;
    if (raid) {
      return raid.phase === 'warn'
        ? { short: 'Räuber kommen', long: 'Räuber sind im Anmarsch: Deine Soldaten bleiben zur Verteidigung im Dorf.' }
        : { short: 'Überfall', long: 'Räuber sind im Dorf: Deine Soldaten verteidigen es gerade.' };
    }
    if (!this.state.army.length) return { short: 'Keine Soldaten', long: 'Du hast noch keine Soldaten. Bilde in der Kaserne welche aus.' };
    if (isSeaPlace(p)) {
      if (!this.harbor()?.done) return { short: 'Braucht Hafen', long: 'Zu fernen Städten kommst du nur mit Schiffen. Baue zuerst einen Hafen.' };
      if (!this.shipsHome().length) return { short: 'Kein Schiff', long: 'Im Hafen liegt noch kein Schiff. Tippe auf den Hafen und bestelle eine Knarr.' };
      return this.resourceBlocker({ food: SEA.food });
    }
    return null;
  }
  /** Alle erkundeten Gebiete, auch das, was der Kundschafter gerade sieht */
  revealStrips(now = this.now()): Strip[] {
    const m = this.state.map;
    const live = m.scout && !m.scout.seen ? tripStrips(m.scout, now) : [];
    return [HOME_STRIP, ...m.seen, ...live];
  }
  isRevealed(x: number, z: number, now = this.now()): boolean {
    return inStrips(x, z, this.revealStrips(now));
  }
  /** Was der Kundschafter gerade tut; 'home' = er ist zu Hause */
  scoutPhase(now = this.now()): ScoutPhase {
    const t = this.state.map.scout;
    return t ? scoutPhase(t, now) : 'home';
  }
  /** Weg, den der Kundschafter zu einem Ziel nehmen würde (um fremde Orte herum) */
  scoutRoute(x: number, z: number): Vec2[] {
    return scoutRoute(x, z);
  }
  /** Weg der laufenden Reise; null = zu Hause */
  scoutTripRoute(): Vec2[] | null {
    const t = this.state.map.scout;
    return t ? tripRoute(t) : null;
  }
  /** Wo der Kundschafter ist; null = zu Hause */
  scoutPos(now = this.now()): Vec2 | null {
    const t = this.state.map.scout;
    return t ? scoutPos(t, now) : null;
  }
  /** Bis der Kundschafter wieder zu Hause ist */
  scoutRemainingMs(now = this.now()): number {
    const t = this.state.map.scout;
    return t ? Math.max(0, t.start + tripMs(t) - now) : 0;
  }
  /** Ganze Reise zu einem Ziel: hin, umschauen und zurück (mit dem Kundschafter und Pferd, die jetzt losziehen würden) */
  scoutTripMs(x: number, z: number): number {
    return scoutOutMs(x, z, this.scoutFactor()) * 2 + SCOUT.lookMs;
  }
  /** Ganze Dauer der laufenden Reise des Kundschafters; 0 = zu Hause */
  scoutTotalMs(): number {
    const t = this.state.map.scout;
    return t ? tripMs(t) : 0;
  }
  /** Der fertige Späherturm (es gibt höchstens einen) */
  spyTower(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'spaeherturm' && b.done);
  }
  /** Ist dieser Bewohner gerade auf der Weltkarte unterwegs? */
  onTrip(person: number): 'scout' | 'catch' | null {
    const m = this.state.map;
    if (m.scout?.who === person) return 'scout';
    if (m.catch?.who?.includes(person)) return 'catch';
    return null;
  }
  /** Bewohner mit diesem Beruf, die im Dorf sind und Lohn bekommen: Sie können auf Reisen gehen */
  private readyFor(k: JobKind): PersonData[] {
    const now = this.now();
    return this.jobHolders(k).filter((p) => !this.onTrip(p.id) && this.isPaid(p, now) && this.villagers.some((v) => v.person === p.id && !v.leaving));
  }
  /** Der Kundschafter, der jetzt losziehen würde (der erfahrenste), oder undefined */
  scoutReady(): PersonData | undefined {
    return this.readyFor('kundschafter')[0];
  }
  /** Das Pferd, auf dem der Kundschafter reiten würde: sein Späherpferd, sonst das beste freie im Stall */
  scoutHorse(): HorseData | undefined {
    if (!this.stall()?.done) return undefined;
    const own = this.scoutSteed();
    if (own) return this.horseOut(own.id) ? undefined : own;
    return this.freeHorses()[0];
  }
  /** Faktor auf die Reisezeit: Erfahrung im Beruf und ein Pferd machen ihn schneller */
  scoutFactor(p = this.scoutReady(), horse = this.scoutHorse()): number {
    const rank = p ? JOB_RANKS[this.jobRank(p, 'kundschafter')].work : 1;
    return rank / (horse ? atLevel(SCOUT.ride, horse.level) : 1);
  }
  /** So weit sieht der Kundschafter am Ziel und links und rechts vom Weg */
  scoutSight(p = this.scoutReady()): { sight: number; trail: number } {
    const r = p ? this.jobRank(p, 'kundschafter') + 1 : 1;
    const tower = this.spyTower();
    return {
      sight: SCOUT.sight + atLevel(SCOUT.rankSight, r) + (tower ? atLevel(SCOUT.towerSight, tower.level) : 0),
      trail: SCOUT.trailSight + atLevel(SCOUT.rankTrail, r),
    };
  }
  /** Name des Kundschafters, der gerade unterwegs ist (oder der als Nächstes losziehen würde) */
  scoutName(): string | undefined {
    const id = this.state.map.scout?.who;
    const p = id === undefined ? this.scoutReady() : this.state.people.find((q) => q.id === id);
    return p?.name;
  }
  /** Das Pferd, auf dem der Kundschafter gerade unterwegs ist */
  scoutMount(): HorseData | undefined {
    const id = this.state.map.scout?.horse;
    return id === undefined ? undefined : this.state.horses.find((h) => h.id === id);
  }
  /** Warum gerade kein Kundschafter losziehen kann (Späherturm, Beruf, Lohn), oder null */
  private scoutPersonBlocker(): Blocker | null {
    if (!this.spyTower()) {
      const site = this.state.buildings.some((b) => b.type === 'spaeherturm');
      return site
        ? { short: 'Späherturm wird gebaut', long: 'Dein Späherturm wird noch gebaut. Danach machst du im Zunfthaus einen Bewohner zum Kundschafter.' }
        : { short: 'Braucht Späherturm', long: 'Baue zuerst einen Späherturm. Im Zunfthaus machst du dann einen Bewohner zum Kundschafter.' };
    }
    return this.travelBlocker('kundschafter');
  }
  /** Gemeinsam für Kundschafter und Pferdeknechte: Gibt es jemanden mit dem Beruf, der jetzt los kann? */
  private travelBlocker(k: JobKind): Blocker | null {
    if (this.readyFor(k).length) return null;
    const def = JOBS[k];
    const list = this.jobHolders(k);
    if (!list.length) {
      const how = this.guildHall() ? 'Mache im Zunfthaus einen Bewohner' : 'Baue ein Zunfthaus und mache dort einen Bewohner';
      return { short: `Kein ${def.name}`, long: `${how} zum ${def.name}. Nur ${def.plural} ${k === 'kundschafter' ? 'erkunden die Weltkarte' : 'fangen Wildpferde'}.` };
    }
    const now = this.now();
    if (list.every((p) => !this.isPaid(p, now))) return { short: 'Kein Lohn', long: `${list.length === 1 ? `${list[0].name} bekommt` : `Deine ${def.plural} bekommen`} gerade keinen Lohn und ${list.length === 1 ? 'bleibt' : 'bleiben'} zu Hause. ${this.goldHint()}` };
    return { short: 'Nicht im Dorf', long: `${list.length === 1 ? `${list[0].name} ist` : `Deine ${def.plural} sind`} gerade nicht im Dorf.` };
  }
  /** Warum der Kundschafter gerade nicht (zu diesem Ziel) aufbrechen kann */
  scoutBlocker(x?: number, z?: number): Blocker | null {
    if (!this.mapUnlocked()) return { short: `ab Level ${WORLD_MAP.level}`, long: `Die Weltkarte öffnet sich mit Level ${WORLD_MAP.level}.` };
    if (this.state.map.scout) {
      return { short: 'Unterwegs', long: `Dein Kundschafter ist noch unterwegs. In ${formatDuration(this.scoutRemainingMs() / 1000)} ist er zurück.` };
    }
    if (x !== undefined && z !== undefined) {
      if (!onMap(x, z, SCOUT.margin)) return { short: 'Zu weit', long: 'Dort endet die bekannte Welt.' };
      if (this.isRevealed(x, z)) return { short: 'Schon erkundet', long: 'Diese Gegend kennst du schon. Tippe in den Nebel, dorthin schickst du deinen Kundschafter.' };
    }
    // Proviant reicht: Die Baumeister haben mit dem Kundschafter nichts zu tun
    return this.scoutPersonBlocker() ?? this.resourceBlocker(SCOUT.cost);
  }

  /* ---------------- Aktionen des Spielers ---------------- */

  /** Weltkarte öffnen; false, solange sie noch gesperrt ist */
  openMap(): boolean {
    if (!this.mapUnlocked()) return this.toast(`Die Weltkarte öffnet sich mit Level ${WORLD_MAP.level}.`);
    if (!this.state.map.opened) {
      this.state.map.opened = true;
      this.save();
    }
    this.seenMapNews();
    return true;
  }

  /**
   * Neuigkeiten für den Punkt am Knopf „Weltkarte“: Kundschafter oder Pferdeknechte sind zurück,
   * oder eine Herde lässt sich wieder fangen. Sie verschwinden, sobald man auf die Karte schaut.
   */
  mapNews(now = this.now()): MapNews[] {
    if (!this.mapUnlocked()) return [];
    const m = this.state.map;
    const herds = Object.entries(m.shy)
      .filter(([, t]) => t <= now)
      .map(([place]): MapNews => ({ kind: 'herd', place }));
    return [...m.news.map((kind): MapNews => ({ kind })), ...herds];
  }

  /** Die Weltkarte wurde angesehen: Neuigkeiten sind bekannt */
  seenMapNews(now = this.now()): void {
    const m = this.state.map;
    const old = Object.keys(m.shy).filter((id) => m.shy[id] <= now);
    if (!m.news.length && !old.length) return;
    m.news = [];
    // Herden, die nicht mehr scheu sind, brauchen keinen Eintrag mehr
    for (const id of old) delete m.shy[id];
    this.save();
  }

  /** Einen entdeckten fremden Ort aus der Nähe ansehen (Dorf, Räuberlager, Höhle) */
  viewSite(id: string): boolean {
    if (!this.canViewSite(id)) return false;
    const m = this.state.map;
    if (!m.viewed.includes(id)) {
      m.viewed.push(id);
      this.save();
    }
    return true;
  }

  /**
   * Angriff auf einen Ort: Die Soldaten stehen an den gewählten Plätzen auf dem Plan des Ortes.
   * Der Kampf wird sofort ganz ausgerechnet; das Ergebnis gilt, sobald er vorbei ist
   * (auch bei geschlossener App). Die Grafik spielt ihn mit demselben Startwert ab.
   */
  /**
   * Angriff mit den aufgestellten Truppen. Krieger können eine Sturmleiter tragen (ladder), dazu
   * kommen Rammböcke an ihren Plätzen (seit Version 0.0.22). Leitern bleiben an der Mauer,
   * heile Rammböcke kommen mit heim.
   */
  attack(id: string, placed: { soldier: number; x: number; z: number; ladder?: boolean }[], rams: { x: number; z: number }[] = []): boolean {
    const blocker = this.attackBlocker(id);
    if (blocker) return this.toast(blocker.long);
    const layout = createSite(id);
    if (!layout || !placed.length) return this.toast('Stelle zuerst Truppen auf.');
    const cells = deployCells(layout);
    const troops: TroopData[] = [];
    for (const p of placed) {
      const sol = this.state.army.find((a) => a.id === p.soldier);
      if (!sol || troops.some((t) => t.soldier === sol.id) || !canDeploy(layout, p.x, p.z, cells)) return this.toast('So kannst du deine Truppen nicht aufstellen.');
      if (p.ladder && sol.kind !== 'krieger') return this.toast('Sturmleitern tragen nur Krieger.');
      const horse = sol.kind === 'reiter' ? { horse: this.horseOf(sol.id)?.level ?? 1 } : {};
      const weapon = sol.weapon ? { weapon: true } : {};
      const ladder = p.ladder ? { ladder: true } : {};
      troops.push({ soldier: sol.id, kind: sol.kind, rank: sol.rank, ...horse, ...weapon, ...ladder, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 });
    }
    const ladders = troops.filter((t) => t.ladder).length;
    if (ladders > this.siegeCount('leiter')) return this.toast(`Du hast nur ${this.siegeCount('leiter')} ${this.siegeCount('leiter') === 1 ? 'Sturmleiter' : 'Sturmleitern'}.`);
    if (rams.length > this.siegeCount('rammbock')) return this.toast(`Du hast nur ${this.siegeCount('rammbock')} ${this.siegeCount('rammbock') === 1 ? 'Rammbock' : 'Rammböcke'}.`);
    if (rams.some((r) => !canDeploy(layout, r.x, r.z, cells))) return this.toast('So kannst du den Rammbock nicht aufstellen.');
    const ramSpots = rams.map((r) => ({ x: Math.round(r.x * 100) / 100, z: Math.round(r.z * 100) / 100 }));
    const now = this.now();
    // Übers Meer: Schiffe mit genug Plätzen und Proviant für alle an Bord
    let fleet: FleetData | null = null;
    if (isSeaPlace(placeById(id))) {
      const need = this.seatsFor(troops, ladders, rams.length);
      const ships = this.pickShips(need);
      if (!ships) return this.toast(`Auf deinen Schiffen sind ${this.seatsHome()} Plätze, du hast ${need} verplant. Nimm Truppen oder Gerät zurück.`);
      const food: Cost = { food: troops.length * SEA.food };
      const lack = this.resourceBlocker(food);
      if (lack) return this.toast(`Proviant für die Fahrt: ${lack.long}`);
      this.pay(food);
      fleet = { place: id, ships: ships.map((sh) => sh.id), soldiers: troops.map((t) => t.soldier), depart: now, sail: sailMs(id, ships.map((sh) => sh.kind)) };
    }
    const seed = Math.floor(this.random() * 2 ** 31);
    const result = new BattleSim(layout, troops, seed, ramSpots).run();
    const battle: BattleData = {
      place: id,
      seed,
      // Mit Schiffen beginnt der Kampf erst bei der Ankunft
      start: now + (fleet?.sail ?? 0),
      dur: Math.round(result.seconds * 1000) + BATTLE.epilogueMs,
      troops,
      won: result.won,
      fallen: result.fallen,
      slain: result.slain,
      ...(fleet ? { sea: true as const } : {}),
      ...(ramSpots.length ? { rams: ramSpots, ramsLeft: result.ramsLeft, holes: result.holes } : {}),
    };
    // Leitern bleiben an der Mauer; Rammböcke ziehen mit (heile kommen wieder)
    if (ladders) this.state.siege.leiter = this.siegeCount('leiter') - ladders;
    if (rams.length) this.state.siege.rammbock = this.siegeCount('rammbock') - rams.length;
    if (fleet && result.ramsLeft) fleet.rams = result.ramsLeft;
    this.state.battle = battle;
    this.state.fleet = fleet;
    // Wer eine ferne Stadt angreift, verliert ihr Vertrauen: Sie ist wieder feindselig
    const angry = fleet && this.mood(id) !== 'feindselig';
    if (fleet) this.state.trust[id] = 0;
    // Die Soldaten ziehen aus dem Dorf oder gehen im Hafen an Bord
    for (const t of troops) {
      if (fleet) this.board(t.soldier);
      else this.marchOut(t.soldier);
    }
    if (fleet) {
      this.state.stats.voyages++;
      this.landed = '';
      const n = fleet.ships.length;
      const where = placeById(id)?.name ?? 'der Stadt';
      this.toast(`${n === 1 ? 'Dein Schiff legt' : `Deine ${n} Schiffe legen`} ab. In ${formatDuration(fleet.sail / 1000)} ${n === 1 ? 'ist es' : 'sind sie'} in ${where}.${angry ? ` ${where} ist dir jetzt feindselig.` : ''}`);
      this.emit({ type: 'fleetChanged', phase: 'out' });
    }
    this.emit({ type: 'battleStarted', battle });
    this.save();
    return true;
  }

  /**
   * Der Kampf ist entschieden (oder wird übersprungen): Gefallene kommen nicht zurück,
   * Überlebende kehren in die Kaserne heim. Nach einem Sieg liegt die Beute am Kampfort,
   * dort sammelt der Spieler sie selbst ein.
   */
  finishBattle(): boolean {
    const b = this.state.battle;
    // Solange die Schiffe noch segeln, hat der Kampf nicht begonnen
    if (!b || this.now() < b.start) return false;
    this.state.battle = null;
    const p = placeById(b.place);
    let riderless = 0;
    for (const id of b.fallen) {
      const sol = this.state.army.find((a) => a.id === id);
      if (!sol) continue;
      this.state.army.splice(this.state.army.indexOf(sol), 1);
      // Sein Pferd kehrt allein in den Stall zurück
      const horse = this.horseOf(id);
      if (horse) {
        delete horse.rider;
        riderless++;
      }
      // Sein Platz im Wohnhaus bleibt leer, bis jemand Neues einzieht
      const house = this.getBuilding(sol.house);
      if (house?.type === 'haus') house.vacant = (house.vacant ?? 0) + 1;
      this.state.stats.fallen++;
    }
    const k = this.barracks();
    this.state.stats.breaches += b.holes ?? 0;
    // Mit Schiffen segeln die Überlebenden heim; sonst kehren sie gleich ins Dorf zurück
    const fleet = b.sea && this.state.fleet?.place === b.place ? this.state.fleet : null;
    // An Land rollen heile Rammböcke gleich zurück ins Dorf (übers Meer kommen sie mit der Flotte)
    if (!b.sea && b.ramsLeft) this.state.siege.rammbock = Math.min(SIEGE.rammbock.max, this.siegeCount('rammbock') + b.ramsLeft);
    if (fleet) {
      fleet.soldiers = fleet.soldiers.filter((id) => this.state.army.some((a) => a.id === id));
      fleet.back = Math.min(this.now(), b.start + b.dur) + fleet.sail;
    } else {
      for (const t of b.troops) {
        const sol = this.state.army.find((a) => a.id === t.soldier);
        if (sol && k) this.homecoming(sol, k);
      }
    }
    const loot: Cost = {};
    let xp = 0;
    if (b.won && isTarget(p)) {
      for (const key of Object.keys(p.loot) as ResKey[]) {
        const n = p.loot[key] ?? 0;
        if (n > 0) loot[key] = n;
      }
      this.dropSpoils(p.id, loot);
      if (Object.keys(loot).length && !this.state.map.news.includes('spoils')) this.state.map.news.push('spoils');
      if (!this.isConquered(p.id)) this.state.map.conquered.push(p.id);
      this.state.stats.wins++;
      if (p.kind === 'volk') this.state.stats.jarls++;
      if (p.kind === 'stadt') this.state.stats.cities++;
    } else this.state.stats.losses++;
    // Erfahrung für den Sieg (ein Dorf bringt mehr) und für jeden besiegten Verteidiger
    if (isTarget(p)) xp = battleXp(p, b.won, b.slain).total;
    const n = b.fallen.length;
    const horses = riderless === 0 ? '' : riderless === 1 ? ' Ein Pferd kehrt ohne Reiter in den Stall zurück.' : ` ${riderless} Pferde kehren ohne Reiter in den Stall zurück.`;
    const dead = n === 0 ? '' : (n === 1 ? ' Ein Soldat ist gefallen.' : ` ${n} Soldaten sind gefallen.`) + horses;
    if (riderless) this.emit({ type: 'horsesChanged' });
    if (b.won) {
      const list = listText((Object.keys(loot) as ResKey[]).map((key) => `${loot[key]} ${RES_NAMES[key]}`));
      const spoils = list ? ` Die Beute (${list}) liegt dort bereit: Tippe sie an, um sie einzusammeln.` : '';
      const home = fleet ? `${dead || ' Alle Soldaten haben überlebt.'} Die Flotte segelt heim.` : dead || ' Alle Soldaten sind heil zurück.';
      this.toast(`Sieg bei ${p?.name ?? 'dem Ort'}! +${xp} EP.${spoils}${home}`);
    } else {
      const some = xp ? ` Für die besiegten Verteidiger gibt es trotzdem +${xp} EP.` : '';
      const back = fleet ? ' Die anderen segeln heim.' : ' Die anderen kehren heim.';
      const none = fleet ? ' Keiner deiner Soldaten hat überlebt. Die Schiffe segeln leer heim.' : ' Keiner deiner Soldaten hat überlebt.';
      this.toast(`Niederlage bei ${p?.name ?? 'dem Ort'}.${n === b.troops.length ? `${none}${horses}` : `${dead}${back}`}${some}`);
    }
    this.emit({ type: 'battleEnded', battle: b, loot, xp });
    // Die Erfahrung steigt über der Kaserne auf, wohin die Truppen heimkehren
    this.gainXP(xp, k ? this.labelAnchor(k) : undefined, 300);
    this.save();
    return true;
  }

  /** Die Beute eines Sieges in Haufen am Kampfort ablegen (Gold in Säcken, Vorräte auf Haufen) */
  private dropSpoils(id: string, loot: Cost): void {
    const layout = createSite(id);
    if (!layout) return;
    const piles = this.state.map.spoils[id] ?? [];
    const spots = lootSpots(layout, SPOILS.maxPiles).filter((s) => !piles.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 0.5));
    for (const k of SPOILS.order) {
      const n = Math.floor(loot[k] ?? 0);
      if (n <= 0) continue;
      const per = k === 'gold' ? SPOILS.goldPerPile : SPOILS.goodsPerPile;
      const count = Math.max(1, Math.min(SPOILS.pilesPerRes, Math.ceil(n / per)));
      for (let i = 0; i < count; i++) {
        const part = Math.floor(n / count) + (i < n % count ? 1 : 0);
        const spot = piles.length < SPOILS.maxPiles ? spots.shift() : undefined;
        // Kein Platz mehr: auf einen Haufen derselben Art (sonst den ersten) legen
        const same = spot ? undefined : (piles.find((q) => q.k === k) ?? piles[0]);
        if (same && same.k === k) same.n += part;
        else if (spot) piles.push({ k, n: part, x: Math.round(spot.x * 100) / 100, z: Math.round(spot.z * 100) / 100 });
      }
    }
    if (piles.length) this.state.map.spoils[id] = piles;
  }

  /** Haufen Beute, die an diesem Ort noch liegen */
  spoilsAt(id: string): SpoilPile[] {
    return this.state.map.spoils[id] ?? [];
  }
  /** Alles, was an diesem Ort noch liegt, zusammengezählt */
  spoilsTotal(id: string): Cost {
    const out: Cost = {};
    for (const q of this.spoilsAt(id)) out[q.k] = (out[q.k] ?? 0) + q.n;
    return out;
  }
  /** Orte, an denen noch Beute liegt */
  spoilPlaces(): string[] {
    return Object.keys(this.state.map.spoils).filter((id) => this.spoilsAt(id).length);
  }

  /**
   * Einen Haufen Beute einsammeln: Er ist danach immer ganz weg. Gold passt immer; von den Vorräten
   * kommt ins Lager, was hineinpasst, den Rest verkaufen deine Leute gleich zum Marktpreis (auch ohne Markt).
   * Gibt zurück, wie viel vom Haufen genommen wurde.
   */
  collectSpoil(id: string, i: number): number {
    const list = this.state.map.spoils[id];
    const pile = list?.[i];
    if (!list || !pile) return 0;
    const k = pile.k;
    const n = pile.n;
    let r = { stored: n, sold: 0, gold: 0 };
    if (k === 'gold') this.earnGold(n);
    else {
      r = this.store(k, n, true);
      // Was sich nicht verkaufen lässt (Eisen, Kohle), bleibt liegen, bis wieder Platz ist
      if (r.stored + r.sold <= 0) {
        this.toast(`Dein Lager ist voll (${RES_NAMES[k]}). Die Beute bleibt hier liegen, bis wieder Platz ist.`);
        return 0;
      }
    }
    pile.n -= r.stored + r.sold;
    if (pile.n <= 0) list.splice(i, 1);
    if (!list.length) delete this.state.map.spoils[id];
    this.state.stats.spoils++;
    this.emit({ type: 'spoilCollected', place: id, k, n: r.stored, x: pile.x, z: pile.z, left: Math.max(0, pile.n), ...(r.sold ? { sold: r.sold, gold: r.gold } : {}) });
    const name = RES_NAMES[k];
    const all = !list.length ? ` Die ganze Beute von ${placeById(id)?.name ?? 'diesem Ort'} ist eingesammelt.` : '';
    if (r.sold) {
      const into = r.stored ? `${r.stored} ${name} ins Lager, ` : '';
      this.toast(`Lager voll: ${into}${r.sold} ${name} verkauft${r.gold ? ` (+${r.gold} Gold)` : ''}.${all}`);
    } else if (pile.n > 0) this.toast(`Lager voll: ${r.stored} ${name} eingesammelt, ${pile.n} bleiben liegen, bis wieder Platz ist.`);
    else if (all) this.toast(all.trim());
    this.save();
    return r.stored + r.sold;
  }

  /** Kundschafter zu einem Punkt der Weltkarte schicken */
  sendScout(x: number, z: number): boolean {
    const blocker = this.scoutBlocker(x, z);
    if (blocker) return this.toast(blocker.long);
    const p = this.scoutReady();
    if (!p) return false;
    this.pay(SCOUT.cost);
    // Ein freies Pferd aus dem Stall macht ihn schneller, die Erfahrung im Beruf auch
    const horse = this.scoutHorse();
    const route = scoutRoute(x, z);
    const end = route[route.length - 1];
    const { sight, trail } = this.scoutSight(p);
    const out = scoutOutMs(x, z, this.scoutFactor(p, horse));
    this.state.map.scout = { x: end.x, z: end.z, start: this.now(), out, seen: false, carry: [], route, who: p.id, sight, trail, ...(horse ? { horse: horse.id } : {}) };
    this.state.stats.scouts++;
    this.setOut([p.id], horse);
    if (horse) this.emit({ type: 'horsesChanged' });
    this.emit({ type: 'scoutChanged' });
    const er = p.f ? 'sie' : 'er';
    const how = horse ? `reitet auf ${horse.name} los` : 'bricht auf';
    this.toast(`${p.name} ${how}. In ${formatDuration(this.scoutRemainingMs() / 1000)} ist ${er} zurück.`);
    this.save();
    return true;
  }

  /** Bewohner ziehen auf die Weltkarte: Die Figuren gehen (oder reiten) zum Kartenrand und verschwinden dort */
  private setOut(ids: number[], mount?: HorseData): void {
    for (const id of ids) {
      const v = this.villagers.find((w) => w.person === id);
      if (!v) continue;
      this.villagers.splice(this.villagers.indexOf(v), 1);
      if (v.task) this.release(v.task);
      v.task = null;
      v.face = null;
      v.inside = false;
      v.entering = false;
      v.leaving = true;
      if (mount) {
        // Er sitzt auf: neue Figur mit Pferd
        v.mount = mount.id;
        this.emit({ type: 'villagerChanged', villager: v });
      }
      if (this.exitRoute(v)) this.leavers.push(v);
      else this.emit({ type: 'villagerRemoved', id: v.id });
    }
  }

  /** Reisende kommen zurück: vom Kartenrand nach Hause; wer ein Pferd hat, reitet zuerst zum Stall */
  private comeHome(ids: number[], mount?: HorseData): void {
    for (const id of ids) {
      // Ist er noch auf dem Weg hinaus (Reise übersprungen), kehrt er gleich um
      const out = this.leavers.findIndex((w) => w.person === id);
      if (out >= 0) this.emit({ type: 'villagerRemoved', id: this.leavers.splice(out, 1)[0].id });
      const p = this.state.people.find((q) => q.id === id);
      const house = p ? this.getBuilding(p.house) : undefined;
      if (!p || p.away || !house?.done || this.villagers.some((w) => w.person === id)) continue;
      const v = this.newWalker('worker', house.id);
      this.applyPerson(v, p);
      const stall = mount && this.state.horses.includes(mount) ? this.stall() : undefined;
      const door = stall?.done ? this.doorCell(stall) : null;
      const goal = door ?? this.homeCell(v);
      const r = goal ? findPath(this.gridOf(v), goal, this.edgeCells()) : null;
      if (!goal || !r) {
        v.pos = goal ? tileCenter(goal.x, goal.z, this.size) : this.centerOf(house);
        this.villagers.push(v);
        this.emit({ type: 'villagerAdded', villager: v });
        continue;
      }
      v.pos = this.beyondEdge(r.cells[r.cells.length - 1]);
      this.villagers.push(v);
      if (door && stall && mount) {
        v.mount = mount.id;
        v.route = this.routeFrom([...r.cells].reverse(), this.doorSpot(stall, door, v.jitter));
        v.idleUntil = Infinity;
      } else this.goHome(v, this.now());
      this.emit({ type: 'villagerAdded', villager: v });
    }
  }

  /** Am Stall angekommen: Er steigt ab, das Pferd geht auf die Koppel */
  private unmount(v: Villager, now: number): void {
    delete v.mount;
    this.emit({ type: 'villagerChanged', villager: v });
    this.emit({ type: 'horsesChanged' });
    v.idleUntil = now + IDLE.pauseMinMs + this.random() * (IDLE.pauseMaxMs - IDLE.pauseMinMs);
  }

  /** Erfahrung im Beruf ohne Figur im Dorf (etwa nach einer Reise); kann ihn bereit zum Aufstieg machen */
  private jobExp(p: PersonData, k: JobKind, amount: number, at?: Vec3): void {
    const was = this.jobReady(p, k);
    const rank = this.jobRank(p, k);
    const next = JOB_RANKS[rank + 1];
    // Mehr Erfahrung als für die nächste Stufe sammelt niemand, bevor er aufgestiegen ist
    const exp = expIn(p, k) + amount * this.learnFactor();
    p.exp = { ...p.exp, [k]: Math.round((next ? Math.min(next.exp, exp) : exp) * 10) / 10 };
    if (was || !next || !this.jobReady(p, k)) return;
    const v = this.villagers.find((w) => w.person === p.id);
    if (v) {
      v.ready = true;
      this.emit({ type: 'villagerChanged', villager: v });
    }
    if (at) this.emit({ type: 'float', text: 'Aufstieg möglich', at, delay: 350 });
    const er = p.f ? 'sie' : 'er';
    this.toast(`${p.name} hat genug gelernt: Im Zunfthaus kann ${er} für ${promoteGold('job', rank + 1)} Gold ${titleFor(next.name, p.f)} werden.`);
  }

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
    const spot = this.placeBlocker(type, x, z, rot);
    if (spot) return this.toast(spot);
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

  /** Am Markt verkaufen: Jedes Los bringt 1 Gold (die Menge wählt man vorher im Markt) */
  sell(k: TradeKey, lots = 1): boolean {
    if (!this.marketLevel()) return this.toast('Baue zuerst einen Markt.');
    if (!this.canSell(k, lots)) return this.toast(`Dafür hast du nicht genug ${RES_NAMES[k]}.`);
    const goods = lots * this.rate(k, 'sell');
    this.state.res[k] -= goods;
    this.earnGold(lots);
    this.toast(`Verkauft: ${goods} ${resName(k, goods)} für ${lots} Gold.`);
    this.save();
    return true;
  }

  /** Am Markt kaufen: Jedes Los kostet 1 Gold */
  buy(k: TradeKey, lots = 1): boolean {
    if (!this.marketLevel()) return this.toast('Baue zuerst einen Markt.');
    if (!this.buyable(k)) return this.toast(`${RES_NAMES[k]} kann man am Markt nicht kaufen.`);
    if (lots <= 0 || this.state.res.gold < lots) return this.toast('Dafür hast du nicht genug Gold.');
    if (!this.canBuy(k, lots)) return this.toast(`Dafür ist im Lager kein Platz mehr (${RES_NAMES[k]}).`);
    const goods = lots * this.rate(k, 'buy');
    this.state.res.gold -= lots;
    this.state.res[k] += goods;
    this.toast(`Gekauft: ${goods} ${RES_NAMES[k]} für ${lots} Gold.`);
    this.save();
    return true;
  }

  /**
   * Schmiede: Eine Waffe bestellen. Eisen und Kohle werden gleich bezahlt; ein Schmied
   * schmiedet die Bestellungen der Reihe nach.
   */
  orderWeapon(k: TroopKind): boolean {
    const blocker = this.orderBlocker(k);
    if (blocker) return this.toast(blocker.long);
    this.pay(WEAPONS[k].cost);
    this.state.forge.push(k);
    const smiths = this.villagers.filter((v) => v.job === 'schmied').length;
    this.toast(`${WEAPONS[k].name} bestellt.${smiths ? '' : ' Mache im Zunfthaus einen Helfer zum Schmied, sonst schmiedet sie niemand.'}`);
    this.save();
    return true;
  }

  /** Die letzte Bestellung zurücknehmen, die noch niemand angefangen hat; Eisen und Kohle kommen zurück */
  cancelWeapon(): boolean {
    if (!this.openOrders()) return this.toast('Es ist keine Waffe bestellt, die noch wartet.');
    const k = this.state.forge.pop() as TroopKind;
    const cost = WEAPONS[k].cost;
    for (const key of Object.keys(cost) as ResKey[]) this.state.res[key] = Math.min(this.capacity(key), this.state.res[key] + (cost[key] ?? 0));
    this.toast(`${WEAPONS[k].name} abbestellt. Du bekommst ${costText(cost)} zurück.`);
    this.save();
    return true;
  }

  /** Eine Waffe ist fertig: Ein Soldat ohne Waffe bekommt sie (der beste zuerst), sonst kommt sie in die Waffenkammer */
  private finishWeapon(k: TroopKind, smithy: BuildingData): void {
    const at = this.labelAnchor(smithy);
    this.state.stats.forged++;
    this.emit({ type: 'float', text: `+${weaponCount(k, 1)}`, at });
    this.gainXP(FORGE.xp, at, 380);
    const sol = this.unarmed(k).sort((a, c) => c.rank - a.rank || c.drills - a.drills)[0];
    if (sol) this.arm(sol);
    else this.state.armory[k] = this.armoryCount(k) + 1;
  }

  /** Ein Soldat nimmt eine Eisenwaffe; die Figur im Dorf zeigt sie */
  private arm(sol: SoldierData): void {
    sol.weapon = true;
    const v = this.soldiers.find((w) => w.soldier === sol.id);
    if (v) {
      v.weapon = true;
      // Neue Ausrüstung mit ein paar goldenen Funken
      this.emit({ type: 'villagerChanged', villager: v, promoted: true });
    }
  }

  /** Ein Soldat legt seine Waffe in die Waffenkammer zurück (wenn er entlassen wird) */
  private disarm(sol: SoldierData): void {
    if (!sol.weapon) return;
    delete sol.weapon;
    this.state.armory[sol.kind] = this.armoryCount(sol.kind) + 1;
  }

  /* ---------------- Hafen, Schiffe und Seefahrt (seit Version 0.0.21) ---------------- */

  /** Der Hafen, wenn es einen gibt (auch im Bau) */
  harbor(): BuildingData | undefined {
    return this.state.buildings.find((b) => b.type === 'hafen');
  }
  /** Mit fertigem Hafen erzählen Händler von fernen Städten: Die Seekarte öffnet sich */
  seaUnlocked(): boolean {
    return !!this.harbor()?.done;
  }
  /** Liegeplätze im fertigen Hafen */
  berths(): number {
    const h = this.harbor();
    return h?.done ? atLevel(SHIPYARD.berths, h.level) : 0;
  }
  /** Schiffe, die im Hafen liegen (ohne die Flotte auf See) */
  shipsHome(): ShipData[] {
    const out = this.state.fleet?.ships ?? [];
    return this.state.ships.filter((sh) => !out.includes(sh.id));
  }
  /** Plätze an Bord für diese Truppen und dieses Gerät */
  seatsFor(troops: { kind: TroopKind }[], ladders = 0, rams = 0): number {
    return troops.reduce((n, t) => n + SHIPYARD.seats[t.kind], 0) + ladders * SIEGE.leiter.seats + rams * SIEGE.rammbock.seats;
  }
  /** Plätze an Bord aller Schiffe im Hafen */
  seatsHome(): number {
    return this.shipsHome().reduce((n, sh) => n + SHIPS[sh.kind].seats, 0);
  }
  /** Plätze für einen Angriff: an Land unbegrenzt, übers Meer so viele, wie die Schiffe im Hafen haben */
  attackSeats(id: string): number {
    return isSeaPlace(placeById(id)) ? this.seatsHome() : Infinity;
  }
  /** Dauer einer Fahrt zu einer fernen Stadt mit den Schiffen, die für so viele Plätze ablegen würden */
  voyageMs(id: string, need = 1): number {
    const ships = this.pickShips(Math.max(1, need)) ?? this.shipsHome();
    return sailMs(id, ships.map((sh) => sh.kind));
  }
  /**
   * Schiffe für so viele Plätze (oder Ladungen): möglichst wenige, die großen zuerst; überflüssige
   * bleiben im Hafen. null, wenn alle Schiffe im Hafen zusammen nicht reichen.
   */
  pickShips(need: number, by: 'seats' | 'cargo' = 'seats'): ShipData[] | null {
    // Im Hafen liegen nur wenige Schiffe (höchstens so viele wie Liegeplätze): alle Auswahlen durchprobieren
    const home = [...this.shipsHome()].sort((a, c) => a.id - c.id).slice(0, 12);
    const room = (sh: ShipData) => SHIPS[sh.kind][by];
    let best: { ships: ShipData[]; room: number } | null = null;
    for (let mask = 1; mask < 1 << home.length; mask++) {
      const ships = home.filter((_, i) => mask & (1 << i));
      const total = ships.reduce((n, sh) => n + room(sh), 0);
      if (total < need) continue;
      // Möglichst wenige Schiffe, dann möglichst wenig leerer Platz
      if (!best || ships.length < best.ships.length || (ships.length === best.ships.length && total < best.room)) best = { ships, room: total };
    }
    return best ? best.ships.sort((a, c) => room(c) - room(a) || a.id - c.id) : null;
  }
  /** Wo die Flotte gerade ist, oder null, wenn sie im Hafen liegt */
  fleetInfo(now = this.now()): { phase: FleetPhase; x: number; z: number; dir: number; leg: number } | null {
    const f = this.state.fleet;
    return f ? fleetState(f, this.state.battle, now) : null;
  }
  fleetPhase(now = this.now()): FleetPhase {
    return this.fleetInfo(now)?.phase ?? 'home';
  }
  /** Millisekunden, bis die Flotte an der Stadt ankommt (unterwegs) oder wieder zu Hause ist (Heimfahrt) */
  fleetRemainingMs(now = this.now()): number {
    const f = this.state.fleet;
    if (!f) return 0;
    if (now < f.depart + f.sail) return f.depart + f.sail - now;
    return f.back !== undefined ? Math.max(0, f.back - now) : 0;
  }
  /** Das Schiff (oder Gerät), an dem gerade gebaut wird, und wie weit es ist (0 … 1), oder null */
  shipProgress(now = this.now()): { kind: ShipKind | SiegeKind; value: number } | null {
    const o = this.state.shipyard[0];
    if (!o) return null;
    // Arbeitsgänge, die gerade laufen, zählen anteilig mit
    const running = this.villagers.filter((v) => v.task?.type === 'shipwork' && !v.route.length).reduce((n, v) => n + this.workProgress(v, now), 0);
    return { kind: o.kind, value: Math.min(1, (o.work + running) / yardDef(o.kind).steps) };
  }
  /** Name dessen, was der Schiffsbauer baut */
  yardName(k: ShipKind | SiegeKind): string {
    return yardDef(k).name;
  }
  /** Warum gerade kein Schiff (oder Gerät) dieser Art bestellt werden kann, oder null */
  shipOrderBlocker(k: ShipKind | SiegeKind): Blocker | null {
    const h = this.harbor();
    if (!h) return { short: 'Braucht Hafen', long: 'Baue zuerst einen Hafen am Fluss.' };
    if (!h.done) return { short: 'Hafen wird gebaut', long: 'Dein Hafen wird noch gebaut.' };
    if (isSiegeKind(k)) return this.siegeOrderBlocker(k);
    const def = SHIPS[k];
    if (h.level < def.minLevel) return { short: `Ab Hafen Stufe ${def.minLevel}`, long: `${def.plural} baut dein Schiffsbauer erst ab Hafen Stufe ${def.minLevel}. Werte deinen Hafen auf.` };
    if (this.state.ships.length + this.shipOrders() >= this.berths()) {
      const more = h.level < SHIPYARD.berths.length ? ' Werte den Hafen auf, dann gibt es mehr.' : '';
      return { short: 'Kein Liegeplatz', long: `Alle ${this.berths()} Liegeplätze im Hafen sind belegt.${more}` };
    }
    return this.resourceBlocker(def.cost);
  }
  /** Lässt sich die letzte Bestellung zurücknehmen (niemand hat daran gearbeitet)? */
  canCancelShip(): boolean {
    const yard = this.state.shipyard;
    const last = yard[yard.length - 1];
    if (!last || last.work > 0) return false;
    return yard.length > 1 || !this.villagers.some((v) => v.task?.type === 'shipwork');
  }

  /** Bestellte Schiffe (ohne Belagerungsgerät): Nur sie brauchen einen Liegeplatz */
  shipOrders(): number {
    return this.state.shipyard.filter((o) => isShipKind(o.kind)).length;
  }

  /** Hafen: Ein Schiff (oder Gerät) bestellen. Es wird gleich bezahlt, der Schiffsbauer baut es Arbeitsgang für Arbeitsgang. */
  orderShip(k: ShipKind | SiegeKind): boolean {
    const blocker = this.shipOrderBlocker(k);
    if (blocker) return this.toast(blocker.long);
    const def = yardDef(k);
    this.pay(def.cost);
    this.state.shipyard.push({ kind: k, work: 0 });
    const builders = this.villagers.some((v) => v.job === 'schiffsbauer');
    this.toast(`${def.name} bestellt.${builders ? '' : ' Mache im Zunfthaus einen Helfer zum Schiffsbauer, sonst baut niemand daran.'}`);
    this.emit({ type: 'shipsChanged' });
    this.save();
    return true;
  }

  /** Die letzte Bestellung zurücknehmen, an der noch niemand gebaut hat; alles kommt zurück */
  cancelShip(): boolean {
    if (!this.canCancelShip()) return this.toast('Es ist kein Schiff bestellt, an dem noch niemand baut.');
    const k = (this.state.shipyard.pop() as ShipOrder).kind;
    const cost = yardDef(k).cost;
    for (const key of Object.keys(cost) as ResKey[]) this.state.res[key] = Math.min(this.capacity(key), this.state.res[key] + (cost[key] ?? 0));
    this.toast(`${yardDef(k).name} abbestellt. Du bekommst ${costText(cost)} zurück.`);
    this.emit({ type: 'shipsChanged' });
    this.save();
    return true;
  }

  /** Ein Arbeitsgang am Schiff ist fertig; nach dem letzten liegt das Schiff im Hafen */
  private shipWorkDone(harbor: BuildingData): void {
    const o = this.state.shipyard[0];
    const at = this.labelAnchor(harbor);
    o.work++;
    if (o.work < yardDef(o.kind).steps) {
      this.gainXP(SHIPYARD.xpWork, at, 380);
      this.emit({ type: 'shipsChanged' });
      return;
    }
    this.state.shipyard.shift();
    const kind = o.kind;
    if (isSiegeKind(kind)) {
      // Belagerungsgerät steht danach am Hafen bereit
      this.state.siege[kind] = this.siegeCount(kind) + 1;
      this.state.stats.siege++;
      this.emit({ type: 'float', text: `+1 ${SIEGE[kind].name}`, at });
      this.gainXP(SHIPYARD.xpWork * SIEGE[kind].steps, at, 380);
      this.toast(`${SIEGE[kind].the} ist fertig. Nimm ${kind === 'rammbock' ? 'ihn' : 'sie'} beim nächsten Angriff auf einen Ort mit Mauer mit.`);
      this.emit({ type: 'shipsChanged' });
      return;
    }
    const ship: ShipData = { id: this.state.nextId++, kind, name: this.shipName() };
    this.state.ships.push(ship);
    this.state.stats.ships++;
    this.emit({ type: 'float', text: `+1 ${SHIPS[kind].name}`, at });
    this.gainXP(SHIPYARD.xpShip, at, 380);
    this.toast(`${SHIPS[kind].the} „${ship.name}“ ist fertig und liegt im Hafen. Platz für ${SHIPS[kind].seats} Soldaten.`);
    this.emit({ type: 'shipsChanged' });
  }

  /** Name für ein neues Schiff: der erste freie aus der Liste, sonst mit Nummer */
  private shipName(): string {
    const used = new Set(this.state.ships.map((sh) => sh.name));
    const free = SHIP_NAMES.find((n) => !used.has(n));
    if (free) return free;
    for (let i = 2; ; i++) {
      const n = `${SHIP_NAMES[0]} ${i}`;
      if (!used.has(n)) return n;
    }
  }

  /** Seite des Hafens, an der das meiste Wasser liegt: Richtung (dx, dz) vom Hafen weg */
  waterSide(b: BuildingData): { dx: number; dz: number } {
    const { w, h } = this.dims(b);
    const water = (x: number, z: number) => this.inBounds(x, z) && this.world.tiles[x][z].water;
    const count = (cells: [number, number][]) => cells.filter(([x, z]) => water(x, z)).length;
    const across = (n: number, f: (i: number) => [number, number]) => Array.from({ length: n }, (_, i) => f(i));
    const sides = [
      { dx: -1, dz: 0, n: count(across(h, (j) => [b.x - 1, b.z + j])) },
      { dx: 1, dz: 0, n: count(across(h, (j) => [b.x + w, b.z + j])) },
      { dx: 0, dz: -1, n: count(across(w, (i) => [b.x + i, b.z - 1])) },
      { dx: 0, dz: 1, n: count(across(w, (i) => [b.x + i, b.z + h])) },
    ];
    const best = sides.reduce((a, c) => (c.n > a.n ? c : a));
    return { dx: best.dx, dz: best.dz };
  }
  /** Die Helling: Mitte der Hafenkante zum Wasser, dort liegt das Schiff im Bau */
  slipway(b: BuildingData): Vec2 {
    const { w, h } = this.dims(b);
    const c = this.centerOf(b);
    const s = this.waterSide(b);
    return { x: c.x + (s.dx * w) / 2, z: c.z + (s.dz * h) / 2 };
  }
  /** Grenzt dieses Feld direkt an Wasser? */
  private waterNear(x: number, z: number): boolean {
    const t = this.world.tiles;
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => this.inBounds(x + dx, z + dz) && t[x + dx][z + dz].water);
  }
  /** Felder am Hafen, von denen man an Bord geht: am Wasser, sonst irgendwo rundherum */
  private quayCells(b: BuildingData): Cell[] {
    const d = this.dims(b);
    const ring = this.ring(b.x, b.z, d.w, d.h);
    const shore = ring.filter((c) => this.waterNear(c.x, c.z));
    return shore.length ? shore : ring;
  }

  /** Ein Soldat geht im Hafen an Bord: Er läuft zum Kai und verschwindet dort */
  private board(id: number): void {
    const harbor = this.harbor();
    const v = this.soldiers.find((w) => w.soldier === id);
    if (!v) return;
    if (!harbor) return this.marchOut(id);
    this.soldiers.splice(this.soldiers.indexOf(v), 1);
    if (v.task) this.release(v.task);
    v.task = null;
    v.face = null;
    v.inside = false;
    v.entering = false;
    v.leaving = true;
    const r = findPath(this.gridOf(v), this.cellOf(v.pos), this.quayCells(harbor));
    if (!r) {
      this.emit({ type: 'villagerRemoved', id: v.id });
      return;
    }
    const last = r.cells[r.cells.length - 1];
    v.route = [...(r.cells.length > 1 ? this.routeFrom(r.cells, tileCenter(last.x, last.z, this.size)) : []), this.slipway(harbor)];
    v.idleUntil = Infinity;
    this.leavers.push(v);
  }

  /** Einmal pro Bild: Ankunft der Flotte melden und sie heimkehren lassen */
  private updateFleet(now: number): void {
    const f = this.state.fleet;
    if (!f) return;
    const key = `${f.place}@${f.depart}`;
    // Eine Handelsfahrt: Bei der Ankunft wird gehandelt (auch wenn das Spiel so lange zu war)
    if (f.trade && !f.trade.done && now >= f.depart + f.sail) this.tradeArrived(f, f.trade);
    if (now >= f.depart + f.sail && this.landed !== key) {
      this.landed = key;
      const where = placeById(f.place)?.name ?? 'der Stadt';
      if (this.state.battle?.place === f.place && now < this.state.battle.start + this.state.battle.dur) {
        this.toast(`Deine Flotte ist in ${where} gelandet. Der Kampf beginnt!`);
      }
      this.emit({ type: 'fleetChanged', phase: 'landed' });
    }
    if (f.back !== undefined && now >= f.back) this.fleetHome();
  }

  /** Die Flotte ist zurück: Die Schiffe liegen wieder im Hafen, die Soldaten gehen zur Kaserne */
  private fleetHome(): void {
    const f = this.state.fleet;
    if (!f) return;
    this.state.fleet = null;
    const k = this.barracks();
    const harbor = this.harbor();
    for (const id of f.soldiers) {
      const sol = this.state.army.find((a) => a.id === id);
      if (sol && k) this.homecoming(sol, k, harbor ? this.slipway(harbor) : undefined);
    }
    // Heile Rammböcke kommen wieder mit
    if (f.rams) this.state.siege.rammbock = Math.min(SIEGE.rammbock.max, this.siegeCount('rammbock') + f.rams);
    if (f.trade) this.tradeHome(f.trade);
    else {
      const n = f.soldiers.length;
      this.toast(`Deine Flotte ist zurück im Hafen${n ? ` mit ${n === 1 ? 'einem Soldaten' : `${n} Soldaten`}` : ''}.`);
    }
    this.emit({ type: 'fleetChanged', phase: 'home' });
    this.save();
  }

  /* ---------------- Handelsfahrten und Haltung (seit Version 0.0.22) ---------------- */

  /** Haltung eines Ortes: Ferne Städte werden durch Handel freundlicher und durch Angriffe feindselig */
  mood(id: string): Mood | undefined {
    const p = placeById(id);
    return p ? moodOf(this.state, p) : undefined;
  }
  /** Vertrauen einer fernen Stadt */
  trust(id: string): number {
    const p = placeById(id);
    return p ? trustOf(this.state, p) : 0;
  }
  /** So viele Handelsfahrten noch, bis die Stadt eine Haltung freundlicher ist; null, wenn sie schon freundlich ist */
  tradesToNextMood(id: string): number | null {
    const t = this.trust(id);
    if (t >= TRADE.trust.freundlich) return null;
    return (t >= TRADE.trust.misstrauisch ? TRADE.trust.freundlich : TRADE.trust.misstrauisch) - t;
  }
  /** Preise einer fernen Stadt bei ihrer jetzigen Haltung, oder null, wenn sie nicht handelt */
  tradePrices(id: string): { mood: Mood; furs: number; wood: number; goods: Partial<Record<LuxuryKey, number>>; offer: number } | null {
    const p = placeById(id);
    if (!p?.trade || !isSeaPlace(p)) return null;
    const mood = moodOf(this.state, p) ?? 'feindselig';
    const f = TRADE.factor[mood];
    const goods: Partial<Record<LuxuryKey, number>> = {};
    for (const k of LUXURY_KEYS) {
      const base = p.trade.goods[k];
      if (base) goods[k] = Math.ceil(base / f - 1e-9);
    }
    return { mood, furs: Math.max(1, Math.round(p.trade.furs * f)), wood: Math.max(1, Math.round(p.trade.wood * f)), goods, offer: TRADE.offer[mood] };
  }
  /** Ladung der Schiffe im Hafen zusammen */
  cargoHome(): number {
    return this.shipsHome().reduce((n, sh) => n + SHIPS[sh.kind].cargo, 0);
  }
  /**
   * Was eine Handelsfahrt bringt und kostet. Die Ladung ist das Größere von Hin- und Rückweg:
   * hin Felle und Holzbündel, zurück die gekauften Waren.
   */
  tradeQuote(id: string, plan: TradePlan): { income: number; cost: number; net: number; load: number; ships: ShipData[] | null; food: number; sail: number } | null {
    const pr = this.tradePrices(id);
    if (!pr) return null;
    const bundles = Math.floor(Math.max(0, plan.wood) / TRADE.woodBundle);
    const furs = Math.max(0, Math.floor(plan.furs));
    let cost = 0;
    let bought = 0;
    for (const k of LUXURY_KEYS) {
      const n = Math.max(0, Math.floor(plan.buy[k] ?? 0));
      cost += n * (pr.goods[k] ?? 0);
      bought += n;
    }
    const income = furs * pr.furs + bundles * pr.wood;
    const load = Math.max(furs + bundles, bought);
    const ships = this.pickShips(Math.max(1, load), 'cargo');
    const kinds = (ships ?? this.shipsHome()).map((sh) => sh.kind);
    return { income, cost, net: income - cost, load, ships, food: (ships?.length ?? 1) * TRADE.food, sail: kinds.length ? sailMs(id, kinds) : 0 };
  }
  /** Warum diese Handelsfahrt gerade nicht geht, oder null */
  tradeBlocker(id: string, plan: TradePlan): Blocker | null {
    const p = placeById(id);
    const pr = this.tradePrices(id);
    if (!p || !pr || !this.isKnown(id)) return { short: 'Nicht möglich', long: 'Mit diesem Ort kannst du nicht handeln.' };
    if (!this.harbor()?.done) return { short: 'Braucht Hafen', long: 'Zu fernen Städten kommst du nur mit Schiffen. Baue zuerst einen Hafen.' };
    const f = this.state.fleet;
    if (f) return { short: 'Flotte auf See', long: `Deine Schiffe sind gerade unterwegs nach ${placeById(f.place)?.name ?? 'einer fernen Stadt'}. Warte, bis sie zurück sind.` };
    if (!this.shipsHome().length) return { short: 'Kein Schiff', long: 'Im Hafen liegt noch kein Schiff. Tippe auf den Hafen und bestelle eine Knarr.' };
    const q = this.tradeQuote(id, plan);
    if (!q || q.load <= 0) return { short: 'Nichts geladen', long: 'Lade Felle oder Holz zum Verkaufen, oder wähle Waren, die du kaufen möchtest.' };
    if (plan.wood % TRADE.woodBundle) return { short: 'Holz in Bündeln', long: `Holz verlädst du in Bündeln zu ${TRADE.woodBundle} Stück.` };
    if (plan.furs > this.state.res.furs) return { short: 'Zu wenig Felle', long: `Du hast nur ${this.state.res.furs} ${resName('furs', this.state.res.furs)}.` };
    if (plan.wood > this.state.res.wood) return { short: 'Zu wenig Holz', long: `Du hast nur ${Math.floor(this.state.res.wood)} Holz.` };
    for (const k of LUXURY_KEYS) {
      const n = plan.buy[k] ?? 0;
      if (n <= 0) continue;
      if (!pr.goods[k]) return { short: 'Gibt es dort nicht', long: `${p.name} verkauft ${NONE[k]}.` };
      if (n > pr.offer) return { short: 'Nicht so viel', long: `${p.name} gibt dir je Fahrt nur ${pr.offer} ${resName(k, pr.offer)}. Wird die Stadt freundlicher, gibt sie mehr.` };
      const room = Math.max(0, Math.floor(this.capacity(k) - this.state.res[k]));
      if (n > room) return { short: 'Lager zu klein', long: `In deinem Lager ist nur noch Platz für ${room} ${resName(k, room)}.` };
    }
    if (!q.ships) {
      const cargo = this.cargoHome();
      return { short: 'Zu viel Ladung', long: `Deine Schiffe im Hafen fassen zusammen ${cargo} Ladungen, du hast ${q.load} geplant.` };
    }
    if (q.net < 0 && this.state.res.gold < -q.net) return { short: 'Zu wenig Gold', long: `Für den Einkauf fehlen dir noch ${-q.net - this.state.res.gold} Gold. Verkaufe mehr Felle oder Holz, oder kaufe weniger.` };
    // Proviant für die Mannschaft
    if (this.state.res.food < q.food) return { short: 'Zu wenig Nahrung', long: `Proviant für die Fahrt: Dir fehlen noch ${Math.ceil(q.food - this.state.res.food)} Nahrung.` };
    return null;
  }
  /** Handelsfahrt: Schiffe ohne Soldaten segeln los. Fehlt Gold für den Einkauf, wird es gleich bezahlt. */
  startTrade(id: string, plan: TradePlan): boolean {
    const blocker = this.tradeBlocker(id, plan);
    if (blocker) return this.toast(blocker.long);
    const q = this.tradeQuote(id, plan);
    if (!q?.ships) return false;
    const now = this.now();
    const furs = Math.floor(plan.furs);
    const wood = Math.floor(plan.wood);
    const buy: Partial<Record<LuxuryKey, number>> = {};
    for (const k of LUXURY_KEYS) if ((plan.buy[k] ?? 0) > 0) buy[k] = Math.floor(plan.buy[k] ?? 0);
    this.state.res.furs -= furs;
    this.state.res.wood -= wood;
    this.state.res.food -= q.food;
    if (q.net < 0) this.state.res.gold -= -q.net;
    this.state.fleet = {
      place: id,
      ships: q.ships.map((sh) => sh.id),
      soldiers: [],
      depart: now,
      sail: q.sail,
      back: now + 2 * q.sail + TRADE.stayMs,
      trade: { sell: { furs, wood }, buy, gold: Math.max(0, q.net), value: q.income + q.cost },
    };
    this.state.stats.voyages++;
    this.landed = '';
    const n = q.ships.length;
    const where = placeById(id)?.name ?? 'der Stadt';
    this.toast(`${n === 1 ? 'Dein Schiff legt' : `Deine ${n} Schiffe legen`} zur Handelsfahrt ab. In ${formatDuration(q.sail / 1000)} ${n === 1 ? 'ist es' : 'sind sie'} in ${where}.`);
    this.emit({ type: 'fleetChanged', phase: 'out' });
    this.save();
    return true;
  }
  /** Die Handelsschiffe sind in der Stadt: Der Handel gilt, die Stadt wird freundlicher */
  private tradeArrived(f: FleetData, trip: TradeTrip): void {
    trip.done = true;
    const p = placeById(f.place);
    if (!p) return;
    this.state.stats.trades++;
    const before = this.mood(p.id);
    if (trip.value >= TRADE.minValue) this.state.trust[p.id] = Math.min(TRADE.maxTrust, this.trust(p.id) + 1);
    const after = this.mood(p.id);
    const harbor = this.harbor();
    this.gainXP(TRADE.xp, harbor ? this.labelAnchor(harbor) : undefined, 300);
    const change = before !== after && after ? ` ${p.name} ist dir jetzt ${MOOD_NAMES[after]}.` : '';
    const small = trip.value < TRADE.minValue ? ' Für so wenig Ware wird die Stadt nicht freundlicher.' : '';
    this.toast(`Handel in ${p.name} abgeschlossen. +${TRADE.xp} EP.${change}${small}`);
    this.save();
  }
  /** Die Handelsschiffe sind zurück: Gold und Waren kommen ins Lager (was nicht passt, kauft der Markt) */
  private tradeHome(trip: TradeTrip): void {
    const got: string[] = [];
    let gold = trip.gold;
    for (const k of LUXURY_KEYS) {
      const n = trip.buy[k] ?? 0;
      if (n <= 0) continue;
      const room = Math.max(0, Math.floor(this.capacity(k) - this.state.res[k]));
      const stored = Math.min(n, room);
      this.state.res[k] += stored;
      gold += (n - stored) * LUXURY.price[k];
      if (stored) got.push(`${stored} ${resName(k, stored)}`);
    }
    if (gold) {
      this.earnGold(gold);
      got.unshift(`${gold} Gold`);
    }
    const harbor = this.harbor();
    if (harbor && got.length) this.emit({ type: 'float', text: got.length === 1 ? `+${got[0]}` : '+ Waren', at: this.labelAnchor(harbor) });
    this.toast(`Deine Handelsschiffe sind zurück${got.length ? ` mit ${listText(got)}` : ''}.`);
  }

  /* ---------------- Waren und Feste (seit Version 0.0.22) ---------------- */

  /** Waren am Markt verkaufen: teuer, aber weniger, als die Städte dafür verlangen */
  sellLuxury(k: LuxuryKey, n = 1): boolean {
    if (!this.marketLevel()) return this.toast('Baue zuerst einen Markt.');
    const count = Math.min(Math.floor(n), this.state.res[k]);
    if (count <= 0) return this.toast(`Du hast ${NONE[k]}.`);
    const gold = count * LUXURY.price[k];
    this.state.res[k] -= count;
    this.earnGold(gold);
    this.toast(`Verkauft: ${count} ${resName(k, count)} für ${gold} Gold.`);
    this.save();
    return true;
  }
  /** Das laufende Fest, oder null */
  feast(now = this.now()): FeastData | null {
    const f = this.state.feast;
    return f && now < f.until ? f : null;
  }
  /** Faktor auf die Dauer jeder Arbeit: Beim Fest geht alles schneller */
  feastFactor(now = this.now()): number {
    const f = this.feast(now);
    return f ? FEASTS[f.kind].factor : 1;
  }
  feastRemainingMs(now = this.now()): number {
    const f = this.feast(now);
    return f ? f.until - now : 0;
  }
  /** Warum dieses Fest gerade nicht geht, oder null */
  feastBlocker(k: FeastKind): Blocker | null {
    if (!this.marketLevel()) return { short: 'Braucht Markt', long: 'Feste feierst du im Markt. Baue zuerst einen Markt.' };
    if (this.feast()) return { short: 'Fest läuft', long: 'Es wird schon gefeiert. Warte, bis das Fest vorbei ist.' };
    return this.resourceBlocker(FEASTS[k].cost);
  }
  /** Im Markt ein Fest feiern: Für eine Weile arbeiten alle schneller, dazu gibt es Erfahrung */
  holdFeast(k: FeastKind): boolean {
    const blocker = this.feastBlocker(k);
    if (blocker) return this.toast(blocker.long);
    const def = FEASTS[k];
    const now = this.now();
    this.pay(def.cost);
    this.state.feast = { kind: k, start: now, until: now + def.minutes * 60000 };
    this.state.stats.feasts++;
    const market = this.state.buildings.find((b) => b.type === 'markt' && b.done);
    this.gainXP(def.xp, market ? this.labelAnchor(market) : undefined, 300);
    this.toast(`${def.name} im Markt! ${def.minutes} Minuten lang arbeiten alle ${Math.round((1 / def.factor - 1) * 100)} % schneller.`);
    this.emit({ type: 'feastChanged', on: true });
    this.save();
    return true;
  }
  /** Einmal pro Bild: Ist das Fest vorbei? */
  private updateFeast(now: number): void {
    const f = this.state.feast;
    if (!f || now < f.until) return;
    this.state.feast = null;
    this.toast('Das Fest ist vorbei. Alle arbeiten wieder wie gewohnt.');
    this.emit({ type: 'feastChanged', on: false });
    this.save();
  }

  /* ---------------- Rammbock und Sturmleitern (seit Version 0.0.22) ---------------- */

  /** Fertige Rammböcke oder Sturmleitern im Dorf */
  siegeCount(k: SiegeKind): number {
    return this.state.siege[k] ?? 0;
  }
  /** Fertige, bestellte und gerade unterwegs: So viele gehören dem Dorf */
  siegeOwned(k: SiegeKind): number {
    const ordered = this.state.shipyard.filter((o) => o.kind === k).length;
    const away = k === 'rammbock' ? (this.state.fleet?.rams ?? 0) + (this.state.battle && !this.state.battle.sea ? (this.state.battle.rams?.length ?? 0) : 0) : 0;
    return this.siegeCount(k) + ordered + away;
  }
  private siegeOrderBlocker(k: SiegeKind): Blocker | null {
    const def = SIEGE[k];
    if (this.siegeOwned(k) >= def.max) return { short: 'Genug', long: `Du hast schon ${def.max} ${def.plural}. Mehr braucht dein Heer nicht.` };
    return this.resourceBlocker(def.cost);
  }

  /**
   * Kaserne: Ein freier Bewohner geht zur Kaserne und wird dort zum Soldaten ausgebildet.
   * Die Ausbildung läuft über Zeitpunkte, also auch bei geschlossener App weiter.
   */
  trainSoldier(id: number, kind: TroopKind = 'krieger'): boolean {
    const b = this.getBuilding(id);
    if (!b || b.type !== 'kaserne') return false;
    const blocker = this.trainBlocker(b, kind);
    if (blocker) return this.toast(blocker.long);
    const now = this.now();
    // Der nächste freie Bewohner geht hin
    const door = this.doorCell(b);
    const free = this.villagers.filter((v) => !v.task && !v.job);
    let best: { v: Villager; cost: number } | null = null;
    for (const v of free) {
      const r = door ? findPath(this.grid, this.cellOf(v.pos), [door]) : null;
      if (r && (!best || r.cost < best.cost)) best = { v, cost: r.cost };
    }
    const v = best?.v ?? free[0];
    this.pay(TROOPS[kind].cost);
    // Ein Reiter bekommt das beste freie Pferd
    const horse = TROOPS[kind].horse ? this.freeHorses()[0] : undefined;
    this.villagers.splice(this.villagers.indexOf(v), 1);
    v.inside = false;
    v.entering = false;
    v.recruit = true;
    // Er wohnt jetzt in der Kaserne; Name und Erfahrung nimmt er mit
    const p = this.personOf(v);
    if (p) this.state.people.splice(this.state.people.indexOf(p), 1);
    const who: Identity | undefined = p ? identityOf(p) : undefined;
    b.training = { start: now, house: v.house, kind, ...(who ? { who } : {}), ...(horse ? { horse: horse.id } : {}) };
    if (this.recruitRoute(v)) this.recruits.push(v);
    else this.emit({ type: 'villagerRemoved', id: v.id });
    this.emit({ type: 'float', text: 'Ausbildung beginnt', at: this.labelAnchor(b) });
    const on = horse ? ` auf ${horse.name}` : '';
    this.toast(`${who?.name ?? 'Ein Bewohner'} wird ${toTroop(kind, who?.f)}${on} ausgebildet · ${formatDuration(this.trainMs(b) / 1000)}`);
    if (horse) this.emit({ type: 'horsesChanged' });
    this.save();
    return true;
  }

  /**
   * Kaserne: Der Soldat mit den wenigsten Übungen wird entlassen und arbeitet wieder als Bewohner.
   * Gibt es sein Wohnhaus nicht mehr, zieht er fort.
   */
  dismissSoldier(id: number, soldier?: number): boolean {
    const b = this.getBuilding(id);
    if (!b || b.type !== 'kaserne') return false;
    if (!this.state.army.length) return this.toast('In der Kaserne wohnen keine Soldaten.');
    const home = this.readyTroops();
    if (!home.length) return this.toast(this.state.raid?.phase === 'fight' ? 'Alle Soldaten verteidigen gerade das Dorf. Warte, bis die Räuber fort sind.' : 'Alle Soldaten sind gerade im Kampf. Warte, bis sie zurück sind.');
    const now = this.now();
    if (soldier !== undefined && !home.some((a) => a.id === soldier)) {
      return this.toast(
        this.inRaid(soldier) ? 'Dieser Soldat verteidigt gerade das Dorf.' : this.state.army.some((a) => a.id === soldier) ? 'Dieser Soldat ist gerade im Kampf.' : 'Diesen Soldaten gibt es nicht mehr.',
      );
    }
    // Ohne Wahl: der schwächste, am liebsten einer, der gerade nicht übt
    const sol =
      home.find((a) => a.id === soldier) ??
      home.sort((a, c) => a.rank - c.rank || a.drills - c.drills || Number(this.isDrilling(a.id)) - Number(this.isDrilling(c.id)))[0];
    const rank = titleFor(rankName(sol.kind, sol.rank).name, sol.f);
    const name = sol.name ? `${rank} ${sol.name}` : rank;
    const er = sol.f ? 'Sie' : 'Er';
    this.state.army.splice(this.state.army.indexOf(sol), 1);
    // Seine Waffe bleibt in der Waffenkammer
    this.disarm(sol);
    // Sein Pferd bleibt im Stall
    const horse = this.horseOf(sol.id);
    if (horse) {
      delete horse.rider;
      this.emit({ type: 'horsesChanged' });
    }
    const w = this.soldiers.find((v) => v.soldier === sol.id);
    const house = this.getBuilding(sol.house);
    const at = this.labelAnchor(b);
    if (w) this.soldiers.splice(this.soldiers.indexOf(w), 1);
    if (house?.type === 'haus' && house.done) {
      // Wird wieder Bewohner: dort, wo der Soldat gerade steht
      if (w) this.emit({ type: 'villagerRemoved', id: w.id });
      const who = sol.name ? identityOf({ ...sol, name: sol.name }) : this.newIdentity(sol.id);
      const p: PersonData = { id: this.state.nextId++, house: house.id, ...who };
      this.state.people.push(p);
      const v = this.newWalker('worker', house.id);
      this.applyPerson(v, p);
      v.pos = w && this.walkableAt(w.pos) ? { ...w.pos } : this.homeSpot(v, this.homeCell(v) ?? this.cellOf(this.centerOf(b)));
      this.villagers.push(v);
      this.emit({ type: 'villagerAdded', villager: v });
      this.goHome(v, now);
      this.toast(`${name} entlassen. ${er} hilft wieder im Dorf.`);
    } else {
      if (w) {
        w.task = null;
        w.face = null;
        w.inside = false;
        w.entering = false;
        w.leaving = true;
        if (this.exitRoute(w)) this.leavers.push(w);
        else this.emit({ type: 'villagerRemoved', id: w.id });
      }
      this.toast(`${name} entlassen. ${sol.f ? 'Ihr' : 'Sein'} Wohnhaus gibt es nicht mehr, deshalb zieht ${sol.f ? 'sie' : 'er'} fort.`);
    }
    this.emit({ type: 'float', text: '−1 Soldat', at });
    this.save();
    return true;
  }

  /**
   * Zunfthaus: Ein Helfer bekommt einen Beruf. Wer darin schon Erfahrung hat, kommt zuerst dran,
   * sonst einer, der gerade nichts zu tun hat. Ab jetzt arbeitet er von selbst.
   */
  assignJob(k: JobKind): boolean {
    const blocker = this.jobBlocker(k);
    if (blocker) return this.toast(blocker.long);
    const p = this.jobCandidate(k);
    if (!p) return false;
    p.job = k;
    this.state.stats.jobs++;
    if (!this.isPaid(p)) this.payWage(p, this.now());
    const v = this.villagers.find((w) => w.person === p.id);
    if (v) {
      this.applyPerson(v, p);
      v.restUntil = 0;
      this.emit({ type: 'villagerChanged', villager: v });
    }
    const rank = this.jobRank(p, k);
    const title = titleFor(JOBS[k].name, p.f);
    this.toast(`${p.name} ist jetzt ${title}${rank ? ` (${titleFor(JOB_RANKS[rank].name, p.f)})` : ''}.`);
    this.save();
    return true;
  }

  /** Zunfthaus: Wer in diesem Beruf am wenigsten kann, wird wieder Helfer. Seine Erfahrung behält er. */
  unassignJob(k: JobKind): boolean {
    const all = this.jobHolders(k);
    if (!all.length) return this.toast(`Es gibt gerade keine ${JOBS[k].plural}.`);
    // Wer auf der Weltkarte unterwegs ist, behält seinen Beruf, bis er zurück ist
    const list = all.filter((q) => !this.onTrip(q.id));
    if (!list.length) return this.toast(`${all.length === 1 ? `${all[0].name} ist` : `Deine ${JOBS[k].plural} sind`} gerade unterwegs. Warte, bis ${all.length === 1 ? (all[0].f ? 'sie' : 'er') : 'sie'} zurück ${all.length === 1 ? 'ist' : 'sind'}.`);
    const busy = (p: PersonData) => Number(this.villagers.some((v) => v.person === p.id && !!v.task));
    const p = [...list].sort((a, c) => expIn(a, k) - expIn(c, k) || busy(a) - busy(c))[0];
    delete p.job;
    delete p.paid;
    this.unpaidShown.delete(p.id);
    const v = this.villagers.find((w) => w.person === p.id);
    if (v) {
      this.applyPerson(v, p);
      this.emit({ type: 'villagerChanged', villager: v });
    }
    this.toast(`${p.name} ist wieder ${titleFor('Helfer', p.f)} und macht, was du antippst.`);
    this.save();
    return true;
  }

  /** Zunfthaus: Ein Bewohner mit genug Erfahrung steigt gegen Gold zur nächsten Stufe auf */
  promoteWorker(personId: number): boolean {
    const p = this.state.people.find((q) => q.id === personId);
    if (!p) return false;
    const blocker = this.promoteWorkerBlocker(p);
    if (blocker) return this.toast(blocker.long);
    const k = p.job as JobKind;
    const rank = this.jobRank(p, k) + 1;
    const gold = promoteGold('job', rank);
    this.pay({ gold });
    p.ranks = { ...p.ranks, [k]: rank };
    this.state.stats.promoted++;
    const v = this.villagers.find((w) => w.person === p.id);
    const title = titleFor(JOB_RANKS[rank].name, p.f);
    if (v) {
      this.applyPerson(v, p);
      this.emit({ type: 'villagerChanged', villager: v, promoted: true });
      this.emit({ type: 'float', text: `${p.name}: ${title}`, at: { x: v.pos.x, y: 1.15, z: v.pos.z } });
    }
    const hall = this.guildHall();
    if (hall) this.emit({ type: 'float', text: `−${gold} Gold`, at: this.labelAnchor(hall) });
    const job = titleFor(JOBS[k].name, p.f);
    const done = rank === JOB_RANKS.length - 1 ? 'hat ausgelernt. Schneller arbeitet niemand.' : 'arbeitet jetzt etwas schneller.';
    this.toast(`${p.name} ist jetzt ${title} (${job}) und ${done} Lohn ab jetzt: ${this.wageOf(p)} Gold.`);
    this.save();
    return true;
  }

  /** Kaserne: Ein Soldat mit genug Übungen wird gegen Gold befördert */
  promoteSoldier(soldier: number): boolean {
    const sol = this.state.army.find((a) => a.id === soldier);
    if (!sol) return false;
    const blocker = this.promoteSoldierBlocker(sol);
    if (blocker) return this.toast(blocker.long);
    const gold = promoteGold('troop', sol.rank + 1);
    this.pay({ gold });
    sol.rank++;
    this.state.stats.ranked++;
    const title = titleFor(rankName(sol.kind, sol.rank).name, sol.f);
    const v = this.soldiers.find((w) => w.soldier === sol.id);
    if (v) {
      v.rank = sol.rank;
      v.ready = false;
      this.emit({ type: 'soldierPromoted', villager: v });
      this.emit({ type: 'float', text: `Befördert: ${title}`, at: { x: v.pos.x, y: 1.15, z: v.pos.z } });
    }
    const k = this.barracks();
    if (k) this.emit({ type: 'float', text: `−${gold} Gold`, at: this.labelAnchor(k) });
    const top = sol.rank >= TROOPS[sol.kind].ranks.length - 1;
    const name = sol.name ?? titleFor(TROOPS[sol.kind].name, sol.f);
    this.toast(`${name} wurde ${toRank(sol.kind, sol.rank, sol.f)} befördert!${top ? ` ${sol.f ? 'Sie' : 'Er'} hat ausgelernt und bewacht jetzt das Dorf.` : ''}`);
    this.save();
    return true;
  }

  /** Stall: Ein Pferd wird gegen Gold zur nächsten Stufe verbessert */
  upgradeHorse(id: number): boolean {
    const h = this.state.horses.find((x) => x.id === id);
    if (!h) return false;
    const blocker = this.horseUpgradeBlocker(h);
    if (blocker) return this.toast(blocker.long);
    const next = HORSE_LEVELS[h.level];
    this.pay({ gold: next.gold });
    h.level++;
    this.state.stats.horseUps++;
    const stall = this.stall();
    const at = stall ? this.labelAnchor(stall) : undefined;
    if (at) this.emit({ type: 'float', text: `${h.name}: ${next.name}`, at });
    const v = h.rider === undefined ? undefined : this.soldiers.find((w) => w.soldier === h.rider);
    if (v) {
      v.horse = h.level;
      this.emit({ type: 'soldierPromoted', villager: v });
    }
    this.emit({ type: 'horsesChanged' });
    this.toast(`${h.name} ist jetzt ein ${next.name}.${h.rider !== undefined ? ' Sein Reiter wird damit stärker und schneller.' : ''}`);
    this.gainXP(HORSES.xpTrain, at, 300);
    this.save();
    return true;
  }

  /**
   * Stall: Ein Pferd wird zum Späherpferd (on = true) oder wieder ein Pferd für alle.
   * Reiter nehmen das Späherpferd nicht; der Kundschafter reitet immer darauf.
   */
  setScoutSteed(id: number, on = true): boolean {
    const h = this.state.horses.find((x) => x.id === id);
    if (!h) return false;
    if (on) {
      if (h.scout) return false;
      const blocker = this.scoutSteedBlocker(h);
      if (blocker) return this.toast(blocker.long);
      const old = this.scoutSteed();
      if (old) delete old.scout;
      h.scout = true;
      this.toast(`${h.name} ist jetzt dein Späherpferd. Darauf reitet nur noch dein Kundschafter.`);
    } else {
      if (!h.scout) return false;
      if (this.horseOut(h.id)) return this.toast(`${h.name} ist gerade mit deinem Kundschafter unterwegs.`);
      delete h.scout;
      this.toast(`${h.name} ist kein Späherpferd mehr und steht wieder für Reiter bereit.`);
    }
    this.emit({ type: 'horsesChanged' });
    this.save();
    return true;
  }

  /** Stall: Ein Pferd ohne Reiter läuft zurück in die Wildnis */
  releaseHorse(id: number): boolean {
    const h = this.state.horses.find((x) => x.id === id);
    if (!h) return false;
    if (!this.freeHorses().includes(h) && !(h.scout && !this.horseOut(h.id))) {
      if (this.horseOut(h.id)) return this.toast(`${h.name} ist mit deinem Kundschafter unterwegs.`);
      return this.toast(h.rider !== undefined ? `${h.name} hat einen Reiter. Entlasse zuerst den Reiter in der Kaserne.` : `${h.name} ist einem Reiter in Ausbildung versprochen.`);
    }
    this.state.horses.splice(this.state.horses.indexOf(h), 1);
    this.emit({ type: 'horsesChanged' });
    this.toast(`${h.name} läuft zurück in die Wildnis.`);
    this.save();
    return true;
  }

  /** Weltkarte: Pferdeknechte ziehen zu einer Herde und fangen Wildpferde für den Stall */
  catchHorses(id: string): boolean {
    const blocker = this.catchBlocker(id);
    if (blocker) return this.toast(blocker.long);
    const p = placeById(id);
    if (!isHerd(p)) return false;
    const crew = this.catchCrew();
    if (!crew.length) return false;
    this.pay(HORSES.catchCost);
    const max = this.catchLead(crew);
    this.state.map.catch = { place: id, start: this.now(), out: catchOutMs(p.x, p.z, this.catchFactor(crew)), route: scoutRoute(p.x, p.z), who: crew.map((c) => c.id), max };
    this.setOut(crew.map((c) => c.id));
    this.emit({ type: 'catchChanged' });
    const names = listText(crew.map((c) => c.name));
    const back = formatDuration(this.catchRemainingMs() / 1000);
    this.toast(
      crew.length === 1
        ? `${names} zieht los zu ${p.name}. In ${back} ist ${crew[0].f ? 'sie' : 'er'} mit ${max === 1 ? 'einem Pferd' : `bis zu ${max} Pferden`} zurück.`
        : `${names} ziehen los zu ${p.name}. In ${back} sind sie mit bis zu ${max} Pferden zurück.`,
    );
    this.save();
    return true;
  }

  /** Übt dieser Soldat gerade (oder ist auf dem Weg zum Übungsplatz)? */
  private isDrilling(soldierId: number): boolean {
    return this.soldiers.some((v) => v.soldier === soldierId && v.task?.type === 'drill');
  }

  /** Gebäude an eine neue Stelle setzen und/oder drehen; kostet nichts, Bauzeit und Felder laufen weiter */
  moveBuilding(id: number, x: number, z: number, rot?: number): boolean {
    const b = this.getBuilding(id);
    if (!b) return false;
    const r = (((rot ?? b.rot) % 4) + 4) % 4;
    if (b.x === x && b.z === z && b.rot === r) return true;
    const spot = this.moveBlocker(id, x, z, r);
    if (spot) return this.toast(spot);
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
      } else if (this.blockedOnRoute(v) || !this.passableAt(v, v.pos)) {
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
    this.state.people = this.state.people.filter((p) => p.house !== id);
    // Ohne Zunfthaus oder Arbeitsstätte werden die Leute mit diesem Beruf wieder Helfer
    const lost = this.checkJobs();
    // Soldaten aus diesem Haus bleiben Soldaten, haben aber kein Zuhause mehr
    for (const sol of this.state.army) if (sol.house === id) sol.house = 0;
    const k = this.barracks();
    if (k?.training?.house === id) k.training.house = 0;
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
    const helpers = lost.length ? ` ${listText(lost.map((p) => p.name))} ${lost.length === 1 ? `ist wieder ${titleFor('Helfer', lost[0].f)}` : 'sind wieder Helfer'}.` : '';
    this.toast(b.done ? `${d.name} abgerissen.${back}${residents.length ? ' Die Bewohner sind fortgezogen.' : ''}${helpers}` : `Bau abgebrochen: ${d.name}.${back}`);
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
    if (BUILDINGS[b.type].cliff) return this.toast(cliffTurn(b.type));
    const rot = (b.rot + 1) % 4;
    const tries: [number, number][] = [[0, 0], [0, -1], [-1, 0], [1, -1], [-1, 1], [0, 1], [1, 0], [-1, -1], [1, 1]];
    let offPath = false;
    for (const [dx, dz] of tries) {
      const why = this.moveBlocker(id, b.x + dx, b.z + dz, rot);
      if (!why) return this.moveBuilding(id, b.x + dx, b.z + dz, rot);
      if (why === PATH_RULE) offPath = true;
    }
    return this.toast(offPath ? 'Gedreht stünde es nicht mehr direkt an einem Weg.' : 'Zum Drehen ist hier zu wenig Platz.');
  }

  /** Warum gerade keine Zäune gehen (null = es geht) */
  fenceBlocker(): Blocker | null {
    if (this.state.level < FENCE.level) return { short: `ab Level ${FENCE.level}`, long: `Zäune gibt es ab Level ${FENCE.level}.` };
    return null;
  }

  /** Zaun auf ein freies Feld setzen */
  addFence(x: number, z: number): FenceEdit {
    if (this.fenceBlocker()) return 'locked';
    if (this.hasFence(x, z)) return 'exists';
    if (!this.tileFree(x, z)) return 'blocked';
    if (this.state.res.wood < FENCE.cost) return 'nowood';
    this.state.res.wood -= FENCE.cost;
    this.clearRemains(x, z);
    this.fence[x][z] = true;
    this.state.fences.push([x, z]);
    this.state.stats.fence++;
    this.emit({ type: 'fenceChanged' });
    return 'added';
  }

  /** Zaun abbauen; das Holz ist verbaut */
  removeFence(x: number, z: number): boolean {
    if (!this.hasFence(x, z)) return false;
    this.fence[x][z] = false;
    this.state.fences = this.state.fences.filter(([a, b]) => a !== x || b !== z);
    this.setGate(x, z, false);
    this.emit({ type: 'fenceChanged' });
    return true;
  }

  /** Tor in einen Zaun einbauen oder wieder schließen; kostet nichts. Ergebnis: ob jetzt ein Tor dort ist */
  toggleGate(x: number, z: number): boolean {
    if (!this.hasFence(x, z)) return false;
    const open = !this.gate[x][z];
    this.setGate(x, z, open);
    this.toast(open ? 'Hier ist jetzt ein Tor: Die Bewohner gehen hindurch.' : 'Das Tor ist wieder ein Zaun.');
    this.emit({ type: 'fenceChanged' });
    this.save();
    return open;
  }

  private setGate(x: number, z: number, on: boolean): void {
    if (this.gate[x][z] === on) return;
    this.gate[x][z] = on;
    if (on) this.state.gates.push([x, z]);
    else this.state.gates = this.state.gates.filter(([a, b]) => a !== x || b !== z);
  }

  /** Ein Zaunfeld auf ein freies Feld versetzen; kostet nichts */
  moveFence(fx: number, fz: number, tx: number, tz: number): boolean {
    if (!this.hasFence(fx, fz)) return false;
    if (fx === tx && fz === tz) return true;
    if (!this.tileFree(tx, tz)) return false;
    const f = this.state.fences.find(([a, b]) => a === fx && b === fz);
    if (!f) return false;
    f[0] = tx;
    f[1] = tz;
    this.fence[fx][fz] = false;
    this.fence[tx][tz] = true;
    // Ein Tor zieht mit um
    if (this.gate[fx][fz]) {
      this.setGate(fx, fz, false);
      this.setGate(tx, tz, true);
    }
    this.clearRemains(tx, tz);
    this.emit({ type: 'fenceChanged' });
    this.save();
    return true;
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
    this.raidSim = null;
    this.lastTick = 0;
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
      if (b.training && b.done && now >= b.training.start + this.trainMs(b)) this.finishTraining(b);
    }
    if (this.state.battle && now >= this.state.battle.start + this.state.battle.dur) this.finishBattle();
    this.updateFleet(now);
    this.updateFeast(now);
    this.updateRaid(now);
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
      this.dispatchSoldiers(now);
      this.payWages(now);
      this.dispatchWorkers(now);
      this.updateScout(now);
      this.updateCatch(now);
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
    const first = !this.state.stats.built[b.type];
    this.state.stats.built[b.type] = (this.state.stats.built[b.type] ?? 0) + 1;
    this.startBaking(b, now);
    this.emit({ type: 'buildingDone', building: b });
    const at = this.labelAnchor(b);
    if (b.type === 'zunfthaus' && first) {
      // Die Kasse der Zunft: Damit sind die ersten Löhne bezahlt
      this.state.res.gold += WAGES.startGold;
      this.toast(`${def.name} ist fertig! In der Kasse der Zunft liegen ${WAGES.startGold} Gold für die ersten Löhne.`);
      this.emit({ type: 'float', text: `+${WAGES.startGold} Gold`, at, delay: 300 });
    } else this.toast(`${def.name} ist fertig!`);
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

  /** Ein Soldat ist fertig ausgebildet und kommt aus der Kaserne */
  private finishTraining(b: BuildingData): void {
    const house = b.training?.house ?? 0;
    let kind = b.training?.kind ?? 'krieger';
    const promised = b.training?.horse;
    const rider = kind === 'reiter';
    const id = this.state.nextId++;
    const who = b.training?.who ?? this.newIdentity(id);
    delete b.training;
    // Ein Reiter steigt auf sein Pferd; ist keines mehr frei, kämpft er zu Fuß
    let horse: HorseData | undefined;
    if (kind === 'reiter') {
      horse = this.state.horses.find((h) => h.id === promised && h.rider === undefined) ?? this.freeHorses()[0];
      if (horse) horse.rider = id;
      else kind = 'krieger';
    }
    const sol: SoldierData = { id, house: this.getBuilding(house) ? house : 0, drills: 0, rank: 0, kind, ...who };
    // Liegt in der Waffenkammer eine passende Eisenwaffe, nimmt er sie mit
    if (this.armoryCount(kind) > 0) {
      sol.weapon = true;
      this.state.armory[kind] = this.armoryCount(kind) - 1;
    }
    this.state.army.push(sol);
    this.state.stats.recruited++;
    if (kind === 'bogner') this.state.stats.archers++;
    if (horse) {
      this.state.stats.riders++;
      this.emit({ type: 'horsesChanged' });
    }
    // Ist der Bewohner noch auf dem Weg zur Kaserne, geht er jetzt hinein
    for (const v of this.recruits) this.emit({ type: 'villagerRemoved', id: v.id });
    this.recruits.length = 0;
    this.spawnSoldier(sol, b, false);
    const at = this.labelAnchor(b);
    this.emit({ type: 'float', text: `+1 ${TROOPS[kind].name}`, at });
    const ground = this.state.buildings.some((g) => g.type === 'uebungsplatz' && g.done);
    const title = titleFor(TROOPS[kind].name, who.f);
    const er = who.f ? 'sie' : 'er';
    const learn = kind === 'bogner' ? 'zu schießen' : kind === 'reiter' ? 'zu reiten' : 'zu kämpfen';
    const ride = horse ? ` ${who.f ? 'Sie' : 'Er'} reitet auf ${horse.name}.` : '';
    const walk = rider && !horse ? ` Es war kein Pferd mehr frei, deshalb kämpft ${er} zu Fuß.` : '';
    this.toast(`${who.name} ist ${who.f ? 'als neue' : 'als neuer'} ${title} fertig ausgebildet!${ride}${walk}${ground ? '' : ` Baue einen Übungsplatz, dort lernt ${er} ${learn}.`}`);
    this.gainXP(ARMY.xpTrain, at, 400);
    this.save();
  }

  /** Nahrung wird laufend gegessen; ohne Nahrung hungern die Bewohner */
  private eat(dt: number): void {
    const horses = this.homeHorses().length;
    if (!this.eaters() && !horses) return;
    this.eatAcc += (dt * this.foodPerMinute()) / 60;
    while (this.eatAcc >= 1 && this.state.res.food > 0) {
      this.state.res.food--;
      this.eatAcc--;
    }
    this.eatAcc = Math.min(this.eatAcc, 1);
    const hungry = this.isHungry();
    const also = horses ? ' Auch deine Pferde bekommen nichts und laufen bald davon.' : '';
    if (hungry && !this.wasHungry) this.toast(`Deine Bewohner hungern und arbeiten langsamer. Ernte deine Felder, sonst verlassen sie das Dorf!${also}`);
    else if (!hungry && this.wasHungry) this.toast('Deine Bewohner sind wieder satt.');
    this.wasHungry = hungry;
    this.starveHorses(dt);
  }

  /** Ohne Nahrung läuft nach einer Weile ein Pferd davon, dann immer wieder eines */
  private starveHorses(dt: number): void {
    if (this.state.res.food > 0 || !this.homeHorses().length) {
      this.horseHungerMs = 0;
      return;
    }
    this.horseHungerMs += dt * 1000;
    if (this.horseHungerMs < HORSES.runAfterMs) return;
    this.horseHungerMs = HORSES.runAfterMs - HORSES.runEveryMs;
    // Zuerst eines ohne Reiter, das schwächste
    const weakest = (list: HorseData[]) => [...list].sort((a, c) => a.level - c.level || c.id - a.id)[0];
    const home = this.homeHorses();
    const h = weakest(home.filter((x) => x.rider === undefined)) ?? weakest(home);
    if (!h) return;
    this.state.horses.splice(this.state.horses.indexOf(h), 1);
    const k = this.barracks();
    if (k?.training?.horse === h.id) delete k.training.horse;
    let walk = '';
    const sol = h.rider === undefined ? undefined : this.state.army.find((a) => a.id === h.rider);
    if (sol) {
      this.dismount(sol);
      walk = ` ${sol.name ?? 'Sein Reiter'} kämpft jetzt zu Fuß.`;
    }
    const stall = this.stall();
    if (stall) this.emit({ type: 'float', text: '−1 Pferd', at: this.labelAnchor(stall) });
    this.emit({ type: 'horsesChanged' });
    this.toast(`${h.name} hatte Hunger und ist davongelaufen!${walk} Sorge für Nahrung, sonst laufen noch mehr Pferde fort.`);
    this.save();
  }

  /** Ein Reiter ohne Pferd kämpft als Krieger weiter; sein Rang bleibt */
  private dismount(sol: SoldierData): void {
    // Seine Lanze kommt in die Waffenkammer; zu Fuß braucht er ein Schwert
    this.disarm(sol);
    sol.kind = 'krieger';
    sol.rank = Math.min(sol.rank, TROOPS.krieger.ranks.length - 1);
    if (this.armoryCount('krieger') > 0) {
      this.state.armory.krieger = this.armoryCount('krieger') - 1;
      sol.weapon = true;
    }
    const v = this.soldiers.find((w) => w.soldier === sol.id);
    if (!v) return;
    v.troop = 'krieger';
    delete v.horse;
    if (sol.weapon) v.weapon = true;
    else delete v.weapon;
    if (v.task?.type === 'drill') v.task = { ...v.task, bow: undefined };
    this.emit({ type: 'soldierPromoted', villager: v });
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
    this.newcomer(dt);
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

  /** Ein Bewohner verlässt das Dorf: Helfer ohne Arbeit gehen zuerst, Leute mit Beruf zuletzt */
  private leaveVillage(): void {
    const v =
      this.villagers.find((w) => !w.task && !w.job) ??
      this.villagers.find((w) => !w.job) ??
      this.villagers.find((w) => !w.task) ??
      this.villagers[this.villagers.length - 1];
    if (!v) return;
    const house = this.getBuilding(v.house);
    if (house) {
      house.away = (house.away ?? 0) + 1;
      this.emit({ type: 'float', text: '−1 Bewohner', at: this.labelAnchor(house) });
    }
    const p = this.personOf(v);
    if (p) p.away = true;
    this.state.stats.left++;
    this.sendAway(v);
    this.toast(`${p?.name ?? 'Ein Bewohner'} hat das Dorf verlassen, weil es nichts zu essen gab.`);
    this.save();
  }

  /** Bewohner verlässt das Dorf und läuft zum Kartenrand */
  private sendAway(v: Villager): void {
    if (v.mount !== undefined) {
      delete v.mount;
      this.emit({ type: 'villagerChanged', villager: v });
      this.emit({ type: 'horsesChanged' });
    }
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

  /** Für einen gefallenen Soldaten zieht nach einer Weile ein neuer Bewohner ins leere Haus */
  private newcomer(dt: number): void {
    const house = this.state.buildings.find((b) => b.type === 'haus' && b.done && (b.vacant ?? 0) > 0);
    if (!house || this.state.res.food < FOOD.returnFood) {
      this.newcomerMs = 0;
      return;
    }
    this.newcomerMs += dt * 1000;
    if (this.newcomerMs < BATTLE.newcomerMs) return;
    this.newcomerMs = 0;
    house.vacant = Math.max(0, (house.vacant ?? 0) - 1);
    if (!house.vacant) delete house.vacant;
    const p = this.addPerson(house.id);
    this.walkIn(house, p);
    this.toast(`${p.name} ist neu im Dorf und in ein leeres Wohnhaus gezogen.`);
    this.save();
  }

  /** Ein Fortgezogener kommt vom Kartenrand zurück nach Hause */
  private returnHome(b: BuildingData): void {
    b.away = Math.max(0, (b.away ?? 0) - 1);
    if (!b.away) delete b.away;
    // Wer fortgezogen ist, kommt mit Namen und Beruf zurück (wenn sein Platz im Beruf noch frei ist)
    const p = this.state.people.find((q) => q.house === b.id && q.away) ?? this.addPerson(b.id);
    delete p.away;
    this.walkIn(b, p);
    this.checkJobs();
    this.toast(`${p.name} ist ins Dorf zurückgekehrt.`);
    this.save();
  }

  /** Ein Bewohner kommt vom Kartenrand und geht in dieses Wohnhaus */
  private walkIn(b: BuildingData, p: PersonData): void {
    const v = this.newWalker('worker', b.id);
    this.applyPerson(v, p);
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
    const r = findPath(this.gridOf(v), this.cellOf(v.pos), this.edgeCells());
    if (!r) return false;
    const exit = this.beyondEdge(r.cells[r.cells.length - 1]);
    v.route = r.cells.length > 1 ? [...this.routeFrom(r.cells, tileCenter(r.cells[r.cells.length - 1].x, r.cells[r.cells.length - 1].z, this.size)), exit] : [exit];
    v.idleUntil = Infinity;
    return true;
  }

  /* ---------------- Überfälle ---------------- */

  /** Der laufende Überfall (Warnung oder Kampf), oder null */
  raid(): RaidData | null {
    return this.state.raid;
  }
  /** Kommen schon Räuber? */
  raidsUnlocked(): boolean {
    return this.state.level >= RAID.level;
  }
  /** Warnung: Millisekunden bis die Räuber da sind; Kampf: Sekunden seit Beginn (als negative Zahl in ms) */
  raidCountdownMs(now = this.now()): number {
    const r = this.state.raid;
    return r ? r.at - now : 0;
  }
  /** Räuber, die noch kommen oder im Dorf sind */
  raidersLeft(): number {
    const r = this.state.raid;
    if (!r) return 0;
    return this.raidSim ? this.raidSim.raidersLeft() : r.band.length;
  }

  /** Lange nicht gespielt (App zu oder im Hintergrund): Der nächste Überfall kommt frühestens eine Weile später */
  private raidPause(now: number): void {
    const s = this.state;
    if (s.raid?.phase === 'warn') s.raid.at = Math.max(s.raid.at, now + RAID.warnMs);
    else if (!s.raid && s.raidNext) s.raidNext = Math.max(s.raidNext, now + RAID.afterLoadMs);
  }

  /** Einmal pro Bild: Überfälle planen, ankündigen, ausrechnen und beenden */
  private updateRaid(now: number): void {
    const s = this.state;
    if (this.lastTick && now - this.lastTick > RAID.pauseMs) this.raidPause(now);
    this.lastTick = now;
    const r = s.raid;
    if (r?.phase === 'fight') {
      const sim = this.raidSim ?? this.startRaidSim(r);
      if (!sim) {
        this.endRaid(now, null);
        return;
      }
      sim.advanceTo((now - r.at) / 1000);
      if (sim.done) this.finishRaid(sim, now);
      return;
    }
    if (r?.phase === 'warn') {
      if (now >= r.at) this.beginRaid(r, now);
      return;
    }
    if (!this.raidsUnlocked()) return;
    if (!s.raidNext) {
      s.raidNext = now + RAID.firstMs;
      return;
    }
    if (now < s.raidNext) return;
    // Ist die Flotte auf See, warten die Räuber, bis sie wieder im Hafen ist
    if (s.fleet) {
      const f = s.fleet;
      s.raidNext = (f.back ?? (s.battle ? s.battle.start + s.battle.dur : now) + f.sail) + RAID.afterBattleMs;
      return;
    }
    // Während eines Kampfes um einen fremden Ort warten die Räuber, bis die Soldaten zurück sind
    if (s.battle) {
      s.raidNext = s.battle.start + s.battle.dur + RAID.afterBattleMs;
      return;
    }
    this.warnRaid(now);
  }

  /** Räuber sind im Anmarsch: Die Soldaten lassen alles stehen und sammeln sich an der Kaserne */
  private warnRaid(now: number): void {
    const s = this.state;
    const store = this.raidStore();
    const cost = this.raidCost();
    const first: RaidData['side'] = this.random() < 0.5 ? 'sued' : 'ost';
    const other: RaidData['side'] = first === 'sued' ? 'ost' : 'sued';
    let side = first;
    let entry = store ? this.raidEntry(cost, store, first) : null;
    if (store && !entry) {
      side = other;
      entry = this.raidEntry(cost, store, other);
    }
    if (!entry) {
      // Kein Weg zum Lager: später noch einmal versuchen
      s.raidNext = now + RAID.gapMs[0];
      return;
    }
    const band = raidBand(s.level, this.random());
    s.raid = { phase: 'warn', at: now + RAID.warnMs, seed: Math.floor(this.random() * 2 ** 31), entry, side, band };
    for (const v of this.soldiers) {
      if (v.task) this.release(v.task);
      v.task = null;
      v.face = null;
      v.inside = false;
      v.entering = false;
      this.goHome(v, now);
    }
    const lead = band.includes('hauptmann') ? ', angeführt von einem Hauptmann,' : '';
    const from = side === 'sued' ? 'Süden' : 'Osten';
    const defenders = s.army.length || this.countOf('bogenturm') || this.countOf('katapult');
    const tip = defenders
      ? s.army.length
        ? ' Deine Soldaten sammeln sich an der Kaserne.'
        : ''
      : ' Du hast noch keine Verteidiger: Bilde in der Kaserne Soldaten aus oder baue einen Bogenschützenturm.';
    this.toast(`Räuber im Anmarsch! In ${Math.round(RAID.warnMs / 1000)} Sekunden erreichen ${band.length} Räuber${lead} ${HOME_PLACE.name} von ${from}.${tip}`);
    this.emit({ type: 'raidChanged', phase: 'warn' });
    this.save();
  }

  /** Die Räuber sind da: Alle Soldaten im Dorf kämpfen von dort aus, wo sie gerade stehen */
  private beginRaid(r: RaidData, now: number): void {
    const half = this.size / 2;
    const round = (n: number) => Math.round(n * 100) / 100;
    r.troops = [];
    for (const v of [...this.soldiers]) {
      if (v.soldier === undefined) continue;
      r.troops.push({ soldier: v.soldier, x: round(v.pos.x + half), z: round(v.pos.z + half) });
      this.soldiers.splice(this.soldiers.indexOf(v), 1);
      if (v.task) this.release(v.task);
      this.emit({ type: 'villagerRemoved', id: v.id });
    }
    r.phase = 'fight';
    r.at = now;
    this.raidSim = null;
    const sim = this.startRaidSim(r);
    if (!sim) {
      this.endRaid(now, null);
      return;
    }
    const guns = this.countOf('bogenturm') + this.countOf('katapult');
    const who = r.troops.length && guns ? 'Deine Soldaten und Türme wehren sich.' : r.troops.length ? 'Deine Soldaten stellen sich ihnen entgegen.' : guns ? 'Deine Türme schießen auf sie.' : 'Niemand hält sie auf.';
    this.toast(`Die Räuber sind da und ziehen zum Lager! ${who}`);
    this.emit({ type: 'raidChanged', phase: 'fight' });
    this.save();
  }

  /** Simulation des Kampfes aus dem Spielstand; nach dem Neuladen rechnet sie bis jetzt nach */
  private startRaidSim(r: RaidData): RaidSim | null {
    const setup = this.raidSetup(r);
    this.raidSim = setup ? new RaidSim(setup) : null;
    return this.raidSim;
  }

  /** Aufbau des Überfalls: Gelände, Lager, Soldaten, Türme und Katapulte */
  raidSetup(r: RaidData): RaidSetup | null {
    const store = this.raidStore();
    if (!store) return null;
    const n = this.size;
    const edge: { x: number; z: number }[] = [];
    for (let i = 0; i < n; i++) edge.push(r.side === 'sued' ? { x: i, z: n - 1 } : { x: n - 1, z: i });
    const barracks = this.barracks();
    const soldiers: RaidSetup['soldiers'] = [];
    for (const t of r.troops ?? []) {
      const sol = this.state.army.find((a) => a.id === t.soldier);
      if (!sol) continue;
      soldiers.push({
        soldier: sol.id,
        kind: sol.kind,
        rank: sol.rank,
        ...(sol.kind === 'reiter' ? { horse: this.horseOf(sol.id)?.level ?? 1 } : {}),
        ...(sol.weapon ? { weapon: true } : {}),
        x: t.x,
        z: t.z,
      });
    }
    const guns = (type: BuildingType) =>
      this.state.buildings
        .filter((b) => b.type === type && b.done)
        .map((b) => {
          const { w, h } = this.dims(b);
          return { x: b.x + w / 2, z: b.z + h / 2, level: b.level };
        });
    return {
      size: n,
      cost: this.raidCost(),
      store,
      entry: r.entry,
      edge,
      raiders: r.band,
      soldiers,
      muster: barracks ? this.doorCell(barracks) : null,
      towers: guns('bogenturm'),
      catapults: guns('katapult'),
      seed: r.seed,
    };
  }

  /** Felder des Lagers: Dorthin wollen die Räuber */
  private raidStore(): RaidSetup['store'] | null {
    const b = this.state.buildings.find((x) => x.type === 'lager');
    if (!b) return null;
    const { w, h } = this.dims(b);
    return { x0: b.x, z0: b.z, x1: b.x + w - 1, z1: b.z + h - 1 };
  }

  /** Preis jedes Feldes für Räuber und Soldaten: wie für die Soldaten im Dorf */
  private raidCost(): Float32Array {
    const n = this.size;
    const cost = new Float32Array(n * n);
    for (let x = 0; x < n; x++) {
      for (let z = 0; z < n; z++) {
        cost[x * n + z] = this.soldierGrid.walkable(x, z) ? (this.fence[x][z] && !this.gate[x][z] ? FENCE.climb : this.path[x][z] ? 1 / TIMING.pathBonus : 1) : Infinity;
      }
    }
    return cost;
  }

  /** Ein Randfeld dieser Seite, von dem aus es einen Weg zum Lager gibt (eher eines der näheren) */
  private raidEntry(cost: Float32Array, store: RaidSetup['store'], side: RaidData['side']): { x: number; z: number } | null {
    const n = this.size;
    const dist = storeDistances(n, cost, store);
    const cells: { x: number; z: number; d: number }[] = [];
    for (let i = 0; i < n; i++) {
      const c = side === 'sued' ? { x: i, z: n - 1 } : { x: n - 1, z: i };
      const d = dist[c.x * n + c.z];
      if (d < Infinity) cells.push({ ...c, d });
    }
    if (!cells.length) return null;
    cells.sort((a, b) => a.d - b.d);
    const c = cells[Math.floor(this.random() * Math.ceil(cells.length / 2))];
    return { x: c.x, z: c.z };
  }

  /** Der Überfall ist vorbei: Beute verloren oder Kopfgeld, Erfahrung, Soldaten gehen heim */
  private finishRaid(sim: RaidSim, now: number): void {
    const s = this.state;
    const out = sim.outcome();
    const total = sim.fighters.filter((f) => f.side === 'r').length;
    const stolen: Cost = {};
    let bounty = 0;
    if (out.escaped > 0) {
      const share = Math.min(RAID.stealMax, out.escaped * RAID.stealEach);
      for (const k of RAID.steal) {
        const n = Math.floor(s.res[k] * share);
        if (n <= 0) continue;
        stolen[k] = n;
        s.res[k] -= n;
      }
      s.stats.raided++;
    } else {
      s.stats.repelled++;
      bounty = out.slain * RAID.bountyEach;
      s.res.gold += bounty;
    }
    s.stats.robbers += out.slain;
    const xp = out.slain * RAID.xpEach + (out.escaped ? 0 : RAID.xpRepel);
    const result: RaidResult = { slain: out.slain, escaped: out.escaped, total, stolen, xp, bounty, down: out.down.length };
    this.endRaid(now, result, sim);
    const lager = s.buildings.find((b) => b.type === 'lager');
    this.gainXP(xp, lager ? this.labelAnchor(lager) : undefined, 300);
    if (bounty && lager) this.emit({ type: 'float', text: `+${bounty} Gold`, at: { ...this.labelAnchor(lager), y: this.labelAnchor(lager).y + 0.3 }, delay: 700 });
    this.save();
  }

  /** Überfall beenden: Die Verteidiger kommen als Figuren zurück und gehen heim; nächster Überfall planen */
  private endRaid(now: number, result: RaidResult | null, sim?: RaidSim): void {
    const s = this.state;
    const r = s.raid;
    const barracks = this.barracks();
    const half = this.size / 2;
    const ids = r?.troops?.map((t) => t.soldier) ?? [];
    s.raid = null;
    this.raidSim = null;
    for (const id of ids) {
      const sol = s.army.find((a) => a.id === id);
      if (!sol || !barracks || this.soldiers.some((v) => v.soldier === id)) continue;
      this.spawnSoldier(sol, barracks, true);
      const v = this.soldiers[this.soldiers.length - 1];
      const f = sim?.fighters.find((g) => g.side === 's' && g.soldier === id);
      if (f) {
        const pos = { x: f.x - half, z: f.z - half };
        if (this.passableAt(v, pos)) v.pos = pos;
        // Verwundete ruhen sich aus, bevor sie wieder üben
        if (f.mode === 'down') {
          v.restUntil = now + RAID.woundMs;
          v.wounded = true;
        }
      }
      this.goHome(v, now);
      this.emit({ type: 'villagerAdded', villager: v });
    }
    s.raidNext = now + RAID.gapMs[0] + this.random() * (RAID.gapMs[1] - RAID.gapMs[0]);
    if (result) this.toast(raidText(result));
    this.emit({ type: 'raidChanged', phase: 'end', ...(result ? { result } : {}) });
    this.save();
  }

  /* ---------------- Bewohner ---------------- */

  private addVillagers(b: BuildingData, n: number, at: Vec3): void {
    if (n <= 0) return;
    for (let i = 0; i < n; i++) this.spawnVillager(b, false);
    this.emit({ type: 'float', text: n === 1 ? '+1 Bewohner' : `+${n} Bewohner`, at, delay: 450 });
  }

  /** Bewohner-Figur vor ihrem Haus; ohne gespeicherte Person zieht ein neuer Bewohner mit Namen ein */
  private spawnVillager(b: BuildingData, silent: boolean, person = this.addPerson(b.id)): void {
    const v = this.newWalker('worker', b.id);
    this.applyPerson(v, person);
    const home = this.homeCell(v);
    v.pos = home ? this.homeSpot(v, home) : this.centerOf(b);
    this.villagers.push(v);
    if (!silent) this.emit({ type: 'villagerAdded', villager: v });
  }

  /* ---------------- Bewohner mit Namen und Beruf ---------------- */

  /** Figur und gespeicherte Person verbinden: Beruf und Stufe für Arbeit und Grafik */
  private applyPerson(v: Villager, p: PersonData): void {
    v.person = p.id;
    if (p.job) {
      v.job = p.job;
      v.jobRank = this.jobRank(p);
      v.ready = this.jobReady(p);
    } else {
      delete v.job;
      delete v.jobRank;
      delete v.ready;
    }
  }

  /** Neuer Bewohner eines Wohnhauses mit einem Namen, den es im Dorf noch nicht gibt */
  private addPerson(house: number, away = false): PersonData {
    const id = this.state.nextId++;
    const p: PersonData = { id, house, ...this.newIdentity(id), ...(away ? { away: true } : {}) };
    this.state.people.push(p);
    return p;
  }

  /**
   * Ein Name, der im Dorf noch frei ist. Er hängt nur von der Nummer ab (nicht vom Zufall des
   * Spiels), damit Namen beim Laden alter Spielstände den übrigen Ablauf nicht verändern.
   */
  private newIdentity(seed: number): Identity {
    const rnd = mulberry32(seed * 7919 + 104729);
    const f = rnd() < 0.5;
    const list = f ? NAMES.f : NAMES.m;
    const used = new Set<string>([...this.state.people.map((p) => p.name), ...this.state.army.map((a) => a.name ?? '')]);
    const k = this.barracks()?.training?.who;
    if (k) used.add(k.name);
    const start = Math.floor(rnd() * list.length);
    for (let i = 0; i < list.length; i++) {
      const name = list[(start + i) % list.length];
      if (!used.has(name)) return { name, ...(f ? { f: true } : {}) };
    }
    return { name: `${list[start]} ${f ? 'die' : 'der'} Jüngere`, ...(f ? { f: true } : {}) };
  }

  /**
   * Gespeicherte Bewohner passend zu den Wohnhäusern: so viele im Dorf, wie dort wohnen und
   * nicht Soldat sind, und so viele fortgezogen, wie das Haus vermisst. Ältere Spielstände
   * bekommen so ihre Namen.
   */
  private syncPeople(): void {
    const s = this.state;
    const houses = s.buildings.filter((b) => b.type === 'haus' && b.done);
    const ids = new Set(houses.map((b) => b.id));
    s.people = s.people.filter((p) => ids.has(p.house));
    // Soldaten aus älteren Spielständen bekommen ebenfalls einen Namen
    for (const sol of s.army) if (!sol.name) Object.assign(sol, this.newIdentity(sol.id));
    for (const b of houses) {
      const mine = s.people.filter((p) => p.house === b.id);
      this.fitPeople(mine.filter((p) => p.away), b.away ?? 0, b.id, true);
      this.fitPeople(mine.filter((p) => !p.away), this.workersOf(b), b.id, false);
    }
    this.checkJobs();
  }

  /** Zu viele: Helfer mit wenig Erfahrung gehen zuerst. Zu wenige: neue Bewohner ziehen ein. */
  private fitPeople(list: PersonData[], want: number, house: number, away: boolean): void {
    const extra = [...list].sort((a, c) => Number(!!a.job) - Number(!!c.job) || totalExp(a) - totalExp(c)).slice(0, Math.max(0, list.length - want));
    if (extra.length) this.state.people = this.state.people.filter((p) => !extra.includes(p));
    for (let i = list.length; i < want; i++) this.addPerson(house, away);
  }

  /**
   * Ohne Zunfthaus oder Arbeitsstätte gibt es den Beruf nicht, und mehr Leute als Plätze auch nicht:
   * Wer am wenigsten kann, wird wieder Helfer. Die Figuren bekommen das gleich mit.
   */
  private checkJobs(): PersonData[] {
    const lost: PersonData[] = [];
    for (const k of JOB_ORDER) {
      const holders = this.jobHolders(k);
      for (const p of holders.slice(this.jobSlots(k))) {
        delete p.job;
        delete p.paid;
        lost.push(p);
      }
    }
    // Fortgezogene behalten ihren Beruf nur, solange es ihn gibt
    for (const p of this.state.people) {
      if (p.away && p.job && !this.jobSlots(p.job)) {
        delete p.job;
        delete p.paid;
      }
    }
    for (const p of lost) {
      const v = this.villagers.find((w) => w.person === p.id);
      if (!v) continue;
      this.applyPerson(v, p);
      this.emit({ type: 'villagerChanged', villager: v });
    }
    return lost;
  }

  /** Bewohner mit Beruf suchen sich Arbeit, wenn ihre Pause vorbei ist */
  private dispatchWorkers(now: number): void {
    for (const v of this.villagers) {
      if (!v.job || v.task || v.leaving || now < (v.restUntil ?? 0)) continue;
      const p = this.personOf(v);
      if (!p || !this.isPaid(p, now)) continue;
      const found = this.jobWork(v, v.job);
      if (!found) continue;
      this.startTask(v, found.task, found.plan);
      const t = found.task;
      if (t.type === 'chop') this.busyTrees.add(t.tree);
      else if (t.type === 'mine') this.busyRocks.add(t.rock);
      else if (t.type === 'harvest') this.busyFields.add(t.building);
      else if (t.type === 'fish') this.busyWater.add(t.x * this.size + t.z);
    }
  }

  /** Nächste Arbeit für einen Beruf mit Weg dorthin, oder null */
  private jobWork(v: Villager, k: JobKind): { task: Task; plan: { route: Vec2[]; cost: number; face: Vec2 } } | null {
    const work = this.workplaceOf(k);
    if (!work) return null;
    const near = this.centerOf(work);
    const dist = (x: number, z: number) => {
      const c = tileCenter(x, z, this.size);
      return Math.hypot(c.x - near.x, c.z - near.z);
    };
    let tasks: Task[] = [];
    if (k === 'holzfaeller') {
      if (this.isFull('wood') && !this.marketLevel()) return null;
      tasks = this.world.trees
        .map((t, i) => ({ i, d: dist(t.x, t.z) }))
        .filter((t) => t.d <= GUILD.reach && this.treeAlive(t.i) && !this.busyTrees.has(t.i))
        .sort((a, c) => a.d - c.d)
        .slice(0, 4)
        .map((t) => ({ type: 'chop', tree: t.i }));
    } else if (k === 'steinhauer') {
      if (!this.stonePerTrip() || (this.isFull('stone') && !this.marketLevel())) return null;
      tasks = this.world.rocks
        .map((r, i) => ({ i, d: dist(r.x, r.z) }))
        .filter((r) => this.rockAlive(r.i) && !this.busyRocks.has(r.i))
        .sort((a, c) => a.d - c.d)
        .slice(0, 4)
        .map((r) => ({ type: 'mine', rock: r.i }));
    } else if (k === 'fischer') {
      if (this.isFull('food') && !this.marketLevel()) return null;
      tasks = this.fishingSpots(work)
        .filter((w) => !this.busyWater.has(w.x * this.size + w.z))
        .slice(0, 4)
        .map((w) => ({ type: 'fish', x: w.x, z: w.z }));
    } else if (k === 'jaeger') {
      // Die Hütte muss fertig sein; ist für Fleisch und Felle kein Platz und kein Markt da, ruht die Jagd
      if (!work.done || (this.isFull('food') && this.isFull('furs') && !this.marketLevel())) return null;
      const c = this.huntingGround(v);
      tasks = c ? [{ type: 'hunt', x: c.x, z: c.z }] : [];
    } else if (k === 'kundschafter') {
      // Der Kundschafter zieht nie von selbst los: Du schickst ihn auf der Weltkarte
      return null;
    } else if (k === 'pferdeknecht') {
      // Jedes Pferd im Stall wird von höchstens einem Pferdeknecht zugleich gepflegt
      const grooming = this.villagers.filter((w) => w.task?.type === 'groom').length;
      if (grooming >= this.homeHorses().length) return null;
      tasks = [{ type: 'groom', building: work.id }];
    } else if (k === 'bergmann') {
      // Die Mine muss fertig sein; ist für beide Erze kein Platz mehr im Lager, ruht die Arbeit
      if (!work.done) return null;
      const ore = this.nextOre();
      if (!ore) return null;
      tasks = [{ type: 'dig', building: work.id, ore }];
    } else if (k === 'schmied') {
      // Jeder Schmied schmiedet eine eigene bestellte Waffe
      if (!work.done || this.state.forge.length <= this.forgingCount()) return null;
      tasks = [{ type: 'forge', building: work.id }];
    } else if (k === 'schiffsbauer') {
      // Alle Schiffsbauer arbeiten zusammen am ersten bestellten Schiff
      if (!work.done || !this.state.shipyard.length) return null;
      tasks = [{ type: 'shipwork', building: work.id }];
    } else {
      if (this.isFull('food') && !this.marketLevel()) return null;
      const now = this.now();
      const ready = (b: BuildingData) => !this.busyFields.has(b.id) && (k === 'bauer' ? b.type === 'feld' && b.done && this.fieldProgress(b, now) >= 1 : this.breadReady(b, now));
      tasks = this.state.buildings.filter(ready).map((b) => ({ type: 'harvest', building: b.id }));
    }
    let best: { task: Task; plan: { route: Vec2[]; cost: number; face: Vec2 } } | null = null;
    for (const task of tasks) {
      const plan = this.taskRoute(v, task);
      if (plan && (!best || plan.cost < best.plan.cost)) best = { task, plan };
    }
    return best;
  }

  /** Wasserfelder in Reichweite einer Fischerhütte, an deren Ufer man stehen kann, die nächsten zuerst */
  fishingSpots(hut: BuildingData): Cell[] {
    const c = this.centerOf(hut);
    const spots: { x: number; z: number; d: number }[] = [];
    for (let x = 0; x < this.size; x++) {
      for (let z = 0; z < this.size; z++) {
        if (!this.world.tiles[x][z].water) continue;
        const t = tileCenter(x, z, this.size);
        const d = Math.hypot(t.x - c.x, t.z - c.z);
        if (d > FISHING.reach) continue;
        const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => this.walkable(x + dx, z + dz));
        if (shore) spots.push({ x, z, d });
      }
    }
    return spots.sort((a, b) => a.d - b.d).map(({ x, z }) => ({ x, z }));
  }

  /** Begehbare Felder am Kartenrand, hinter denen Wald ist: Dort stehen viele Bäume in der Nähe */
  forestEdge(): Cell[] {
    if (!this.forestCells) {
      const r = HUNTING.forestReach;
      this.forestCells = [];
      for (let i = 0; i < this.size; i++) {
        for (const [x, z] of [[i, 0], [i, this.size - 1], [0, i], [this.size - 1, i]]) {
          const near = this.world.trees.filter((t) => Math.hypot(t.x - x, t.z - z) <= r).length;
          if (near >= HUNTING.forestTrees && !this.forestCells.some((c) => c.x === x && c.z === z)) this.forestCells.push({ x, z });
        }
      }
    }
    return this.forestCells.filter((c) => this.walkable(c.x, c.z));
  }

  /**
   * Das Randfeld am Waldrand, das ein Jäger von seinem Platz aus am schnellsten erreicht. Bäume
   * und der Fluss versperren manche; gibt es keinen erreichbaren Waldrand, geht er irgendwo am Rand hinaus.
   */
  huntingGround(v: Villager): Cell | null {
    const grid = this.gridOf(v);
    const from = this.cellOf(v.pos);
    // Jeder Jäger nimmt ein eigenes Randfeld, damit sie nicht in einer Reihe hintereinander hinausgehen
    const taken = new Set(this.villagers.filter((w) => w !== v && w.task?.type === 'hunt').map((w) => (w.task?.type === 'hunt' ? w.task.x * this.size + w.task.z : -1)));
    const all = this.forestEdge();
    const free = all.filter((c) => !taken.has(c.x * this.size + c.z));
    const forest = free.length ? free : all;
    const r = (forest.length ? findPath(grid, from, forest) : null) ?? findPath(grid, from, this.edgeCells());
    return r ? r.cells[r.cells.length - 1] : null;
  }

  /** Eine Arbeit im Beruf ist geschafft: Erfahrung, vielleicht die nächste Stufe, dann eine Pause */
  private practice(v: Villager, now: number): void {
    const p = this.personOf(v);
    const k = p?.job;
    if (!p || !k) return;
    v.restUntil = now + JOB_RANKS[this.jobRank(p, k)].restMs;
    this.jobExp(p, k, JOBS[k].exp, { x: v.pos.x, y: 1.15, z: v.pos.z });
    this.save();
  }

  /** Ein Soldat zieht in den Kampf: Er geht zum Kartenrand und verschwindet dort */
  private marchOut(id: number): void {
    const v = this.soldiers.find((w) => w.soldier === id);
    if (!v) return;
    this.soldiers.splice(this.soldiers.indexOf(v), 1);
    if (v.task) this.release(v.task);
    v.task = null;
    v.face = null;
    v.inside = false;
    v.entering = false;
    v.leaving = true;
    if (this.exitRoute(v)) this.leavers.push(v);
    else this.emit({ type: 'villagerRemoved', id: v.id });
  }

  /** Ein Soldat kommt aus dem Kampf zurück: vom Kartenrand (oder vom Hafen, from) zur Kaserne */
  private homecoming(sol: SoldierData, barracks: BuildingData, from?: Vec2): void {
    // Ist er noch auf dem Weg hinaus (Kampf übersprungen), kehrt er gleich um
    const out = this.leavers.findIndex((w) => w.soldier === sol.id);
    if (out >= 0) this.emit({ type: 'villagerRemoved', id: this.leavers.splice(out, 1)[0].id });
    this.spawnSoldier(sol, barracks, true);
    const v = this.soldiers[this.soldiers.length - 1];
    const home = this.homeCell(v);
    if (from && home) {
      v.pos = { ...from };
      this.goHome(v, this.now());
      this.emit({ type: 'villagerAdded', villager: v });
      return;
    }
    const r = home ? findPath(this.gridOf(v), home, this.edgeCells()) : null;
    if (home && r) {
      v.pos = this.beyondEdge(r.cells[r.cells.length - 1]);
      this.goHome(v, this.now());
    }
    this.emit({ type: 'villagerAdded', villager: v });
  }

  /** Soldaten-Figur vor der Kaserne aufstellen */
  private spawnSoldier(sol: SoldierData, barracks: BuildingData, silent: boolean): void {
    const v = this.newWalker('soldier', barracks.id);
    v.soldier = sol.id;
    v.rank = sol.rank;
    v.troop = sol.kind;
    v.ready = this.soldierReady(sol);
    if (sol.weapon) v.weapon = true;
    const horse = this.horseOf(sol.id);
    if (horse) v.horse = horse.level;
    this.soldiers.push(v);
    const home = this.homeCell(v);
    v.pos = home ? this.homeSpot(v, home) : this.centerOf(barracks);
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

  /** Alle Figuren, die herumlaufen (ohne die Fortziehenden) */
  private walkers(): Villager[] {
    return [...this.villagers, ...this.builders, ...this.soldiers, ...this.recruits];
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
    // Auf einem Zaun steht man nur, wenn es keinen anderen Platz gibt
    const ground = cells.filter((c) => !this.fence[c.x][c.z]);
    return ground.length ? ground : cells;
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
    if (task.type === 'fish') {
      // Am Ufer direkt neben dem Wasserfeld (nicht über Eck), Blick aufs Wasser
      const goals = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: task.x + dx, z: task.z + dz })).filter((c) => this.walkable(c.x, c.z));
      const ground = goals.filter((c) => !this.fence[c.x][c.z]);
      return { goals: ground.length ? ground : goals, face: tileCenter(task.x, task.z, this.size) };
    }
    if (task.type === 'hunt') {
      // Am Randfeld hinaus in den Wald, Blick nach draußen
      return { goals: [{ x: task.x, z: task.z }], face: this.beyondEdge({ x: task.x, z: task.z }) };
    }
    const b = this.getBuilding(task.building);
    if (!b) return null;
    if (task.type === 'drill') {
      // Soldaten stellen sich auf den Übungsplatz (nur sie dürfen ihn betreten)
      const spot = this.drillSpot(b, task.spot, task.bow);
      return { goals: [this.cellOf(spot.pos)], face: spot.face };
    }
    if (task.type === 'dig' || task.type === 'forge') {
      // Vor dem Eingang der Mine (dann hinein in den Stollen) oder vor der Schmiede am Amboss
      const d = this.dims(b);
      const doors = Array.from({ length: d.w }, (_, i) => this.doorCell(b, i)).filter((c): c is Cell => !!c);
      return { goals: doors.length ? doors : this.ring(b.x, b.z, d.w, d.h), face: this.centerOf(b) };
    }
    if (task.type === 'shipwork') {
      // An der Helling am Wasser, Blick auf das Schiff
      const slip = this.slipway(b);
      const d = this.dims(b);
      const shore = this.ring(b.x, b.z, d.w, d.h).filter((c) => this.waterNear(c.x, c.z));
      return { goals: shore.length ? shore : this.ring(b.x, b.z, d.w, d.h), face: slip };
    }
    if (task.type === 'groom' || task.type === 'haul') {
      // Vor dem Stall an der Koppel, Blick auf die Pferde; der Jäger lädt vor seiner Hütte ab
      const { w } = this.dims(b);
      const doors = Array.from({ length: w }, (_, i) => this.doorCell(b, i)).filter((c): c is Cell => !!c);
      const d = this.dims(b);
      return { goals: doors.length ? doors : this.ring(b.x, b.z, d.w, d.h), face: this.centerOf(b) };
    }
    const d = this.dims(b);
    return { goals: this.ring(b.x, b.z, d.w, d.h), face: this.centerOf(b) };
  }

  /**
   * Wo ein Soldat auf dem Übungsplatz steht und wohin er schlägt (mit Drehung des Platzes).
   * Bogenschützen stehen weiter hinten und zielen auf die Puppe ihrer Seite.
   */
  drillSpot(b: BuildingData, spot: number, bow = false): { pos: Vec2; face: Vec2 } {
    const c = this.centerOf(b);
    const l = DRILL_LAYOUT[spot] ?? DRILL_LAYOUT[0];
    const at = bow ? l.bow : l.at;
    const face = bow ? DRILL_LAYOUT[spot % 2].face : l.face;
    // Drehung im Uhrzeigersinn um die Mitte, wie bei der Grafik
    const turn = (x: number, z: number): Vec2 => {
      const r = b.rot % 4;
      const [dx, dz] = r === 0 ? [x, z] : r === 1 ? [-z, x] : r === 2 ? [-x, -z] : [z, -x];
      return { x: c.x + dx, z: c.z + dz };
    };
    return { pos: turn(at[0], at[1]), face: turn(face[0], face[1]) };
  }

  /** Weg zu einer Aufgabe: Wegpunkte, Laufzeit und Blickrichtung bei der Arbeit, oder null */
  private taskRoute(v: Villager, task: Task): { route: Vec2[]; cost: number; face: Vec2 } | null {
    const target = this.taskTarget(task);
    if (!target) return null;
    const r = findPath(this.gridOf(v), this.cellOf(v.pos), target.goals);
    if (!r) return null;
    const last = r.cells[r.cells.length - 1];
    if (task.type === 'drill') {
      const b = this.getBuilding(task.building);
      return b ? { route: this.routeFrom(r.cells, this.drillSpot(b, task.spot, task.bow).pos), cost: r.cost, face: target.face } : null;
    }
    if (task.type === 'dig') {
      // Vom Feld vor der Mine geradeaus in den Stollen; dort verschwindet er (siehe updateWalker)
      const b = this.getBuilding(task.building);
      if (!b) return null;
      const route = this.routeFrom(r.cells, this.workSpot(last, target.face));
      route.push(this.minePortal(b));
      return { route, cost: r.cost, face: { x: target.face.x, z: target.face.z - 5 } };
    }
    if (task.type === 'hunt') {
      // Bis zum Randfeld, dann hinaus in den Wald; dort verschwindet er (siehe updateWalker)
      const route = this.routeFrom(r.cells, tileCenter(last.x, last.z, this.size));
      route.push(target.face);
      return { route, cost: r.cost, face: target.face };
    }
    return { route: this.routeFrom(r.cells, this.workSpot(last, target.face)), cost: r.cost, face: target.face };
  }

  /** Gebäude, vor dem eine Figur zu Hause ist (Baumeister: das Lager) */
  private homeOf(v: Villager): BuildingData | undefined {
    return v.role === 'builder' ? this.builderBase() : this.getBuilding(v.house);
  }

  /** Feld vor der Tür des eigenen Hauses (Baumeister: vor dem Lager), auf dem eine Figur wartet */
  private homeCell(v: Villager): Cell | null {
    const b = this.homeOf(v);
    if (!b) return null;
    // Baumeister und Soldaten verteilen sich auf die Felder vor Lager und Kaserne
    const i = v.role === 'builder' ? this.builders.indexOf(v) : v.role === 'soldier' ? this.soldiers.indexOf(v) : 0;
    return this.doorCell(b, Math.max(0, i));
  }

  /** Ein Feld vor der Tür eines Gebäudes; bei breiten Gebäuden gibt es mehrere (i) */
  private doorCell(b: BuildingData, i = 0): Cell | null {
    const { w, h } = this.dims(b);
    const k = i % (b.rot % 2 ? h : w);
    const front =
      b.rot === 0 ? { x: b.x + k, z: b.z + h } : b.rot === 1 ? { x: b.x - 1, z: b.z + k } : b.rot === 2 ? { x: b.x + k, z: b.z - 1 } : { x: b.x + w, z: b.z + k };
    if (this.walkable(front.x, front.z) && !this.fence[front.x][front.z]) return front;
    return this.ring(b.x, b.z, w, h)[0] ?? null;
  }

  /** Standpunkt im Feld vor dem Haus, etwas zum Haus hin */
  private homeSpot(v: Villager, cell: Cell): Vec2 {
    return this.doorSpot(this.homeOf(v), cell, v.jitter);
  }

  /** Standpunkt in einem Feld vor einem Gebäude, etwas zum Gebäude hin */
  private doorSpot(b: BuildingData | undefined, cell: Cell, jitter: Vec2): Vec2 {
    const c = tileCenter(cell.x, cell.z, this.size);
    let ox = 0;
    let oz = -0.15;
    if (b) {
      const m = this.centerOf(b);
      const len = Math.hypot(m.x - c.x, m.z - c.z) || 1;
      ox = ((m.x - c.x) / len) * 0.15;
      oz = ((m.z - c.z) / len) * 0.15;
    }
    return { x: c.x + ox + jitter.x, z: c.z + oz + jitter.z };
  }

  /** Weg eines neuen Rekruten zur Tür der Kaserne; false, wenn es keinen gibt */
  private recruitRoute(v: Villager): boolean {
    const b = this.barracks();
    const door = b ? this.doorCell(b) : null;
    const r = door ? findPath(this.grid, this.cellOf(v.pos), [door]) : null;
    if (!b || !door || !r) return false;
    v.route = this.routeFrom(r.cells, this.doorSpot(b, door, { x: 0, z: 0 }));
    v.idleUntil = Infinity;
    return v.route.length > 0;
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
  /** Antippen: Ein freier Helfer geht hin. Leute mit Beruf arbeiten nur in ihrem Beruf. */
  private assign(task: Task): boolean {
    const free = this.villagers.filter((v) => !v.task && !v.job);
    if (!free.length) {
      if (!this.villagers.length) return this.toast('Du hast noch keine Bewohner.');
      if (!this.helperCount()) return this.toast('Alle Bewohner haben einen Beruf. Im Zunfthaus kannst du einen wieder zum Helfer machen.');
      return this.toast('Alle Helfer sind beschäftigt. Ein neues Wohnhaus bringt mehr Bewohner.');
    }
    if (!this.taskTarget(task)) return false;
    let best: { v: Villager; plan: { route: Vec2[]; cost: number; face: Vec2 } } | null = null;
    for (const v of free) {
      const plan = this.taskRoute(v, task);
      if (plan && (!best || plan.cost < best.plan.cost)) best = { v, plan };
    }
    if (!best) return this.toast('Dorthin führt kein Weg. Vielleicht stehen Bäume oder Wasser im Weg.');
    this.startTask(best.v, task, best.plan);
    return true;
  }

  /** Ein Jäger ist aus dem Wald zurück und trägt die Beute zur Hütte (auch wenn er den Beruf inzwischen los ist); false ohne Hütte */
  private haulHome(v: Villager, now: number): boolean {
    const hut = this.workplaceOf('jaeger');
    if (!hut) return false;
    const haul: Task = { type: 'haul', building: hut.id };
    const plan = this.taskRoute(v, haul);
    if (!plan) return false;
    this.startTask(v, haul, plan);
    v.workStart = now;
    v.walking = v.route.length > 0;
    return true;
  }

  private startTask(v: Villager, task: Task, plan: { route: Vec2[]; face: Vec2 }): void {
    v.inside = false;
    v.entering = false;
    v.task = task;
    v.face = plan.face;
    v.route = plan.route;
  }

  /**
   * Freie Soldaten gehen auf einen Übungsplatz, wenn dort ein Platz frei ist. Wer den höchsten Rang hat
   * oder genug geübt hat und auf seine Beförderung wartet, übt nicht.
   */
  private dispatchSoldiers(now: number): void {
    // Kommen Räuber, übt niemand
    if (!this.soldiers.length || this.isHungry() || this.state.raid) return;
    const grounds = this.state.buildings.filter((b) => b.type === 'uebungsplatz' && b.done && !b.up);
    if (!grounds.length) return;
    for (const v of this.soldiers) {
      const sol = this.soldierOf(v);
      if (v.task || now < (v.restUntil ?? 0) || !sol || this.drillsToNextRank(sol) === null || this.soldierReady(sol)) continue;
      let best: { task: Task; plan: { route: Vec2[]; cost: number; face: Vec2 } } | null = null;
      for (const g of grounds) {
        const spot = this.freeDrillSpot(g);
        if (spot < 0) continue;
        const task: Task = { type: 'drill', building: g.id, spot, ...(v.troop === 'bogner' ? { bow: true } : {}) };
        const plan = this.taskRoute(v, task);
        if (plan && (!best || plan.cost < best.plan.cost)) best = { task, plan };
      }
      if (best) this.startTask(v, best.task, best.plan);
    }
  }

  /** Erster freier Platz auf einem Übungsplatz, oder -1 */
  private freeDrillSpot(b: BuildingData): number {
    const used = new Set(this.soldiers.map((v) => (v.task?.type === 'drill' && v.task.building === b.id ? v.task.spot : -1)));
    for (let i = 0; i < this.drillSpots(b); i++) if (!used.has(i)) return i;
    return -1;
  }

  /** Eine Übung ist geschafft: Der Soldat wird besser und ruht sich dann eine Weile aus */
  private finishDrill(v: Villager, now: number): void {
    const sol = this.soldierOf(v);
    if (!sol) return;
    const next = TROOPS[sol.kind].ranks[sol.rank + 1];
    // Mehr Übungen als für den nächsten Rang zählen erst nach der Beförderung
    sol.drills = next ? Math.min(next.drills, sol.drills + 1) : sol.drills + 1;
    this.state.stats.drill++;
    v.restUntil = now + ARMY.restMs;
    const at = { x: v.pos.x, y: 0.85, z: v.pos.z };
    this.gainXP(ARMY.xpDrill, at);
    if (next && this.soldierReady(sol) && !v.ready) {
      v.ready = true;
      this.emit({ type: 'soldierPromoted', villager: v });
      this.emit({ type: 'float', text: 'Beförderung möglich', at: { ...at, y: 1.15 }, delay: 350 });
      const name = sol.name ?? titleFor(TROOPS[sol.kind].name, sol.f);
      this.toast(`${name} hat genug geübt: In der Kaserne kannst du ${sol.f ? 'sie' : 'ihn'} für ${promoteGold('troop', sol.rank + 1)} Gold ${toRank(sol.kind, sol.rank + 1, sol.f)} befördern.`);
    }
    this.save();
  }

  /** Bewohner geht nach Hause */
  private goHome(v: Villager, now: number): void {
    const home = this.homeCell(v);
    const r = home ? findPath(this.gridOf(v), this.cellOf(v.pos), [home]) : null;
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
    if (v.recruit) {
      // Findet er keinen Weg mehr, geht er gleich hinein
      if (!this.recruitRoute(v)) v.route = [];
      return;
    }
    if (v.task) {
      const plan = this.taskRoute(v, v.task);
      if (plan) {
        v.route = plan.route;
        v.face = plan.face;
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
    else if (task.type === 'fish') this.busyWater.delete(task.x * this.size + task.z);
  }

  private onPathAt(p: Vec2): boolean {
    const c = this.cellOf(p);
    return this.path[c.x][c.z];
  }

  private walkableAt(p: Vec2): boolean {
    const c = this.cellOf(p);
    return this.walkable(c.x, c.z);
  }

  /** Feld eines fertigen Übungsplatzes: Er ist offen, Soldaten gehen über ihn hinweg */
  private isYard(x: number, z: number): boolean {
    const id = this.inBounds(x, z) ? this.bid[x][z] : 0;
    if (!id) return false;
    const b = this.getBuilding(id);
    return b?.type === 'uebungsplatz' && b.done;
  }

  /** Raster für die Wegsuche einer Figur */
  private gridOf(v: Villager): PathGrid {
    return v.role === 'soldier' ? this.soldierGrid : this.grid;
  }

  /** Darf diese Figur das Feld betreten? */
  private passable(v: Villager, x: number, z: number): boolean {
    return this.gridOf(v).walkable(x, z);
  }

  /** Darf diese Figur auf diesen Punkt? Bergleute dürfen zusätzlich in den Stollen ihrer Mine */
  private passableAt(v: Villager, p: Vec2): boolean {
    const c = this.cellOf(p);
    if (this.passable(v, c.x, c.z)) return true;
    return v.task?.type === 'dig' && this.bid[c.x][c.z] === v.task.building;
  }

  /** Liegt auf dem restlichen Weg ein Feld, das nicht mehr begehbar ist? */
  private blockedOnRoute(v: Villager): boolean {
    return v.route.some((p) => !this.passableAt(v, p));
  }

  private updateVillagers(dt: number, now: number): void {
    const slow = this.isHungry() ? FOOD.hungerWalk : 1;
    for (const v of this.villagers) this.updateWalker(v, dt, now, slow);
    // Baumeister essen nicht mit und werden deshalb auch nicht langsamer
    for (const v of this.builders) this.updateWalker(v, dt, now, 1);
    for (const v of this.soldiers) this.updateWalker(v, dt, now, slow);
    // Rekruten verschwinden in der Kaserne
    for (let i = this.recruits.length - 1; i >= 0; i--) {
      const v = this.recruits[i];
      this.updateWalker(v, dt, now, slow);
      if (!v.route.length) {
        this.recruits.splice(i, 1);
        this.emit({ type: 'villagerRemoved', id: v.id });
      }
    }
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
    // Aus dem Stollen oder dem Wald zurück (fertig, Beruf weg, Mine abgerissen): wieder vor der Mine oder am Waldrand stehen
    if (v.exit && !goesAway(v.task)) {
      v.pos = v.exit;
      v.exit = undefined;
      v.inside = false;
      // Der Weg galt noch ab dem Stollen: neu planen
      if (v.route.length) this.reroute(v, now);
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
        // Letzter Schritt eines Bergmanns führt in den Stollen, der eines Jägers in den Wald: Hier kommt er wieder heraus
        if (v.route.length === 1 && goesAway(v.task)) v.exit = { x: v.pos.x, z: v.pos.z };
        if (v.route.length) {
          if (!this.passableAt(v, v.route[0])) this.reroute(v, now);
        } else if (v.task) {
          v.workStart = now;
          if (v.face) v.heading = Math.atan2(v.face.x - v.pos.x, v.face.z - v.pos.z);
          // Bergleute arbeiten drinnen im Stollen, Jäger draußen im Wald
          if (goesAway(v.task)) v.inside = true;
        } else if (v.mount !== undefined && !v.leaving) {
          // Zurück von der Reise: am Stall absteigen
          this.unmount(v, now);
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
      if (v.task.type !== 'build' && now - v.workStart >= this.workDurationMs(v.task, v)) {
        const task = v.task;
        v.task = null;
        v.face = null;
        if (goesAway(task)) {
          v.inside = false;
          if (v.exit) v.pos = v.exit;
          v.exit = undefined;
        }
        // Zurück von der Jagd: Er trägt die Beute zur Hütte, erst dort zählt sie
        if (task.type === 'hunt' && this.haulHome(v, now)) return;
        if (task.type === 'drill') this.finishDrill(v, now);
        else if (this.complete(task, now) && v.job) this.practice(v, now);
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
    // Bewohner und Soldaten gehen ins Haus oder spazieren; Baumeister warten am Lager
    if (v.role !== 'builder' && this.random() < IDLE.homeChance && this.goInside(v, now)) return;
    if (v.role !== 'builder' && this.state.paths.length && this.random() < IDLE.strollChance && this.stroll(v)) return;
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
      const r = findPath(this.gridOf(v), here, [{ x, z }]);
      if (!r) continue;
      const c = tileCenter(x, z, this.size);
      v.route = this.routeFrom(r.cells, { x: c.x + (this.random() - 0.5) * 0.5, z: c.z + (this.random() - 0.5) * 0.5 });
      v.idleUntil = Infinity;
      return true;
    }
    return false;
  }

  /**
   * Rohstoff einlagern, so weit Platz ist. Steht ein Markt (oder ist sell gesetzt, wie bei Beute),
   * wird der Rest gegen Gold verkauft; was noch kein ganzes Gold ergibt, merkt er sich für das nächste Mal.
   */
  private store(k: Exclude<ResKey, 'gold'>, n: number, sell = false): { stored: number; sold: number; gold: number } {
    const room = this.capacity(k) - this.state.res[k];
    const stored = Math.max(0, Math.min(n, sell ? Math.floor(room) : room));
    this.state.res[k] += stored;
    // Eisen und Kohle handelt der Markt nicht
    if (!isTradeKey(k)) return { stored, sold: 0, gold: 0 };
    const sold = this.marketLevel() || sell ? n - stored : 0;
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
    if (r.stored) this.emit({ type: 'float', text: `+${r.stored} ${resName(k, r.stored)}`, at });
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

  /** Arbeit abschließen: Rohstoffe einlagern; false, wenn es nichts zu holen gab */
  private complete(task: Task, now: number): boolean {
    this.release(task);
    if (task.type === 'chop') {
      const s = this.treeState(task.tree);
      if (s.gone || s.w <= 0) return false;
      const t = this.world.trees[task.tree];
      const c = tileCenter(t.x, t.z, this.size);
      const at = { x: c.x, y: 1.15, z: c.z };
      const r = this.store('wood', Math.round(YIELD.woodPerChop * this.bonus('saege', EFFECTS.sawWood)));
      if (!r.stored && !r.sold) {
        this.storageFull('wood', at);
        return false;
      }
      s.w--;
      if (s.w <= 0) s.re = now + TIMING.regrowMs;
      this.state.stats.chop++;
      this.emit({ type: 'treeChanged', index: task.tree });
      this.showGain('wood', r, at);
      this.gainXP(YIELD.xpChop, at, 380);
    } else if (task.type === 'mine') {
      const s = this.rockState(task.rock);
      if (s.gone || s.s <= 0) return false;
      const rock = this.world.rocks[task.rock];
      const c = tileCenter(rock.x, rock.z, this.size);
      const at = { x: c.x, y: 0.9, z: c.z };
      const r = this.store('stone', this.stonePerTrip());
      if (!r.stored && !r.sold) {
        this.storageFull('stone', at);
        return false;
      }
      s.s--;
      if (s.s <= 0) {
        s.re = now + TIMING.rockRegrowMs;
        this.emit({ type: 'float', text: 'Felsen abgebaut', at: { ...at, y: 0.5 }, delay: 700 });
      }
      this.emit({ type: 'rockChanged', index: task.rock });
      this.state.stats.mine++;
      this.showGain('stone', r, at);
      this.gainXP(YIELD.xpMine, at, 380);
    } else if (task.type === 'fish') {
      // Ohne Fischerhütte (abgerissen) gibt es nichts
      const hut = this.workplaceOf('fischer');
      if (!hut) return false;
      const c = tileCenter(task.x, task.z, this.size);
      const at = { x: c.x, y: 0.7, z: c.z };
      const r = this.store('food', atLevel(FISHING.catch, hut.level));
      if (!r.stored && !r.sold) {
        this.storageFull('food', at);
        return false;
      }
      this.state.stats.fish++;
      this.emit({ type: 'fishCaught', x: task.x, z: task.z });
      this.showGain('food', r, at);
      this.gainXP(YIELD.xpHarvest, at, 380);
    } else if (task.type === 'hunt') {
      // Die Jagd selbst bringt noch nichts: Erst an der Hütte wird abgeladen (haul)
      return false;
    } else if (task.type === 'haul') {
      // Ohne Jägerhütte (abgerissen) verdirbt die Beute
      const hut = this.getBuilding(task.building);
      if (!hut || hut.type !== 'jaegerhuette' || !hut.done) return false;
      const at = this.labelAnchor(hut);
      const meat = this.store('food', atLevel(HUNTING.meat, hut.level));
      const furs = this.store('furs', atLevel(HUNTING.furs, hut.level));
      if (!meat.stored && !meat.sold && !furs.stored && !furs.sold) {
        this.storageFull('food', at);
        return false;
      }
      this.state.stats.hunts++;
      this.state.stats.furs += furs.stored + furs.sold;
      this.showGain('food', meat, at);
      this.showGain('furs', furs, { ...at, y: at.y + 0.35 });
      this.gainXP(YIELD.xpHarvest, at, 380);
    } else if (task.type === 'dig') {
      // Ohne Mine (abgerissen) gibt es nichts; ist das Erz inzwischen voll, nimmt er das andere
      const b = this.getBuilding(task.building);
      if (!b || b.type !== 'mine' || !b.done) return false;
      const ore = this.isFull(task.ore) ? this.nextOre() : task.ore;
      const at = this.labelAnchor(b);
      if (!ore) {
        this.storageFull(task.ore, at);
        return false;
      }
      const n = Math.min(atLevel(MINE.ore, b.level), this.capacity(ore) - this.state.res[ore]);
      this.state.res[ore] += n;
      this.state.stats[ore] += n;
      this.emit({ type: 'float', text: `+${n} ${RES_NAMES[ore]}`, at });
      this.gainXP(MINE.xpDig, at, 380);
    } else if (task.type === 'forge') {
      const b = this.getBuilding(task.building);
      if (!b || b.type !== 'schmiede' || !b.done || !this.state.forge.length) return false;
      this.finishWeapon(this.state.forge.shift() as TroopKind, b);
    } else if (task.type === 'shipwork') {
      const b = this.getBuilding(task.building);
      if (!b || b.type !== 'hafen' || !b.done || !this.state.shipyard.length) return false;
      this.shipWorkDone(b);
    } else if (task.type === 'groom') {
      // Pflegen bringt keine Rohstoffe, nur Erfahrung; ohne Stall oder Pferde gibt es nichts zu tun
      const b = this.getBuilding(task.building);
      if (!b || b.type !== 'stall' || !this.homeHorses().length) return false;
      return true;
    } else {
      const b = this.getBuilding(task.building);
      if (!b) return false;
      const at = this.labelAnchor(b);
      if (b.type === 'baeckerei') {
        if (!this.breadReady(b, now)) return false;
        const r = this.store('food', atLevel(BAKERY.bread, b.level));
        if (!r.stored && !r.sold) {
          this.storageFull('food', at);
          return false;
        }
        delete b.baking;
        this.state.stats.bread++;
        this.showGain('food', r, at);
        this.gainXP(YIELD.xpHarvest, at, 380);
        this.startBaking(b, now);
        this.save();
        return true;
      }
      // Ein Feld, das inzwischen abgerissen, verschoben oder nicht mehr reif ist, bringt nichts
      if (b.type !== 'feld' || this.fieldProgress(b, now) < 1) return false;
      const r = this.store('food', Math.round(YIELD.foodPerHarvest * this.bonus('muehle', EFFECTS.millFood)));
      if (!r.stored && !r.sold) {
        this.storageFull('food', at);
        return false;
      }
      b.planted = now;
      this.state.stats.harvest++;
      this.showGain('food', r, at);
      this.gainXP(YIELD.xpHarvest, at, 380);
    }
    this.save();
    return true;
  }

  /* ---------------- Weltkarte ---------------- */

  /** Kundschafter unterwegs: Orte entdecken, Gesehenes eintragen, Heimkehr */
  private updateScout(now: number): void {
    const m = this.state.map;
    const t = m.scout;
    if (!t) {
      // Auch ohne Reise: Orte, die schon aufgedeckt sind, gelten als entdeckt
      this.discover(now);
      return;
    }
    const phase = scoutPhase(t, now);
    if (!t.seen && (phase === 'back' || phase === 'home')) {
      // Fertig umgeschaut: Was er gesehen hat, bleibt für immer auf der Karte
      this.discover(now);
      this.pickUp(t, now);
      m.seen.push(...tripStrips(t, t.start + t.out + SCOUT.lookMs));
      t.seen = true;
    }
    this.discover(now);
    this.pickUp(t, now);
    if (phase === 'home') this.scoutReturned(t);
  }

  /** Pferdeknechte unterwegs: Sind sie zurück, kommen die Pferde in den Stall */
  private updateCatch(now: number): void {
    const t = this.state.map.catch;
    if (t && catchPhase(t, now) === 'home') this.catchReturned(t);
  }

  /** Die Pferdeknechte sind zurück: so viele Pferde, wie die Herde hergibt und in den Stall passen */
  private catchReturned(t: CatchTrip): void {
    const m = this.state.map;
    m.catch = null;
    if (!m.news.includes('catch')) m.news.push('catch');
    const p = placeById(t.place);
    // Danach ist die Herde eine Weile scheu
    m.shy[t.place] = t.start + catchMs(t) + HORSES.shyMs;
    const n = Math.min(isHerd(p) ? p.herd : 1, this.stallRoom(), t.max ?? Infinity);
    const crew = (t.who ?? []).map((id) => this.state.people.find((q) => q.id === id)).filter((q): q is PersonData => !!q);
    this.comeHome(t.who ?? []);
    const stallAt = this.stall() ? this.labelAnchor(this.stall()!) : undefined;
    for (const q of crew) if (q.job === 'pferdeknecht' && n > 0) this.jobExp(q, 'pferdeknecht', HORSES.catchExp * n, stallAt);
    const who = crew.length === 1 ? crew[0].name : 'Deine Pferdeknechte';
    const are = crew.length === 1 ? 'ist' : 'sind';
    const names: string[] = [];
    for (let i = 0; i < n; i++) {
      const id = this.state.nextId++;
      const h: HorseData = { id, name: this.horseName(id), level: 1 };
      this.state.horses.push(h);
      names.push(h.name);
    }
    this.state.stats.horses += n;
    this.emit({ type: 'catchChanged' });
    if (!n) {
      this.toast(`${who} ${are} zurück, aber im Stall war kein Platz mehr. Die Pferde laufen wieder frei.`);
      this.save();
      return;
    }
    this.emit({ type: 'horsesChanged' });
    const stall = this.stall();
    const at = stall ? this.labelAnchor(stall) : undefined;
    if (at) this.emit({ type: 'float', text: `+${n} ${n === 1 ? 'Pferd' : 'Pferde'}`, at });
    this.toast(`${who} ${are} zurück und ${crew.length === 1 ? 'bringt' : 'bringen'} ${listText(names)} mit! ${n === 1 ? 'Das Pferd steht' : 'Die Pferde stehen'} jetzt im Stall.`);
    this.gainXP(HORSES.xpCatch * n, at, 300);
    this.save();
  }

  /** Ein Name für ein neues Pferd, den es im Stall noch nicht gibt (hängt nur von der Nummer ab) */
  private horseName(seed: number): string {
    const used = new Set(this.state.horses.map((h) => h.name));
    const start = (seed * 7) % HORSE_NAMES.length;
    for (let i = 0; i < HORSE_NAMES.length; i++) {
      const name = HORSE_NAMES[(start + i) % HORSE_NAMES.length];
      if (!used.has(name)) return name;
    }
    return `${HORSE_NAMES[start]} ${seed}`;
  }

  /** Schätze bekannter Fundorte, an denen der Kundschafter vorbeikommt, nimmt er mit */
  private pickUp(t: ScoutTrip, now: number): void {
    const strips = tripStrips(t, now);
    for (const p of PLACES) {
      if (p.treasure && this.isKnown(p.id) && !this.isLooted(p.id) && !t.carry.includes(p.id) && inStrips(p.x, p.z, strips)) t.carry.push(p.id);
    }
  }

  /** Neu sichtbare Orte eintragen; Schätze nimmt der Kundschafter mit */
  private discover(now: number): void {
    if (!this.mapUnlocked()) return;
    const m = this.state.map;
    const strips = this.revealStrips(now);
    const found: string[] = [];
    for (const p of PLACES) {
      if (this.isKnown(p.id) || !inStrips(p.x, p.z, strips)) continue;
      m.known.push(p.id);
      found.push(p.name);
      this.emit({ type: 'placeFound', id: p.id });
    }
    if (!found.length) return;
    const list = found.length === 1 ? found[0] : `${found.slice(0, -1).join(', ')} und ${found[found.length - 1]}`;
    this.toast(`Dein Kundschafter hat ${list} entdeckt!`);
    this.gainXP(WORLD_MAP.xpFind * found.length);
    this.save();
  }

  /** Der Kundschafter ist zurück und liefert ab, was er gefunden hat */
  private scoutReturned(t: ScoutTrip): void {
    const m = this.state.map;
    m.scout = null;
    if (!m.news.includes('scout')) m.news.push('scout');
    const scout = t.who === undefined ? undefined : this.state.people.find((q) => q.id === t.who);
    const horse = t.horse === undefined ? undefined : this.state.horses.find((h) => h.id === t.horse);
    if (t.who !== undefined) this.comeHome([t.who], horse);
    if (scout?.job === 'kundschafter') this.jobExp(scout, 'kundschafter', JOBS.kundschafter.exp, this.spyTower() ? this.labelAnchor(this.spyTower()!) : undefined);
    if (horse) this.emit({ type: 'horsesChanged' });
    const brought: string[] = [];
    let lost = false;
    for (const id of t.carry) {
      const loot = placeById(id)?.treasure;
      if (!loot || this.isLooted(id)) continue;
      m.looted.push(id);
      for (const k of Object.keys(loot) as ResKey[]) {
        const n = loot[k] ?? 0;
        if (n <= 0) continue;
        brought.push(`${n} ${RES_NAMES[k]}`);
        if (k === 'gold') this.earnGold(n);
        else {
          const r = this.store(k, n);
          if (r.stored + r.sold < n) lost = true;
        }
      }
    }
    this.emit({ type: 'scoutChanged' });
    const list = brought.length > 1 ? `${brought.slice(0, -1).join(', ')} und ${brought[brought.length - 1]}` : brought[0];
    const who = scout?.name ?? 'Dein Kundschafter';
    this.toast(list ? `${who} ist zurück und bringt ${list} mit!${lost ? ' Leider passte nicht alles ins Lager.' : ''}` : `${who} ist wieder zu Hause.`);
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
      if (this.bid[t.x][t.z] || this.path[t.x][t.z] || this.fence[t.x][t.z]) s.gone = true;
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
      if (this.bid[r.x][r.z] || this.path[r.x][r.z] || this.fence[r.x][r.z]) s.gone = true;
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
          if (!this.fits('lager', x, z)) continue;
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
    this.fence = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
    for (const [x, z] of this.state.fences) if (this.inBounds(x, z) && !this.path[x][z]) this.fence[x][z] = true;
    this.gate = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
    this.state.gates = this.state.gates.filter(([x, z]) => this.inBounds(x, z) && this.fence[x][z]);
    for (const [x, z] of this.state.gates) this.gate[x][z] = true;
    for (const b of this.state.buildings) {
      this.forFootprint(b, (x, z) => {
        this.bid[x][z] = b.id;
      });
    }
    this.villagers.length = 0;
    this.builders.length = 0;
    this.leavers.length = 0;
    this.soldiers.length = 0;
    this.recruits.length = 0;
    this.hungerMs = 0;
    this.returnMs = 0;
    this.busyTrees.clear();
    this.busyFields.clear();
    this.busyRocks.clear();
    this.busyWater.clear();
    this.unpaidShown.clear();
    this.eatAcc = 0;
    this.wasHungry = false;
    this.syncPeople();
    for (const b of this.state.buildings) {
      for (const p of this.state.people) if (p.house === b.id && !p.away && !this.onTrip(p.id)) this.spawnVillager(b, true, p);
    }
    const barracks = this.barracks();
    // Wer gerade kämpft, ist nicht im Dorf
    // Wer gerade kämpft oder das Dorf verteidigt, ist nicht als Figur unterwegs (die Grafik zeigt ihn im Überfall)
    if (barracks) for (const sol of this.state.army) if (!this.inBattle(sol.id) && !this.inRaid(sol.id)) this.spawnSoldier(sol, barracks, true);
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

/** Meldung nach einem Überfall */
function raidText(r: RaidResult): string {
  const down = !r.down ? '' : r.down === 1 ? ' Ein Soldat ist verwundet und ruht sich eine Weile aus.' : ` ${r.down} Soldaten sind verwundet und ruhen sich eine Weile aus.`;
  if (r.escaped) {
    const keys = Object.keys(r.stolen) as ResKey[];
    const what = keys.length ? `haben ${listText(keys.map((k) => `${r.stolen[k]} ${RES_NAMES[k]}`))} aus deinem Lager mitgenommen` : 'haben in deinem Lager nichts gefunden';
    const beat = r.slain ? ` ${r.slain} von ${r.total} Räubern hast du besiegt.` : ' Baue Bogenschützentürme und bilde Soldaten aus, damit keiner mehr durchkommt.';
    return `Die Räuber sind entkommen und ${what}.${beat}${down}`;
  }
  if (!r.slain) return `Die Räuber sind ohne Beute wieder abgezogen.${down}`;
  return `Überfall abgewehrt! Du hast ${r.slain} von ${r.total} Räubern besiegt, keiner kam mit Beute davon. Kopfgeld: ${r.bounty} Gold.${down}`;
}

/** Kosten als Text, zum Beispiel „15 Holz · 7 Nahrung“ */
function costText(c: Cost): string {
  return (Object.keys(c) as ResKey[]).map((k) => `${c[k]} ${RES_NAMES[k]}`).join(' · ');
}
