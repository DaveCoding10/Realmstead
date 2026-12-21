/*
 * Version 0.0.22: Handelsfahrten zu fernen Städten, ihre Haltung, Wein, Salz und Gewürze,
 * Feste im Markt.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  FEASTS,
  LUXURY,
  LUXURY_KEYS,
  PLACES,
  RES_NAMES,
  SAVE_KEY,
  SEA_PLACES,
  SHIPS,
  START_RESOURCES,
  TRADE,
  XP_LEVELS,
  YIELD,
  atLevel,
  moodOfTrust,
  rankOf,
  resName,
  type TroopKind,
} from '../src/game/config';
import { autoDeploy } from '../src/game/battle';
import { Game, PATH_RULE } from '../src/game/game';
import { sailMs } from '../src/game/seachart';
import { createSite } from '../src/game/sites';
import type { BuildingData, BuildingType, GameEvent, Task, TradePlan } from '../src/game/types';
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

/** Uhr in großen Schritten vorstellen (das Spiel ist die ganze Zeit offen) */
function tick(g: Game, ms: number, stop?: () => boolean): void {
  for (let t = 0; t < ms && !stop?.(); t += 1000) {
    clock += 1000;
    g.update(0.1);
  }
}

const toasts = () => events.filter((e) => e.type === 'toast').map((e) => (e.type === 'toast' ? e.text : ''));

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
  g.state.level = Math.max(g.state.level, 13);
  g.state.xp = Math.max(g.state.xp, XP_LEVELS[12]);
  g.state.buildings.find((b) => b.type === 'lager')!.level = 3;
  Object.assign(g.state.res, { wood: 1000, stone: 1000, food: 300, gold: 900, iron: 100 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

/** Level 13 mit Zunfthaus, Hafen und Kaserne; Soldaten und Schiffe nach Wunsch (über Neuladen, damit Figuren entstehen) */
function seaGame(kinds: TroopKind[] = [], ships: ('knarr' | 'langschiff')[] = [], drills = 15): Game {
  let g = newGame();
  addDone(g, 'zunfthaus');
  addDone(g, 'hafen');
  if (kinds.length) addDone(g, 'kaserne');
  for (const kind of kinds) g.state.army.push({ id: g.state.nextId++, house: 0, drills, rank: rankOf(drills), kind });
  for (const kind of ships) g.state.ships.push({ id: g.state.nextId++, kind, name: SHIPS[kind].name });
  Object.assign(g.state.res, { wood: 450, stone: 450, food: 300, gold: 450, iron: 100 });
  g.state.raidNext = 0;
  g.save();
  g = newGame();
  expect(g.soldiers).toHaveLength(kinds.length);
  return g;
}

/** Alle Soldaten vor der Stadt aufstellen */
function deploy(g: Game, id: string, side: 0 | 1 | 2 | 3 = 1) {
  const L = createSite(id)!;
  return autoDeploy(L, g.state.army.map((a) => ({ soldier: a.id, kind: a.kind, rank: a.rank })), side).map(({ soldier, x, z }) => ({ soldier, x, z }));
}

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});


const plan = (furs: number, wood: number, buy: TradePlan['buy'] = {}): TradePlan => ({ furs, wood, buy });

