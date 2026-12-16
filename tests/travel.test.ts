/*
 * Version 0.0.17: Späherturm, die Berufe Kundschafter und Pferdeknecht, Reisen zu Pferd
 * und die Übernahme älterer Spielstände mit laufenden Reisen.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  BUILD_CATEGORIES,
  HORSES,
  JOBS,
  JOB_RANKS,
  QUESTS,
  QUEST_INSERTS,
  SAVE_KEY,
  SCOUT,
  WORLD_MAP,
  XP_LEVELS,
  YIELD,
  effectText,
  placeById,
} from '../src/game/config';
import { Game, PATH_RULE } from '../src/game/game';
import type { BuildingData, BuildingType, GameEvent, PersonData } from '../src/game/types';
import { createWorld, type World } from '../src/game/world';
import { catchOutMs, scoutOutMs } from '../src/game/worldmap';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
}

const world: World = createWorld();
let clock: number;
let storage: MemoryStorage;
let events: GameEvent[];

function newGame(): Game {
  const g = new Game(world, { now: () => clock, random: () => 0.5, storage });
  g.on((e) => events.push(e));
  return g;
}

function run(g: Game, seconds: number): void {
  const step = 0.05;
  for (let t = 0; t < seconds; t += step) {
    clock += step * 1000;
    g.update(step);
  }
}

/** Uhr vorstellen und die Spiellogik einmal laufen lassen */
function jump(g: Game, ms: number): void {
  clock += ms;
  g.update(0.6);
}

const toasts = () => events.filter((e) => e.type === 'toast').map((e) => (e.type === 'toast' ? e.text : ''));

function freeSpot(g: Game, type: BuildingType): [number, number] {
  const near = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - 14, a[1] - 14) - Math.hypot(b[0] - 14, b[1] - 14);
  const spots: [number, number][] = [];
  for (let x = 0; x < world.size; x++) for (let z = 0; z < world.size; z++) if (g.canPlace(type, x, z)) spots.push([x, z]);
  spots.sort(near);
  if (spots.length) return spots[0];
  const { w, h } = BUILDINGS[type];
  const roadless: [number, number][] = [];
  for (let x = 0; x < world.size; x++) for (let z = 0; z < world.size; z++) if (g.placeBlocker(type, x, z) === PATH_RULE) roadless.push([x, z]);
  roadless.sort(near);
  for (const [x, z] of roadless) {
    const sides: [number, number][] = [];
    for (let i = 0; i < w; i++) sides.push([x + i, z - 1], [x + i, z + h]);
    for (let j = 0; j < h; j++) sides.push([x - 1, z + j], [x + w, z + j]);
    const side = sides.find(([px, pz]) => g.tileFree(px, pz));
    if (!side) continue;
    g.state.res.wood = Math.max(g.state.res.wood, YIELD.pathCost);
    expect(g.addPath(...side)).toBe('added');
    return [x, z];
  }
  throw new Error('kein Platz');
}

