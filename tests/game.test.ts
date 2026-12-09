import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDINGS, LEGACY_SAVE_KEY, SAVE_KEY, START_RESOURCES, TIMING, YIELD } from '../src/game/config';
import { formatClock, formatDuration } from '../src/game/format';
import { Game } from '../src/game/game';
import type { BuildingType, GameEvent } from '../src/game/types';
import { createWorld, type World } from '../src/game/world';

/** Speicher im Arbeitsspeicher statt localStorage */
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

/** Lässt die Spielzeit in kleinen Schritten laufen, wie im echten Spiel */
function run(g: Game, seconds: number): void {
  const step = 0.05;
  for (let t = 0; t < seconds; t += step) {
    clock += step * 1000;
    g.update(step);
  }
}

/** Freier Bauplatz möglichst nah an der Dorfmitte */
function freeSpot(g: Game, type: BuildingType): [number, number] {
  const spots: [number, number][] = [];
  for (let x = 0; x < world.size; x++) for (let z = 0; z < world.size; z++) if (g.canPlace(type, x, z)) spots.push([x, z]);
  spots.sort((a, b) => Math.hypot(a[0] - 14, a[1] - 14) - Math.hypot(b[0] - 14, b[1] - 14));
  if (!spots.length) throw new Error('kein Platz');
  return spots[0];
}

/** Ein Baum nahe am Startdorf */
const nearTree = (): number => world.tiles[10][10].tree;

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Karte', () => {
  it('ist bei gleichem Startwert immer gleich', () => {
    const again = createWorld();
    expect(again.trees).toEqual(world.trees);
    expect(again.rocks).toEqual(world.rocks);
  });

  it('hat einen Fluss, Felsen und Bäume nahe am Dorf', () => {
    const water = world.tiles.flat().filter((t) => t.water).length;
    expect(water).toBe(world.size * 2);
    expect(world.rocks.length).toBeGreaterThan(5);
    expect(nearTree()).toBeGreaterThanOrEqual(0);
  });
});

describe('Neues Spiel', () => {
  it('startet mit zwei Häusern, einem Feld und vier Bewohnern', () => {
    const g = newGame();
    const types = g.state.buildings.map((b) => b.type).sort();
    expect(types).toEqual(['feld', 'haus', 'haus']);
    expect(g.state.buildings.every((b) => b.done)).toBe(true);
    expect(g.villagers).toHaveLength(4);
    expect(g.state.res).toEqual(START_RESOURCES);
    expect(g.state.level).toBe(1);
  });

  it('das Startfeld wird nach kurzer Zeit reif', () => {
    const g = newGame();
    const field = g.state.buildings.find((b) => b.type === 'feld')!;
    expect(g.tapBuilding(field.id)).toBe(false);
    clock += 9000;
    expect(g.fieldProgress(field)).toBe(1);
  });
});

describe('Holz hacken', () => {
  it('ein Bewohner läuft hin, hackt und bringt Holz und Erfahrung', () => {
    const g = newGame();
    expect(g.tapTree(nearTree())).toBe(true);
    expect(g.freeVillagers()).toBe(3);
    expect(g.isTreeBusy(nearTree())).toBe(true);
    run(g, 8);
    expect(g.state.res.wood).toBe(START_RESOURCES.wood + YIELD.woodPerChop);
    expect(g.state.xp).toBe(YIELD.xpChop);
    expect(g.state.stats.chop).toBe(1);
    expect(g.treeWood(nearTree())).toBe(YIELD.woodPerTree - 1);
    expect(events.some((e) => e.type === 'float' && e.text === '+5 Holz')).toBe(true);
  });

  it('zwei Bewohner können nicht denselben Baum hacken', () => {
    const g = newGame();
    g.tapTree(nearTree());
    expect(g.tapTree(nearTree())).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'toast', text: 'Hier hackt schon jemand Holz.' });
  });

  it('ohne freie Bewohner passiert nichts', () => {
    const g = newGame();
    const trees = world.trees.map((_, i) => i).slice(0, 5);
    trees.slice(0, 4).forEach((i) => g.tapTree(i));
    expect(g.freeVillagers()).toBe(0);
    expect(g.tapTree(trees[4])).toBe(false);
  });

  it('ein abgeholzter Baum wächst nach einer Minute nach', () => {
    const g = newGame();
    const i = nearTree();
    for (let k = 0; k < YIELD.woodPerTree; k++) {
      expect(g.tapTree(i)).toBe(true);
      run(g, 8);
    }
    expect(g.treeAlive(i)).toBe(false);
    expect(g.isStump(i)).toBe(true);
    run(g, TIMING.regrowMs / 1000 + 1);
    expect(g.treeAlive(i)).toBe(true);
    expect(g.treeWood(i)).toBe(YIELD.woodPerTree);
  });
});

