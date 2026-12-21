/*
 * Version 0.0.22: Rammbock und Sturmleitern. Der Schiffsbauer baut sie, man nimmt sie zum
 * Angriff mit. Ferne Städte schließen ihr Tor: Der Rammbock schlägt ein großes Loch in die
 * Mauer, Krieger klettern über Leitern hinüber.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  COMBAT,
  PLACES,
  QUESTS,
  SAVE_KEY,
  SEA,
  SHIPS,
  SIEGE,
  XP_LEVELS,
  YIELD,
  isTarget,
  rankOf,
  siegePower,
  type TroopKind,
} from '../src/game/config';
import { BattleSim, autoDeploy, deployCells, type BattleEvent } from '../src/game/battle';
import { Game, PATH_RULE } from '../src/game/game';
import { createSite, type SiteLayout } from '../src/game/sites';
import type { BuildingData, BuildingType, GameEvent, TroopData } from '../src/game/types';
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

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});



/** Ein kleiner, ummauerter Ort mit geschlossenem Tor und ohne Türme: Mauer x/z 4 … 11, Tor im Süden */
function fort(defenders: { x: number; z: number }[] = [{ x: 7.5, z: 7.5 }], kind: 'krieger' | 'raeuber' = 'krieger'): SiteLayout {
  const walls: { x: number; z: number }[] = [];
  for (let x = 4; x <= 11; x++) for (const z of [4, 11]) if (!(z === 11 && (x === 7 || x === 8))) walls.push({ x, z });
  for (let z = 5; z <= 10; z++) for (const x of [4, 11]) walls.push({ x, z });
  return {
    id: 'festung',
    size: 18,
    wall: 'stein',
    walls,
    gate: { x: 7, z: 11, w: 2 },
    gateClosed: true,
    core: { x0: 4, z0: 4, x1: 11, z1: 11 },
    buildings: [],
    paths: [],
    water: [],
    trees: [],
    rocks: [],
    units: defenders.map((d) => ({ kind, x: d.x, z: d.z, rot: 0, onTower: false, patrol: null })),
  };
}

/** Den Kampf Schritt für Schritt laufen lassen und alle Ereignisse sammeln */
function play(sim: BattleSim, seconds = 120): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < seconds && !sim.done; t += 0.05) {
    sim.step();
    all.push(...sim.events);
  }
  return all;
}

const inside = (L: SiteLayout, x: number, z: number) => x > L.core.x0 + 1 && x < L.core.x1 && z > L.core.z0 + 1 && z < L.core.z1;