function addDone(g: Game, type: BuildingType): BuildingData {
  g.state.level = 10;
  g.state.buildings.find((b) => b.type === 'lager')!.level = 5;
  Object.assign(g.state.res, { wood: 1000, stone: 1000, food: 500, gold: 500 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

/** Level 10 mit Zunfthaus und Späherturm, die Weltkarte ist offen */
function towerGame(): { g: Game; tower: BuildingData } {
  const g = newGame();
  addDone(g, 'zunfthaus');
  const tower = addDone(g, 'spaeherturm');
  g.state.xp = XP_LEVELS[WORLD_MAP.level - 1];
  g.state.res.food = 100;
  return { g, tower };
}

/** Dazu Kaserne und Stall; die Herden sind entdeckt */
function stallGame(): Game {
  const { g } = towerGame();
  addDone(g, 'kaserne');
  addDone(g, 'stall');
  g.state.map.known.push('weidenhang', 'pferdeau', 'rossheide');
  g.state.res.food = 100;
  return g;
}

function addHorses(g: Game, ...levels: number[]): void {
  for (const level of levels) g.state.horses.push({ id: g.state.nextId++, name: `Pferd ${g.state.nextId}`, level });
}

const scoutOf = (g: Game): PersonData => g.jobHolders('kundschafter')[0];
const figureOf = (g: Game, p: PersonData) => g.villagers.find((v) => v.person === p.id);

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Späherturm', () => {
  it('ist ein kleines Gebäude ab Level 10 im Reiter Militär und braucht ein Zunfthaus', () => {
    const def = BUILDINGS.spaeherturm;
    expect(def.level).toBe(WORLD_MAP.level);
    expect([def.w, def.h]).toEqual([1, 1]);
    expect(def.requires).toBe('zunfthaus');
    expect(BUILD_CATEGORIES.find((c) => c.entries.includes('spaeherturm'))?.id).toBe('militaer');
    expect(JOBS.kundschafter.work).toBe('spaeherturm');
    expect(effectText('spaeherturm', 1)).toBe('Platz für 1 Kundschafter');
    expect(effectText('spaeherturm', 2)).toBe('Platz für 1 Kundschafter · er sieht am Ziel 1 Feld weiter');
    expect(effectText('stall', 1)).toBe(`Platz für ${HORSES.stalls[0]} Pferde und ${JOBS.pferdeknecht.slots[0]} Pferdeknechte`);
  });

  it('die neue Aufgabe kommt direkt nach „Öffne die Weltkarte“, auch in älteren Spielständen', () => {
    const ins = QUEST_INSERTS.find((i) => i.version === 7)!;
    // Seit Version 0.0.20 stehen weiter vorn zwei Jäger-Aufgaben; die Stelle zählt in der Liste von damals
    const at = QUESTS.findIndex((q) => q.title === 'Baue einen Späherturm');
    expect(at).toBe(ins.at + 2);
    expect(QUESTS[at - 1].title).toBe('Öffne die Weltkarte');
    expect(QUESTS[at + 1].title).toBe('Schicke einen Kundschafter los');
    // Wer schon beim Kundschafter war, bekommt zuerst den Späherturm
    const g = newGame();
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.qv = ins.version - 1;
    raw.quest = ins.at;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().currentQuest()?.title).toBe('Baue einen Späherturm');
    // Wer schon weiter war, überspringt sie
    raw.quest = ins.at + 2;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().currentQuest()?.title).toBe(QUESTS[at + 3].title);
  });

  it('solange ein Kundschafter unterwegs ist, lässt er sich nicht abreißen', () => {
    const { g, tower } = towerGame();
    expect(g.assignJob('kundschafter')).toBe(true);
    expect(g.sendScout(0, 15)).toBe(true);
    expect(g.demolishBlocker(tower)?.short).toBe('Kundschafter unterwegs');
  });
});

