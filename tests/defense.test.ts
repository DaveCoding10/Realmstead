/*
 * Version 0.0.19: Späherpferd, Beute am Kampfort einsammeln, Bogenschützenturm, Katapult
 * und Überfälle von Räubern auf das eigene Dorf.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDINGS, QUESTS, QUEST_VERSION, RAID, SAVE_KEY, SCOUT, SPOILS, WORLD_MAP, XP_LEVELS, YIELD, rankOf, raidBand, type RaiderKind, type TroopKind } from '../src/game/config';
import { blockedCells } from '../src/game/battle';
import { RaidSim, type RaidSetup } from '../src/game/raid';
import { createSite } from '../src/game/sites';
import { Game, PATH_RULE } from '../src/game/game';
import type { BuildingData, BuildingType, GameEvent, RaidResult } from '../src/game/types';
import { createWorld, type World } from '../src/game/world';
import { scoutOutMs } from '../src/game/worldmap';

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


beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Späherpferd', () => {
  it('ein Pferd im Stall wird zum Späherpferd: Reiter nehmen es nicht, der Kundschafter reitet darauf', () => {
    const g = stallGame();
    g.assignJob('kundschafter');
    addHorses(g, 1, 2);
    const [slow, fast] = g.state.horses;
    // Ohne Späherpferd nimmt er das beste freie
    expect(g.scoutHorse()).toBe(fast);
    expect(g.scoutSteedBlocker(slow)).toBeNull();
    expect(g.setScoutSteed(slow.id)).toBe(true);
    expect(slow.scout).toBe(true);
    expect(g.scoutSteed()).toBe(slow);
    expect(toasts().at(-1)).toContain('ist jetzt dein Späherpferd');
    // Er reitet jetzt immer auf seinem Späherpferd, auch wenn es ein besseres gibt
    expect(g.scoutHorse()).toBe(slow);
    expect(g.freeHorses()).toEqual([fast]);
    // Reiter bekommen das Späherpferd nicht
    const k = g.state.buildings.find((b) => b.type === 'kaserne')!;
    expect(g.trainSoldier(k.id, 'reiter')).toBe(true);
    expect(k.training?.horse).toBe(fast.id);
    expect(g.trainBlocker(k, 'reiter')?.long).toMatch(/Ausbildung läuft|Späherpferd/);
    expect(g.sendScout(0, 15)).toBe(true);
    const t = g.state.map.scout!;
    expect(t.horse).toBe(slow.id);
    expect(t.out).toBe(scoutOutMs(0, 15, 1 / SCOUT.ride[0]));
    // Unterwegs lässt es sich nicht wechseln
    expect(g.setScoutSteed(slow.id, false)).toBe(false);
    expect(slow.scout).toBe(true);
  });

  it('nur eins, nie mit Reiter, nur mit Späherturm; es lässt sich freigeben und freilassen', () => {
    const g = newGame();
    addDone(g, 'kaserne');
    addDone(g, 'stall');
    addHorses(g, 1, 1);
    const [a, b] = g.state.horses;
    expect(g.scoutSteedBlocker(a)?.short).toBe('Braucht Späherturm');
    expect(g.setScoutSteed(a.id)).toBe(false);
    addDone(g, 'zunfthaus');
    addDone(g, 'spaeherturm');
    b.rider = 999;
    expect(g.scoutSteedBlocker(b)?.short).toBe('Hat Reiter');
    delete b.rider;
    expect(g.setScoutSteed(a.id)).toBe(true);
    // Ein anderes Pferd wird Späherpferd: Das alte ist wieder für alle da
    expect(g.setScoutSteed(b.id)).toBe(true);
    expect(a.scout).toBeUndefined();
    expect(b.scout).toBe(true);
    expect(g.freeHorses()).toEqual([a]);
    expect(g.setScoutSteed(b.id, false)).toBe(true);
    expect(g.scoutSteed()).toBeUndefined();
    expect(g.setScoutSteed(a.id)).toBe(true);
    expect(g.releaseHorse(a.id)).toBe(true);
    expect(g.scoutSteed()).toBeUndefined();
  });

  it('bleibt beim Neuladen; doppelte oder kaputte Einträge im Spielstand fallen weg', () => {
    const g = stallGame();
    addHorses(g, 1, 1, 1);
    expect(g.setScoutSteed(g.state.horses[1].id)).toBe(true);
    g.save();
    expect(newGame().scoutSteed()?.id).toBe(g.state.horses[1].id);
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.horses[0].scout = 'ja';
    raw.horses[2].scout = true;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = newGame();
    expect(loaded.state.horses.filter((h) => h.scout).map((h) => h.id)).toEqual([g.state.horses[1].id]);
  });
});

/** Ein gewonnener Kampf um diesen Ort ist gerade zu Ende gegangen */
function win(g: Game, place: string): void {
  g.state.level = Math.max(g.state.level, WORLD_MAP.level);
  g.state.buildings.find((b) => b.type === 'lager')!.level = 5;
  g.state.battle = { place, seed: 1, start: clock, dur: 1000, troops: [], won: true, fallen: [], slain: 3 };
  expect(g.finishBattle()).toBe(true);
}