describe('Kampf: geschlossene Tore, Rammbock und Sturmleitern', () => {
  it('ferne Städte schließen ihr Tor, Dörfer an Land lassen es offen', () => {
    const L = createSite('london')!;
    expect(L.gateClosed).toBe(true);
    const sim = new BattleSim(L, [], 1);
    const gate = sim.walls.filter((w) => w.gate);
    expect(gate).toHaveLength(L.gate!.w);
    expect(gate.every((w) => w.hp === COMBAT.gate.hp && w.z === L.gate!.z)).toBe(true);
    expect(sim.walls).toHaveLength(L.walls.length + L.gate!.w);
    const village = PLACES.filter(isTarget).map((p) => createSite(p.id)!).find((s) => s.wall);
    expect(village?.gateClosed).toBeFalsy();
  });

  it('der Rammbock rollt zur Mauer und schlägt ein großes Loch: drei Felder auf einmal', () => {
    const L = fort();
    // Ein Bogenschütze bleibt weit weg, damit der Kampf weiterläuft
    const archer: TroopData = { soldier: 1, kind: 'bogner', rank: 2, x: 0.5, z: 0.5 };
    const sim = new BattleSim(L, [archer], 7, [{ x: 14.5, z: 7.5 }]);
    const ram = sim.fighters.find((f) => f.kind === 'rammbock')!;
    expect(ram.side).toBe('a');
    const events = play(sim, 60);
    expect(events.some((e) => e.type === 'ram')).toBe(true);
    const broken = sim.walls.filter((w) => w.dead);
    expect(broken.length).toBeGreaterThanOrEqual(3);
    // Das Loch liegt in der Ostmauer, nebeneinander
    expect(broken.every((w) => w.x === 11)).toBe(true);
    const zs = broken.map((w) => w.z).sort((a, b) => a - b);
    expect(zs[zs.length - 1] - zs[0]).toBe(zs.length - 1);
    expect(ram.holes).toBe(1);
    expect(sim.outcome().holes).toBe(1);
  });

  it('ein Rammbock allein gewinnt nicht und zählt nicht zu den Gefallenen', () => {
    const L = fort();
    const rookie: TroopData = { soldier: 5, kind: 'krieger', rank: 0, x: 14.5, z: 9.5 };
    const sim = new BattleSim(L, [rookie], 3, [{ x: 14.5, z: 7.5 }]);
    expect(sim.alive('a')).toBe(1);
    const r = sim.run();
    if (!r.won) {
      expect(r.fallen.every((id) => id === 5)).toBe(true);
      // Ist keiner mehr da, der ihn heimschiebt, bleibt der Rammbock beim Feind
      if (r.fallen.length) expect(r.ramsLeft).toBe(0);
    }
    // Pfeile prallen am Dach fast ab
    expect(COMBAT.ramArrow).toBeLessThan(0.5);
  });

  it('im Gedränge schiebt keiner den Rammbock weg: er bleibt an der Mauer und schlägt sein Loch', () => {
    const L = createSite('tannengrund')!;
    expect(L.walls.length).toBeGreaterThan(0);
    // So stand es bei einem Test auf dem Handy: Rammbock genau zwischen den Kriegern
    const krieger = (soldier: number, x: number, z: number, ladder = false): TroopData => ({ soldier, kind: 'krieger', rank: 1, x, z, ...(ladder ? { ladder } : {}) });
    const troops: TroopData[] = [
      krieger(13, 19, 10, true),
      krieger(14, 19, 14, true),
      krieger(15, 20.2, 13),
      krieger(16, 20.3, 11.3),
      krieger(17, 20.3, 12.3),
      krieger(18, 21.3, 11.3),
      krieger(19, 21.3, 12.3),
      krieger(20, 21.3, 10.3),
      { soldier: 21, kind: 'bogner', rank: 1, x: 23.3, z: 9.3 },
      { soldier: 22, kind: 'bogner', rank: 1, x: 23.3, z: 13.3 },
    ];
    for (const seed of [1733418188, 2, 3]) {
      const sim = new BattleSim(L, troops, seed, [{ x: 19, z: 12 }]);
      const ram = sim.fighters.find((f) => f.kind === 'rammbock')!;
      const start = { x: ram.x, z: ram.z };
      for (let t = 0; t < 3; t += 0.05) sim.step();
      // Er ist nur ein kleines Stück zur Mauer gerollt, nicht weggedrückt worden
      expect(Math.hypot(ram.x - start.x, ram.z - start.z)).toBeLessThan(1);
      const r = sim.run();
      expect(r.holes).toBe(1);
      expect(r.won).toBe(true);
      expect(r.ramsLeft).toBe(1);
    }
  });

  it('Krieger legen eine Sturmleiter an, sammeln sich und klettern über die Mauer', () => {
    const L = fort();
    const troops: TroopData[] = [
      { soldier: 1, kind: 'krieger', rank: 2, ladder: true, x: 14.5, z: 7.3 },
      { soldier: 2, kind: 'krieger', rank: 2, x: 14.5, z: 7.8 },
      { soldier: 3, kind: 'krieger', rank: 2, x: 15.2, z: 7.5 },
    ];
    const sim = new BattleSim(L, troops, 11);
    const carrier = sim.fighters.find((f) => f.soldier === 1)!;
    expect(carrier.ladder).toBe(true);
    let placed = -1;
    let climbed = -1;
    for (let t = 0; t < 90 && !sim.done; t += 0.05) {
      sim.step();
      if (placed < 0 && sim.events.some((e) => e.type === 'ladder')) placed = sim.time;
      if (climbed < 0 && sim.fighters.some((f) => f.side === 'a' && !f.dead && inside(L, f.x, f.z))) climbed = sim.time;
    }
    expect(placed).toBeGreaterThan(0);
    expect(carrier.ladder).toBe(false);
    const wall = sim.walls.find((w) => w.ladder)!;
    expect(wall.x).toBe(11);
    // Die Mauer wurde nicht eingeschlagen, sondern überklettert
    expect(wall.dead).toBe(false);
    expect(climbed).toBeGreaterThanOrEqual(placed + COMBAT.ladder.gather);
    expect(sim.won).toBe(true);
    // Reiter und Bogenschützen tragen keine Leitern
    const other = new BattleSim(L, [{ soldier: 9, kind: 'bogner', rank: 0, ladder: true, x: 15, z: 7 }], 1);
    expect(other.fighters[1]?.ladder ?? other.fighters.find((f) => f.soldier === 9)!.ladder).toBe(false);
  });

  it('ohne Gerät müssen Krieger Tor oder Mauer einschlagen; das dauert länger', () => {
    const troops: TroopData[] = [
      { soldier: 1, kind: 'krieger', rank: 0, x: 14.5, z: 7.3 },
      { soldier: 2, kind: 'krieger', rank: 0, x: 14.5, z: 7.8 },
      { soldier: 3, kind: 'krieger', rank: 0, x: 15.2, z: 7.5 },
    ];
    const L = () => fort([{ x: 7.5, z: 7.5 }], 'raeuber');
    const plain = new BattleSim(L(), troops, 11).run();
    const laddered = new BattleSim(L(), troops.map((t, i) => (i === 0 ? { ...t, ladder: true } : t)), 11).run();
    const rammed = new BattleSim(L(), troops, 11, [{ x: 14.5, z: 8.5 }]).run();
    expect(plain.won && laddered.won && rammed.won).toBe(true);
    expect(laddered.seconds).toBeLessThan(plain.seconds);
    expect(rammed.seconds).toBeLessThan(plain.seconds);
  });

  it('gleicher Plan, gleicher Kampf, auch mit Rammbock und Leitern', () => {
    const L = createSite('dublin')!;
    const cells = deployCells(L);
    const list: Omit<TroopData, 'x' | 'z'>[] = [{ soldier: -1, kind: 'krieger', rank: 0 }];
    for (let i = 1; i <= 8; i++) list.push({ soldier: i, kind: i <= 6 ? 'krieger' : 'bogner', rank: 2 });
    const all = autoDeploy(L, list, 1, cells);
    const troops = all.filter((t) => t.soldier > 0).map((t, i) => (i < 2 ? { ...t, ladder: true } : t));
    const rams = all.filter((t) => t.soldier < 0).map(({ x, z }) => ({ x, z }));
    const a = new BattleSim(L, troops, 99, rams).run();
    const b = new BattleSim(L, troops, 99, rams).run();
    expect(a).toEqual(b);
  });

  it('Kampfkraft des Geräts zählt nur gegen Orte mit Mauer', () => {
    expect(siegePower(true, 1, 4)).toBe(SIEGE.rammbock.power + 4 * SIEGE.leiter.power);
    expect(siegePower(false, 2, 8)).toBe(0);
  });
});

