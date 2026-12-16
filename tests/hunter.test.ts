/*
 * Version 0.0.20: Jägerhütte, Beruf Jäger und Felle. Der Jäger zieht am Waldrand hinaus,
 * jagt draußen eine Weile und trägt Fleisch (Nahrung) und Felle zur Hütte.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  BUILD_CATEGORIES,
  HUNTING,
  JOBS,
  JOB_ORDER,
  MARKET,
  QUESTS,
  QUEST_INSERTS,
  RES_NAMES,
  SAVE_KEY,
  TRADE_GOODS,
  YIELD,
  effectText,
} from '../src/game/config';
import { Game, PATH_RULE } from '../src/game/game';
import type { BuildingData, BuildingType, GameEvent, PersonData, Villager } from '../src/game/types';
import { createWorld, type World } from '../src/game/world';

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

/** Läuft, bis die Bedingung stimmt (höchstens so viele Sekunden) */
function until(g: Game, ok: () => boolean, seconds = 300): void {
  for (let t = 0; t < seconds && !ok(); t += 0.05) run(g, 0.05);
  expect(ok()).toBe(true);
}

const toasts = () => events.filter((e) => e.type === 'toast').map((e) => (e.type === 'toast' ? e.text : ''));
const floats = () => events.filter((e) => e.type === 'float').map((e) => (e.type === 'float' ? e.text : ''));