describe('Beute einsammeln', () => {
  it('nach einem Sieg liegt die Beute in Haufen am Kampfort, nicht im Lager', () => {
    const g = newGame();
    const before = { ...g.state.res };
    win(g, 'felsenheim');
    expect(g.state.res).toEqual(before);
    const piles = g.spoilsAt('felsenheim');
    // 120 Gold in 3 Säcken, 150 Holz auf 2 Haufen, 300 Stein auf 3 Haufen
    expect(piles.map((q) => q.k)).toEqual(['gold', 'gold', 'gold', 'wood', 'wood', 'stone', 'stone', 'stone']);
    expect(g.spoilsTotal('felsenheim')).toEqual({ gold: 120, wood: 150, stone: 300 });
    expect(g.spoilPlaces()).toEqual(['felsenheim']);
    // Jeder Haufen liegt auf einem eigenen freien Feld
    const layout = createSite('felsenheim')!;
    const blocked = blockedCells(layout);
    const cells = piles.map((q) => Math.floor(q.x) * layout.size + Math.floor(q.z));
    expect(new Set(cells).size).toBe(piles.length);
    for (const c of cells) expect(blocked[c]).toBe(0);
    expect(toasts().at(-1)).toContain('liegt dort bereit: Tippe sie an');
    expect(g.mapNews()).toContainEqual({ kind: 'spoils' });
    expect(g.isConquered('felsenheim')).toBe(true);
  });

  it('Gold passt immer; was nicht ins Lager passt, wird sofort verkauft, und der Haufen ist weg', () => {
    const g = newGame();
    win(g, 'felsenheim');
    const gold = g.state.res.gold;
    expect(g.collectSpoil('felsenheim', 0)).toBe(40);
    expect(g.state.res.gold).toBe(gold + 40);
    expect(g.state.stats.spoils).toBe(1);
    expect(events.some((e) => e.type === 'spoilCollected' && e.k === 'gold' && e.n === 40 && e.left === 0)).toBe(true);
    expect(g.spoilsAt('felsenheim')).toHaveLength(7);
    // Das Lager ist voll: Der ganze Holzhaufen geht zum Marktpreis weg (auch ohne Markt), nichts bleibt liegen
    const piles = () => g.spoilsAt('felsenheim').length;
    let wood = g.spoilsAt('felsenheim').findIndex((q) => q.k === 'wood');
    g.state.res.wood = g.capacity('wood');
    expect(g.collectSpoil('felsenheim', wood)).toBe(75);
    expect(piles()).toBe(6);
    expect(g.state.res.wood).toBe(g.capacity('wood'));
    expect(g.state.res.gold).toBe(gold + 40 + 7);
    expect(g.state.surplus.wood).toBe(5);
    expect(toasts().at(-1)).toBe('Lager voll: 75 Holz verkauft (+7 Gold).');
    expect(events.filter((e) => e.type === 'spoilCollected').at(-1)).toMatchObject({ type: 'spoilCollected', k: 'wood', n: 0, sold: 75, gold: 7 });
    // Platz für 30: 30 ins Lager, der Rest wird verkauft (der Überschuss von eben zählt mit)
    wood = g.spoilsAt('felsenheim').findIndex((q) => q.k === 'wood');
    g.state.res.wood = g.capacity('wood') - 30;
    expect(g.collectSpoil('felsenheim', wood)).toBe(75);
    expect(piles()).toBe(5);
    expect(g.state.res.wood).toBe(g.capacity('wood'));
    expect(g.state.res.gold).toBe(gold + 40 + 7 + 5);
    expect(g.state.surplus.wood).toBe(0);
    expect(toasts().at(-1)).toBe('Lager voll: 30 Holz ins Lager, 45 Holz verkauft (+5 Gold).');
    // Mit Platz landet alles im Lager; tippt man den Haufen immer wieder an, zählt jeder nur einmal
    g.state.res.wood = 0;
    g.state.res.stone = 0;
    const spoils = g.state.stats.spoils;
    while (piles()) expect(g.collectSpoil('felsenheim', 0)).toBeGreaterThan(0);
    expect(g.state.stats.spoils).toBe(spoils + 5);
    expect(g.state.res.gold).toBe(gold + 120 + 12);
    expect(g.state.res.stone).toBe(300);
    expect(g.state.res.wood).toBe(0);
    expect(g.spoilPlaces()).toEqual([]);
    expect(toasts().at(-1)).toBe('Die ganze Beute von Felsenheim ist eingesammelt.');
    expect(g.collectSpoil('felsenheim', 0)).toBe(0);
  });

  it('ein zweiter Sieg legt mehr dazu, aber nie mehr Haufen als erlaubt; alles bleibt beim Neuladen', () => {
    const g = newGame();
    win(g, 'felsenheim');
    win(g, 'felsenheim');
    expect(g.spoilsAt('felsenheim').length).toBeLessThanOrEqual(SPOILS.maxPiles);
    expect(g.spoilsTotal('felsenheim')).toEqual({ gold: 240, wood: 300, stone: 600 });
    win(g, 'nebelmoor');
    g.save();
    const loaded = newGame();
    expect(loaded.state.map.spoils).toEqual(g.state.map.spoils);
    expect(loaded.mapNews()).toContainEqual({ kind: 'spoils' });
    // Kaputte Einträge fallen weg
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.map.spoils = { felsenheim: [{ k: 'gold', n: 5, x: 3, z: 4 }, { k: 'mist', n: 5, x: 1, z: 1 }, { k: 'wood', n: 0, x: 1, z: 1 }], niemandsland: [{ k: 'gold', n: 5, x: 1, z: 1 }] };
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.map.spoils).toEqual({ felsenheim: [{ k: 'gold', n: 5, x: 3, z: 4 }] });
  });

  it('nach einer Niederlage liegt nichts herum', () => {
    const g = newGame();
    g.state.battle = { place: 'felsenheim', seed: 1, start: clock, dur: 1000, troops: [], won: false, fallen: [], slain: 0 };
    expect(g.finishBattle()).toBe(true);
    expect(g.spoilPlaces()).toEqual([]);
  });
});

