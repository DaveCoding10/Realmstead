/*
 * Version 0.0.21: Hafen, Beruf Schiffsbauer, Knarr und Langschiff, die Seekarte und Fahrten
 * zu fernen Städten. Die Flotte segelt hin, bei der Ankunft beginnt der Kampf, danach segeln
 * die Überlebenden heim.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  BUILD_CATEGORIES,
  DEFENDERS,
  JOBS,
  JOB_ORDER,
  JOB_RANKS,
  type TroopKind,
  QUESTS,
  RAID,
  SAVE_KEY,
  SEA,
  SEA_PLACES,
  SHIPS,
  SHIPYARD,
  SHIP_NAMES,
  XP_LEVELS,
  YIELD,
  battleXp,
  effectText,
  isSeaPlace,
  isTarget,
  placeById,
  rankOf,
} from '../src/game/config';
import { autoDeploy } from '../src/game/battle';
import { Game, PATH_RULE, shoreRule } from '../src/game/game';
import { COASTS, HOME_PORT, RIVERS, alongLine, fleetState, lineLength, onLand, sailMs, seaRoute } from '../src/game/seachart';
import { segmentDistance } from '../src/game/worldmap';
import { createSite } from '../src/game/sites';
import type { BuildingData, BuildingType, GameEvent } from '../src/game/types';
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

/** Läuft, bis die Bedingung stimmt (höchstens so viele Sekunden) */
function until(g: Game, ok: () => boolean, seconds = 300): void {
  for (let t = 0; t < seconds && !ok(); t += 0.05) run(g, 0.05);
  expect(ok()).toBe(true);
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

describe('Hafen, Schiffsbauer und Schiffe', () => {
  it('gibt es ab Level 13 am Wasser, im Reiter „Militär“, mit Liegeplätzen und Platz für Schiffsbauer', () => {
    const def = BUILDINGS.hafen;
    expect(def).toMatchObject({ name: 'Hafen', w: 2, h: 2, level: 13, maxCount: 1, requires: 'zunfthaus', shore: true });
    expect(def.upgrades).toHaveLength(1);
    expect(def.upgrades[0].level).toBe(14);
    expect(XP_LEVELS).toHaveLength(14);
    expect(BUILD_CATEGORIES.find((c) => c.id === 'militaer')?.entries).toContain('hafen');
    expect(JOB_ORDER).toContain('schiffsbauer');
    expect(JOBS.schiffsbauer).toMatchObject({ name: 'Schiffsbauer', female: 'Schiffsbauerin', work: 'hafen', slots: [1, 2] });
    expect(SHIPS.knarr).toMatchObject({ seats: 5, minLevel: 1 });
    expect(SHIPS.langschiff).toMatchObject({ seats: 10, minLevel: 2 });
    expect(SHIPS.langschiff.speed).toBeGreaterThan(SHIPS.knarr.speed);
    expect(SHIPYARD.seats).toEqual({ krieger: 1, bogner: 1, reiter: 2 });
    expect(effectText('hafen', 1)).toBe('2 Liegeplätze für Knarren · Platz für 1 Schiffsbauer');
    expect(effectText('hafen', 2)).toBe('3 Liegeplätze für Knarren und Langschiffe · Platz für 2 Schiffsbauer');
    expect(shoreRule('hafen')).toBe('Der Hafen steht direkt am Wasser. Suche einen Platz am Ufer.');
    // Der Hafen steht nur am Ufer
    const g = newGame();
    addDone(g, 'zunfthaus');
    for (let x = 0; x < world.size; x++) {
      for (let z = 0; z < world.size; z++) if (g.canPlace('hafen', x, z)) expect(g.touchesWater('hafen', x, z)).toBe(true);
    }
    const h = addDone(g, 'hafen');
    expect(g.touchesWater('hafen', h.x, h.z, h.rot)).toBe(true);
    expect(g.jobSlots('schiffsbauer')).toBe(1);
    expect(g.berths()).toBe(2);
  });

  it('der Schiffsbauer baut ein bestelltes Schiff Arbeitsgang für Arbeitsgang', () => {
    const g = seaGame();
    const h = g.harbor()!;
    // Ohne Bestellung wartet er
    expect(g.assignJob('schiffsbauer')).toBe(true);
    const p = g.jobHolders('schiffsbauer')[0];
    const v = g.villagers.find((w) => w.person === p.id)!;
    run(g, 1);
    expect(v.task).toBeNull();
    expect(g.figureInfo(v.id)?.doing).toBe('wartet auf eine Bestellung');
    // Langschiffe erst ab Hafen Stufe 2
    expect(g.shipOrderBlocker('langschiff')?.short).toBe('Ab Hafen Stufe 2');
    expect(g.orderShip('langschiff')).toBe(false);
    const before = { ...g.state.res };
    expect(g.orderShip('knarr')).toBe(true);
    expect(g.state.res.wood).toBe(before.wood - (SHIPS.knarr.cost.wood ?? 0));
    expect(g.state.res.iron).toBe(before.iron - (SHIPS.knarr.cost.iron ?? 0));
    expect(g.state.shipyard).toEqual([{ kind: 'knarr', work: 0 }]);
    run(g, 0.6);
    expect(v.task).toEqual({ type: 'shipwork', building: h.id });
    expect(g.figureInfo(v.id)?.doing).toBe('geht zum Hafen');
    until(g, () => !v.route.length);
    expect(g.figureInfo(v.id)?.doing).toBe('baut eine Knarr');
    // Er steht am Wasser neben dem Hafen und schaut zur Helling
    const cell = { x: Math.floor(v.pos.x + world.size / 2), z: Math.floor(v.pos.z + world.size / 2) };
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => world.tiles[cell.x + dx]?.[cell.z + dz]?.water);
    expect(near).toBe(true);
    // Ein Arbeitsgang später ist das Schiff ein Stück weiter
    until(g, () => g.state.shipyard[0]?.work === 1, SHIPYARD.workMs / 1000 + 10);
    expect(g.shipProgress()!.value).toBeGreaterThanOrEqual(1 / SHIPS.knarr.steps);
    // Angefangene Schiffe lassen sich nicht mehr abbestellen
    expect(g.canCancelShip()).toBe(false);
    // Zwischen den Arbeitsgängen macht der Lehrling eine Pause
    until(g, () => g.state.ships.length === 1, (SHIPS.knarr.steps * (SHIPYARD.workMs + JOB_RANKS[0].restMs + 10000)) / 1000);
    expect(g.state.shipyard).toEqual([]);
    expect(g.state.ships[0]).toMatchObject({ kind: 'knarr', name: SHIP_NAMES[0] });
    expect(g.state.stats.ships).toBe(1);
    expect(toasts().some((t) => t === `Die Knarr „${SHIP_NAMES[0]}“ ist fertig und liegt im Hafen. Platz für 5 Soldaten.`)).toBe(true);
    expect(g.seatsHome()).toBe(5);
    expect(g.shipsHome()).toHaveLength(1);
  });

  it('Liegeplätze begrenzen Schiffe und Bestellungen; ungebaute Bestellungen gibt es zurück', () => {
    const g = seaGame([], ['knarr']);
    expect(g.orderShip('knarr')).toBe(true);
    expect(g.shipOrderBlocker('knarr')?.short).toBe('Kein Liegeplatz');
    expect(g.shipOrderBlocker('knarr')?.long).toBe('Alle 2 Liegeplätze im Hafen sind belegt. Werte den Hafen auf, dann gibt es mehr.');
    const wood = g.state.res.wood;
    expect(g.canCancelShip()).toBe(true);
    expect(g.cancelShip()).toBe(true);
    expect(g.state.shipyard).toEqual([]);
    expect(g.state.res.wood).toBe(wood + (SHIPS.knarr.cost.wood ?? 0));
    expect(g.cancelShip()).toBe(false);
    // Hafen Stufe 2: drei Liegeplätze, auch Langschiffe
    g.harbor()!.level = 2;
    expect(g.berths()).toBe(3);
    expect(g.shipOrderBlocker('langschiff')).toBeNull();
    // Mit Schiffen lässt sich der Hafen nicht abreißen
    expect(g.demolishBlocker(g.harbor()!)?.short).toBe('Schiffe liegen hier');
  });

  it('Schiffe bekommen der Reihe nach Namen', () => {
    const g = seaGame([], ['knarr']);
    g.state.ships[0].name = SHIP_NAMES[0];
    g.harbor()!.level = 2;
    g.state.shipyard.push({ kind: 'langschiff', work: SHIPS.langschiff.steps - 1 });
    expect(g.assignJob('schiffsbauer')).toBe(true);
    until(g, () => g.state.ships.length === 2, 200);
    expect(g.state.ships[1]).toMatchObject({ kind: 'langschiff', name: SHIP_NAMES[1] });
  });
});