describe('Bauen', () => {
  it('ein Feld kostet Holz, braucht Bauzeit und gibt danach Erfahrung', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'feld');
    expect(g.placeBuilding('feld', x, z)).toBe(true);
    expect(g.state.res.wood).toBe(START_RESOURCES.wood - 15);
    const b = g.state.buildings.at(-1)!;
    expect(b.done).toBe(false);
    expect(g.buildingIdAt(x + 1, z + 1)).toBe(b.id);
    expect(g.canPlace('feld', x, z)).toBe(false);
    run(g, BUILDINGS.feld.time + 0.5);
    expect(b.done).toBe(true);
    expect(g.state.stats.built.feld).toBe(1);
    expect(events.some((e) => e.type === 'buildingDone' && e.building.id === b.id)).toBe(true);
  });

  it('nur ein Bau gleichzeitig auf Level 1', () => {
    const g = newGame();
    g.state.res.wood = 500;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'toast', text: 'Dein Baumeister ist noch beschäftigt.' });
  });

  it('auf Level 3 gibt es einen zweiten Baumeister', () => {
    const g = newGame();
    g.state.res.wood = 500;
    g.state.level = 3;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
  });

  it('Gebäude gibt es erst ab ihrem Level', () => {
    const g = newGame();
    expect(g.placeBuilding('brunnen', ...freeSpot(g, 'brunnen'))).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'toast', text: 'Brunnen gibt es ab Level 2.' });
  });

  it('nicht auf belegte Felder und nicht ohne genug Rohstoffe', () => {
    const g = newGame();
    expect(g.placeBuilding('haus', 12, 12)).toBe(false);
    g.state.res.wood = 5;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'toast', text: 'Dir fehlt: 10 Holz' });
  });

  it('ein fertiges Wohnhaus bringt zwei neue Bewohner', () => {
    const g = newGame();
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    run(g, BUILDINGS.haus.time + 0.5);
    expect(g.villagers).toHaveLength(6);
    expect(events.filter((e) => e.type === 'villagerAdded')).toHaveLength(2);
  });
});

describe('Wege', () => {
  it('kosten 1 Holz und lassen sich wieder entfernen', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'haus');
    expect(g.addPath(x, z)).toBe('added');
    expect(g.state.res.wood).toBe(START_RESOURCES.wood - YIELD.pathCost);
    expect(g.addPath(x, z)).toBe('exists');
    expect(g.addPath(12, 12)).toBe('blocked');
    expect(g.removePath(x, z)).toBe(true);
    expect(g.hasPath(x, z)).toBe(false);
    g.state.res.wood = 0;
    expect(g.addPath(x, z)).toBe('nowood');
  });
});

describe('Erfahrung und Aufgaben', () => {
  it('meldet einen Level-Aufstieg mit den Freischaltungen', () => {
    const g = newGame();
    g.state.xp = 29;
    g.tapTree(nearTree());
    run(g, 8);
    expect(g.state.level).toBe(2);
    const up = events.find((e) => e.type === 'levelUp');
    expect(up).toMatchObject({ level: 2 });
    expect(up && up.type === 'levelUp' && up.unlocks).toContain('Neues Gebäude: Brunnen');
  });

  it('die erste Aufgabe ist nach zwei gehackten Bäumen erfüllt', () => {
    const g = newGame();
    const [a, b] = [world.tiles[10][10].tree, world.tiles[9][11].tree];
    g.tapTree(a);
    g.tapTree(b);
    run(g, 9);
    expect(g.state.quest).toBe(1);
    expect(g.state.xp).toBe(2 * YIELD.xpChop + 10);
  });
});

describe('Speichern und Laden', () => {
  it('ein gespeicherter Spielstand wird wieder geladen', () => {
    const g = newGame();
    const field = freeSpot(g, 'feld');
    g.placeBuilding('feld', ...field);
    const path = freeSpot(g, 'haus');
    g.addPath(...path);
    g.save();
    const loaded = newGame();
    expect(loaded.state).toEqual(g.state);
    expect(loaded.buildingIdAt(...field)).toBeGreaterThan(0);
    expect(loaded.hasPath(...path)).toBe(true);
  });

  it('Bauten laufen weiter, während das Spiel geschlossen ist', () => {
    const g = newGame();
    g.placeBuilding('feld', ...freeSpot(g, 'feld'));
    g.save();
    clock += 60_000;
    const later = newGame();
    later.update(0.016);
    expect(later.state.buildings.at(-1)!.done).toBe(true);
  });

  it('übernimmt den Spielstand aus dem ersten Prototyp', () => {
    const old = newGame().state;
    const { res, ...rest } = old;
    storage.data.clear();
    storage.setItem(LEGACY_SAVE_KEY, JSON.stringify({ ...rest, ...res, wood: 99, xp: 40, level: 2 }));
    const g = newGame();
    expect(g.state.res.wood).toBe(99);
    expect(g.state.level).toBe(2);
    expect(g.state.buildings).toHaveLength(3);
  });

  it('ein kaputter Spielstand startet ein neues Spiel', () => {
    storage.setItem(SAVE_KEY, '{kaputt');
    const g = newGame();
    expect(g.state.buildings).toHaveLength(3);
  });

  it('Neustart setzt alles zurück', () => {
    const g = newGame();
    g.placeBuilding('feld', ...freeSpot(g, 'feld'));
    g.reset();
    expect(g.state.buildings).toHaveLength(3);
    expect(g.state.res).toEqual(START_RESOURCES);
    expect(g.villagers).toHaveLength(4);
    expect(events.some((e) => e.type === 'reset')).toBe(true);
  });
});

describe('Zeitangaben', () => {
  it('formatiert Uhrzeit und Bauzeit', () => {
    expect(formatClock(83_000)).toBe('1:23');
    expect(formatClock(-5)).toBe('0:00');
    expect(formatDuration(20)).toBe('20 Sek.');
    expect(formatDuration(300)).toBe('5 Min.');
    expect(formatDuration(2700)).toBe('45 Min.');
    expect(formatDuration(5400)).toBe('1,5 Std.');
  });
});