describe('Aufgaben', () => {
  it('die neuen Aufgaben stehen am Ende der Liste', () => {
    const titles = QUESTS.map((q) => q.title);
    expect(titles.slice(titles.indexOf('Werte die Mine auf Stufe 2 auf') + 1, titles.indexOf('Wehre 5 Überfälle ab') + 1)).toEqual([
      'Baue einen Bogenschützenturm',
      'Wehre einen Überfall ab',
      'Sammle Beute ein',
      'Mache ein Pferd zum Späherpferd',
      'Baue ein Katapult',
      'Wehre 5 Überfälle ab',
    ]);
    expect(QUEST_VERSION).toBe(8);
  });
});

/* ---------------- Überfälle ---------------- */

/** Offenes Gelände 20×20, Lager in der Mitte, Räuber kommen von Süden */
function openSetup(raiders: RaiderKind[], extra: Partial<RaidSetup> = {}): RaidSetup {
  const size = 20;
  const edge = Array.from({ length: size }, (_, x) => ({ x, z: size - 1 }));
  const cost = new Float32Array(size * size).fill(1);
  // Das Lager selbst ist gesperrt
  for (let x = 9; x <= 10; x++) for (let z = 6; z <= 7; z++) cost[x * size + z] = Infinity;
  return { size, cost, store: { x0: 9, z0: 6, x1: 10, z1: 7 }, entry: { x: 10, z: size - 1 }, edge, raiders, soldiers: [], muster: null, towers: [], catapults: [], seed: 42, ...extra };
}