describe('Seekarte und ferne Städte', () => {
  it('fünf ferne Städte, die man angreifen kann; Händler erzählen von ihnen, sobald der Hafen steht', () => {
    expect(SEA_PLACES.map((p) => p.name)).toEqual(['Dublin', 'London', 'Paris', 'Sevilla', 'Rom']);
    for (const p of SEA_PLACES) {
      expect(isSeaPlace(p)).toBe(true);
      expect(isTarget(p)).toBe(true);
      expect(placeById(p.id)).toBe(p);
      expect(p.defense?.herr).toBe(1);
    }
    expect(DEFENDERS.herr).toMatchObject({ name: 'Stadtherr', plural: 'Stadtherren' });
    // Eine ferne Stadt bringt mehr Erfahrung als ein Dorf
    const rom = placeById('rom') as Parameters<typeof battleXp>[0];
    expect(battleXp(rom, true, 0).win).toBe(180 * 3);
    const g = newGame();
    g.state.level = 13;
    expect(g.isKnown('london')).toBe(false);
    expect(g.canViewSite('london')).toBe(false);
    addDone(g, 'zunfthaus');
    addDone(g, 'hafen');
    expect(g.isKnown('london')).toBe(true);
    expect(g.canViewSite('london')).toBe(true);
    // Die Weltkarte bleibt, wie sie war
    expect(g.state.map.known).not.toContain('london');
  });

  it('Seewege führen von Eichenau den Fluss hinab und nur über Wasser bis in die Stadt', () => {
    const nearRiver = (x: number, z: number) => RIVERS.some((r) => r.some((q, i) => i > 0 && segmentDistance(x, z, r[i - 1].x, r[i - 1].z, q.x, q.z) < 0.15));
    for (const p of SEA_PLACES) {
      const r = seaRoute(p.id);
      expect(r[0]).toEqual(HOME_PORT);
      expect(r[r.length - 1]).toEqual({ x: p.x, z: p.z });
      // Die letzte Strecke führt an Land (in die Stadt), alle anderen über Wasser oder einen Fluss
      for (let i = 1; i < r.length - 1; i++) {
        for (let k = 0; k <= 20; k++) {
          const x = r[i - 1].x + ((r[i].x - r[i - 1].x) * k) / 20;
          const z = r[i - 1].z + ((r[i].z - r[i - 1].z) * k) / 20;
          expect(onLand(x, z) && !nearRiver(x, z), `${p.id} Strecke ${i}`).toBe(false);
        }
      }
    }
    expect(COASTS.map((c) => c.name)).toContain('Britannien');
    // Je weiter weg, desto länger die Fahrt; Langschiffe sind schneller
    const ms = SEA_PLACES.map((p) => sailMs(p.id, ['knarr']));
    expect(ms[1]).toBeLessThan(ms[2]); // London vor Paris
    expect(ms[2]).toBeLessThan(ms[0]); // Paris vor Dublin
    expect(ms[0]).toBeLessThan(ms[3]); // Dublin vor Sevilla
    expect(ms[3]).toBeLessThan(ms[4]); // Sevilla vor Rom
    expect(sailMs('rom', ['langschiff'])).toBeLessThan(sailMs('rom', ['knarr']));
    expect(sailMs('rom', ['langschiff', 'knarr'])).toBe(sailMs('rom', ['knarr']));
    expect(sailMs('london', ['knarr'])).toBe(Math.round(SEA.baseMs + lineLength(seaRoute('london')) * SEA.msPerUnit));
    expect(alongLine(seaRoute('rom'), 1)).toMatchObject({ x: placeById('rom')!.x, z: placeById('rom')!.z });
  });

  it('Pläne der Städte: Steinmauer, Burg, Kirche, alle Verteidiger und vorne das Ufer', () => {
    for (const p of SEA_PLACES) {
      const L = createSite(p.id)!;
      expect(L.wall).toBe('stein');
      expect(L.buildings.some((b) => b.kind === 'burg')).toBe(true);
      expect(L.buildings.some((b) => b.kind === 'kirche')).toBe(true);
      expect(L.buildings.filter((b) => b.kind === 'turm')).toHaveLength(p.defense!.turm ?? 0);
      expect(L.units.filter((u) => u.kind === 'herr')).toHaveLength(1);
      expect(L.units.filter((u) => u.kind === 'krieger')).toHaveLength(p.defense!.krieger ?? 0);
      expect(L.units.filter((u) => u.kind === 'bogner')).toHaveLength(p.defense!.bogner ?? 0);
      expect(L.water.filter((w) => w.z === L.size - 1)).toHaveLength(L.size);
    }
    expect(createSite('rom')!.buildings.filter((b) => b.kind === 'kirche')).toHaveLength(2);
  });
});