describe('Kundschafter', () => {
  it('ohne Späherturm und ohne den Beruf bricht niemand auf', () => {
    const g = newGame();
    g.state.level = WORLD_MAP.level;
    g.state.res.food = 100;
    expect(g.scoutBlocker(0, 15)?.short).toBe('Braucht Späherturm');
    expect(g.sendScout(0, 15)).toBe(false);
    addDone(g, 'zunfthaus');
    addDone(g, 'spaeherturm');
    expect(g.scoutBlocker(0, 15)?.short).toBe('Kein Kundschafter');
    expect(g.scoutBlocker(0, 15)?.long).toContain('Zunfthaus');
    expect(g.assignJob('kundschafter')).toBe(true);
    // Nur ein Platz im Späherturm
    expect(g.jobBlocker('kundschafter')?.short).toBe('Alle Plätze besetzt');
    expect(g.scoutBlocker(0, 15)).toBeNull();
  });

  it('zieht nie von selbst los und hat zu Hause keine Arbeit', () => {
    const { g } = towerGame();
    expect(g.assignJob('kundschafter')).toBe(true);
    run(g, 60);
    expect(g.state.map.scout).toBeNull();
    expect(figureOf(g, scoutOf(g))?.task).toBeNull();
  });

  it('geht zum Kartenrand, ist unterwegs nicht im Dorf und kommt mit Erfahrung zurück', () => {
    const { g } = towerGame();
    g.assignJob('kundschafter');
    const p = scoutOf(g);
    const v = figureOf(g, p)!;
    expect(g.sendScout(0, 15)).toBe(true);
    const t = g.state.map.scout!;
    expect(t.who).toBe(p.id);
    expect(t.horse).toBeUndefined();
    // Als Lehrling zu Fuß so schnell wie früher; er sieht so weit wie früher
    expect(t.out).toBe(scoutOutMs(0, 15));
    expect([t.sight, t.trail]).toEqual([SCOUT.sight, SCOUT.trailSight]);
    expect(toasts().at(-1)).toMatch(new RegExp(`^${p.name} bricht auf\\. In .+ ist (er|sie) zurück\\.$`));
    expect(g.onTrip(p.id)).toBe('scout');
    expect(g.villagers).not.toContain(v);
    expect(g.leavers).toContain(v);
    run(g, 60);
    expect(g.leavers).not.toContain(v);
    // Der Beruf lässt sich unterwegs nicht abgeben
    expect(g.unassignJob('kundschafter')).toBe(false);
    expect(p.job).toBe('kundschafter');
    // Neu geladen: Er ist weiter unterwegs
    g.save();
    const loaded = newGame();
    expect(loaded.state.map.scout).toEqual(t);
    expect(loaded.villagers.some((w) => w.person === p.id)).toBe(false);
    jump(loaded, loaded.scoutRemainingMs() + 10);
    expect(loaded.state.map.scout).toBeNull();
    const back = loaded.villagers.find((w) => w.person === p.id)!;
    expect(back).toBeDefined();
    expect(back.route.length).toBeGreaterThan(0);
    expect(loaded.jobHolders('kundschafter')[0].exp?.kundschafter).toBe(JOBS.kundschafter.exp);
    expect(loaded.worksToNextRank(loaded.jobHolders('kundschafter')[0])).toBe(Math.ceil(JOB_RANKS[1].exp / JOBS.kundschafter.exp) - 1);
  });

  it('als Geselle ist er schneller und sieht weiter, ein besserer Späherturm hilft auch', () => {
    const { g, tower } = towerGame();
    g.assignJob('kundschafter');
    const p = scoutOf(g);
    p.ranks = { kundschafter: 1 };
    tower.level = 2;
    expect(g.scoutSight()).toEqual({ sight: SCOUT.sight + SCOUT.rankSight[1] + SCOUT.towerSight[1], trail: SCOUT.trailSight + SCOUT.rankTrail[1] });
    expect(g.scoutTripMs(0, 15)).toBe(scoutOutMs(0, 15, JOB_RANKS[1].work) * 2 + SCOUT.lookMs);
    expect(g.sendScout(0, 15)).toBe(true);
    const t = g.state.map.scout!;
    expect(t.sight).toBe(SCOUT.sight + 2);
    // Am Ziel deckt er einen größeren Kreis auf
    jump(g, t.out + SCOUT.lookMs + 10);
    expect(g.isRevealed(0, 15 + SCOUT.sight + 1.5)).toBe(true);
  });

  it('reitet auf dem besten freien Pferd, das solange nicht im Stall ist', () => {
    const g = stallGame();
    g.assignJob('kundschafter');
    addHorses(g, 1, 2);
    const best = g.state.horses[1];
    expect(g.scoutHorse()).toBe(best);
    expect(g.scoutTripMs(0, 15)).toBe(scoutOutMs(0, 15, 1 / SCOUT.ride[1]) * 2 + SCOUT.lookMs);
    expect(g.sendScout(0, 15)).toBe(true);
    const t = g.state.map.scout!;
    expect(t.horse).toBe(best.id);
    expect(t.out).toBe(scoutOutMs(0, 15, 1 / SCOUT.ride[1]));
    expect(t.out).toBeLessThan(scoutOutMs(0, 15));
    expect(toasts().at(-1)).toContain(`reitet auf ${best.name} los`);
    // Das Pferd ist unterwegs: kein Reiter, keine Verbesserung, nicht freilassen, frisst nicht mit
    expect(g.freeHorses()).not.toContain(best);
    expect(g.homeHorses()).not.toContain(best);
    expect(g.horseUpgradeBlocker(best)?.short).toBe('Unterwegs');
    expect(g.releaseHorse(best.id)).toBe(false);
    // Die Figur sitzt auf dem Pferd
    expect(g.leavers.find((v) => v.person === t.who)?.mount).toBe(best.id);
    jump(g, g.scoutRemainingMs() + 10);
    // Zurück reitet er erst zum Stall und steigt dort ab
    const v = g.villagers.find((w) => w.person === t.who)!;
    expect(v.mount).toBe(best.id);
    expect(g.horseOut(best.id)).toBe(true);
    run(g, 90);
    expect(v.mount).toBeUndefined();
    expect(g.freeHorses()).toContain(best);
  });

  it('ohne Lohn bleibt er zu Hause', () => {
    const { g } = towerGame();
    g.assignJob('kundschafter');
    delete scoutOf(g).paid;
    g.state.res.gold = 0;
    expect(g.scoutBlocker(0, 15)?.short).toBe('Kein Lohn');
  });

  it('ältere Reisen ohne Kundschafter mit Namen enden wie bisher', () => {
    const { g } = towerGame();
    g.state.map.scout = { x: 0, z: 15, start: clock, out: 1000, seen: false, carry: [] };
    g.save();
    const loaded = newGame();
    expect(loaded.state.map.scout?.who).toBeUndefined();
    jump(loaded, 1000 * 2 + SCOUT.lookMs + 10);
    expect(loaded.state.map.scout).toBeNull();
    expect(toasts().at(-1)).toBe('Dein Kundschafter ist wieder zu Hause.');
  });
});