describe('Überfall-Simulation', () => {
  it('ist bei gleichem Aufbau immer gleich, auch in kleinen Schritten gerechnet', () => {
    const setup = () =>
      openSetup(raidBand(13, 0.7), {
        soldiers: [
          { soldier: 1, kind: 'krieger', rank: 1 },
          { soldier: 2, kind: 'bogner', rank: 0 },
        ],
        muster: { x: 12, z: 8 },
        towers: [{ x: 8, z: 9, level: 1 }],
        catapults: [{ x: 4, z: 4, level: 1 }],
      });
    const a = new RaidSim(setup()).run();
    const sim = new RaidSim(setup());
    for (let t = 0; !sim.done; t += 0.37) sim.advanceTo(t);
    expect(sim.outcome()).toEqual(a);
    expect(a.slain + a.escaped + a.fled).toBe(raidBand(13, 0.7).length);
  });

  it('ohne Verteidiger plündern alle Räuber das Lager und fliehen mit Beute', () => {
    const sim = new RaidSim(openSetup(['raeuber', 'raeuber', 'raeuber']));
    let stole = 0;
    while (!sim.done) {
      sim.step();
      stole += sim.events.filter((e) => e.type === 'steal').length;
    }
    expect(stole).toBe(3);
    expect(sim.outcome()).toMatchObject({ slain: 0, escaped: 3, fled: 0, down: [] });
    // Sie kamen über den Südrand herein und sind dort auch wieder hinaus
    expect(sim.fighters.every((f) => f.mode === 'gone' && f.carry && Math.floor(f.z) === 19)).toBe(true);
  });

  it('Bogenschützentürme schießen auf Räuber in Reichweite', () => {
    const towers = [
      { x: 8, z: 10, level: 2 },
      { x: 12, z: 10, level: 2 },
      { x: 10, z: 13, level: 2 },
    ];
    const sim = new RaidSim(openSetup(['raeuber', 'raeuber'], { towers }));
    let shots = 0;
    while (!sim.done) {
      sim.step();
      shots += sim.events.filter((e) => e.type === 'shoot').length;
    }
    expect(shots).toBeGreaterThan(3);
    expect(sim.outcome().slain).toBeGreaterThan(0);
  });

  it('ein Katapultstein trifft mehrere Räuber auf einmal', () => {
    const sim = new RaidSim(openSetup(['raeuber', 'raeuber', 'raeuber', 'raeuber', 'raeuber', 'raeuber'], { catapults: [{ x: 10, z: 4, level: 2 }] }));
    let best = 0;
    while (!sim.done) {
      const hp = sim.fighters.map((f) => f.hp);
      sim.step();
      if (sim.events.some((e) => e.type === 'boom')) best = Math.max(best, sim.fighters.filter((f, i) => f.hp < hp[i]).length);
    }
    expect(best).toBeGreaterThanOrEqual(2);
  });

  it('Soldaten stellen sich den Räubern; wer unterliegt, ist verwundet, nicht tot', () => {
    // Ein einzelner Rekrut gegen einen Hauptmann: Er geht zu Boden
    const lone = new RaidSim(openSetup(['hauptmann'], { soldiers: [{ soldier: 7, kind: 'krieger', rank: 0 }], muster: { x: 10, z: 12 } })).run();
    expect(lone.down).toEqual([7]);
    // Vier erfahrene Krieger halten drei Räuber auf, bevor einer entkommt
    const soldiers = [1, 2, 3, 4].map((id) => ({ soldier: id, kind: 'krieger' as TroopKind, rank: 3 }));
    const four = new RaidSim(openSetup(['raeuber', 'raeuber', 'raeuber'], { soldiers, muster: { x: 10, z: 12 } })).run();
    expect(four).toMatchObject({ slain: 3, escaped: 0 });
  });
});