describe('Fahrten zu fernen Städten', () => {
  it('ohne Hafen und Schiff geht es nicht übers Meer', () => {
    const g = seaGame(['krieger']);
    expect(g.attackBlocker('london')?.short).toBe('Kein Schiff');
    expect(g.attackSeats('london')).toBe(0);
    expect(g.attackSeats('hohlweg')).toBe(Infinity);
  });

  it('Schiffe nehmen nur so viele Soldaten mit, wie Plätze an Bord sind; Reiter brauchen zwei', () => {
    const g = seaGame(['krieger', 'krieger', 'krieger', 'krieger', 'krieger', 'krieger'], ['knarr']);
    expect(g.seatsHome()).toBe(5);
    expect(g.attackBlocker('london')).toBeNull();
    expect(g.attack('london', deploy(g, 'london'))).toBe(false);
    expect(toasts().at(-1)).toBe('Auf deinen Schiffen sind 5 Plätze, du hast 6 verplant. Nimm Truppen oder Gerät zurück.');
    expect(g.state.battle).toBeNull();
    // Wenige Schiffe genügen: die großen zuerst, überflüssige bleiben im Hafen
    g.state.ships.push({ id: 900, kind: 'langschiff', name: 'L' }, { id: 901, kind: 'knarr', name: 'K2' });
    expect(g.pickShips(4)!.map((sh) => sh.kind)).toEqual(['knarr']);
    expect(g.pickShips(6)!.map((sh) => sh.kind)).toEqual(['langschiff']);
    expect(g.pickShips(11)!.map((sh) => sh.kind).sort()).toEqual(['knarr', 'langschiff']);
    expect(g.pickShips(21)).toBeNull();
  });

  it('die Flotte segelt hin, der Kampf beginnt bei der Ankunft, die Überlebenden segeln heim', () => {
    const g = seaGame(['krieger', 'krieger', 'krieger', 'bogner'], ['knarr', 'knarr']);
    const food = g.state.res.food;
    const placed = deploy(g, 'dublin');
    expect(placed).toHaveLength(4);
    expect(g.attack('dublin', placed)).toBe(true);
    const f = g.state.fleet!;
    const b = g.state.battle!;
    expect(f.place).toBe('dublin');
    // Nur eine Knarr reicht für 4 Soldaten
    expect(f.ships).toHaveLength(1);
    expect(f.soldiers).toEqual(placed.map((t) => t.soldier));
    expect(f.sail).toBe(sailMs('dublin', ['knarr']));
    expect(b.sea).toBe(true);
    expect(b.start).toBe(clock + f.sail);
    expect(g.state.res.food).toBe(food - 4 * SEA.food);
    expect(g.state.stats.voyages).toBe(1);
    expect(g.shipsHome()).toHaveLength(1);
    expect(toasts().at(-1)).toMatch(/^Dein Schiff legt ab\. In .+ ist es in Dublin\. Dublin ist dir jetzt feindselig\.$/);
    // Die Soldaten gehen im Hafen an Bord
    expect(g.soldiers).toHaveLength(0);
    for (const id of f.soldiers) expect(g.inBattle(id)).toBe(true);
    const boarding = g.leavers.filter((v) => v.soldier !== undefined);
    expect(boarding).toHaveLength(4);
    const slip = g.slipway(g.harbor()!);
    for (const v of boarding) expect(v.route[v.route.length - 1]).toEqual(slip);
    // Unterwegs: kein zweiter Angriff, der Kampf läuft noch nicht
    expect(g.fleetPhase()).toBe('out');
    expect(g.attackBlocker('london')?.short).toBe('Flotte auf See');
    expect(g.attackBlocker('london')?.long).toBe('Deine Flotte segelt gerade nach Dublin. Warte, bis sie zurück ist.');
    expect(g.finishBattle()).toBe(false);
    expect(g.state.battle).not.toBeNull();
    const mid = g.fleetInfo()!;
    expect(mid.phase).toBe('out');
    // Ankunft: Meldung, der Kampf beginnt
    tick(g, f.sail + 500, () => g.fleetPhase() !== 'out');
    expect(g.fleetPhase()).toBe('there');
    expect(toasts()).toContain('Deine Flotte ist in Dublin gelandet. Der Kampf beginnt!');
    expect(events.some((e) => e.type === 'fleetChanged' && e.phase === 'landed')).toBe(true);
    // Der Kampf ist vorbei: Die Überlebenden sind noch auf See und segeln heim
    tick(g, b.dur + 2000, () => !g.state.battle);
    expect(g.state.battle).toBeNull();
    expect(g.state.fleet?.back).toBe(b.start + b.dur + f.sail);
    const alive = g.state.fleet!.soldiers;
    expect(alive.length).toBe(4 - b.fallen.length);
    expect(g.soldiers).toHaveLength(0);
    expect(g.attackBlocker('london')?.long).toBe('Deine Flotte ist auf der Heimfahrt von Dublin. Warte, bis sie zurück ist.');
    if (b.won) {
      expect(g.isConquered('dublin')).toBe(true);
      expect(g.state.stats.cities).toBe(1);
      expect(g.spoilsAt('dublin').length).toBeGreaterThan(0);
    }
    // Heimkehr: Die Schiffe liegen wieder im Hafen, die Soldaten gehen zur Kaserne
    tick(g, f.sail + 2000, () => !g.state.fleet);
    expect(g.state.fleet).toBeNull();
    expect(g.shipsHome()).toHaveLength(2);
    expect(g.soldiers).toHaveLength(alive.length);
    expect(events.some((e) => e.type === 'fleetChanged' && e.phase === 'home')).toBe(true);
    expect(toasts().some((t) => t.startsWith('Deine Flotte ist zurück im Hafen'))).toBe(true);
    // Sie kommen vom Hafen, nicht vom Kartenrand
    const slipCell = { x: Math.floor(slip.x + world.size / 2), z: Math.floor(slip.z + world.size / 2) };
    for (const v of g.soldiers) expect(Math.hypot(v.pos.x - slip.x, v.pos.z - slip.z)).toBeLessThan(3);
    expect(slipCell.x).toBeGreaterThanOrEqual(0);
  });

  it('Räuber warten, bis die Flotte wieder im Hafen ist', () => {
    const g = seaGame(['krieger', 'krieger'], ['knarr']);
    g.state.level = 13;
    expect(g.attack('london', deploy(g, 'london'))).toBe(true);
    const f = g.state.fleet!;
    const b = g.state.battle!;
    g.state.raidNext = clock + 1000;
    tick(g, 3000);
    expect(g.state.raid).toBeNull();
    expect(g.state.raidNext).toBe(b.start + b.dur + f.sail + RAID.afterBattleMs);
    expect(g.demolishBlocker(g.harbor()!)?.short).toBe('Flotte auf See');
  });

  it('Proviant: Für jeden Soldaten an Bord braucht es Nahrung', () => {
    const g = seaGame(['krieger', 'krieger'], ['knarr']);
    g.state.res.food = SEA.food;
    expect(g.attack('london', deploy(g, 'london'))).toBe(false);
    expect(toasts().at(-1)).toMatch(/^Proviant für die Fahrt: Dir fehlt: /);
    expect(g.state.fleet).toBeNull();
  });

  it('übersteht Neuladen unterwegs und auf der Heimfahrt', () => {
    let g = seaGame(['krieger', 'krieger'], ['knarr']);
    expect(g.attack('london', deploy(g, 'london'))).toBe(true);
    const f = { ...g.state.fleet! };
    g.save();
    g = newGame();
    expect(g.state.fleet).toEqual(f);
    expect(g.state.battle?.sea).toBe(true);
    // Unterwegs sind die Soldaten nicht im Dorf
    expect(g.soldiers).toHaveLength(0);
    const b = g.state.battle!;
    clock = b.start + b.dur + 1000;
    g.update(0.1);
    expect(g.state.battle).toBeNull();
    expect(g.state.fleet?.back).toBe(b.start + b.dur + f.sail);
    g.save();
    g = newGame();
    expect(g.state.fleet?.back).toBe(b.start + b.dur + f.sail);
    clock = g.state.fleet!.back! + 10;
    g.update(0.1);
    expect(g.state.fleet).toBeNull();
    expect(g.soldiers.length).toBe(2 - b.fallen.length);
  });

  it('ältere Spielstände bekommen leere Schiffe; eine Flotte ohne Kampf segelt gleich heim', () => {
    const g = seaGame(['krieger'], ['knarr']);
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete raw.ships;
    delete raw.shipyard;
    delete raw.fleet;
    delete raw.stats.ships;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const old = newGame();
    expect(old.state.ships).toEqual([]);
    expect(old.state.shipyard).toEqual([]);
    expect(old.state.fleet).toBeNull();
    expect(old.state.stats.ships).toBe(0);
    // Flotte, deren Kampf fehlt
    const ship = g.state.ships[0].id;
    const sol = g.state.army[0].id;
    raw.ships = [{ id: ship, kind: 'knarr', name: 'X' }, { id: ship, kind: 'knarr', name: 'doppelt' }, { id: 5000, kind: 'boot' }];
    raw.shipyard = [{ kind: 'knarr', work: 99 }, { kind: 'floß', work: 1 }];
    raw.fleet = { place: 'paris', ships: [ship, 777], soldiers: [sol, 778], depart: clock - 1000, sail: 60_000 };
    raw.battle = null;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const g2 = newGame();
    expect(g2.state.ships).toEqual([{ id: ship, kind: 'knarr', name: 'X' }]);
    expect(g2.state.shipyard).toEqual([{ kind: 'knarr', work: SHIPS.knarr.steps - 1 }]);
    expect(g2.state.fleet).toEqual({ place: 'paris', ships: [ship], soldiers: [sol], depart: clock - 1000, sail: 60_000, back: clock - 1000 + 120_000 });
    expect(g2.soldiers).toHaveLength(0);
    // Unbekannter Ort: keine Flotte
    raw.fleet.place = 'hohlweg';
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.fleet).toBeNull();
  });

  it('Position der Flotte auf der Seekarte', () => {
    const route = seaRoute('paris');
    const f = { place: 'paris', ships: [1], soldiers: [], depart: 0, sail: 1000 };
    expect(fleetState(f, null, 500)).toMatchObject({ phase: 'out', leg: 0.5 });
    expect(fleetState(f, { place: 'paris', seed: 1, start: 1000, dur: 500, troops: [], won: true, fallen: [], slain: 0 }, 1200)).toMatchObject({ phase: 'there', x: route[route.length - 1].x });
    expect(fleetState({ ...f, back: 3000 }, null, 2500)).toMatchObject({ phase: 'back', leg: 0.5 });
    expect(fleetState({ ...f, back: 3000 }, null, 3500).phase).toBe('home');
  });
});

describe('Aufgaben', () => {
  it('die neuen Aufgaben stehen am Ende der Liste', () => {
    const titles = QUESTS.slice(-12, -5).map((q) => q.title);
    expect(titles).toEqual([
      'Erreiche Level 13',
      'Baue einen Hafen',
      'Lass ein Schiff bauen',
      'Segle zu einer fernen Stadt',
      'Besiege eine ferne Stadt',
      'Erreiche Level 14',
      'Werte den Hafen auf Stufe 2 auf',
    ]);
    expect(QUESTS.at(-11)?.build).toBe('hafen');
  });
});