describe('Waren und Haltung', () => {
  it('Wein, Salz und Gewürze: neue Rohstoffe mit eigenem, kleinerem Platz im Lager', () => {
    expect(LUXURY_KEYS).toEqual(['wine', 'salt', 'spice']);
    for (const k of LUXURY_KEYS) expect(START_RESOURCES[k]).toBe(0);
    expect(RES_NAMES.spice).toBe('Gewürze');
    expect(resName('spice', 1)).toBe('Gewürz');
    expect(resName('spice', 3)).toBe('Gewürze');
    const g = seaGame();
    // Lager Stufe 3 (siehe addDone)
    expect(g.capacity('wine')).toBe(atLevel(LUXURY.store, 3));
    expect(g.capacity('wine')).toBeLessThan(g.capacity('wood'));
    // Jede Stadt handelt: Felle und Holz gegen Gold und ihre Waren
    for (const p of SEA_PLACES) {
      expect(p.trade).toBeDefined();
      expect(Object.keys(p.trade!.goods).length).toBeGreaterThan(0);
    }
  });

  it('Haltung aus Vertrauen: feindselig, misstrauisch, freundlich', () => {
    expect(moodOfTrust(0)).toBe('feindselig');
    expect(moodOfTrust(TRADE.trust.misstrauisch)).toBe('misstrauisch');
    expect(moodOfTrust(TRADE.trust.freundlich)).toBe('freundlich');
    const g = seaGame();
    expect(g.mood('london')).toBe('misstrauisch');
    expect(g.mood('rom')).toBe('feindselig');
    expect(g.tradesToNextMood('london')).toBe(2);
    expect(g.tradesToNextMood('rom')).toBe(2);
    // Orte an Land behalten ihre Haltung
    const land = PLACES.find((p) => p.mood);
    expect(g.mood(land!.id)).toBe(land!.mood);
  });

  it('Preise je nach Haltung: Freundliche Städte zahlen mehr, verlangen weniger und geben mehr her', () => {
    const g = seaGame();
    const p = g.tradePrices('london')!;
    expect(p.mood).toBe('misstrauisch');
    expect(p.furs).toBe(3);
    expect(p.wood).toBe(2);
    expect(p.goods).toEqual({ wine: 7, salt: 4 });
    expect(p.offer).toBe(TRADE.offer.misstrauisch);
    g.state.trust.london = TRADE.trust.freundlich;
    const f = g.tradePrices('london')!;
    expect(f).toEqual({ mood: 'freundlich', furs: 4, wood: 2, goods: { wine: 5, salt: 3 }, offer: TRADE.offer.freundlich });
    const r = g.tradePrices('rom')!;
    expect(r.mood).toBe('feindselig');
    expect(r.furs).toBe(3);
    expect(r.goods).toEqual({ spice: 14, wine: 8 });
    expect(r.offer).toBe(TRADE.offer.feindselig);
    // An Land wird nicht gehandelt
    expect(g.tradePrices(PLACES[1].id)).toBeNull();
  });
});