/** Freier Platz am nächsten zur Mitte; fehlt ein Weg, wird ein Wegfeld daneben gelegt */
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
  g.state.level = Math.max(g.state.level, 6);
  g.state.buildings.find((b) => b.type === 'lager')!.level = 3;
  Object.assign(g.state.res, { wood: 1000, stone: 1000, food: 100, gold: 500 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

/** Level 6 mit Zunfthaus und Jägerhütte, das Lager hat Platz */
function hunterGame(): { g: Game; hut: BuildingData } {
  const g = newGame();
  addDone(g, 'zunfthaus');
  const hut = addDone(g, 'jaegerhuette');
  Object.assign(g.state.res, { food: 100, furs: 0 });
  return { g, hut };
}

const holder = (g: Game): PersonData => g.jobHolders('jaeger')[0];
const figureOf = (g: Game, p: PersonData): Villager => g.villagers.find((v) => v.person === p.id)!;
/** Feld unter einer Figur */
const cellAt = (p: { x: number; z: number }) => ({ x: Math.floor(p.x + world.size / 2), z: Math.floor(p.z + world.size / 2) });
const onEdge = (c: { x: number; z: number }) => c.x === 0 || c.z === 0 || c.x === world.size - 1 || c.z === world.size - 1;

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Jägerhütte und Beruf Jäger', () => {
  it('gibt es ab Level 4 mit Zunfthaus, im Reiter „Nahrung“, mit Platz für 2 und dann 3 Jäger', () => {
    const def = BUILDINGS.jaegerhuette;
    expect(def.name).toBe('Jägerhütte');
    expect(def.level).toBe(4);
    expect(def.requires).toBe('zunfthaus');
    expect(def.maxCount).toBe(1);
    expect(def.upgrades).toHaveLength(1);
    expect(BUILD_CATEGORIES.find((c) => c.id === 'nahrung')?.entries).toContain('jaegerhuette');
    expect(JOB_ORDER).toContain('jaeger');
    expect(JOBS.jaeger).toMatchObject({ name: 'Jäger', female: 'Jägerin', work: 'jaegerhuette', slots: [2, 3], unit: ['Jagd', 'Jagden'] });
    expect(effectText('jaegerhuette', 1)).toBe(`Platz für 2 Jäger · ${HUNTING.meat[0]} Nahrung und 1 Fell je Jagd`);
    expect(effectText('jaegerhuette', 2)).toBe(`Platz für 3 Jäger · ${HUNTING.meat[1]} Nahrung und ${HUNTING.furs[1]} Felle je Jagd`);
    // Ohne Hütte gibt es den Beruf nicht
    const g = newGame();
    addDone(g, 'zunfthaus');
    expect(g.jobSlots('jaeger')).toBe(0);
    expect(g.assignJob('jaeger')).toBe(false);
    const hut = addDone(g, 'jaegerhuette');
    expect(hut.type).toBe('jaegerhuette');
    expect(g.jobSlots('jaeger')).toBe(2);
    expect(g.assignJob('jaeger')).toBe(true);
  });

  it('zieht am Waldrand hinaus, verschwindet im Wald und bringt Fleisch und Felle zur Hütte', () => {
    const { g, hut } = hunterGame();
    expect(g.assignJob('jaeger')).toBe(true);
    const p = holder(g);
    const v = figureOf(g, p);
    run(g, 0.6);
    expect(v.task?.type).toBe('hunt');
    expect(g.figureInfo(v.id)?.doing).toBe('geht auf die Jagd');
    // Sein Ziel ist ein Feld am Kartenrand, an dem Wald ist
    const t = v.task as { x: number; z: number };
    expect(onEdge(t)).toBe(true);
    expect(g.forestEdge()).toContainEqual({ x: t.x, z: t.z });
    expect(world.trees.filter((tr) => Math.hypot(tr.x - t.x, tr.z - t.z) <= HUNTING.forestReach).length).toBeGreaterThanOrEqual(HUNTING.forestTrees);
    until(g, () => !!v.inside);
    expect(g.figureInfo(v.id)?.doing).toBe('jagt draußen im Wald');
    // Draußen steht er knapp jenseits des Kartenrands
    const out = v.pos;
    expect(Math.abs(out.x) > world.size / 2 || Math.abs(out.z) > world.size / 2).toBe(true);
    run(g, HUNTING.huntMs / 1000 + 0.2);
    // Zurück: Er taucht am Waldrand wieder auf und trägt die Beute heim; noch zählt sie nicht
    expect(v.inside).toBe(false);
    expect(onEdge(cellAt(v.pos))).toBe(true);
    expect(v.task).toEqual({ type: 'haul', building: hut.id });
    expect(v.walking).toBe(true);
    expect(g.figureInfo(v.id)?.doing).toBe('bringt Fleisch und Felle heim');
    expect(g.state.res.furs).toBe(0);
    expect(g.state.stats.hunts).toBe(0);
    // An der Hütte lädt er ab (die Bewohner essen derweil weiter, deshalb mit etwas Spielraum)
    until(g, () => !v.route.length);
    expect(g.figureInfo(v.id)?.doing).toBe('lädt Fleisch und Felle ab');
    const food = g.state.res.food;
    until(g, () => v.task?.type !== 'haul');
    expect(g.state.res.food - food).toBeGreaterThanOrEqual(HUNTING.meat[0] - 1);
    expect(g.state.res.food - food).toBeLessThanOrEqual(HUNTING.meat[0]);
    expect(g.state.res.furs).toBe(HUNTING.furs[0]);
    expect(g.state.stats).toMatchObject({ hunts: 1, furs: HUNTING.furs[0] });
    expect(p.exp?.jaeger).toBe(JOBS.jaeger.exp);
    expect(floats()).toContain(`+${HUNTING.meat[0]} Nahrung`);
    expect(floats()).toContain('+1 Fell');
    // Danach macht er Pause und zieht später wieder los
    expect(g.figureInfo(v.id)?.doing).toBe('macht eine Pause');
    until(g, () => v.task?.type === 'hunt', 60);
  });

  it('eine bessere Hütte bringt mehr; wer zurückkommt, wenn die Hütte weg ist, bringt nichts', () => {
    const { g, hut } = hunterGame();
    hut.level = 2;
    expect(g.assignJob('jaeger')).toBe(true);
    const v = figureOf(g, holder(g));
    run(g, 0.6);
    until(g, () => !!v.inside);
    run(g, HUNTING.huntMs / 1000 + 0.2);
    until(g, () => v.task?.type !== 'haul');
    expect(g.state.res.furs).toBe(HUNTING.furs[1]);
    // Zweite Jagd: Während er draußen ist, wird die Hütte abgerissen
    until(g, () => !!v.inside, 120);
    expect(g.demolish(hut.id)).toBe(true);
    run(g, HUNTING.huntMs / 1000 + 0.5);
    expect(v.inside).toBeFalsy();
    expect(v.task).toBeNull();
    expect(g.state.res.furs).toBe(HUNTING.furs[1]);
    expect(g.state.stats.hunts).toBe(1);
  });

  it('jagt nicht, solange die Hütte im Bau ist oder Nahrung und Felle ohne Markt nicht mehr ins Lager passen', () => {
    const { g, hut } = hunterGame();
    expect(g.assignJob('jaeger')).toBe(true);
    const v = figureOf(g, holder(g));
    Object.assign(g.state.res, { food: g.capacity('food'), furs: g.capacity('furs') });
    run(g, 2);
    expect(v.task).toBeNull();
    // Ist nur die Nahrung voll, lohnt sich die Jagd wegen der Felle trotzdem
    g.state.res.furs = 0;
    run(g, 0.6);
    expect(v.task?.type).toBe('hunt');
    // Wird die Hütte aufgewertet oder neu gebaut, ruht die Jagd (neues Spiel mit leerem Speicher)
    expect(hut.done).toBe(true);
    storage = new MemoryStorage();
    const g2 = hunterGame();
    expect(g2.g.assignJob('jaeger')).toBe(true);
    const w = figureOf(g2.g, holder(g2.g));
    g2.hut.done = false;
    g2.hut.start = clock;
    g2.hut.dur = 1e6;
    run(g2.g, 2);
    expect(w.task).toBeNull();
  });

  it('zwei Jäger ziehen an verschiedenen Stellen hinaus', () => {
    const { g } = hunterGame();
    expect(g.assignJob('jaeger')).toBe(true);
    expect(g.assignJob('jaeger')).toBe(true);
    run(g, 0.6);
    const tasks = g.jobHolders('jaeger').map((p) => figureOf(g, p).task);
    expect(tasks.map((t) => t?.type)).toEqual(['hunt', 'hunt']);
    expect(tasks[0]).not.toEqual(tasks[1]);
  });

  it('Waldrand: Randfelder mit Bäumen; der Jäger nimmt das, das er am schnellsten erreicht', () => {
    const { g } = hunterGame();
    const cells = g.forestEdge();
    expect(cells.length).toBeGreaterThan(0);
    for (const c of cells) {
      expect(onEdge(c)).toBe(true);
      expect(g.walkable(c.x, c.z)).toBe(true);
    }
    // Von überall im Dorf findet er einen Weg hinaus
    expect(g.assignJob('jaeger')).toBe(true);
    const v = figureOf(g, holder(g));
    for (const [x, z] of [[-1, -1], [5, 5], [-6, 3]]) {
      v.pos = { x, z };
      if (!g.walkable(cellAt(v.pos).x, cellAt(v.pos).z)) continue;
      const c = g.huntingGround(v);
      expect(c).not.toBeNull();
      expect(cells).toContainEqual(c);
    }
  });
});