describe('Pferdeknechte', () => {
  it('ein Lehrling führt ein Pferd nach Hause, ein Meister drei', () => {
    const g = stallGame();
    g.assignJob('pferdeknecht');
    const [p] = g.jobHolders('pferdeknecht');
    expect(g.catchLead()).toBe(HORSES.lead[0]);
    expect(g.catchCount('rossheide')).toBe(1);
    expect(g.catchHorses('rossheide')).toBe(true);
    const t = g.state.map.catch!;
    expect(t.who).toEqual([p.id]);
    expect(t.max).toBe(1);
    expect(g.onTrip(p.id)).toBe('catch');
    expect(g.villagers.some((v) => v.person === p.id)).toBe(false);
    expect(toasts().at(-1)).toMatch(/zieht los zur? .+mit einem Pferd zurück\.$/);
    jump(g, g.catchRemainingMs() + 10);
    expect(g.state.horses).toHaveLength(1);
    expect(p.exp?.pferdeknecht).toBe(HORSES.catchExp);
    expect(g.villagers.some((v) => v.person === p.id)).toBe(true);
    // Als Meister: drei Pferde und schneller unterwegs
    p.ranks = { pferdeknecht: 2 };
    const herd = placeById('pferdeau')!;
    expect(g.catchLead()).toBe(HORSES.lead[2]);
    expect(g.catchTripMs('pferdeau')).toBe(catchOutMs(herd.x, herd.z, JOB_RANKS[2].work) * 2 + HORSES.catchMs);
    expect(g.catchHorses('pferdeau')).toBe(true);
    jump(g, g.catchRemainingMs() + 10);
    expect(g.state.horses).toHaveLength(1 + herd.herd!);
  });

  it('ohne Pferdeknecht fängt niemand Pferde, ältere Reisen bringen die ganze Herde', () => {
    const g = stallGame();
    expect(g.catchBlocker('rossheide')?.short).toBe('Kein Pferdeknecht');
    expect(g.catchHorses('rossheide')).toBe(false);
    const herd = placeById('rossheide')!;
    g.state.map.catch = { place: 'rossheide', start: clock, out: 1000, route: [{ x: 0, z: 0 }, { x: herd.x, z: herd.z }] };
    g.save();
    const loaded = newGame();
    jump(loaded, 1000 * 2 + HORSES.catchMs + 10);
    expect(loaded.state.horses).toHaveLength(herd.herd!);
  });

  it('pflegen die Pferde im Stall und lernen dabei', () => {
    const g = stallGame();
    g.assignJob('pferdeknecht');
    const [p] = g.jobHolders('pferdeknecht');
    // Ohne Pferde gibt es nichts zu pflegen
    run(g, 5);
    expect(figureOf(g, p)?.task).toBeNull();
    addHorses(g, 1);
    run(g, 3);
    const v = figureOf(g, p)!;
    expect(v.task?.type).toBe('groom');
    expect(g.figureInfo(v.id)?.doing).toMatch(/Stall|striegelt/);
    run(g, 40);
    expect(p.exp?.pferdeknecht).toBeGreaterThanOrEqual(JOBS.pferdeknecht.exp);
  });

  it('wer unterwegs ist, kommt beim Neuladen nicht ins Dorf, aber nach der Reise', () => {
    const g = stallGame();
    g.assignJob('pferdeknecht');
    g.assignJob('pferdeknecht');
    const crew = g.catchCrew().map((p) => p.id);
    expect(crew).toHaveLength(2);
    expect(g.catchHorses('weidenhang')).toBe(true);
    expect(toasts().at(-1)).toMatch(/ziehen los zu .+ mit bis zu 2 Pferden zurück\.$/);
    g.save();
    const loaded = newGame();
    expect(loaded.state.map.catch).toEqual(g.state.map.catch);
    expect(loaded.villagers.filter((v) => crew.includes(v.person!))).toHaveLength(0);
    jump(loaded, loaded.catchRemainingMs() + 10);
    expect(loaded.villagers.filter((v) => crew.includes(v.person!))).toHaveLength(2);
    expect(toasts().at(-1)).toMatch(/^Deine Pferdeknechte sind zurück und bringen .+ mit!/);
  });
});