describe('Handelsfahrten', () => {
  it('Schiffe ohne Soldaten segeln hin, handeln und bringen Gold und Waren heim', () => {
    const g = seaGame([], ['knarr']);
    Object.assign(g.state.res, { furs: 30, wood: 300, food: 100, gold: 50 });
    const xp = g.state.xp;
    const trip = plan(30, 100, { wine: 10, salt: 2 });
    const q = g.tradeQuote('london', trip)!;
    expect(q.income).toBe(30 * 3 + 10 * 2);
    expect(q.cost).toBe(10 * 7 + 2 * 4);
    expect(q.net).toBe(32);
    expect(q.load).toBe(40);
    expect(q.ships).toHaveLength(1);
    expect(q.food).toBe(TRADE.food);
    expect(g.tradeBlocker('london', trip)).toBeNull();
    expect(g.startTrade('london', trip)).toBe(true);
    const f = g.state.fleet!;
    expect(f.soldiers).toEqual([]);
    expect(f.sail).toBe(sailMs('london', ['knarr']));
    expect(f.back).toBe(clock + 2 * f.sail + TRADE.stayMs);
    expect(f.trade).toEqual({ sell: { furs: 30, wood: 100 }, buy: { wine: 10, salt: 2 }, gold: 32, value: 110 + 78 });
    expect(g.state.res).toMatchObject({ furs: 0, wood: 200, food: 100 - TRADE.food, gold: 50 });
    expect(g.state.stats.voyages).toBe(1);
    expect(toasts().at(-1)).toMatch(/^Dein Schiff legt zur Handelsfahrt ab\. In .+ ist es in London\.$/);
    // Unterwegs: keine zweite Fahrt und kein Angriff übers Meer
    expect(g.tradeBlocker('dublin', plan(0, 10))?.short).toBe('Flotte auf See');
    expect(g.attackBlocker('dublin')?.long).toBe('Deine Schiffe sind auf Handelsfahrt nach London. Warte, bis sie zurück sind.');
    // Ankunft: Der Handel gilt, die Stadt vertraut dir mehr
    tick(g, f.sail + 500, () => !!g.state.fleet?.trade?.done);
    expect(g.state.fleet?.trade?.done).toBe(true);
    expect(g.fleetPhase()).toBe('there');
    expect(g.state.stats.trades).toBe(1);
    expect(g.trust('london')).toBe(3);
    expect(g.mood('london')).toBe('misstrauisch');
    expect(g.state.xp).toBe(xp + TRADE.xp);
    expect(toasts()).toContain(`Handel in London abgeschlossen. +${TRADE.xp} EP.`);
    // Nach dem Handel segeln die Schiffe heim
    tick(g, TRADE.stayMs + 500, () => g.fleetPhase() !== 'there');
    expect(g.fleetPhase()).toBe('back');
    tick(g, f.sail + 2000, () => !g.state.fleet);
    expect(g.state.fleet).toBeNull();
    expect(g.state.res).toMatchObject({ wine: 10, salt: 2, gold: 82 });
    expect(toasts().at(-1)).toBe('Deine Handelsschiffe sind zurück mit 32 Gold, 10 Wein und 2 Salz.');
    expect(g.shipsHome()).toHaveLength(1);
  });

  it('mit jedem Handel wird die Stadt freundlicher; ein Angriff macht sie wieder feindselig', () => {
    const g = seaGame(['krieger', 'krieger', 'krieger'], ['knarr']);
    for (let i = 0; i < 2; i++) {
      Object.assign(g.state.res, { furs: 10, food: 100 });
      expect(g.startTrade('london', plan(10, 0))).toBe(true);
      tick(g, 10 * 60000, () => !g.state.fleet);
    }
    expect(g.state.stats.trades).toBe(2);
    expect(g.mood('london')).toBe('freundlich');
    expect(toasts()).toContain(`Handel in London abgeschlossen. +${TRADE.xp} EP. London ist dir jetzt freundlich.`);
    expect(g.tradesToNextMood('london')).toBeNull();
    // Vertrauen sammelt sich nur bis zu einer Grenze an
    g.state.trust.london = TRADE.maxTrust;
    Object.assign(g.state.res, { furs: 10, food: 100 });
    expect(g.startTrade('london', plan(10, 0))).toBe(true);
    tick(g, 10 * 60000, () => !g.state.fleet);
    expect(g.trust('london')).toBe(TRADE.maxTrust);
    // Ein kleiner Handel macht die Stadt nicht freundlicher
    Object.assign(g.state.res, { furs: 1, food: 100 });
    g.state.trust.dublin = 0;
    expect(g.startTrade('dublin', plan(1, 0))).toBe(true);
    tick(g, 10 * 60000, () => !g.state.fleet);
    expect(g.trust('dublin')).toBe(0);
    expect(toasts().some((t) => t.endsWith('Für so wenig Ware wird die Stadt nicht freundlicher.'))).toBe(true);
    // Angriff: wieder feindselig
    const placed = deploy(g, 'london');
    expect(g.attack('london', placed)).toBe(true);
    expect(g.mood('london')).toBe('feindselig');
    expect(g.trust('london')).toBe(0);
    expect(toasts().at(-1)).toMatch(/London ist dir jetzt feindselig\.$/);
  });

  it('fehlt Gold für den Einkauf, wird es beim Ablegen bezahlt', () => {
    const g = seaGame([], ['knarr']);
    Object.assign(g.state.res, { furs: 0, wood: 0, food: 100, gold: 100 });
    g.state.trust.london = TRADE.trust.freundlich;
    const trip = plan(0, 0, { wine: 10 });
    expect(g.tradeQuote('london', trip)!.net).toBe(-50);
    expect(g.startTrade('london', trip)).toBe(true);
    expect(g.state.res.gold).toBe(50);
    expect(g.state.fleet!.trade!.gold).toBe(0);
    tick(g, 10 * 60000, () => !g.state.fleet);
    expect(g.state.res).toMatchObject({ gold: 50, wine: 10 });
  });

  it('was nicht geht, sagt der Hafen vorher', () => {
    const g = seaGame([], []);
    Object.assign(g.state.res, { furs: 60, wood: 200, food: 100, gold: 10 });
    expect(g.tradeBlocker('london', plan(5, 0))?.short).toBe('Kein Schiff');
    g.state.ships.push({ id: g.state.nextId++, kind: 'knarr', name: 'Möwe' });
    expect(g.tradeBlocker('london', plan(0, 0))?.short).toBe('Nichts geladen');
    expect(g.tradeBlocker('london', plan(0, 15))?.short).toBe('Holz in Bündeln');
    expect(g.tradeBlocker('london', plan(70, 0))?.short).toBe('Zu wenig Felle');
    expect(g.tradeBlocker('london', plan(0, 300))?.short).toBe('Zu wenig Holz');
    expect(g.tradeBlocker('london', plan(0, 0, { spice: 2 }))?.long).toBe('London verkauft keine Gewürze.');
    expect(g.tradeBlocker('london', plan(0, 0, { wine: 13 }))?.short).toBe('Nicht so viel');
    expect(g.tradeBlocker('london', plan(0, 0, { wine: 12 }))?.short).toBe('Zu wenig Gold');
    expect(g.tradeBlocker('london', plan(41, 0))?.long).toBe('Deine Schiffe im Hafen fassen zusammen 40 Ladungen, du hast 41 geplant.');
    // Waren müssen ins Lager passen
    g.state.res.wine = g.capacity('wine') - 3;
    g.state.res.gold = 500;
    expect(g.tradeBlocker('london', plan(0, 0, { wine: 4 }))?.long).toBe('In deinem Lager ist nur noch Platz für 3 Wein.');
    g.state.res.food = 5;
    expect(g.tradeBlocker('london', plan(10, 0))?.short).toBe('Zu wenig Nahrung');
    // Ohne fertigen Hafen keine Fahrt
    g.state.buildings.find((b) => b.type === 'hafen')!.done = false;
    expect(g.tradeBlocker('london', plan(10, 0))?.short).toBe('Nicht möglich');
  });

  it('Schiffe nach Ladung: die Knarr trägt viel, das Langschiff wenig', () => {
    const g = seaGame([], ['knarr', 'langschiff']);
    expect(SHIPS.knarr.cargo).toBeGreaterThan(SHIPS.langschiff.cargo);
    expect(g.cargoHome()).toBe(SHIPS.knarr.cargo + SHIPS.langschiff.cargo);
    expect(g.pickShips(10, 'cargo')!.map((s) => s.kind)).toEqual(['langschiff']);
    expect(g.pickShips(30, 'cargo')!.map((s) => s.kind)).toEqual(['knarr']);
    expect(g.pickShips(50, 'cargo')!.map((s) => s.kind)).toEqual(['knarr', 'langschiff']);
    expect(g.pickShips(60, 'cargo')).toBeNull();
    // Die Ladung ist das Größere von Hin- und Rückweg: 20 Felle hin, 12 Wein zurück
    Object.assign(g.state.res, { furs: 20, gold: 200 });
    expect(g.tradeQuote('london', plan(20, 0, { wine: 12 }))!.load).toBe(20);
  });

  it('bei vollem Lager kauft der Markt die Waren bei der Heimkehr', () => {
    const g = seaGame([], ['knarr']);
    Object.assign(g.state.res, { furs: 20, food: 100, gold: 0 });
    g.state.trust.dublin = TRADE.trust.freundlich;
    expect(g.startTrade('dublin', plan(20, 0, { salt: 10 }))).toBe(true);
    g.state.res.salt = g.capacity('salt') - 4;
    tick(g, 10 * 60000, () => !g.state.fleet);
    expect(g.state.res.salt).toBe(g.capacity('salt'));
    // 20 Felle zu 4 Gold, 10 Salz zu 3 Gold; 6 Salz passen nicht mehr und gehen zu 2 Gold weg
    expect(g.state.res.gold).toBe(80 - 30 + 6 * LUXURY.price.salt);
  });

  it('übersteht Neuladen unterwegs; auch nach langer Pause wird gehandelt', () => {
    let g = seaGame([], ['knarr']);
    Object.assign(g.state.res, { furs: 20, food: 100 });
    expect(g.startTrade('paris', plan(20, 0, { wine: 3 }))).toBe(true);
    const back = g.state.fleet!.back!;
    g = newGame();
    expect(g.state.fleet?.trade).toEqual({ sell: { furs: 20, wood: 0 }, buy: { wine: 3 }, gold: 20 * 3 - 3 * 8, value: 60 + 24 });
    expect(g.state.fleet?.back).toBe(back);
    // Das Spiel war zu, bis die Schiffe längst zurück sind
    clock = back + 60000;
    g = newGame();
    run(g, 0.1);
    expect(g.state.fleet).toBeNull();
    expect(g.state.stats.trades).toBe(1);
    expect(g.mood('paris')).toBe('feindselig');
    expect(g.trust('paris')).toBe(1);
    expect(g.state.res.wine).toBe(3);
  });

  it('ältere Spielstände bekommen leeres Vertrauen, kein Fest und kein Belagerungsgerät', () => {
    const g = seaGame([], ['knarr']);
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete raw.trust;
    delete raw.siege;
    delete raw.feast;
    delete raw.res.wine;
    raw.trust = undefined;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const h = newGame();
    expect(h.state.trust).toEqual({});
    expect(h.state.siege).toEqual({});
    expect(h.state.feast).toBeNull();
    expect(h.state.res.wine).toBe(0);
    expect(h.state.stats.trades).toBe(0);
    expect(g.mood('london')).toBe('misstrauisch');
  });
});