describe('Felle', () => {
  it('sind ein eigener Rohstoff im Lager; alte Spielstände bekommen 0 Felle', () => {
    expect(RES_NAMES.furs).toBe('Felle');
    const g = newGame();
    expect(g.state.res.furs).toBe(0);
    expect(g.capacity('furs')).toBe(g.capacity('wood'));
    g.state.res.furs = 7;
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete raw.res.furs;
    delete raw.stats.hunts;
    delete raw.stats.furs;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = newGame();
    expect(loaded.state.res.furs).toBe(0);
    expect(loaded.state.stats).toMatchObject({ hunts: 0, furs: 0 });
  });

  it('lassen sich am Markt verkaufen (1 Fell, 1 Gold), aber nicht kaufen', () => {
    expect(TRADE_GOODS).toContain('furs');
    expect(MARKET.sell.furs).toEqual([1, 1, 1]);
    expect(MARKET.buy.furs).toBeUndefined();
    const g = newGame();
    addDone(g, 'markt');
    Object.assign(g.state.res, { furs: 5, gold: 10 });
    expect(g.buyable('furs')).toBe(false);
    expect(g.buyable('wood')).toBe(true);
    expect(g.canSell('furs', 5)).toBe(true);
    expect(g.maxSell('furs')).toBe(5);
    expect(g.sell('furs', 3)).toBe(true);
    expect(g.state.res).toMatchObject({ furs: 2, gold: 13 });
    expect(toasts().at(-1)).toBe('Verkauft: 3 Felle für 3 Gold.');
    expect(g.sell('furs', 1)).toBe(true);
    expect(toasts().at(-1)).toBe('Verkauft: 1 Fell für 1 Gold.');
    g.state.res.furs = 2;
    g.state.res.gold = 13;
    expect(g.canBuy('furs')).toBe(false);
    expect(g.maxBuy('furs')).toBe(0);
    expect(g.buy('furs')).toBe(false);
    expect(toasts().at(-1)).toBe('Felle kann man am Markt nicht kaufen.');
    expect(g.state.res).toMatchObject({ furs: 2, gold: 13 });
  });

  it('ist das Lager voll, verkauft der Markt die Felle des Jägers von selbst', () => {
    const { g } = hunterGame();
    addDone(g, 'markt');
    Object.assign(g.state.res, { food: 100, furs: g.capacity('furs') });
    expect(g.assignJob('jaeger')).toBe(true);
    const v = figureOf(g, holder(g));
    run(g, 0.6);
    until(g, () => !!v.inside);
    const gold = g.state.res.gold;
    run(g, HUNTING.huntMs / 1000 + 0.2);
    until(g, () => v.task?.type !== 'haul');
    expect(g.state.res.furs).toBe(g.capacity('furs'));
    expect(g.state.res.gold).toBe(gold + HUNTING.furs[0]);
    expect(g.state.stats.furs).toBe(HUNTING.furs[0]);
  });
});

describe('Aufgaben', () => {
  it('stehen nach „Verdiene 15 Gold“; ältere Spielstände rechnen richtig um', () => {
    const ins = QUEST_INSERTS.find((i) => i.version === 8)!;
    expect(ins).toEqual({ version: 8, at: 23, count: 2 });
    expect(QUESTS[ins.at - 1].title).toBe('Verdiene 15 Gold');
    expect(QUESTS[ins.at].title).toBe('Baue eine Jägerhütte');
    expect(QUESTS[ins.at].build).toBe('jaegerhuette');
    expect(QUESTS[ins.at + 1].title).toBe('Bringe 3 Felle heim');
    const g = newGame();
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    // Wer gerade beim Wohnhaus auf Stufe 2 war, bekommt zuerst die Jägerhütte
    raw.qv = 7;
    raw.quest = ins.at;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().currentQuest()?.title).toBe('Baue eine Jägerhütte');
    // Wer schon weiter war, überspringt sie und bleibt bei seiner Aufgabe
    raw.quest = ins.at + 1;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().currentQuest()?.title).toBe(QUESTS[ins.at + 3].title);
  });
});