describe('Punkt am Knopf „Weltkarte“', () => {
  it('erscheint, wenn der Kundschafter zurück ist, bleibt beim Neuladen und verschwindet beim Blick auf die Karte', () => {
    const { g } = towerGame();
    g.assignJob('kundschafter');
    expect(g.mapNews()).toEqual([]);
    expect(g.sendScout(0, 15)).toBe(true);
    expect(g.mapNews()).toEqual([]);
    jump(g, g.scoutRemainingMs() + 10);
    expect(g.mapNews()).toEqual([{ kind: 'scout' }]);
    g.save();
    const loaded = newGame();
    expect(loaded.mapNews()).toEqual([{ kind: 'scout' }]);
    expect(loaded.openMap()).toBe(true);
    expect(loaded.mapNews()).toEqual([]);
    expect(newGame().mapNews()).toEqual([]);
  });

  it('erscheint, wenn die Pferdeknechte zurück sind und wenn eine Herde nicht mehr scheu ist', () => {
    const g = stallGame();
    g.assignJob('pferdeknecht');
    expect(g.catchHorses('weidenhang')).toBe(true);
    jump(g, g.catchRemainingMs() + 10);
    expect(g.mapNews()).toEqual([{ kind: 'catch' }]);
    // Beim Blick auf die Karte ist die Herde noch scheu
    g.seenMapNews();
    expect(g.mapNews()).toEqual([]);
    expect(g.shyUntil('weidenhang')).toBeGreaterThan(0);
    jump(g, g.shyUntil('weidenhang') - g.now() + 10);
    expect(g.shyUntil('weidenhang')).toBe(0);
    expect(g.mapNews()).toEqual([{ kind: 'herd', place: 'weidenhang' }]);
    g.seenMapNews();
    expect(g.mapNews()).toEqual([]);
    expect(g.state.map.shy).toEqual({});
  });

  it('gibt es erst mit der Weltkarte; alte und kaputte Einträge im Spielstand fallen weg', () => {
    const g = newGame();
    g.state.map.news = ['scout'];
    expect(g.mapNews()).toEqual([]);
    g.save();
    const old: any = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete old.map.news;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    expect(newGame().state.map.news).toEqual([]);
    storage.setItem(SAVE_KEY, JSON.stringify({ ...old, map: { ...old.map, news: ['catch', 'x', 3, 'catch', 'scout'] } }));
    expect(newGame().state.map.news).toEqual(['catch', 'scout']);
  });
});