describe('Feste im Markt', () => {
  it('Wein und Salz für ein Fest: Alle arbeiten schneller, dazu gibt es Erfahrung', () => {
    const g = seaGame();
    expect(g.feastBlocker('klein')?.short).toBe('Braucht Markt');
    addDone(g, 'markt');
    expect(g.feastBlocker('klein')?.short).toBe('Fehlt: 4 Wein, 4 Salz');
    Object.assign(g.state.res, { wine: 5, salt: 4 });
    const xp = g.state.xp;
    const chop: Task = { type: 'chop', tree: 0 };
    const before = g.workDurationMs(chop);
    expect(g.holdFeast('klein')).toBe(true);
    expect(g.state.res).toMatchObject({ wine: 1, salt: 0 });
    expect(g.state.feast).toEqual({ kind: 'klein', start: clock, until: clock + FEASTS.klein.minutes * 60000 });
    expect(g.feastFactor()).toBe(FEASTS.klein.factor);
    expect(g.workDurationMs(chop)).toBeCloseTo(before * FEASTS.klein.factor);
    expect(g.state.xp).toBe(xp + FEASTS.klein.xp);
    expect(g.state.stats.feasts).toBe(1);
    expect(toasts().at(-1)).toBe('Kleines Fest im Markt! 10 Minuten lang arbeiten alle 25 % schneller.');
    expect(events.some((e) => e.type === 'feastChanged' && e.on)).toBe(true);
    Object.assign(g.state.res, { wine: 50, salt: 50, spice: 50 });
    expect(g.feastBlocker('gross')?.short).toBe('Fest läuft');
    // Das Fest übersteht Neuladen und endet von selbst
    const h = newGame();
    expect(h.feastFactor()).toBe(FEASTS.klein.factor);
    clock += FEASTS.klein.minutes * 60000;
    run(h, 0.1);
    expect(h.state.feast).toBeNull();
    expect(h.feastFactor()).toBe(1);
    expect(toasts()).toContain('Das Fest ist vorbei. Alle arbeiten wieder wie gewohnt.');
    Object.assign(h.state.res, { wine: 50, salt: 50, spice: 50 });
    expect(h.feastBlocker('gross')).toBeNull();
  });

  it('übrige Waren verkauft der Markt teuer', () => {
    const g = seaGame();
    g.state.res.wine = 5;
    expect(g.sellLuxury('wine', 2)).toBe(false);
    addDone(g, 'markt');
    const gold = g.state.res.gold;
    expect(g.sellLuxury('wine', 2)).toBe(true);
    expect(g.state.res.wine).toBe(3);
    expect(g.state.res.gold).toBe(gold + 2 * LUXURY.price.wine);
    expect(g.sellLuxury('spice', 1)).toBe(false);
    expect(toasts().at(-1)).toBe('Du hast keine Gewürze.');
    // Teurer als Holz, aber billiger, als die Städte die Waren verkaufen: kein Gold aus dem Nichts
    for (const p of SEA_PLACES) for (const k of LUXURY_KEYS) if (p.trade!.goods[k]) expect(LUXURY.price[k]).toBeLessThan(p.trade!.goods[k]!);
  });
});