/** Ein Gebäude ab diesem Level fertig hinstellen (auch Türme und Katapulte, die addDone mit Level 10 nicht kann) */
function addAt(g: Game, type: BuildingType, level: number): BuildingData {
  g.state.level = level;
  g.state.buildings.find((b) => b.type === 'lager')!.level = 5;
  Object.assign(g.state.res, { wood: 2000, stone: 2000, food: 500, gold: 1000, iron: 100 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

/** Uhr in Schritten vorstellen, die kürzer als eine Pause sind (das Spiel ist die ganze Zeit offen) */
function tick(g: Game, ms: number, until?: () => boolean): void {
  for (let t = 0; t < ms && !until?.(); t += 5000) {
    clock += 5000;
    g.update(0.5);
  }
}

/** Level 11 mit Kaserne und Soldaten (über Neuladen, damit ihre Figuren entstehen) */
function raidGame(kinds: TroopKind[] = [], drills = 0, defense: BuildingType[] = []): Game {
  let g = newGame();
  if (kinds.length) addDone(g, 'kaserne');
  for (const type of defense) addAt(g, type, 13);
  for (const kind of kinds) g.state.army.push({ id: g.state.nextId++, house: 0, drills, rank: rankOf(drills), kind });
  g.state.level = RAID.level;
  g.state.xp = XP_LEVELS[RAID.level - 1];
  // Beim Bauen auf Level 13 wurde schon ein Überfall geplant: von vorn
  g.state.raidNext = 0;
  Object.assign(g.state.res, { wood: 300, stone: 200, food: 400, gold: 500 });
  g.save();
  g = newGame();
  expect(g.soldiers).toHaveLength(kinds.length);
  return g;
}

/** Bis zur Warnung spielen */
function untilWarn(g: Game): void {
  g.update(0.5);
  expect(g.state.raidNext).toBe(clock + RAID.firstMs);
  tick(g, RAID.firstMs + 10_000, () => !!g.state.raid);
  expect(g.state.raid?.phase).toBe('warn');
}

const raidEnd = (): RaidResult | undefined => {
  const e = [...events].reverse().find((x) => x.type === 'raidChanged' && x.phase === 'end');
  return e?.type === 'raidChanged' ? e.result : undefined;
};

describe('Überfälle auf das Dorf', () => {
  it('kommen erst ab Level 11 und nur, während gespielt wird', () => {
    const g = newGame();
    jump(g, 1000);
    expect(g.state.raidNext).toBe(0);
    g.state.level = RAID.level;
    jump(g, 1000);
    expect(g.state.raidNext).toBe(clock + RAID.firstMs);
    // Lange im Hintergrund: Das gilt wie neu geöffnet
    jump(g, RAID.firstMs + RAID.pauseMs);
    expect(g.state.raid).toBeNull();
    expect(g.state.raidNext).toBe(clock + RAID.afterLoadMs);
    // Nach dem Neuladen ebenso
    g.save();
    clock += 3 * 3_600_000;
    const h = newGame();
    expect(h.state.raidNext).toBe(clock + RAID.afterLoadMs);
    h.update(0.5);
    expect(h.state.raid).toBeNull();
  });

  it('warten, solange die Soldaten um einen fremden Ort kämpfen', () => {
    const g = raidGame(['krieger']);
    g.update(0.5);
    const sol = g.state.army[0];
    g.state.battle = { place: 'wolfsbau', seed: 1, start: clock, dur: 20 * 60_000, troops: [{ soldier: sol.id, kind: 'krieger', rank: 0, x: 1, z: 1 }], won: true, fallen: [], slain: 0 };
    tick(g, RAID.firstMs + 5000);
    expect(g.state.raid).toBeNull();
    expect(g.state.raidNext).toBe(g.state.battle.start + g.state.battle.dur + RAID.afterBattleMs);
  });

  it('ohne Verteidiger nehmen die Räuber einen Teil der Vorräte mit', () => {
    const g = raidGame();
    let after: Record<string, number> = {};
    g.on((e) => {
      if (e.type === 'raidChanged' && e.phase === 'end') after = { ...g.state.res };
    });
    untilWarn(g);
    const band = raidBand(RAID.level, 0.5);
    expect(g.state.raid!.band).toEqual(band);
    expect(toasts().at(-1)).toMatch(new RegExp(`^Räuber im Anmarsch! In 45 Sekunden erreichen ${band.length} Räuber Eichenau von (Süden|Osten)\\. Du hast noch keine Verteidiger`));
    expect(events).toContainEqual({ type: 'raidChanged', phase: 'warn' });
    expect(g.raidCountdownMs()).toBe(RAID.warnMs - (clock - (g.state.raid!.at - RAID.warnMs)));
    tick(g, RAID.warnMs, () => g.state.raid?.phase === 'fight');
    expect(g.state.raid?.phase).toBe('fight');
    expect(g.raidSim).not.toBeNull();
    expect(toasts().at(-1)).toBe('Die Räuber sind da und ziehen zum Lager! Niemand hält sie auf.');
    tick(g, (RAID.maxSeconds + 10) * 1000, () => !g.state.raid);
    expect(g.state.raid).toBeNull();
    expect(g.raidSim).toBeNull();
    const r = raidEnd()!;
    expect(r).toMatchObject({ slain: 0, escaped: band.length, total: band.length, bounty: 0, xp: 0, down: 0 });
    const share = Math.min(RAID.stealMax, band.length * RAID.stealEach);
    for (const k of RAID.steal) expect(r.stolen[k]).toBe(Math.floor((after[k] + r.stolen[k]!) * share));
    expect(g.state.stats.raided).toBe(1);
    expect(toasts().at(-1)).toMatch(/^Die Räuber sind entkommen und haben .* aus deinem Lager mitgenommen\./);
    const gap = g.state.raidNext - clock;
    expect(gap).toBeGreaterThanOrEqual(RAID.gapMs[0] - 5000);
    expect(gap).toBeLessThanOrEqual(RAID.gapMs[1]);
  });

  it('Soldaten und Türme wehren den Überfall ab: Kopfgeld, Erfahrung, keiner stirbt', () => {
    const g = raidGame(['krieger', 'krieger', 'krieger', 'bogner'], 30, ['bogenturm', 'bogenturm']);
    const army = g.state.army.map((a) => a.id);
    g.state.map.known.push('wolfsbau');
    expect(g.attackBlocker('wolfsbau')).toBeNull();
    untilWarn(g);
    expect(g.soldiers.every((v) => !v.task)).toBe(true);
    expect(g.attackBlocker('wolfsbau')?.short).toBe('Räuber kommen');
    tick(g, RAID.warnMs, () => g.state.raid?.phase === 'fight');
    // Im Kampf sind die Soldaten keine Figuren im Dorf, sondern Teil der Simulation
    expect(g.soldiers).toHaveLength(0);
    expect(g.state.raid!.troops!.map((t) => t.soldier)).toEqual(army);
    expect(army.every((id) => g.inRaid(id))).toBe(true);
    expect(g.readyTroops()).toEqual([]);
    expect(g.attackBlocker('wolfsbau')?.short).toBe('Überfall');
    expect(g.dismissSoldier(g.barracks()!.id)).toBe(false);
    expect(toasts().at(-1)).toContain('Alle Soldaten verteidigen gerade das Dorf');
    expect(g.raidSim!.towers).toHaveLength(2);
    const xp = g.state.xp;
    const gold = g.state.res.gold;
    tick(g, (RAID.maxSeconds + 10) * 1000, () => !g.state.raid);
    const r = raidEnd()!;
    expect(r.escaped).toBe(0);
    expect(r.slain).toBe(r.total);
    expect(r.bounty).toBe(r.slain * RAID.bountyEach);
    expect(r.xp).toBe(r.slain * RAID.xpEach + RAID.xpRepel);
    expect(g.state.xp).toBe(xp + r.xp);
    expect(g.state.res.gold).toBeGreaterThanOrEqual(gold + r.bounty - 50);
    expect(g.state.stats).toMatchObject({ repelled: 1, raided: 0, robbers: r.slain });
    expect(toasts().at(-1)).toMatch(/^Überfall abgewehrt! Du hast \d+ von \d+ Räubern besiegt/);
    // Alle kommen als Figuren zurück, keiner ist gefallen
    expect(g.state.army.map((a) => a.id)).toEqual(army);
    expect(g.soldiers.map((v) => v.soldier).sort()).toEqual([...army].sort());
    expect(g.soldiers.filter((v) => v.wounded)).toHaveLength(r.down);
    expect(g.attackBlocker('wolfsbau')?.short).not.toBe('Überfall');
  });

  it('nach dem Neuladen mitten im Überfall geht er genauso weiter', () => {
    const g = raidGame(['krieger', 'bogner'], 10, ['bogenturm']);
    untilWarn(g);
    tick(g, RAID.warnMs, () => g.state.raid?.phase === 'fight');
    tick(g, 10_000);
    g.save();
    const saved = storage.getItem(SAVE_KEY)!;
    const at = clock;
    tick(g, (RAID.maxSeconds + 10) * 1000, () => !g.state.raid);
    const first = raidEnd()!;
    const res = { ...g.state.res };
    storage.setItem(SAVE_KEY, saved);
    clock = at;
    events = [];
    const h = newGame();
    expect(h.state.raid?.phase).toBe('fight');
    expect(h.soldiers).toHaveLength(0);
    tick(h, (RAID.maxSeconds + 10) * 1000, () => !h.state.raid);
    expect(raidEnd()).toEqual(first);
    expect(h.state.res.gold).toBe(res.gold);
  });

  it('kaputte Überfälle im Spielstand fallen weg, der Zeitplan bleibt', () => {
    const g = raidGame(['krieger']);
    untilWarn(g);
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    expect(newGame().state.raid).toEqual({ ...raw.raid, at: Math.max(raw.raid.at, clock + RAID.warnMs) });
    raw.raid.band = ['drache'];
    raw.raidNext = 12345;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const h = newGame();
    expect(h.state.raid).toBeNull();
    expect(h.state.raidNext).toBe(clock + RAID.afterLoadMs);
    raw.raid = { phase: 'fight', at: clock, seed: 3, entry: { x: 27, z: 10 }, side: 'ost', band: ['raeuber'], troops: [{ soldier: 999, x: 1, z: 1 }] };
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.raid?.troops).toEqual([]);
  });
});