describe('Belagerungsgerät im Dorf', () => {
  it('der Hafen nimmt Bestellungen an; sie brauchen keinen Liegeplatz, aber es gibt eine Höchstzahl', () => {
    const g = seaGame([], ['knarr', 'knarr']);
    expect(g.berths()).toBe(2);
    // Alle Liegeplätze sind belegt, ein Schiff geht nicht mehr …
    expect(g.shipOrderBlocker('knarr')?.short).toBe('Kein Liegeplatz');
    // … ein Rammbock schon
    const wood = g.state.res.wood;
    expect(g.shipOrderBlocker('rammbock')).toBeNull();
    expect(g.orderShip('rammbock')).toBe(true);
    expect(g.state.res.wood).toBe(wood - (SIEGE.rammbock.cost.wood ?? 0));
    expect(g.orderShip('rammbock')).toBe(true);
    expect(g.shipOrderBlocker('rammbock')?.short).toBe('Genug');
    expect(g.siegeOwned('rammbock')).toBe(SIEGE.rammbock.max);
    // Abbestellen gibt alles zurück
    expect(g.cancelShip()).toBe(true);
    expect(g.state.shipyard).toHaveLength(1);
    // Der Schiffsbauer baut Arbeitsgang für Arbeitsgang; danach steht der Rammbock bereit
    const harbor = g.harbor()!;
    for (let i = 0; i < SIEGE.rammbock.steps; i++) (g as unknown as { shipWorkDone(b: BuildingData): void }).shipWorkDone(harbor);
    expect(g.state.shipyard).toHaveLength(0);
    expect(g.siegeCount('rammbock')).toBe(1);
    expect(g.state.stats.siege).toBe(1);
    expect(toasts().at(-1)).toBe('Der Rammbock ist fertig. Nimm ihn beim nächsten Angriff auf einen Ort mit Mauer mit.');
    expect(g.yardName('leiter')).toBe('Sturmleiter');
  });

  it('Angriff über Land: Leitern bleiben an der Mauer, heile Rammböcke kommen zurück', () => {
    const g = seaGame(['krieger', 'krieger', 'krieger', 'krieger', 'bogner'], [], 40);
    const id = PLACES.filter(isTarget).map((p) => p.id).find((pid) => createSite(pid)!.wall === 'holz')!;
    g.state.map.known.push(id);
    g.state.siege = { rammbock: 1, leiter: 3 };
    const L = createSite(id)!;
    const list = [{ soldier: -1, kind: 'krieger' as TroopKind, rank: 0 }, ...g.state.army.map((a) => ({ soldier: a.id, kind: a.kind, rank: a.rank }))];
    const all = autoDeploy(L, list, 0);
    const rams = all.filter((t) => t.soldier < 0).map(({ x, z }) => ({ x, z }));
    const placed = all.filter((t) => t.soldier > 0).map(({ soldier, x, z, kind }, i) => ({ soldier, x, z, ...(kind === 'krieger' && i < 2 ? { ladder: true } : {}) }));
    // Mehr Leitern, als da sind, geht nicht; Leitern nur für Krieger
    expect(g.attack(id, placed.map((p) => ({ ...p, ladder: g.state.army.find((a) => a.id === p.soldier)!.kind === 'krieger' })), rams)).toBe(false);
    expect(toasts().at(-1)).toBe('Du hast nur 3 Sturmleitern.');
    expect(g.attack(id, placed.map((p) => ({ ...p, ladder: true })), rams)).toBe(false);
    expect(toasts().at(-1)).toBe('Sturmleitern tragen nur Krieger.');
    expect(g.attack(id, placed, [...rams, ...rams])).toBe(false);
    expect(toasts().at(-1)).toBe('Du hast nur 1 Rammbock.');
    expect(g.attack(id, placed, rams)).toBe(true);
    const b = g.state.battle!;
    expect(b.rams).toEqual(rams.map(({ x, z }) => ({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100 })));
    expect(b.troops.filter((t) => t.ladder)).toHaveLength(2);
    expect(g.state.siege).toEqual({ rammbock: 0, leiter: 1 });
    expect(g.siegeOwned('rammbock')).toBe(1);
    // Der gespeicherte Kampf kennt Rammbock und Leitern
    const h = newGame();
    expect(h.state.battle?.rams).toEqual(b.rams);
    expect(h.state.battle?.troops.filter((t) => t.ladder)).toHaveLength(2);
    // Nach dem Kampf: Der Rammbock kommt zurück, wenn er heil blieb
    clock = b.start + b.dur + 10;
    expect(h.finishBattle()).toBe(true);
    expect(h.siegeCount('rammbock')).toBe(b.ramsLeft);
    expect(h.siegeCount('leiter')).toBe(1);
    expect(h.state.stats.breaches).toBe(b.holes);
  });

  it('übers Meer: Rammbock und Leitern brauchen Plätze an Bord und kommen mit der Flotte heim', () => {
    const g = seaGame(['krieger', 'krieger'], ['knarr']);
    g.state.siege = { rammbock: 1, leiter: 2 };
    expect(g.seatsFor([{ kind: 'krieger' }, { kind: 'krieger' }], 1, 1)).toBe(2 + SIEGE.leiter.seats + SIEGE.rammbock.seats);
    const L = createSite('dublin')!;
    const list = [{ soldier: -1, kind: 'krieger' as TroopKind, rank: 0 }, ...g.state.army.map((a) => ({ soldier: a.id, kind: a.kind, rank: a.rank }))];
    const all = autoDeploy(L, list, 1);
    const rams = all.filter((t) => t.soldier < 0).map(({ x, z }) => ({ x, z }));
    const two = all.filter((t) => t.soldier > 0).map(({ soldier, x, z }) => ({ soldier, x, z, ladder: true }));
    // 2 Krieger + 2 Leitern + Rammbock = 7 Plätze, die Knarr hat 5
    expect(g.attack('dublin', two, rams)).toBe(false);
    expect(toasts().at(-1)).toBe('Auf deinen Schiffen sind 5 Plätze, du hast 7 verplant. Nimm Truppen oder Gerät zurück.');
    // 1 Krieger mit Leiter + Rammbock = 5 Plätze
    const one = two.slice(0, 1);
    expect(g.attack('dublin', one, rams)).toBe(true);
    const b = g.state.battle!;
    const f = g.state.fleet!;
    expect(f.rams ?? 0).toBe(b.ramsLeft);
    expect(g.state.siege).toEqual({ rammbock: 0, leiter: 1 });
    tick(g, 20 * 60000, () => !g.state.fleet);
    expect(g.state.fleet).toBeNull();
    expect(g.siegeCount('rammbock')).toBe(b.ramsLeft);
  });

  it('neue Aufgaben am Ende der Liste: Handel, Fest, freundliche Stadt, Gerät und das erste Loch', () => {
    const titles = QUESTS.slice(-5).map((q) => q.title);
    expect(titles).toEqual([
      'Handle mit einer fernen Stadt',
      'Feiere ein Fest im Markt',
      'Mach eine ferne Stadt freundlich',
      'Lass Belagerungsgerät bauen',
      'Schlage mit dem Rammbock ein Loch in eine Mauer',
    ]);
    const g = seaGame();
    const friendly = QUESTS.at(-3)!;
    expect(friendly.progress(g.state)).toBe(0);
    g.state.trust.dublin = 4;
    expect(friendly.progress(g.state)).toBe(1);
  });

  it('ältere und kaputte Spielstände', () => {
    seaGame();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.siege = { rammbock: 9, leiter: -2, katapult: 3 };
    raw.shipyard = [{ kind: 'leiter', work: 7 }, { kind: 'floß', work: 0 }];
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const h = newGame();
    expect(h.state.siege).toEqual({ rammbock: SIEGE.rammbock.max });
    expect(h.state.shipyard).toEqual([{ kind: 'leiter', work: SIEGE.leiter.steps - 1 }]);
    expect(SHIPS.knarr.seats).toBe(5);
    expect(SEA.food).toBeGreaterThan(0);
    expect(BUILDINGS.hafen).toBeDefined();
    expect(XP_LEVELS.length).toBeGreaterThan(13);
    expect(rankOf(0)).toBe(0);
    expect(YIELD).toBeDefined();
  });
});
