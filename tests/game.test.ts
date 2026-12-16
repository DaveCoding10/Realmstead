import { beforeEach, describe, expect, it } from 'vitest';
import {
  ARMY,
  BAKERY,
  BATTLE,
  BUILDINGS,
  BUILD_CATEGORIES,
  BUILD_ORDER,
  categoryOf,
  DEMOLISH,
  EFFECTS,
  FENCE,
  FISHING,
  FOOD,
  HOME_PLACE,
  GUILD,
  IDLE,
  JOBS,
  JOB_RANKS,
  LEGACY_SAVE_KEY,
  LIMITS,
  MARKET,
  PLACES,
  QUESTS,
  QUEST_INSERTS,
  QUEST_VERSION,
  PROMOTION,
  RANKS,
  SAVE_KEY,
  SCOUT,
  START_LAYOUT,
  START_RESOURCES,
  TIMING,
  TRADE_GOODS,
  TROOPS,
  WAGES,
  WAGE_MINUTES,
  WORLD_MAP,
  XP_LEVELS,
  battleXp,
  effectText,
  isTarget,
  YIELD,
  limitFor,
  placeById,
  rankName,
  rankOf,
  villagerTotal,
  type JobKind,
} from '../src/game/config';
import { BattleSim, autoDeploy } from '../src/game/battle';
import { createSite } from '../src/game/sites';
import { formatClock, formatDuration } from '../src/game/format';
import { Game, PATH_RULE, expIn, shoreRule } from '../src/game/game';
import { mulberry32 } from '../src/game/rng';
import type { BuildingData, BuildingType, GameEvent, Vec2 } from '../src/game/types';
import { createWorld, worldToTile, type World } from '../src/game/world';
import { createWorldMap, polylineDistance, routeLength, scoutRoute, segmentDistance } from '../src/game/worldmap';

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

function newGame(random = () => 0.5): Game {
  const g = new Game(world, { now: () => clock, random, storage });
  g.on((e) => events.push(e));
  return g;
}

/** Lässt die Spielzeit in kleinen Schritten laufen, wie im echten Spiel; prüft dabei optional jeden Schritt */
function run(g: Game, seconds: number, check?: () => void): void {
  const step = 0.05;
  for (let t = 0; t < seconds; t += step) {
    clock += step * 1000;
    g.update(step);
    check?.();
  }
}

/** Freier Bauplatz möglichst nah an der Dorfmitte */
function freeSpot(g: Game, type: BuildingType): [number, number] {
  const near = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - 14, a[1] - 14) - Math.hypot(b[0] - 14, b[1] - 14);
  const spots: [number, number][] = [];
  for (let x = 0; x < world.size; x++) for (let z = 0; z < world.size; z++) if (g.canPlace(type, x, z)) spots.push([x, z]);
  spots.sort(near);
  if (spots.length) return spots[0];
  // Noch kein Weg dorthin (zum Beispiel am Fluss): ein Wegfeld direkt daneben legen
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

/** Bäume nahe am Startdorf */
const NEAR: [number, number][] = [[10, 10], [9, 11], [16, 10], [17, 10], [18, 11]];
const treeAt = ([x, z]: [number, number]): number => world.tiles[x][z].tree;
const nearTree = (): number => treeAt(NEAR[0]);
const byType = (g: Game, type: BuildingType): BuildingData => g.state.buildings.find((b) => b.type === type)!;
const toasts = () => events.filter((e) => e.type === 'toast').map((e) => (e.type === 'toast' ? e.text : ''));
/** Felsen, der dem Dorf am nächsten liegt */
const nearRock = (): number => {
  let best = 0;
  world.rocks.forEach((r, i) => {
    const b = world.rocks[best];
    if (Math.hypot(r.x - 14, r.z - 14) < Math.hypot(b.x - 14, b.z - 14)) best = i;
  });
  return best;
};

/** Rasterfeld einer Figur */
const cellAt = (p: Vec2) => worldToTile(p, world.size);
/**
 * Stelle einer eingefügten Aufgabe in der heutigen Liste: Spätere Einfügungen an oder vor
 * dieser Stelle schieben sie nach hinten.
 */
const questAt = (ins: { version: number; at: number }): number =>
  QUEST_INSERTS.filter((o) => o.version > ins.version).reduce((at, o) => (o.at <= at ? at + o.count : at), ins.at);
/** Steht das Feld direkt neben dem Gebäude (nicht darauf)? */
const besides = (b: BuildingData, p: Vec2): boolean => {
  const d = BUILDINGS[b.type];
  const c = cellAt(p);
  const inside = c.x >= b.x && c.x < b.x + d.w && c.z >= b.z && c.z < b.z + d.h;
  return !inside && c.x >= b.x - 1 && c.x <= b.x + d.w && c.z >= b.z - 1 && c.z <= b.z + d.h;
};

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
    for (const p of NEAR) expect(treeAt(p)).toBeGreaterThanOrEqual(0);
  });
});

describe('Neues Spiel', () => {
  it('startet mit zwei Häusern, einem Feld, einem Lager und vier Bewohnern', () => {
    const g = newGame();
    const types = g.state.buildings.map((b) => b.type).sort();
    expect(types).toEqual(['feld', 'haus', 'haus', 'lager']);
    expect(g.state.buildings.every((b) => b.done && b.level === 1)).toBe(true);
    expect(g.villagers).toHaveLength(4);
    expect(g.state.res).toEqual(START_RESOURCES);
    expect(g.state.level).toBe(1);
  });

  it('das Startfeld wird nach kurzer Zeit reif', () => {
    const g = newGame();
    const field = byType(g, 'feld');
    expect(g.tapBuilding(field.id)).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'inspect' });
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
    expect(toasts().at(-1)).toBe('Hier hackt schon jemand Holz.');
  });

  it('ohne freie Bewohner passiert nichts', () => {
    const g = newGame();
    NEAR.slice(0, 4).forEach((p) => expect(g.tapTree(treeAt(p))).toBe(true));
    expect(g.freeVillagers()).toBe(0);
    expect(g.tapTree(treeAt(NEAR[4]))).toBe(false);
  });

  it('ein abgeholzter Baum wächst nach', () => {
    const g = newGame();
    g.state.res.food = 100;
    const i = nearTree();
    for (let k = 0; k < YIELD.woodPerTree; k++) {
      expect(g.tapTree(i)).toBe(true);
      run(g, 9);
    }
    expect(g.treeAlive(i)).toBe(false);
    expect(g.isStump(i)).toBe(true);
    run(g, TIMING.regrowMs / 1000 + 1);
    expect(g.treeAlive(i)).toBe(true);
    expect(g.treeWood(i)).toBe(YIELD.woodPerTree);
  });
});

describe('Wegfindung der Bewohner', () => {
  it('Bewohner laufen nie durch Gebäude, Bäume, Felsen oder Wasser', () => {
    const g = newGame();
    g.state.res.food = 100;
    NEAR.slice(0, 4).forEach((p) => g.tapTree(treeAt(p)));
    run(g, 20, () => {
      for (const v of g.villagers) {
        const c = worldToTile(v.pos, world.size);
        expect(g.walkable(c.x, c.z)).toBe(true);
      }
    });
    expect(g.state.stats.chop).toBe(4);
  });

  it('ein Baum mitten im dichten Wald ist nicht erreichbar', () => {
    const g = newGame();
    // Ein Baum, um den herum alle Felder Bäume oder Wasser sind
    const enclosed = world.trees.findIndex((t) => {
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if ((dx || dz) && g.walkable(t.x + dx, t.z + dz)) return false;
      return true;
    });
    expect(enclosed).toBeGreaterThanOrEqual(0);
    expect(g.tapTree(enclosed)).toBe(false);
    expect(toasts().at(-1)).toContain('kein Weg');
  });

  it('ein Bewohner sucht sich einen neuen Weg, wenn unterwegs gebaut wird', () => {
    const g = newGame();
    g.state.res.wood = 100;
    g.state.res.food = 100;
    expect(g.tapTree(treeAt([18, 11]))).toBe(true);
    run(g, 0.5);
    const v = g.villagers.find((x) => x.task)!;
    // Auf das nächste Wegfeld des Bewohners ein Feld bauen (falls dort Platz ist)
    const next = v.route.length > 1 ? worldToTile(v.route[0], world.size) : null;
    if (next && g.canPlace('haus', next.x, next.z)) g.placeBuilding('haus', next.x, next.z);
    run(g, 12, () => {
      const c = worldToTile(v.pos, world.size);
      expect(g.walkable(c.x, c.z) || g.buildingIdAt(c.x, c.z) > 0).toBe(true);
    });
    expect(g.state.stats.chop).toBe(1);
  });
});

describe('Essen', () => {
  it('Bewohner verbrauchen laufend Nahrung', () => {
    const g = newGame();
    const perMin = g.villagers.length * FOOD.perVillagerPerMin;
    run(g, 60);
    expect(g.state.res.food).toBeGreaterThanOrEqual(START_RESOURCES.food - perMin - 1);
    expect(g.state.res.food).toBeLessThanOrEqual(START_RESOURCES.food - perMin + 1);
  });

  it('ohne Nahrung hungern sie und arbeiten langsamer', () => {
    const g = newGame();
    const normal = g.workDurationMs({ type: 'chop', tree: 0 });
    g.state.res.food = 0;
    run(g, 0.1);
    expect(g.isHungry()).toBe(true);
    expect(toasts().some((t) => t.includes('hungern'))).toBe(true);
    expect(g.workDurationMs({ type: 'chop', tree: 0 })).toBe(normal * FOOD.hungerWork);
    expect(g.state.res.food).toBe(0);
  });

  it('nach der Ernte sind sie wieder satt', () => {
    const g = newGame();
    g.state.res.food = 0;
    clock += 9000;
    expect(g.tapBuilding(byType(g, 'feld').id)).toBe(true);
    run(g, 15);
    expect(g.isHungry()).toBe(false);
    expect(toasts().some((t) => t.includes('wieder satt'))).toBe(true);
  });
});

describe('Lager', () => {
  it('begrenzt die Rohstoffe', () => {
    const g = newGame();
    expect(g.capacity('wood')).toBe(EFFECTS.storage[0]);
    expect(g.capacity('gold')).toBe(Infinity);
    g.state.res.wood = EFFECTS.storage[0] - 2;
    g.tapTree(nearTree());
    run(g, 8);
    expect(g.state.res.wood).toBe(EFFECTS.storage[0]);
    expect(events.some((e) => e.type === 'float' && e.text === '+2 Holz')).toBe(true);
  });

  it('bei vollem Lager gehen keine Bewohner los', () => {
    const g = newGame();
    g.state.res.wood = g.capacity('wood');
    expect(g.tapTree(nearTree())).toBe(false);
    expect(toasts().at(-1)).toContain('Lager ist voll');
  });

  it('ohne Lager ist weniger Platz', () => {
    const g = newGame();
    g.state.buildings = g.state.buildings.filter((b) => b.type !== 'lager');
    expect(g.capacity('wood')).toBe(100);
  });

  it('Kosten, die nicht ins Lager passen, werden gemeldet', () => {
    const g = newGame();
    g.state.level = 7;
    const haus = byType(g, 'haus');
    haus.level = 2;
    Object.assign(g.state.res, { wood: 150, stone: 100, food: 40, gold: 15 });
    expect(g.upgradeBlocker(haus)).toBeNull();
    g.state.buildings = g.state.buildings.filter((b) => b.type !== 'lager');
    expect(g.upgradeBlocker(haus)?.short).toBe('Lager zu klein');
  });
});

describe('Bauen', () => {
  it('ein Feld kostet Holz, braucht Bauzeit und gibt danach Erfahrung', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'feld');
    expect(g.placeBuilding('feld', x, z)).toBe(true);
    expect(g.state.res.wood).toBe(START_RESOURCES.wood - 20);
    const b = g.state.buildings.at(-1)!;
    expect(b.done).toBe(false);
    expect(g.buildingIdAt(x + 1, z + 1)).toBe(b.id);
    expect(g.canPlace('feld', x, z)).toBe(false);
    run(g, BUILDINGS.feld.time + 0.5);
    expect(b.done).toBe(true);
    expect(g.state.stats.built.feld).toBe(1);
    expect(g.state.xp).toBe(BUILDINGS.feld.xp);
  });

  it('nur ein Bau gleichzeitig bis Level 2', () => {
    const g = newGame();
    g.state.res.wood = 140;
    // Auf Level 2 sind 3 Felder erlaubt, das Startdorf hat eins
    g.state.level = 2;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(false);
    expect(toasts().at(-1)).toBe('Dein Baumeister ist noch beschäftigt.');
  });

  it('auf Level 3 gibt es einen zweiten Baumeister', () => {
    const g = newGame();
    g.state.res.wood = 140;
    g.state.level = 3;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
  });

  it('Gebäude gibt es erst ab ihrem Level', () => {
    const g = newGame();
    expect(g.placeBuilding('brunnen', ...freeSpot(g, 'brunnen'))).toBe(false);
    expect(toasts().at(-1)).toBe('Brunnen gibt es ab Level 2.');
  });

  it('manche Gebäude gibt es nur einmal', () => {
    const g = newGame();
    expect(g.buildBlocker('lager')?.short).toBe('Schon vorhanden');
    expect(g.buildBlocker('haus')).toBeNull();
  });

  it('nicht auf belegte Felder und nicht ohne genug Rohstoffe', () => {
    const g = newGame();
    expect(g.placeBuilding('haus', 12, 12)).toBe(false);
    g.state.res.wood = 5;
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(false);
    expect(toasts().at(-1)).toBe('Dir fehlt: 15 Holz');
  });

  it('ein fertiges Wohnhaus bringt zwei neue Bewohner', () => {
    const g = newGame();
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    run(g, BUILDINGS.haus.time + 0.5);
    expect(g.villagers).toHaveLength(6);
    expect(events.filter((e) => e.type === 'villagerAdded')).toHaveLength(2);
  });
});

describe('Aufwerten', () => {
  it('das Lager wird größer', () => {
    const g = newGame();
    const lager = byType(g, 'lager');
    expect(g.upgradeBuilding(lager.id)).toBe(false);
    expect(toasts().at(-1)).toBe('Stufe 2 gibt es ab Level 2.');
    g.state.level = 2;
    g.state.res.wood = 100;
    expect(g.upgradeBuilding(lager.id)).toBe(true);
    expect(g.state.res.wood).toBe(40);
    expect(g.activeBuilds()).toBe(1);
    expect(g.buildBlocker('haus')?.short).toBe('Baumeister beschäftigt');
    run(g, 61);
    expect(lager.level).toBe(2);
    expect(lager.up).toBeUndefined();
    expect(g.capacity('wood')).toBe(EFFECTS.storage[1]);
    expect(events.some((e) => e.type === 'buildingUpgraded')).toBe(true);
  });

  it('ein Wohnhaus auf Stufe 2 bringt einen weiteren Bewohner', () => {
    const g = newGame();
    g.state.level = 4;
    Object.assign(g.state.res, { wood: 100, stone: 50, food: 100 });
    const haus = byType(g, 'haus');
    expect(g.upgradeBuilding(haus.id)).toBe(true);
    run(g, BUILDINGS.haus.upgrades[0].time + 1);
    expect(haus.level).toBe(2);
    expect(g.villagers).toHaveLength(5);
  });

  it('ein Feld auf Stufe 2 wächst schneller', () => {
    const g = newGame();
    const feld = byType(g, 'feld');
    const slow = g.fieldGrowMs(feld);
    feld.level = 2;
    expect(g.fieldGrowMs(feld)).toBe(slow * EFFECTS.fieldGrow[1]);
  });

  it('auf der höchsten Stufe geht es nicht weiter', () => {
    const g = newGame();
    const feld = byType(g, 'feld');
    feld.level = 3;
    expect(g.upgradeBlocker(feld)?.short).toBe('Höchste Stufe');
  });
});

describe('Stein', () => {
  it('ohne Steinbruch kann man keinen Stein abbauen', () => {
    const g = newGame();
    expect(g.tapRock(nearRock())).toBe(false);
    expect(toasts().at(-1)).toContain('Steinbruch');
  });

  it('mit Steinbruch bringen die Bewohner Stein', () => {
    const g = newGame();
    g.state.level = 3;
    Object.assign(g.state.res, { wood: 140, food: 100 });
    expect(g.placeBuilding('steinbruch', ...freeSpot(g, 'steinbruch'))).toBe(true);
    run(g, BUILDINGS.steinbruch.time + 1);
    g.state.res.food = 100;
    expect(g.tapRock(nearRock())).toBe(true);
    expect(g.isRockBusy(nearRock())).toBe(true);
    run(g, 20);
    expect(g.state.res.stone).toBe(EFFECTS.quarryStone[0]);
    expect(g.state.stats.mine).toBe(1);
  });
});

/** Fertigen Markt aufstellen (ab Level 4) */
function withMarket(g: Game, level = 1): BuildingData {
  g.state.level = Math.max(g.state.level, BUILDINGS.markt.level);
  Object.assign(g.state.res, { wood: 200, stone: 100, food: 100 });
  expect(g.placeBuilding('markt', ...freeSpot(g, 'markt'))).toBe(true);
  run(g, BUILDINGS.markt.time + 1);
  const m = byType(g, 'markt');
  expect(m.done).toBe(true);
  m.level = level;
  return m;
}

describe('Markt', () => {
  it('gibt es ab Level 4 und nur einmal', () => {
    const g = newGame();
    g.state.level = 3;
    expect(g.buildBlocker('markt')?.short).toBe('ab Level 4');
    withMarket(g);
    expect(g.marketLevel()).toBe(1);
    expect(g.buildBlocker('markt')?.short).toBe('Schon vorhanden');
  });

  it('ohne fertigen Markt lässt sich nicht handeln', () => {
    const g = newGame();
    g.state.res.wood = 100;
    expect(g.canSell('wood')).toBe(false);
    expect(g.sell('wood')).toBe(false);
    expect(toasts().at(-1)).toContain('Markt');
    expect(g.state.res.wood).toBe(100);
  });

  it('verkaufen bringt Gold, kaufen kostet Gold', () => {
    const g = newGame();
    withMarket(g);
    Object.assign(g.state.res, { wood: 25, stone: 0, gold: 0 });
    expect(g.sell('wood', 2)).toBe(true);
    expect(g.state.res.wood).toBe(25 - 2 * MARKET.sell.wood[0]);
    expect(g.state.res.gold).toBe(2);
    expect(g.state.stats.gold).toBe(2);
    expect(g.sell('wood')).toBe(false);
    expect(toasts().at(-1)).toContain('nicht genug Holz');
    expect(g.buy('stone')).toBe(true);
    expect(g.state.res.stone).toBe(MARKET.buy.stone![0]);
    expect(g.state.res.gold).toBe(1);
    // Gekauftes zählt nicht als verdientes Gold
    expect(g.state.stats.gold).toBe(2);
  });

  it('kaufen geht nur mit Gold und wenn die Ware ins Lager passt', () => {
    const g = newGame();
    withMarket(g);
    g.state.res.gold = 0;
    expect(g.buy('food')).toBe(false);
    expect(toasts().at(-1)).toContain('nicht genug Gold');
    g.state.res.gold = 5;
    g.state.res.food = g.capacity('food') - 1;
    expect(g.canBuy('food')).toBe(false);
    expect(g.buy('food')).toBe(false);
    expect(toasts().at(-1)).toContain('kein Platz');
    expect(g.state.res.gold).toBe(5);
  });

  it('der Markt kennt die höchste Menge und handelt sie auf einmal', () => {
    const g = newGame();
    expect(g.maxSell('wood')).toBe(0);
    withMarket(g);
    const rate = MARKET.sell.wood[0];
    Object.assign(g.state.res, { wood: 3 * rate + 4, food: 0, gold: 2 });
    expect(g.maxSell('wood')).toBe(3);
    expect(g.sell('wood', g.maxSell('wood'))).toBe(true);
    expect(toasts().at(-1)).toBe(`Verkauft: ${3 * rate} Holz für 3 Gold.`);
    expect(g.state.res.wood).toBe(4);
    expect(g.maxSell('wood')).toBe(0);
    // Kaufen: begrenzt durch Gold …
    expect(g.maxBuy('food')).toBe(5);
    // … und durch den Platz im Lager
    const buy = MARKET.buy.food![0];
    g.state.res.food = g.capacity('food') - 2 * buy - 1;
    expect(g.maxBuy('food')).toBe(2);
    expect(g.sell('wood', g.maxSell('wood') + 1)).toBe(false);
    expect(g.buy('food', g.maxBuy('food'))).toBe(true);
    expect(toasts().at(-1)).toBe(`Gekauft: ${2 * buy} Nahrung für 2 Gold.`);
    expect(g.maxBuy('food')).toBe(0);
  });

  it('eine höhere Stufe hat bessere Kurse', () => {
    const g = newGame();
    const m = withMarket(g);
    // Felle kosten auf jeder Stufe 1 Fell je Gold, billiger geht es nicht
    const goods = TRADE_GOODS.filter((k) => k !== 'furs');
    const first = goods.map((k) => g.rate(k, 'sell'));
    m.level = 3;
    goods.forEach((k, i) => expect(g.rate(k, 'sell')).toBeLessThan(first[i]));
    expect(g.rate('furs', 'sell')).toBe(1);
  });

  it('durch Hin- und Hertauschen lässt sich kein Gold vermehren', () => {
    for (const k of TRADE_GOODS) {
      // Felle kann man nicht kaufen
      const buy = MARKET.buy[k];
      if (k === 'furs') expect(buy).toBeUndefined();
      else MARKET.sell[k].forEach((sell, i) => expect(buy?.[i], `${k} Stufe ${i + 1}`).toBeLessThan(sell));
    }
  });

  it('bei vollem Lager verkauft der Markt den Überschuss', () => {
    const g = newGame();
    withMarket(g);
    g.state.res.gold = 0;
    g.state.res.wood = g.capacity('wood');
    // Mit Markt gehen die Bewohner auch bei vollem Lager los
    expect(g.tapTree(treeAt(NEAR[0]))).toBe(true);
    run(g, 8);
    expect(g.state.res.wood).toBe(g.capacity('wood'));
    expect(g.state.stats.chop).toBe(1);
    // 5 Holz ergeben noch kein ganzes Gold, der Markt merkt sich den Rest
    expect(g.state.res.gold).toBe(0);
    expect(g.state.surplus.wood).toBe(YIELD.woodPerChop);
    expect(events.some((e) => e.type === 'float' && e.text === '5 Holz verkauft')).toBe(true);
    expect(toasts().some((t) => t.includes('verkauft den Überschuss'))).toBe(true);
    expect(g.tapTree(treeAt(NEAR[0]))).toBe(true);
    run(g, 8);
    expect(g.state.res.gold).toBe(1);
    expect(g.state.stats.gold).toBe(1);
    expect(g.state.surplus.wood).toBe(0);
    expect(events.some((e) => e.type === 'float' && e.text === '+1 Gold')).toBe(true);
  });

  it('ist das Lager fast voll, wird nur der Rest verkauft', () => {
    const g = newGame();
    withMarket(g);
    g.state.res.wood = g.capacity('wood') - 2;
    g.tapTree(treeAt(NEAR[0]));
    run(g, 8);
    expect(g.state.res.wood).toBe(g.capacity('wood'));
    expect(g.state.surplus.wood).toBe(YIELD.woodPerChop - 2);
  });

  it('ohne Markt nennt der Hinweis bei vollem Lager den Markt', () => {
    const g = newGame();
    g.state.level = BUILDINGS.markt.level;
    g.state.res.wood = g.capacity('wood');
    expect(g.tapTree(nearTree())).toBe(false);
    expect(toasts().at(-1)).toContain('baue einen Markt');
  });

  it('große Aufwertungen kosten Gold, der Hinweis nennt den Markt', () => {
    const g = newGame();
    g.state.level = 6;
    const lager = byType(g, 'lager');
    lager.level = 3;
    const next = g.nextUpgrade(lager)!;
    expect(next.cost.gold).toBeGreaterThan(0);
    Object.assign(g.state.res, { wood: next.cost.wood, stone: next.cost.stone, gold: 0 });
    expect(g.upgradeBlocker(lager)?.long).toContain('Gold bekommst du am Markt');
    g.state.res.gold = next.cost.gold!;
    expect(g.upgradeBlocker(lager)).toBeNull();
  });

  it('Bäckerei und Schmiede kommen nach Level 5 und 6', () => {
    const [bak, smith] = QUEST_INSERTS.filter((q) => q.version === 3).map(questAt);
    expect(QUESTS[bak - 1].title).toBe('Erreiche Level 5');
    expect(QUESTS[bak].title).toBe('Baue eine Bäckerei');
    expect(QUESTS[bak + 1].title).toBe('Hole 3 Mal frisches Brot');
    expect(QUESTS[smith - 1].title).toBe('Erreiche Level 6');
    expect(QUESTS[smith].title).toBe('Baue eine Schmiede');
  });

  it('die Aufgaben zum Markt kommen direkt nach Level 4', () => {
    const at = questAt(QUEST_INSERTS[0]);
    expect(QUESTS[at - 1].title).toBe('Erreiche Level 4');
    expect(QUESTS[at].title).toBe('Baue einen Markt');
    expect(QUESTS[at + 1].title).toBe('Verdiene 15 Gold');
    const g = newGame();
    g.state.stats.gold = 15;
    expect(QUESTS[at + 1].progress(g.state)).toBe(15);
  });
});

/** Fertiges Gebäude aufstellen, ohne die Bauzeit abzuwarten (reichlich Rohstoffe, großes Lager) */
function addDone(g: Game, type: BuildingType): BuildingData {
  g.state.level = 10;
  byType(g, 'lager').level = 5;
  Object.assign(g.state.res, { wood: 1000, stone: 1000, food: 500, gold: 500 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

describe('Bauen nur an Wegen', () => {
  it('ein Gebäude braucht einen Weg direkt daneben', () => {
    const g = newGame();
    g.state.level = 2;
    Object.assign(g.state.res, { wood: 200, food: 100 });
    // Ein freies Feld ohne Weg rundherum
    let far: [number, number] | null = null;
    for (let x = 1; x < world.size - 1 && !far; x++) for (let z = 1; z < world.size - 1 && !far; z++) if (g.fits('haus', x, z) && !g.touchesPath('haus', x, z) && g.tileFree(x + 1, z)) far = [x, z];
    expect(far).not.toBeNull();
    const [x, z] = far!;
    expect(g.canPlace('haus', x, z)).toBe(false);
    expect(g.placeBlocker('haus', x, z)).toBe(PATH_RULE);
    expect(g.placeBuilding('haus', x, z)).toBe(false);
    expect(toasts().at(-1)).toBe(PATH_RULE);
    // Ein Wegfeld daneben genügt, auch über Eck zählt nicht
    expect(g.pathSideCells().some((c) => c.x === x && c.z === z)).toBe(false);
    expect(g.addPath(x + 1, z)).toBe('added');
    expect(g.pathSideCells().some((c) => c.x === x && c.z === z)).toBe(true);
    expect(g.canPlace('haus', x, z)).toBe(true);
    expect(g.placeBuilding('haus', x, z)).toBe(true);
  });

  it('nur direkt an der Seite, nicht über Eck', () => {
    const g = newGame();
    for (const [px, pz] of [...g.state.paths]) g.removePath(px, pz);
    g.state.res.wood = 10;
    let spot: [number, number] | null = null;
    for (let x = 2; x < world.size - 2 && !spot; x++) for (let z = 2; z < world.size - 2 && !spot; z++) if (g.fits('haus', x, z) && g.tileFree(x + 1, z + 1)) spot = [x, z];
    const [x, z] = spot!;
    expect(g.addPath(x + 1, z + 1)).toBe('added');
    expect(g.touchesPath('haus', x, z)).toBe(false);
  });

  it('verschieben und drehen nur an einen Weg, alte Gebäude bleiben stehen', () => {
    const g = newGame();
    const house = byType(g, 'haus');
    // Ohne Wege bleibt das Haus stehen …
    for (const [px, pz] of [...g.state.paths]) g.removePath(px, pz);
    expect(g.getBuilding(house.id)).toBeDefined();
    run(g, 1);
    expect(g.getBuilding(house.id)).toBeDefined();
    // … lässt sich aber nicht an einen Platz ohne Weg verschieben
    const to = [[0, -1], [-1, 0], [0, 1], [1, 0], [0, -2], [-2, 0]].find(([dx, dz]) => g.fits('haus', house.x + dx, house.z + dz));
    expect(to).toBeDefined();
    const [dx, dz] = to!;
    expect(g.moveBlocker(house.id, house.x + dx, house.z + dz)).toBe(PATH_RULE);
    expect(g.moveBuilding(house.id, house.x + dx, house.z + dz)).toBe(false);
    expect(toasts().at(-1)).toBe(PATH_RULE);
    expect(g.rotateBuilding(house.id)).toBe(false);
    expect(toasts().at(-1)).toBe('Gedreht stünde es nicht mehr direkt an einem Weg.');
    // Mit einem Weg daneben geht es
    g.state.res.wood = 10;
    const [tx, tz] = [house.x + dx, house.z + dz];
    const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([sx, sz]) => g.tileFree(tx + sx, tz + sz))!;
    expect(g.addPath(tx + side[0], tz + side[1])).toBe('added');
    expect(g.moveBuilding(house.id, house.x + dx, house.z + dz)).toBe(true);
  });
});

describe('Fischerhütte und Fischer', () => {
  /** Zunfthaus und Fischerhütte am Fluss fertig aufstellen */
  function fishery(g: Game): BuildingData {
    addDone(g, 'zunfthaus');
    return addDone(g, 'fischerhuette');
  }
  const fisher = (g: Game) => g.villagers.find((v) => v.job === 'fischer')!;
  /** Ist das Feld direkt (nicht über Eck) neben einem Wasserfeld? */
  const atWater = (c: { x: number; z: number }, wx: number, wz: number) => Math.abs(c.x - wx) + Math.abs(c.z - wz) === 1;

  it('steht nur direkt am Wasser und an einem Weg und braucht das Zunfthaus', () => {
    const g = newGame();
    g.state.level = 10;
    Object.assign(g.state.res, { wood: 500, stone: 200, food: 200 });
    expect(g.buildBlocker('fischerhuette')?.short).toBe('Braucht Zunfthaus');
    addDone(g, 'zunfthaus');
    expect(g.buildBlocker('fischerhuette')).toBeNull();
    // Mitten im Dorf an einem Weg, aber weit weg vom Fluss
    let inland: [number, number] | null = null;
    for (let x = 8; x < 20 && !inland; x++) for (let z = 8; z < 20 && !inland; z++) if (g.fits('fischerhuette', x, z) && g.touchesPath('fischerhuette', x, z)) inland = [x, z];
    expect(inland).not.toBeNull();
    expect(g.placeBlocker('fischerhuette', ...inland!)).toBe(shoreRule('fischerhuette'));
    expect(g.placeBuilding('fischerhuette', ...inland!)).toBe(false);
    expect(toasts().at(-1)).toBe('Die Fischerhütte steht direkt am Wasser. Suche einen Platz am Ufer.');
    // Am Ufer mit einem Weg daneben geht es
    const hut = addDone(g, 'fischerhuette');
    expect(g.touchesWater('fischerhuette', hut.x, hut.z, hut.rot)).toBe(true);
    expect(g.touchesPath('fischerhuette', hut.x, hut.z, hut.rot)).toBe(true);
    expect(g.fishingSpots(hut).length).toBeGreaterThan(3);
    // Verschieben weg vom Wasser geht nicht
    expect(g.moveBlocker(hut.id, ...inland!)).toBe(shoreRule('fischerhuette'));
  });

  it('Fischer angeln von selbst am Ufer und bringen Nahrung, mit Pausen', () => {
    const g = newGame();
    const hut = fishery(g);
    g.state.res.food = 100;
    expect(g.jobSlots('fischer')).toBe(JOBS.fischer.slots[0]);
    expect(g.assignJob('fischer')).toBe(true);
    const v = fisher(g);
    const p = g.personOf(v)!;
    expect(g.figureInfo(v.id)?.title).toMatch(/^Fischer(in)? · Lehrling$/);
    run(g, 1);
    expect(v.task?.type).toBe('fish');
    const task = v.task as { type: 'fish'; x: number; z: number };
    expect(world.tiles[task.x][task.z].water).toBe(true);
    const c = g.centerOf(hut);
    const wc = { x: task.x - world.size / 2 + 0.5, z: task.z - world.size / 2 + 0.5 };
    expect(Math.hypot(wc.x - c.x, wc.z - c.z)).toBeLessThanOrEqual(FISHING.reach);
    expect(g.figureInfo(v.id)?.doing).toBe('geht angeln');
    let fishing = 0;
    for (let i = 0; i < 120 && !g.state.stats.fish; i++) {
      run(g, 0.5);
      if (v.task?.type === 'fish' && g.isWorking(v)) {
        // Er steht am Ufer direkt neben seinem Wasserfeld und schaut aufs Wasser
        expect(atWater(cellAt(v.pos), task.x, task.z)).toBe(true);
        expect(g.figureInfo(v.id)?.doing).toBe('angelt');
        fishing++;
      }
    }
    expect(g.state.stats.fish).toBe(1);
    // Das Angeln dauert eine Weile
    expect(fishing * 500).toBeGreaterThanOrEqual(FISHING.fishMs - 1000);
    expect(events).toContainEqual({ type: 'fishCaught', x: task.x, z: task.z });
    expect(events.some((e) => e.type === 'float' && e.text === `+${FISHING.catch[0]} Nahrung`)).toBe(true);
    expect(expIn(p, 'fischer')).toBe(JOBS.fischer.exp);
    // Danach eine Pause
    expect(v.task).toBeNull();
    expect(v.restUntil).toBeGreaterThan(clock);
  });

  it('zwei Fischer angeln an verschiedenen Stellen, auf Stufe 2 gibt es mehr Fisch und Platz', () => {
    const g = newGame();
    for (let i = 0; i < 2; i++) addDone(g, 'haus');
    const hut = fishery(g);
    g.state.res.food = 100;
    expect(g.assignJob('fischer')).toBe(true);
    expect(g.assignJob('fischer')).toBe(true);
    expect(g.assignJob('fischer')).toBe(false);
    run(g, 1);
    const spots = g.villagers.filter((v) => v.task?.type === 'fish').map((v) => (v.task?.type === 'fish' ? `${v.task.x},${v.task.z}` : ''));
    expect(spots).toHaveLength(2);
    expect(new Set(spots).size).toBe(2);
    hut.level = 2;
    expect(g.jobSlots('fischer')).toBe(JOBS.fischer.slots[1]);
    expect(effectText('fischerhuette', 2)).toBe(`Platz für ${JOBS.fischer.slots[1]} Fischer · ${FISHING.catch[1]} Nahrung je Fang`);
  });

  it('ohne Fischerhütte wird nicht mehr geangelt', () => {
    const g = newGame();
    const hut = fishery(g);
    g.state.res.food = 100;
    g.assignJob('fischer');
    const v = fisher(g);
    run(g, 1);
    expect(v.task?.type).toBe('fish');
    expect(g.demolish(hut.id)).toBe(true);
    expect(v.job).toBeUndefined();
    run(g, 20);
    expect(g.state.stats.fish).toBe(0);
  });

  it('ein voller Vorrat an Nahrung ohne Markt lässt die Fischer ruhen', () => {
    const g = newGame();
    fishery(g);
    g.state.res.food = g.capacity('food');
    g.assignJob('fischer');
    run(g, 3);
    expect(fisher(g).task).toBeNull();
  });
});

describe('Felsen', () => {
  it('ein Felsen ist nach ein paar Gängen abgebaut, der Platz wird frei', () => {
    const g = newGame();
    addDone(g, 'steinbruch');
    g.state.res.stone = 0;
    const i = nearRock();
    const r = world.rocks[i];
    expect(g.rockTrips(i)).toBe(YIELD.tripsPerRock);
    expect(g.tileFree(r.x, r.z)).toBe(false);
    // Nur noch ein Gang übrig
    g.state.rocks[i] = { s: 1, re: 0, gone: false };
    expect(g.tapRock(i)).toBe(true);
    run(g, 25);
    expect(g.state.res.stone).toBe(EFFECTS.quarryStone[0]);
    expect(g.rockAlive(i)).toBe(false);
    expect(g.isRubble(i)).toBe(true);
    expect(g.tileFree(r.x, r.z)).toBe(true);
    expect(g.walkable(r.x, r.z)).toBe(true);
    expect(events.some((e) => e.type === 'rockChanged' && e.index === i)).toBe(true);
    expect(events.some((e) => e.type === 'float' && e.text === 'Felsen abgebaut')).toBe(true);
    expect(g.tapRock(i)).toBe(false);
    expect(toasts().at(-1)).toContain('Geröll');
  });

  it('jeder Gang verbraucht etwas vom Felsen', () => {
    const g = newGame();
    addDone(g, 'steinbruch');
    g.state.res.stone = 0;
    g.tapRock(nearRock());
    run(g, 25);
    expect(g.rockTrips(nearRock())).toBe(YIELD.tripsPerRock - 1);
  });

  it('aus Geröll wird wieder ein Felsen, außer man baut darauf', () => {
    const g = newGame();
    const [a, b] = [0, 1];
    g.state.rocks[a] = { s: 0, re: clock + TIMING.rockRegrowMs, gone: false };
    g.state.rocks[b] = { s: 0, re: clock + TIMING.rockRegrowMs, gone: false };
    g.state.res.wood = 10;
    const rb = world.rocks[b];
    expect(g.addPath(rb.x, rb.z)).toBe('added');
    expect(g.state.rocks[b].gone).toBe(true);
    // Der Spielstand merkt sich das Geröll
    g.save();
    const loaded = newGame();
    expect(loaded.isRubble(a)).toBe(true);
    clock += TIMING.rockRegrowMs + 1000;
    run(loaded, 1);
    expect(loaded.rockAlive(a)).toBe(true);
    expect(loaded.rockTrips(a)).toBe(YIELD.tripsPerRock);
    expect(loaded.rockAlive(b)).toBe(false);
    expect(loaded.isRubble(b)).toBe(false);
  });

  it('auf Geröll lässt sich bauen', () => {
    const g = newGame();
    g.state.level = 2;
    const i = nearRock();
    const r = world.rocks[i];
    expect(g.canPlace('haus', r.x, r.z)).toBe(false);
    g.state.rocks[i] = { s: 0, re: clock + TIMING.rockRegrowMs, gone: false };
    // Platz ist jetzt da, aber noch kein Weg daneben
    expect(g.fits('haus', r.x, r.z)).toBe(true);
    g.state.res.wood = 10;
    const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => g.tileFree(r.x + dx, r.z + dz))!;
    if (!g.touchesPath('haus', r.x, r.z)) {
      expect(g.placeBlocker('haus', r.x, r.z)).toBe(PATH_RULE);
      expect(g.addPath(r.x + side[0], r.z + side[1])).toBe('added');
    }
    expect(g.canPlace('haus', r.x, r.z)).toBe(true);
    Object.assign(g.state.res, { wood: 100, food: 100 });
    expect(g.placeBuilding('haus', r.x, r.z)).toBe(true);
    expect(g.state.rocks[i].gone).toBe(true);
  });
});

describe('Bäckerei', () => {
  it('gibt es ab Level 5 und nur mit Mühle', () => {
    const g = newGame();
    g.state.level = 4;
    expect(g.buildBlocker('baeckerei')?.short).toBe('ab Level 5');
    g.state.level = 5;
    byType(g, 'lager').level = 3;
    Object.assign(g.state.res, { wood: 300, stone: 300, food: 300 });
    expect(g.buildBlocker('baeckerei')?.short).toBe('Braucht Mühle');
    expect(g.buildBlocker('baeckerei')?.long).toContain('Mühle');
    addDone(g, 'muehle');
    expect(g.buildBlocker('baeckerei')).toBeNull();
  });

  it('backt aus Getreide Brot, das ein Bewohner abholt', () => {
    const g = newGame();
    addDone(g, 'muehle');
    const bak = addDone(g, 'baeckerei');
    // Gleich nach dem Bau beginnt sie zu backen; hier noch einmal von vorn
    expect(bak.baking).toBeDefined();
    delete bak.baking;
    g.state.res.food = 100;
    run(g, 0.6);
    // Die Bäckerei hat sich Getreide genommen und backt
    expect(bak.baking).toBeDefined();
    expect(g.state.res.food).toBeLessThanOrEqual(100 - BAKERY.grain);
    expect(g.breadReady(bak)).toBe(false);
    // Noch nicht fertig: Antippen öffnet das Fenster
    expect(g.tapBuilding(bak.id)).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'inspect' });
    run(g, BAKERY.bakeMs[0] / 1000 + 0.5);
    expect(g.breadReady(bak)).toBe(true);
    expect(g.tapBuilding(bak.id)).toBe(true);
    expect(g.tapBuilding(bak.id)).toBe(false);
    expect(toasts().at(-1)).toContain('schon abgeholt');
    run(g, 20);
    expect(g.state.stats.bread).toBe(1);
    expect(events.some((e) => e.type === 'float' && e.text === `+${BAKERY.bread[0]} Nahrung`)).toBe(true);
    // Gleich danach beginnt das nächste Blech
    expect(bak.baking).toBeDefined();
    expect(g.breadReady(bak)).toBe(false);
  });

  it('nimmt sich nur Getreide, wenn genug für die Bewohner bleibt', () => {
    const g = newGame();
    addDone(g, 'muehle');
    const bak = addDone(g, 'baeckerei');
    delete bak.baking;
    g.state.res.food = BAKERY.grain + BAKERY.reserve - 2;
    run(g, 1);
    expect(bak.baking).toBeUndefined();
    g.state.res.food = 100;
    run(g, 1);
    expect(bak.baking).toBeDefined();
  });

  it('eine höhere Stufe backt schneller und mehr', () => {
    expect(BAKERY.bakeMs[1]).toBeLessThan(BAKERY.bakeMs[0]);
    expect(BAKERY.bread[1]).toBeGreaterThan(BAKERY.bread[0]);
    // Brot lohnt sich: Es bringt mehr Nahrung, als es Getreide kostet
    for (const n of BAKERY.bread) expect(n).toBeGreaterThan(BAKERY.grain);
  });
});

describe('Schmiede', () => {
  it('mit Werkzeugen arbeiten die Bewohner und bauen die Baumeister schneller', () => {
    const g = newGame();
    const chop = g.workDurationMs({ type: 'chop', tree: 0 });
    expect(g.buildSeconds(100)).toBe(100);
    addDone(g, 'schmiede');
    const f = EFFECTS.smithTools[0];
    expect(g.workDurationMs({ type: 'chop', tree: 0 })).toBeCloseTo(chop * f);
    expect(g.buildSeconds(100)).toBe(Math.round(100 * f));
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.state.buildings.at(-1)!.dur).toBe(Math.round(BUILDINGS.feld.time * f));
  });
});

describe('Hunger', () => {
  it('ohne Nahrung verlassen Bewohner nach und nach das Dorf, zwei bleiben', () => {
    const g = newGame();
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 - 1);
    expect(g.villagers).toHaveLength(4);
    run(g, 2);
    expect(g.villagers).toHaveLength(3);
    expect(g.leavers).toHaveLength(1);
    expect(toasts().some((t) => t.includes('verlassen'))).toBe(true);
    expect(g.state.stats.left).toBe(1);
    expect(villagerTotal(g.state)).toBe(3);
    run(g, FOOD.leaveEveryMs / 1000 + 1);
    expect(g.villagers).toHaveLength(FOOD.minVillagers);
    run(g, 120);
    expect(g.villagers).toHaveLength(FOOD.minVillagers);
    // Die Fortgezogenen sind am Kartenrand verschwunden
    expect(g.leavers).toHaveLength(0);
    expect(events.filter((e) => e.type === 'villagerRemoved')).toHaveLength(2);
    expect(g.state.buildings.filter((b) => b.type === 'haus').reduce((n, b) => n + (b.away ?? 0), 0)).toBe(2);
  });

  it('Fortgezogene bleiben fort, auch nach dem Laden', () => {
    const g = newGame();
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 + 1);
    g.save();
    const loaded = newGame();
    expect(loaded.villagers).toHaveLength(3);
  });

  it('ist wieder Nahrung da, kehren sie einer nach dem anderen zurück', () => {
    const g = newGame();
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 + FOOD.leaveEveryMs / 1000 + 2);
    expect(g.villagers).toHaveLength(2);
    g.state.res.food = 200;
    run(g, FOOD.returnEveryMs / 1000 + 0.5);
    expect(g.villagers).toHaveLength(3);
    expect(toasts().some((t) => t.includes('zurückgekehrt'))).toBe(true);
    run(g, FOOD.returnEveryMs / 1000 + 0.5);
    expect(g.villagers).toHaveLength(4);
    expect(g.state.buildings.every((b) => !b.away)).toBe(true);
    run(g, FOOD.returnEveryMs / 1000 + 0.5);
    expect(g.villagers).toHaveLength(4);
  });

  it('nur kurz ohne Nahrung: niemand geht', () => {
    const g = newGame();
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 - 5);
    g.state.res.food = 50;
    run(g, 2);
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 - 5);
    expect(g.villagers).toHaveLength(4);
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

describe('Zäune', () => {
  it('gibt es ab Level 2; sie kosten Holz, blockieren den Platz und lassen sich wieder abbauen', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'haus');
    expect(g.fenceBlocker()?.short).toBe(`ab Level ${FENCE.level}`);
    expect(g.addFence(x, z)).toBe('locked');
    g.state.level = FENCE.level;
    expect(g.fenceBlocker()).toBeNull();
    const wood = g.state.res.wood;
    expect(g.addFence(x, z)).toBe('added');
    expect(g.state.res.wood).toBe(wood - FENCE.cost);
    expect(g.hasFence(x, z)).toBe(true);
    expect(g.state.stats.fence).toBe(1);
    expect(events.some((e) => e.type === 'fenceChanged')).toBe(true);
    expect(g.addFence(x, z)).toBe('exists');
    // Auf dem Zaun steht kein Gebäude und kein Weg
    expect(g.tileFree(x, z)).toBe(false);
    expect(g.canPlace('haus', x, z)).toBe(false);
    expect(g.addPath(x, z)).toBe('blocked');
    // Und kein Zaun auf Wegen, Gebäuden oder Wasser
    const [px, pz] = START_LAYOUT.paths[0];
    expect(g.addFence(px, pz)).toBe('blocked');
    const lager = byType(g, 'lager');
    expect(g.addFence(lager.x, lager.z)).toBe('blocked');
    expect(g.removeFence(x, z)).toBe(true);
    expect(g.hasFence(x, z)).toBe(false);
    expect(g.removeFence(x, z)).toBe(false);
    expect(g.canPlace('haus', x, z)).toBe(true);
    g.state.res.wood = FENCE.cost - 1;
    expect(g.addFence(x, z)).toBe('nowood');
  });

  it('bleiben beim Neuladen; alte Spielstände haben keine', () => {
    const g = newGame();
    g.state.level = FENCE.level;
    const [x, z] = freeSpot(g, 'haus');
    g.addFence(x, z);
    g.save();
    const loaded = newGame();
    expect(loaded.hasFence(x, z)).toBe(true);
    expect(loaded.state.fences).toEqual([[x, z]]);
    const old: any = JSON.parse(JSON.stringify(g.state));
    delete old.fences;
    delete old.stats.fence;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    const plain = newGame();
    expect(plain.state.fences).toEqual([]);
    expect(plain.state.stats.fence).toBe(0);
    expect(plain.hasFence(x, z)).toBe(false);
    // Kaputte Einträge fallen weg
    storage.setItem(SAVE_KEY, JSON.stringify({ ...old, fences: [[x, z], 'x', [1], [2, 'a']] }));
    expect(newGame().state.fences).toEqual([[x, z]]);
  });

  it('Bewohner gehen um Zäune herum, solange es einen Weg darum gibt', () => {
    const g = newGame();
    g.state.level = FENCE.level;
    g.state.res.wood = 100;
    const tree = nearTree();
    const t = world.trees[tree];
    // Ein Zaunstück mitten zwischen Dorf und Baum
    const wall: [number, number][] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) wall.push([t.x + 1 + i, t.z + 1 + j]);
    for (const [x, z] of wall) if (g.tileFree(x, z)) g.addFence(x, z);
    expect(g.state.fences.length).toBeGreaterThan(3);
    g.state.res.wood = 0;
    expect(g.tapTree(tree)).toBe(true);
    const v = g.villagers.find((w) => w.task?.type === 'chop')!;
    const chops = g.state.stats.chop;
    run(g, 30, () => {
      if (!v.task) return;
      const c = cellAt(v.pos);
      expect(g.hasFence(c.x, c.z)).toBe(false);
    });
    expect(g.state.stats.chop).toBe(chops + 1);
  });

  it('sperren niemanden ein: Ist alles umzäunt, steigen sie darüber', () => {
    const g = newGame();
    g.state.level = FENCE.level;
    g.state.res.wood = 100;
    const tree = nearTree();
    const t = world.trees[tree];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (g.tileFree(t.x + dx, t.z + dz)) g.addFence(t.x + dx, t.z + dz);
    const ring = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dz) => [t.x + dx, t.z + dz] as const)).filter(([x, z]) => g.walkable(x, z));
    expect(ring.every(([x, z]) => g.hasFence(x, z))).toBe(true);
    const chops = g.state.stats.chop;
    g.state.res.wood = 0;
    expect(g.tapTree(tree)).toBe(true);
    run(g, 40);
    expect(g.state.stats.chop).toBe(chops + 1);
  });

  it('ein Zaunfeld wird zum Tor und wieder zum Zaun; das Tor zieht beim Verschieben mit und bleibt beim Neuladen', () => {
    const g = newGame();
    g.state.level = FENCE.level;
    const [x, z] = freeSpot(g, 'haus');
    expect(g.toggleGate(x, z)).toBe(false);
    expect(g.hasGate(x, z)).toBe(false);
    g.addFence(x, z);
    const wood = g.state.res.wood;
    expect(g.toggleGate(x, z)).toBe(true);
    expect(g.hasGate(x, z)).toBe(true);
    expect(g.hasFence(x, z)).toBe(true);
    expect(g.state.gates).toEqual([[x, z]]);
    expect(g.state.res.wood).toBe(wood);
    expect(events.at(-1)).toEqual({ type: 'fenceChanged' });
    expect(newGame().hasGate(x, z)).toBe(true);
    // Verschieben: Das Tor zieht mit
    let to: [number, number] | null = null;
    for (let i = x + 2; i < world.size - 2 && !to; i++) if (g.tileFree(i, z)) to = [i, z];
    expect(g.moveFence(x, z, ...to!)).toBe(true);
    expect(g.hasGate(x, z)).toBe(false);
    expect(g.hasGate(...to!)).toBe(true);
    expect(g.state.gates).toEqual([to]);
    // Wieder schließen
    expect(g.toggleGate(...to!)).toBe(false);
    expect(g.hasGate(...to!)).toBe(false);
    expect(g.state.gates).toEqual([]);
    // Abbauen nimmt das Tor mit
    g.toggleGate(...to!);
    g.removeFence(...to!);
    expect(g.hasGate(...to!)).toBe(false);
    expect(g.state.gates).toEqual([]);
    g.addFence(...to!);
    expect(g.hasGate(...to!)).toBe(false);
  });

  it('alte Spielstände haben keine Tore; Tore ohne Zaun fallen weg', () => {
    const g = newGame();
    g.state.level = FENCE.level;
    const [x, z] = freeSpot(g, 'haus');
    g.addFence(x, z);
    g.toggleGate(x, z);
    const old: any = JSON.parse(JSON.stringify(g.state));
    delete old.gates;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    expect(newGame().state.gates).toEqual([]);
    storage.setItem(SAVE_KEY, JSON.stringify({ ...old, gates: [[x, z], [x + 1, z], 'x', [3]] }));
    const loaded = newGame();
    expect(loaded.state.gates).toEqual([[x, z]]);
    expect(loaded.hasGate(x, z)).toBe(true);
    expect(loaded.hasGate(x + 1, z)).toBe(false);
  });

  it('durch ein Tor gehen Bewohner hindurch, statt über den Zaun zu steigen', () => {
    // Eine lange Zaunwand zwischen Dorf und Baum (vom Wasser im Westen bis weit nach Osten),
    // das Tor etwas abseits vom geraden Weg
    const tree = nearTree();
    const t = world.trees[tree];
    const cell = (along: number): [number, number] => [t.x + along, t.z + 2];
    const walk = (withGate: boolean) => {
      clock = 1_700_000_000_000;
      storage = new MemoryStorage();
      const g = newGame();
      g.state.level = FENCE.level;
      g.state.res.wood = 200;
      for (let a = -6; a <= 10; a++) if (g.tileFree(...cell(a))) g.addFence(...cell(a));
      const gate = [3, 2, 4].map(cell).find(([x, z]) => g.hasFence(x, z))!;
      if (withGate) g.toggleGate(...gate);
      g.state.res.wood = 0;
      expect(g.tapTree(tree)).toBe(true);
      const v = g.villagers.find((w) => w.task?.type === 'chop')!;
      let climbed = false;
      let through = false;
      run(g, 40, () => {
        if (v.task?.type !== 'chop') return;
        const c = cellAt(v.pos);
        if (g.hasGate(c.x, c.z)) through = true;
        else if (g.hasFence(c.x, c.z)) climbed = true;
      });
      return { climbed, through, chopped: g.state.stats.chop };
    };
    // Ohne Tor steigen sie über die Wand, mit Tor gehen sie hindurch
    const wall = walk(false);
    expect(wall.climbed).toBe(true);
    const open = walk(true);
    expect(open.climbed).toBe(false);
    expect(open.through).toBe(true);
    expect(open.chopped).toBe(wall.chopped);
  });
});

describe('Baumenü', () => {
  it('jedes Gebäude und der Zaun stehen in genau einem Reiter', () => {
    const all = BUILD_CATEGORIES.flatMap((c) => c.entries);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...BUILD_ORDER, 'zaun'].sort());
    for (const type of BUILD_ORDER) expect(categoryOf(type)).toBeDefined();
    expect(categoryOf('zaun')?.id).toBe('wohnen');
  });

  it('Aufgaben für Neubauten nennen ihr Gebäude, und es ist dann schon freigeschaltet', () => {
    let level = 1;
    const withBuild = QUESTS.filter((q) => q.build);
    expect(withBuild.length).toBeGreaterThan(10);
    for (const q of QUESTS) {
      if (q.title.startsWith('Erreiche Level')) level = q.goal;
      // „Baue ein …“ ohne Stufe ist ein Neubau und muss sein Gebäude kennen
      if (/^Baue (ein|eine|einen) /.test(q.title) && !q.title.includes('Stufe')) expect(q.build, q.title).toBeDefined();
      if (!q.build) continue;
      expect(BUILDINGS[q.build].level, q.title).toBeLessThanOrEqual(level);
      expect(categoryOf(q.build), q.title).toBeDefined();
    }
  });

  it('eine Aufgabe zählt, sobald ihr Gebäude gebaut ist', () => {
    const g = newGame();
    const i = QUESTS.findIndex((q) => q.build === 'brunnen');
    const q = QUESTS[i];
    expect(q.progress(g.state)).toBe(0);
    g.state.buildings.push({ id: g.state.nextId++, type: 'brunnen', x: 0, z: 0, start: 0, dur: 1, done: true, level: 1, rot: 0 });
    expect(q.progress(g.state)).toBe(1);
  });
});

describe('Erfahrung und Aufgaben', () => {
  it('meldet einen Level-Aufstieg mit den Freischaltungen', () => {
    const g = newGame();
    g.state.xp = XP_LEVELS[1] - YIELD.xpChop;
    g.tapTree(nearTree());
    run(g, 8);
    expect(g.state.level).toBe(2);
    const up = events.find((e) => e.type === 'levelUp');
    expect(up).toMatchObject({ level: 2 });
    const unlocks = up && up.type === 'levelUp' ? up.unlocks : [];
    expect(unlocks).toContain('Neues Gebäude: Brunnen');
    expect(unlocks).toContain('Aufwertung: Lager Stufe 2');
  });

  it('die erste Aufgabe ist nach drei gehackten Bäumen erfüllt', () => {
    const g = newGame();
    NEAR.slice(0, 3).forEach((p) => g.tapTree(treeAt(p)));
    run(g, 10);
    expect(g.state.stats.chop).toBe(3);
    expect(g.state.quest).toBe(1);
    expect(g.state.xp).toBe(3 * YIELD.xpChop + QUESTS[0].xp);
  });

  it('die Aufgaben führen bis zum letzten Level', () => {
    const levels = QUESTS.filter((q) => q.title.startsWith('Erreiche Level')).map((q) => q.goal);
    expect(levels).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(levels.at(-1)).toBe(XP_LEVELS.length);
    expect(new Set(QUESTS.map((q) => q.title)).size).toBe(QUESTS.length);
    // Nach „Erreiche Level 10“ geht es auf der Weltkarte weiter
    const level10 = QUESTS.findIndex((q) => q.title === 'Erreiche Level 10');
    expect(QUESTS[level10 + 1].title).toBe('Öffne die Weltkarte');
  });

  it('Level-Grenzen steigen und alle Kosten passen ins Lager', () => {
    for (let i = 1; i < XP_LEVELS.length; i++) expect(XP_LEVELS[i]).toBeGreaterThan(XP_LEVELS[i - 1]);
    const lagerAt = (level: number) => 1 + BUILDINGS.lager.upgrades.filter((u) => u.level <= level).length;
    for (const [type, d] of Object.entries(BUILDINGS)) {
      const items = [{ cost: d.cost, level: d.level, cap: EFFECTS.storage[lagerAt(d.level) - 1] }];
      d.upgrades.forEach((u, i) => items.push({ cost: u.cost, level: u.level, cap: type === 'lager' ? EFFECTS.storage[i] : EFFECTS.storage[lagerAt(u.level) - 1] }));
      for (const it of items) {
        for (const [k, v] of Object.entries(it.cost)) {
          // Gold hat keine Obergrenze, kann aber erst mit dem Markt verdient werden
          if (k === 'gold') expect(it.level, `${type}: Gold vor dem Markt`).toBeGreaterThan(BUILDINGS.markt.level);
          else expect(v, `${type} ab Level ${it.level}`).toBeLessThanOrEqual(it.cap);
        }
      }
    }
  });
});

describe('Baumeister', () => {
  it('ein Baumeister wartet am Lager und gehört nicht zu den Bewohnern', () => {
    const g = newGame();
    expect(g.builders).toHaveLength(1);
    expect(g.builders[0].role).toBe('builder');
    expect(g.villagers.every((v) => v.role === 'worker')).toBe(true);
    expect(besides(byType(g, 'lager'), g.builders[0].pos)).toBe(true);
    expect(g.foodPerMinute()).toBe(g.villagers.length * FOOD.perVillagerPerMin);
  });

  it('geht zur Baustelle, hämmert dort und kehrt danach zurück', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'haus');
    expect(g.placeBuilding('haus', x, z)).toBe(true);
    const b = g.state.buildings.at(-1)!;
    const builder = g.builders[0];
    expect(builder.task).toEqual({ type: 'build', building: b.id });
    expect(g.freeVillagers()).toBe(g.villagers.length);
    run(g, 10);
    expect(g.isWorking(builder)).toBe(true);
    expect(besides(b, builder.pos)).toBe(true);
    run(g, BUILDINGS.haus.time);
    expect(b.done).toBe(true);
    expect(builder.task).toBeNull();
    run(g, 15);
    expect(besides(byType(g, 'lager'), builder.pos)).toBe(true);
  });

  it('läuft um Hindernisse herum', () => {
    const g = newGame();
    const [x, z] = freeSpot(g, 'haus');
    g.placeBuilding('haus', x, z);
    run(g, 12, () => {
      const c = cellAt(g.builders[0].pos);
      expect(g.walkable(c.x, c.z)).toBe(true);
    });
  });

  it('kommt auch zum Aufwerten', () => {
    const g = newGame();
    g.state.level = 2;
    g.state.res.wood = 100;
    const lager = byType(g, 'lager');
    expect(g.upgradeBuilding(lager.id)).toBe(true);
    expect(g.builders[0].task).toEqual({ type: 'build', building: lager.id });
  });

  it('steht nach dem Laden gleich wieder an der Baustelle', () => {
    const g = newGame();
    g.placeBuilding('haus', ...freeSpot(g, 'haus'));
    g.save();
    const again = newGame();
    const b = again.state.buildings.at(-1)!;
    expect(again.isWorking(again.builders[0])).toBe(true);
    expect(besides(b, again.builders[0].pos)).toBe(true);
  });

  it('ab Level 3 kommt ein zweiter Baumeister dazu', () => {
    const g = newGame();
    g.state.level = 2;
    g.state.xp = XP_LEVELS[2] - YIELD.xpChop;
    g.tapTree(nearTree());
    run(g, 15);
    expect(g.state.level).toBeGreaterThanOrEqual(3);
    expect(g.builders).toHaveLength(2);
    expect(events.some((e) => e.type === 'villagerAdded' && e.villager.role === 'builder')).toBe(true);
  });
});

describe('Spazieren', () => {
  it('freie Bewohner laufen über die Wege', () => {
    const g = new Game(world, { now: () => clock, random: mulberry32(7), storage });
    const visited = new Set<string>();
    run(g, 60, () => {
      for (const v of g.villagers) {
        const c = cellAt(v.pos);
        if (g.hasPath(c.x, c.z)) visited.add(`${c.x},${c.z}`);
      }
    });
    // Sie kommen über (fast) alle Wegfelder des Startdorfs
    expect(visited.size).toBeGreaterThanOrEqual(g.state.paths.length - 2);
    expect(IDLE.strollChance).toBeGreaterThan(0);
  });

  it('ohne Wege bleiben sie vor ihrem Haus', () => {
    const g = newGame();
    for (const [x, z] of [...g.state.paths]) g.removePath(x, z);
    run(g, 30);
    for (const v of g.villagers) expect(besides(g.getBuilding(v.house)!, v.pos)).toBe(true);
  });
});

describe('Verschieben', () => {
  it('ein Wohnhaus zieht um, seine Bewohner gehen mit', () => {
    const g = newGame();
    const house = byType(g, 'haus');
    const [ox, oz] = [house.x, house.z];
    const [x, z] = freeSpot(g, 'haus');
    expect(g.moveBuilding(house.id, x, z)).toBe(true);
    expect([house.x, house.z]).toEqual([x, z]);
    expect(g.buildingIdAt(ox, oz)).toBe(0);
    expect(g.buildingIdAt(x, z)).toBe(house.id);
    expect(events.some((e) => e.type === 'buildingMoved')).toBe(true);
    // Ohne Wege, damit niemand spazieren geht
    for (const [px, pz] of [...g.state.paths]) g.removePath(px, pz);
    run(g, 30);
    for (const v of g.villagers.filter((v) => v.house === house.id)) expect(besides(house, v.pos)).toBe(true);
  });

  it('nicht auf belegte Felder, aber auf die eigenen', () => {
    const g = newGame();
    const field = byType(g, 'feld');
    const house = byType(g, 'haus');
    expect(g.moveBuilding(field.id, house.x, house.z)).toBe(false);
    expect(toasts().at(-1)).toBe('Hier ist kein Platz.');
    // Ein Feld weiter: überlappt nur mit sich selbst
    const free = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => g.canMove(field.id, field.x + dx, field.z + dz));
    expect(free).toBeDefined();
    expect(g.moveBuilding(field.id, field.x + free![0], field.z + free![1])).toBe(true);
  });

  it('eine Baustelle verschieben: Bauzeit läuft weiter, der Baumeister folgt', () => {
    const g = newGame();
    g.placeBuilding('haus', ...freeSpot(g, 'haus'));
    const b = g.state.buildings.at(-1)!;
    const end = b.start + b.dur * 1000;
    run(g, 10);
    const [x, z] = freeSpot(g, 'haus');
    expect(g.moveBuilding(b.id, x, z)).toBe(true);
    expect(g.builders[0].route.length).toBeGreaterThan(0);
    run(g, 10);
    expect(besides(b, g.builders[0].pos)).toBe(true);
    expect(g.isWorking(g.builders[0])).toBe(true);
    run(g, (end - clock) / 1000 + 0.1);
    expect(b.done).toBe(true);
  });

  it('wer beim Ernten ist, geht zum neuen Platz des Feldes', () => {
    const g = newGame();
    const field = byType(g, 'feld');
    run(g, 9);
    expect(g.tapBuilding(field.id)).toBe(true);
    const worker = g.villagers.find((v) => v.task)!;
    run(g, 1);
    const [x, z] = freeSpot(g, 'feld');
    g.moveBuilding(field.id, x, z);
    run(g, 20);
    expect(worker.task).toBeNull();
    expect(g.state.stats.harvest).toBe(1);
  });

  it('ein Weg lässt sich verlegen, ohne Holz zu kosten', () => {
    const g = newGame();
    const [fx, fz] = g.state.paths[0];
    const [tx, tz] = freeSpot(g, 'haus');
    const wood = g.state.res.wood;
    const n = g.state.paths.length;
    const house = byType(g, 'haus');
    expect(g.movePath(fx, fz, house.x, house.z)).toBe(false);
    expect(g.movePath(fx, fz, tx, tz)).toBe(true);
    expect(g.hasPath(fx, fz)).toBe(false);
    expect(g.hasPath(tx, tz)).toBe(true);
    expect(g.state.paths).toHaveLength(n);
    expect(g.state.res.wood).toBe(wood);
  });
});

describe('Drehen', () => {
  it('ein Lager (2 × 1) wird gedreht zu 1 × 2', () => {
    const g = newGame();
    const lager = byType(g, 'lager');
    const [x, z] = [lager.x, lager.z];
    expect(g.rotateBuilding(lager.id)).toBe(true);
    expect(lager.rot).toBe(1);
    expect(g.dims(lager)).toEqual({ w: 1, h: 2 });
    // Belegt jetzt zwei Felder übereinander statt nebeneinander
    expect(g.buildingIdAt(lager.x, lager.z)).toBe(lager.id);
    expect(g.buildingIdAt(lager.x, lager.z + 1)).toBe(lager.id);
    expect(g.buildingIdAt(lager.x + 1, lager.z)).toBe(0);
    expect(events.some((e) => e.type === 'buildingMoved')).toBe(true);
    for (let i = 0; i < 3; i++) g.rotateBuilding(lager.id);
    expect(lager.rot).toBe(0);
    expect(g.dims(lager)).toEqual({ w: 2, h: 1 });
    expect(Math.hypot(lager.x - x, lager.z - z)).toBeLessThanOrEqual(Math.SQRT2);
  });

  it('ein Wohnhaus dreht sich auf der Stelle, die Bewohner warten vor der neuen Tür', () => {
    const g = newGame();
    const house = byType(g, 'haus');
    const [x, z] = [house.x, house.z];
    // Nur ein Weg vor der neuen Tür, damit das Haus weiter an einem Weg steht
    for (const [px, pz] of [...g.state.paths]) g.removePath(px, pz);
    expect(g.addPath(x + 1, z)).toBe('added');
    // Drei Vierteldrehungen: Tür nach Osten
    for (let i = 0; i < 3; i++) g.rotateBuilding(house.id);
    expect([house.x, house.z, house.rot]).toEqual([x, z, 3]);
    run(g, 20);
    for (const v of g.villagers.filter((v) => v.house === house.id)) expect(cellAt(v.pos)).toEqual({ x: x + 1, z });
  });

  it('ohne Platz wird nicht gedreht', () => {
    const g = newGame();
    const lager = byType(g, 'lager');
    // Rundherum zubauen: alle Nachbarfelder sind belegt oder Wege
    g.state.res.wood = 150;
    for (let i = lager.x - 1; i <= lager.x + 2; i++) for (let j = lager.z - 1; j <= lager.z + 1; j++) g.addPath(i, j);
    expect(g.rotateBuilding(lager.id)).toBe(false);
    expect(lager.rot).toBe(0);
    expect(toasts().at(-1)).toBe('Zum Drehen ist hier zu wenig Platz.');
  });

  it('beim Bauen zählt die gedrehte Grundfläche', () => {
    const g = newGame();
    // Ein Platz, an dem ein Lager nur gedreht (1 × 2) passt
    let spot: [number, number] | null = null;
    for (let x = 6; x < 22 && !spot; x++) for (let z = 6; z < 22 && !spot; z++) if (g.canPlace('lager', x, z, 1) && !g.canPlace('lager', x, z, 0)) spot = [x, z];
    expect(spot).not.toBeNull();
    const [x, z] = spot!;
    expect(g.tileFree(x, z + 1)).toBe(true);
    expect(g.tileFree(x + 1, z)).toBe(false);
  });

  it('die Drehung wird gespeichert', () => {
    const g = newGame();
    g.state.level = BUILDINGS.saege.level;
    g.state.res.wood = 150;
    expect(g.placeBuilding('saege', ...freeSpot(g, 'saege'), 3)).toBe(true);
    g.save();
    expect(newGame().state.buildings.at(-1)!.rot).toBe(3);
  });
});

describe('Gehtempo', () => {
  it('zur Arbeit zügig, ohne Auftrag gemütlich', () => {
    expect(TIMING.walkWork).toBeGreaterThan(TIMING.walkIdle);
    const g = new Game(world, { now: () => clock, random: mulberry32(3), storage });
    const last = new Map<number, { x: number; z: number }>();
    let fastestIdle = 0;
    let fastestWork = 0;
    g.tapTree(nearTree());
    run(g, 12, () => {
      for (const v of g.villagers) {
        const p = last.get(v.id);
        if (p) {
          const speed = Math.hypot(v.pos.x - p.x, v.pos.z - p.z) / 0.05;
          if (v.task) fastestWork = Math.max(fastestWork, speed);
          else fastestIdle = Math.max(fastestIdle, speed);
        }
        last.set(v.id, { ...v.pos });
      }
    });
    expect(fastestWork).toBeGreaterThanOrEqual(TIMING.walkWork * 0.99);
    expect(fastestIdle).toBeGreaterThan(0);
    expect(fastestIdle).toBeLessThanOrEqual(TIMING.walkIdle * TIMING.pathBonus + 0.01);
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

  it('Bauten und Aufwertungen laufen weiter, während das Spiel geschlossen ist', () => {
    const g = newGame();
    g.state.level = 2;
    g.state.res.wood = 100;
    g.upgradeBuilding(byType(g, 'lager').id);
    g.save();
    clock += 2 * 60_000;
    const later = newGame();
    later.update(0.016);
    expect(byType(later, 'lager').level).toBe(2);
  });

  it('übernimmt einen Spielstand der Version 0.1', () => {
    const v1 = {
      v: 1,
      res: { wood: 90, food: 40, stone: 0, gold: 0 },
      xp: 100,
      level: 4,
      nextId: 4,
      buildings: [
        { id: 1, type: 'haus', x: 12, z: 12, start: 0, dur: 20, done: true },
        { id: 2, type: 'haus', x: 15, z: 12, start: 0, dur: 20, done: true },
        { id: 3, type: 'feld', x: 14, z: 15, start: 0, dur: 8, done: true, planted: clock },
      ],
      paths: [[13, 13]],
      trees: {},
      stats: { chop: 12, harvest: 9, path: 6, built: { feld: 1, haus: 1 } },
      quest: 6,
    };
    storage.setItem(SAVE_KEY, JSON.stringify(v1));
    const g = newGame();
    expect(g.state.v).toBe(2);
    expect(g.state.level).toBe(4);
    expect(g.state.xp).toBe(XP_LEVELS[3]);
    expect(g.state.buildings.every((b) => b.level === 1)).toBe(true);
    expect(g.state.buildings.every((b) => b.rot === 0)).toBe(true);
    expect(g.state.stats.mine).toBe(0);
    // Erledigte Aufgaben werden übersprungen, die nächste offene ist dran
    expect(g.currentQuest()?.title).toBe('Baue das Lager auf Stufe 2 aus');
    // Das neue Lager gibt es geschenkt, am Platz aus dem Startdorf
    const lager = byType(g, 'lager');
    expect([lager.x, lager.z, lager.done, lager.level]).toEqual([11, 15, true, 1]);
    expect(g.buildingIdAt(11, 15)).toBe(lager.id);
    expect(g.capacity('wood')).toBe(EFFECTS.storage[0]);
  });

  it('Spielstände von vor dem Markt zeigen weiter auf die richtige Aufgabe', () => {
    const at = QUEST_INSERTS[0].at;
    const load = (quest: number, qv?: number) => {
      const old: any = { ...newGame().state, quest };
      delete old.qv;
      delete old.surplus;
      delete old.stats.gold;
      if (qv !== undefined) old.qv = qv;
      storage.setItem(SAVE_KEY, JSON.stringify(old));
      return newGame();
    };
    // Vor der Einfügestelle ändert sich nichts
    expect(load(5).state.quest).toBe(5);
    // Genau an der Stelle: Die neuen Aufgaben kommen als Nächstes
    expect(load(at).currentQuest()?.title).toBe('Baue einen Markt');
    // Schon weiter: dieselbe Aufgabe wie vorher
    const later = load(at + 1);
    expect(later.currentQuest()?.title).toBe('Baue das Lager auf Stufe 3 aus');
    expect(later.state.qv).toBe(QUEST_VERSION);
    expect(later.state.stats.gold).toBe(0);
    expect(later.state.surplus).toEqual({});
    // Ein neuer Spielstand wird nicht noch einmal verschoben
    expect(load(at + 3, QUEST_VERSION).state.quest).toBe(at + 3);
  });

  it('Spielstände aus Version 0.0.5 zeigen auf die richtige Aufgabe', () => {
    const load = (quest: number) => {
      const old: any = { ...newGame().state, quest, qv: 2 };
      storage.setItem(SAVE_KEY, JSON.stringify(old));
      return newGame().currentQuest()?.title;
    };
    // In 0.0.5: 22 = Erreiche Level 5, 23 = Sägewerk Stufe 2, 26 = Erreiche Level 6, 27 = Feld Stufe 3, 28 = Lager Stufe 4
    expect(load(22)).toBe('Erreiche Level 5');
    expect(load(23)).toBe('Baue eine Bäckerei');
    expect(load(24)).toBe('Werte den Brunnen auf Stufe 2 auf');
    expect(load(26)).toBe('Erreiche Level 6');
    expect(load(27)).toBe('Baue eine Schmiede');
    expect(load(28)).toBe('Baue das Lager auf Stufe 4 aus');
  });

  it('übernimmt den Spielstand aus dem ersten Prototyp', () => {
    storage.setItem(LEGACY_SAVE_KEY, JSON.stringify({ v: 1, wood: 99, food: 5, stone: 0, gold: 0, xp: 40, level: 2, nextId: 2, buildings: [{ id: 1, type: 'haus', x: 12, z: 12, start: 0, dur: 20, done: true }], paths: [], trees: {}, stats: { chop: 1, harvest: 0, path: 0, built: {} }, quest: 1 }));
    const g = newGame();
    expect(g.state.res.wood).toBe(99);
    expect(g.state.level).toBe(2);
    expect(g.villagers).toHaveLength(2);
    expect(g.countOf('lager')).toBe(1);
  });

  it('ein kaputter Spielstand startet ein neues Spiel', () => {
    storage.setItem(SAVE_KEY, '{kaputt');
    const g = newGame();
    expect(g.state.buildings).toHaveLength(4);
  });

  it('Neustart setzt alles zurück', () => {
    const g = newGame();
    g.placeBuilding('feld', ...freeSpot(g, 'feld'));
    g.reset();
    expect(g.state.buildings).toHaveLength(4);
    expect(g.state.res).toEqual(START_RESOURCES);
    expect(g.villagers).toHaveLength(4);
    expect(events.some((e) => e.type === 'reset')).toBe(true);
  });
});

describe('Zeitangaben', () => {
  it('formatiert Uhrzeit und Dauer', () => {
    expect(formatClock(83_000)).toBe('1:23');
    expect(formatClock(-5)).toBe('0:00');
    expect(formatDuration(20)).toBe('20 Sek.');
    expect(formatDuration(33.75)).toBe('34 Sek.');
    expect(formatDuration(90)).toBe('1 Min. 30 Sek.');
    expect(formatDuration(300)).toBe('5 Min.');
    expect(formatDuration(2700)).toBe('45 Min.');
    expect(formatDuration(5400)).toBe('1,5 Std.');
  });
});

/** Baustelle sofort fertig */
function finish(g: Game, b: BuildingData): void {
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
}

describe('Höchstzahl je Level', () => {
  it('auf Level 1 höchstens 3 Wohnhäuser und 2 Felder', () => {
    const g = newGame();
    Object.assign(g.state.res, { wood: 140, food: 100 });
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    finish(g, g.state.buildings[g.state.buildings.length - 1]);
    expect(g.buildBlocker('haus')?.short).toBe('Mehr ab Level 2');
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(false);
    expect(toasts().at(-1)).toBe('Auf Level 1 kannst du höchstens 3 Wohnhäuser haben. Ab Level 2 darfst du mehr bauen. Werte deine Wohnhäuser auf, dann passen mehr Bewohner hinein.');
    expect(g.placeBuilding('feld', ...freeSpot(g, 'feld'))).toBe(true);
    expect(g.buildBlocker('feld')?.short).toBe('Mehr ab Level 2');
  });

  it('Baustellen zählen mit', () => {
    const g = newGame();
    g.state.level = 3;
    Object.assign(g.state.res, { wood: 140, food: 100 });
    expect(limitFor('haus', 3)).toBe(4);
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    expect(g.buildBlocker('haus')?.short).toBe('Mehr ab Level 4');
  });

  it('auf Level 10 ist Schluss', () => {
    const g = newGame();
    g.state.level = 10;
    for (let i = g.countOf('feld'); i < (limitFor('feld', 10) ?? 0); i++) g.state.buildings.push({ ...byType(g, 'feld'), id: 900 + i });
    expect(g.buildBlocker('feld')?.short).toBe('Höchstzahl erreicht');
  });

  it('der Level-Aufstieg nennt die neue Höchstzahl', () => {
    const g = newGame();
    expect(g.unlocksFor(2)).toEqual(expect.arrayContaining(['Jetzt bis zu 4 Wohnhäuser', 'Jetzt bis zu 3 Felder']));
    expect(g.unlocksFor(3).some((t) => t.startsWith('Jetzt bis zu'))).toBe(false);
  });

  it('alte Spielstände behalten alle Gebäude, auch über der Höchstzahl', () => {
    const g = newGame();
    for (let i = 0; i < 4; i++) g.state.buildings.push({ ...byType(g, 'haus'), id: 900 + i, x: 2 + i, z: 2 });
    g.save();
    const loaded = newGame();
    expect(loaded.countOf('haus')).toBe(6);
    expect(loaded.buildBlocker('haus')).not.toBeNull();
  });

  it('jede Aufgabe bleibt mit der Höchstzahl machbar', () => {
    // Level, auf dem eine Aufgabe gestellt wird
    let level = 1;
    for (const q of QUESTS) {
      const reach = /^Erreiche Level (\d+)$/.exec(q.title);
      if (reach) {
        level = Number(reach[1]);
        continue;
      }
      const people = /^Habe (\d+) Bewohner$/.exec(q.title);
      if (people) {
        // Beste Hausstufe, die es auf diesem Level schon gibt
        const stufe = 1 + BUILDINGS.haus.upgrades.filter((u) => u.level <= level).length;
        const most = (limitFor('haus', level) ?? 0) * EFFECTS.houseVillagers[stufe - 1];
        expect(most, q.title).toBeGreaterThanOrEqual(Number(people[1]));
      }
      const fields = /^Habe (\d+) Felder$/.exec(q.title);
      if (fields) expect(limitFor('feld', level) ?? 0, q.title).toBeGreaterThanOrEqual(Number(fields[1]));
    }
    // Die Höchstzahl wächst nie rückwärts
    for (const values of Object.values(LIMITS)) for (let i = 1; i < values!.length; i++) expect(values![i]).toBeGreaterThanOrEqual(values![i - 1]);
  });
});

describe('Abreißen', () => {
  it('eine Baustelle gibt alle Kosten zurück', () => {
    const g = newGame();
    Object.assign(g.state.res, { wood: 100, food: 100 });
    expect(g.placeBuilding('haus', ...freeSpot(g, 'haus'))).toBe(true);
    const b = g.state.buildings[g.state.buildings.length - 1];
    expect(g.refundOf(b)).toEqual(BUILDINGS.haus.cost);
    expect(g.demolish(b.id)).toBe(true);
    expect(g.getBuilding(b.id)).toBeUndefined();
    expect(g.state.res).toMatchObject({ wood: 100, food: 100 });
    expect(toasts().at(-1)).toBe('Bau abgebrochen: Wohnhaus. Zurück: 30 Holz · 15 Nahrung.');
    // Der Baumeister ist wieder frei, der Platz auch
    run(g, 1);
    expect(g.activeBuilds()).toBe(0);
    expect(g.tileFree(b.x, b.z)).toBe(true);
    expect(events.some((e) => e.type === 'buildingRemoved' && e.building.id === b.id)).toBe(true);
  });

  it('ein fertiges Gebäude gibt die Hälfte zurück, mit Aufwertungen', () => {
    const g = newGame();
    const saw = addDone(g, 'saege');
    saw.level = 2;
    const spent = BUILDINGS.saege.cost.wood! + BUILDINGS.saege.upgrades[0].cost.wood!;
    expect(g.refundOf(saw).wood).toBe(Math.floor(spent * DEMOLISH.refund));
    const wood = g.state.res.wood;
    expect(g.demolish(saw.id)).toBe(true);
    expect(g.state.res.wood).toBe(wood + Math.floor(spent * DEMOLISH.refund));
  });

  it('eine laufende Aufwertung gibt es ganz zurück', () => {
    const g = newGame();
    const saw = addDone(g, 'saege');
    expect(g.upgradeBuilding(saw.id)).toBe(true);
    const up = BUILDINGS.saege.upgrades[0].cost;
    expect(g.refundOf(saw).wood).toBe(Math.floor(BUILDINGS.saege.cost.wood! * DEMOLISH.refund) + up.wood!);
  });

  it('Lager, letztes Wohnhaus und letztes Feld bleiben stehen', () => {
    const g = newGame();
    expect(g.demolish(byType(g, 'lager').id)).toBe(false);
    expect(g.demolishBlocker(byType(g, 'feld'))?.short).toBe('Letztes Feld');
    const houses = g.state.buildings.filter((b) => b.type === 'haus');
    expect(g.demolishBlocker(houses[0])).toBeNull();
    expect(g.demolish(houses[0].id)).toBe(true);
    expect(g.demolishBlocker(houses[1])?.short).toBe('Letztes Wohnhaus');
    expect(g.countOf('lager')).toBe(1);
  });

  it('die Bewohner eines abgerissenen Hauses ziehen fort', () => {
    const g = newGame();
    const house = g.state.buildings.filter((b) => b.type === 'haus')[0];
    const residents = g.villagers.filter((v) => v.house === house.id).length;
    expect(residents).toBeGreaterThan(0);
    const before = g.villagers.length;
    expect(g.demolish(house.id)).toBe(true);
    expect(g.villagers).toHaveLength(before - residents);
    expect(g.leavers).toHaveLength(residents);
    expect(toasts().at(-1)).toContain('Die Bewohner sind fortgezogen.');
    run(g, 60);
    expect(g.leavers).toHaveLength(0);
    // Nach dem Laden kommen sie nicht wieder
    g.save();
    expect(newGame().villagers).toHaveLength(before - residents);
  });

  it('wer an einem abgerissenen Feld erntet, hört auf', () => {
    const g = newGame();
    const field = byType(g, 'feld');
    const other = addDone(g, 'feld');
    other.planted = clock - 1e9;
    run(g, 0.1);
    expect(g.tapBuilding(other.id)).toBe(true);
    const worker = g.villagers.find((v) => v.task?.type === 'harvest');
    expect(worker).toBeDefined();
    expect(g.demolish(other.id)).toBe(true);
    expect(worker!.task).toBeNull();
    expect(g.isFieldBusy(other.id)).toBe(false);
    expect(g.getBuilding(field.id)).toBeDefined();
  });
});

describe('Zu Hause', () => {
  it('freie Bewohner gehen eine Weile ins Haus und kommen wieder heraus', () => {
    // Zufall klein: Der Bewohner entscheidet sich fürs Haus
    const g = newGame(() => 0.1);
    let seenInside = false;
    let seenOutAgain = false;
    run(g, 40, () => {
      const v = g.villagers[0];
      if (v.inside) seenInside = true;
      else if (seenInside) seenOutAgain = true;
    });
    expect(seenInside).toBe(true);
    const v = g.villagers[0];
    expect(g.insideCount(v.house)).toBeGreaterThanOrEqual(v.inside ? 1 : 0);
    run(g, IDLE.homeMaxMs / 1000);
    expect(seenOutAgain || !g.villagers[0].inside).toBe(true);
  });

  it('ein Auftrag holt einen Bewohner sofort aus dem Haus', () => {
    const g = newGame(() => 0.1);
    run(g, 30);
    const inside = g.villagers.filter((v) => v.inside);
    expect(inside.length).toBeGreaterThan(0);
    // Alle anderen beschäftigen, damit einer von drinnen los muss
    for (const v of g.villagers) if (!v.inside) v.task = { type: 'chop', tree: -1 };
    const tree = nearTree();
    expect(g.tapTree(tree), toasts().at(-1)).toBe(true);
    const worker = g.villagers.find((v) => v.task?.type === 'chop' && v.task.tree === tree)!;
    expect(worker.inside).toBe(false);
    run(g, 0.1);
    expect(worker.walking).toBe(true);
  });

  it('wer drinnen ist, zieht beim Verschieben mit um', () => {
    const g = newGame(() => 0.1);
    run(g, 30);
    const v = g.villagers.find((w) => w.inside)!;
    expect(v).toBeDefined();
    const house = g.getBuilding(v.house)!;
    let moved = false;
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 0], [0, 3]]) {
      if (g.canMove(house.id, house.x + dx, house.z + dz)) {
        moved = g.moveBuilding(house.id, house.x + dx, house.z + dz);
        break;
      }
    }
    expect(moved).toBe(true);
    expect(v.inside).toBe(true);
    const door = g.centerOf(house);
    expect(Math.hypot(v.pos.x - door.x, v.pos.z - door.z)).toBeLessThan(1.6);
  });
});

describe('Kaserne und Soldaten', () => {
  /** Kaserne fertig, genug Rohstoffe; optional mit Übungsplatz */
  function army(g: Game, ground = false): { k: BuildingData; u?: BuildingData } {
    const k = addDone(g, 'kaserne');
    const u = ground ? addDone(g, 'uebungsplatz') : undefined;
    return { k, u };
  }
  /** Ausbildung sofort beenden */
  function train(g: Game, k: BuildingData): void {
    expect(g.trainSoldier(k.id)).toBe(true);
    k.training!.start -= 1e9;
    run(g, 0.1);
    expect(k.training).toBeUndefined();
  }

  it('Kaserne ab Level 8, Übungsplatz braucht eine Kaserne, höchstens zwei Übungsplätze', () => {
    const g = newGame();
    g.state.level = 7;
    expect(g.buildBlocker('kaserne')?.short).toBe('ab Level 8');
    g.state.level = 8;
    expect(g.buildBlocker('uebungsplatz')?.short).toBe('Braucht Kaserne');
    addDone(g, 'kaserne');
    expect(g.buildBlocker('kaserne')?.short).toBe('Schon vorhanden');
    expect(g.buildBlocker('uebungsplatz')).toBeNull();
    addDone(g, 'uebungsplatz');
    addDone(g, 'uebungsplatz');
    expect(g.buildBlocker('uebungsplatz')?.short).toBe('Höchstzahl erreicht');
    expect(g.buildBlocker('uebungsplatz')?.long).toBe('Übungsplätze: Davon kannst du nur 2 bauen. Werte sie stattdessen auf.');
  });

  it('ein Bewohner geht zur Kaserne und kommt nach der Ausbildung als Soldat heraus', () => {
    const g = newGame();
    const { k } = army(g);
    const res = { ...g.state.res };
    const total = villagerTotal(g.state);
    expect(g.villagers).toHaveLength(4);
    expect(g.trainSoldier(k.id)).toBe(true);
    expect(g.state.res.wood).toBe(res.wood - ARMY.cost.wood!);
    expect(g.state.res.gold).toBe(res.gold - ARMY.cost.gold!);
    expect(g.villagers).toHaveLength(3);
    expect(g.recruits).toHaveLength(1);
    expect(k.training).toBeDefined();
    // Nur einer gleichzeitig
    expect(g.trainBlocker(k)?.short).toBe('Ausbildung läuft');
    // Er läuft zur Kaserne und verschwindet dort
    run(g, 20);
    expect(g.recruits).toHaveLength(0);
    expect(events.some((e) => e.type === 'villagerRemoved')).toBe(true);
    expect(g.trainProgress(k)).toBeGreaterThan(0);
    run(g, ARMY.trainMs[0] / 1000 - 19);
    expect(k.training).toBeUndefined();
    expect(g.soldiers).toHaveLength(1);
    expect(g.state.army).toHaveLength(1);
    expect(g.state.stats.recruited).toBe(1);
    expect(g.soldiers[0].role).toBe('soldier');
    expect(g.soldiers[0].rank).toBe(0);
    // Er gehört weiter zum Dorf und isst mit
    expect(villagerTotal(g.state)).toBe(total);
    expect(g.foodPerMinute()).toBe(4 * FOOD.perVillagerPerMin);
    // Mit Namen: als „neuer Krieger“ oder „neue Kriegerin“
    expect(toasts().some((t) => /^\S+ ist als neuer? Krieger(in)? fertig ausgebildet!/.test(t))).toBe(true);
  });

  it('mindestens zwei Bewohner arbeiten weiter, die Kaserne hat nur begrenzt Platz', () => {
    const g = newGame();
    const { k } = army(g);
    train(g, k);
    train(g, k);
    expect(g.villagers).toHaveLength(ARMY.minWorkers);
    expect(g.trainBlocker(k)?.short).toBe('Zu wenig Bewohner');
    expect(g.trainSoldier(k.id)).toBe(false);
    for (let i = 0; i < 3; i++) addDone(g, 'haus');
    train(g, k);
    train(g, k);
    expect(g.state.army).toHaveLength(ARMY.capacity[0]);
    expect(g.trainBlocker(k)?.short).toBe('Kaserne voll');
    expect(g.trainBlocker(k)?.long).toContain('Werte sie auf');
    k.level = 2;
    expect(g.armyCapacity()).toBe(ARMY.capacity[1]);
    expect(g.trainBlocker(k)).toBeNull();
  });

  it('ohne Ausrüstung keine Ausbildung', () => {
    const g = newGame();
    const { k } = army(g);
    g.state.res.gold = 0;
    expect(g.trainBlocker(k)?.short).toBe('Fehlt: 5 Gold');
    expect(g.trainSoldier(k.id)).toBe(false);
    expect(g.villagers).toHaveLength(4);
  });

  it('die Ausbildung läuft auch bei geschlossener App weiter', () => {
    const g = newGame();
    const { k } = army(g);
    expect(g.trainSoldier(k.id)).toBe(true);
    g.save();
    // Neu geladen: Der Rekrut ist kein Bewohner mehr, der Soldat noch nicht fertig
    const again = newGame();
    expect(again.villagers).toHaveLength(3);
    expect(again.soldiers).toHaveLength(0);
    clock += ARMY.trainMs[0];
    run(again, 0.1);
    expect(again.soldiers).toHaveLength(1);
    expect(again.villagers).toHaveLength(3);
    // Und noch einmal geladen: Der Soldat wohnt in der Kaserne
    again.save();
    const third = newGame();
    expect(third.soldiers).toHaveLength(1);
    expect(third.villagers).toHaveLength(3);
    expect(third.state.army[0].house).toBe(again.state.army[0].house);
  });

  it('Soldaten üben auf dem Übungsplatz und werden dann gegen Gold befördert', () => {
    const g = newGame();
    const { k, u } = army(g, true);
    train(g, k);
    const v = g.soldiers[0];
    const sol = g.state.army[0];
    let onGround = false;
    run(g, 60, () => {
      if (g.isWorking(v) && v.task?.type === 'drill') {
        const c = cellAt(v.pos);
        onGround ||= c.x >= u!.x && c.x < u!.x + 2 && c.z >= u!.z && c.z < u!.z + 2;
      }
    });
    // Er steht beim Üben auf dem Platz, nicht daneben
    expect(onGround).toBe(true);
    expect(sol.drills).toBeGreaterThanOrEqual(1);
    expect(g.state.stats.drill).toBe(sol.drills);
    // Kurz vor der Beförderung
    sol.drills = RANKS[1].drills - 1;
    const before = events.length;
    run(g, 60);
    // Er steigt nicht von selbst auf: Er ist bereit, und mehr Übungen zählen nicht
    expect(sol.drills).toBe(RANKS[1].drills);
    expect(sol.rank).toBe(0);
    expect(v.ready).toBe(true);
    expect(g.soldierReady(sol)).toBe(true);
    expect(g.readySoldiers()).toEqual([sol]);
    expect(events.slice(before).some((e) => e.type === 'soldierPromoted')).toBe(true);
    const er = sol.f ? 'sie' : 'ihn';
    const to = sol.f ? 'zur Kämpferin' : 'zum Kämpfer';
    expect(toasts()).toContain(`${sol.name} hat genug geübt: In der Kaserne kannst du ${er} für ${PROMOTION.troop[0]} Gold ${to} befördern.`);
    expect(g.figureInfo(v.id)?.progress).toEqual({ value: 1, text: `Bereit: ${sol.f ? 'Kämpferin' : 'Kämpfer'} für ${PROMOTION.troop[0]} Gold`, ready: true });
    // Wer bereit ist, übt nicht weiter
    run(g, 30);
    expect(v.task).toBeNull();
    expect(sol.drills).toBe(RANKS[1].drills);
    expect(g.armyPower()).toBe(RANKS[0].power);
    // Ohne Gold geht es nicht
    g.state.res.gold = PROMOTION.troop[0] - 1;
    expect(g.promoteSoldierBlocker(sol)?.short).toBe('Fehlt: 1 Gold');
    expect(g.promoteSoldier(sol.id)).toBe(false);
    g.state.res.gold = PROMOTION.troop[0] + 5;
    expect(g.promoteSoldierBlocker(sol)).toBeNull();
    expect(g.promoteSoldier(sol.id)).toBe(true);
    expect(g.state.res.gold).toBe(5);
    expect(sol.rank).toBe(1);
    expect(v.rank).toBe(1);
    expect(v.ready).toBe(false);
    expect(g.state.stats.ranked).toBe(1);
    expect(toasts().at(-1)).toBe(`${sol.name} wurde ${to} befördert!`);
    expect(g.armyPower()).toBe(RANKS[1].power);
    // Danach übt er weiter, für den nächsten Rang
    expect(g.promoteSoldierBlocker(sol)?.short).toBe(`Noch ${RANKS[2].drills - RANKS[1].drills} Übungen`);
    run(g, 90);
    expect(sol.drills).toBeGreaterThan(RANKS[1].drills);
    // Rang und Übungen bleiben beim Neuladen
    g.save();
    const loaded = newGame();
    expect(loaded.state.army[0].rank).toBe(1);
    expect(loaded.soldiers[0].rank).toBe(1);
  });

  it('Veteranen haben ausgelernt, hungrige Soldaten üben nicht', () => {
    const g = newGame();
    const { k } = army(g, true);
    train(g, k);
    train(g, k);
    const [a, b] = g.soldiers;
    g.state.army[0].drills = RANKS[2].drills;
    g.state.army[0].rank = 2;
    a.rank = 2;
    g.state.res.food = 0;
    run(g, 5);
    expect(g.soldiers.every((v) => !v.task)).toBe(true);
    g.state.res.food = 400;
    run(g, 2);
    expect(a.task).toBeNull();
    expect(b.task?.type).toBe('drill');
  });

  it('auf einem Übungsplatz üben nur so viele, wie Plätze da sind', () => {
    const g = newGame();
    const { k, u } = army(g, true);
    for (let i = 0; i < 3; i++) addDone(g, 'haus');
    for (let i = 0; i < 4; i++) train(g, k);
    run(g, 2);
    expect(g.drillersAt(u!.id)).toBe(ARMY.drillSpots[0]);
    const spots = g.soldiers.filter((v) => v.task?.type === 'drill').map((v) => (v.task?.type === 'drill' ? v.task.spot : -1));
    expect(new Set(spots).size).toBe(spots.length);
    u!.level = 2;
    run(g, 2);
    expect(g.drillersAt(u!.id)).toBe(ARMY.drillSpots[1]);
  });

  it('ein entlassener Soldat arbeitet wieder als Bewohner', () => {
    const g = newGame();
    const { k } = army(g);
    train(g, k);
    expect(g.villagers).toHaveLength(3);
    const { name, f } = g.state.army[0];
    expect(g.dismissSoldier(k.id)).toBe(true);
    expect(g.soldiers).toHaveLength(0);
    expect(g.state.army).toHaveLength(0);
    expect(g.villagers).toHaveLength(4);
    // Der Name bleibt: Aus dem Rekruten wird wieder ein Helfer mit demselben Namen
    expect(toasts().at(-1)).toBe(f ? `Rekrutin ${name} entlassen. Sie hilft wieder im Dorf.` : `Rekrut ${name} entlassen. Er hilft wieder im Dorf.`);
    expect(g.personOf(g.villagers[3])?.name).toBe(name);
    expect(g.state.people.filter((p) => p.name === name)).toHaveLength(1);
    expect(g.dismissSoldier(k.id)).toBe(false);
  });

  it('ist sein Wohnhaus abgerissen, zieht ein entlassener Soldat fort', () => {
    const g = newGame();
    const { k } = army(g);
    addDone(g, 'haus');
    train(g, k);
    const house = g.getBuilding(g.state.army[0].house)!;
    expect(g.demolish(house.id)).toBe(true);
    expect(g.state.army[0].house).toBe(0);
    const workers = g.villagers.length;
    expect(g.dismissSoldier(k.id)).toBe(true);
    expect(g.villagers).toHaveLength(workers);
    expect(g.leavers.length).toBeGreaterThan(0);
    expect(toasts().at(-1)).toMatch(/zieht (er|sie) fort/);
  });

  it('die Kaserne lässt sich erst abreißen, wenn keine Soldaten mehr darin wohnen', () => {
    const g = newGame();
    const { k } = army(g);
    expect(g.trainSoldier(k.id)).toBe(true);
    expect(g.demolishBlocker(k)?.short).toBe('Ausbildung läuft');
    k.training!.start -= 1e9;
    run(g, 0.1);
    expect(g.demolishBlocker(k)?.short).toBe('Soldaten wohnen hier');
    expect(g.demolish(k.id)).toBe(false);
    g.dismissSoldier(k.id);
    expect(g.demolishBlocker(k)).toBeNull();
    expect(g.demolish(k.id)).toBe(true);
  });

  it('wird der Übungsplatz verschoben, gehen die Soldaten mit', () => {
    const g = newGame();
    const { k, u } = army(g, true);
    train(g, k);
    const v = g.soldiers[0];
    run(g, 1);
    expect(v.task?.type).toBe('drill');
    const [x, z] = freeSpot(g, 'uebungsplatz');
    expect(g.moveBuilding(u!.id, x, z)).toBe(true);
    let arrived = false;
    run(g, 30, () => {
      if (g.isWorking(v)) {
        const c = cellAt(v.pos);
        arrived ||= c.x >= x && c.x < x + 2 && c.z >= z && c.z < z + 2;
      }
    });
    expect(arrived).toBe(true);
  });

  it('die Übungsplätze liegen mit der Drehung richtig', () => {
    const g = newGame();
    const { u } = army(g, true);
    const c = g.centerOf(u!);
    for (const rot of [0, 1, 2, 3]) {
      u!.rot = rot;
      const { pos, face } = g.drillSpot(u!, 0);
      // Alle Plätze liegen auf dem Übungsplatz
      expect(Math.abs(pos.x - c.x)).toBeLessThan(1);
      expect(Math.abs(pos.z - c.z)).toBeLessThan(1);
      // Bei Drehung 0 stehen die Puppen im Norden (−z), bei Drehung 1 im Osten (+x)
      const d = { x: face.x - pos.x, z: face.z - pos.z };
      const dir = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }][rot];
      expect(Math.sign(Math.round(d.x * 10))).toBe(dir.x);
      expect(Math.sign(Math.round(d.z * 10))).toBe(dir.z);
    }
  });

  it('Aufgaben zur Kaserne kommen nach Level 8 und 9; alte Spielstände zeigen weiter richtig', () => {
    const [barracks, promote] = QUEST_INSERTS.filter((q) => q.version === 4).map(questAt);
    expect(QUESTS[barracks - 1].title).toBe('Erreiche Level 8');
    expect(QUESTS.slice(barracks, barracks + 3).map((q) => q.title)).toEqual(['Baue eine Kaserne', 'Bilde 3 Soldaten aus', 'Baue einen Übungsplatz']);
    expect(QUESTS[promote - 1].title).toBe('Erreiche Level 9');
    expect(QUESTS[promote].title).toBe('Befördere einen Rekruten zum Kämpfer');
    const load = (quest: number) => {
      const old: any = { ...newGame().state, quest, qv: 3 };
      delete old.army;
      delete old.stats.recruited;
      delete old.stats.drill;
      storage.setItem(SAVE_KEY, JSON.stringify(old));
      return newGame();
    };
    // In 0.0.7: 35 = Erreiche Level 8, 36 = Mühle Stufe 2, 37 = Steinbruch Stufe 2, 38 = Erreiche Level 9, 39 = Lager Stufe 5, 40 = Erreiche Level 10
    expect(load(35).currentQuest()?.title).toBe('Erreiche Level 8');
    expect(load(36).currentQuest()?.title).toBe('Baue eine Kaserne');
    expect(load(37).currentQuest()?.title).toBe('Werte den Steinbruch auf Stufe 2 auf');
    expect(load(38).currentQuest()?.title).toBe('Erreiche Level 9');
    expect(load(39).currentQuest()?.title).toBe('Befördere einen Rekruten zum Kämpfer');
    expect(load(40).currentQuest()?.title).toBe('Erreiche Level 10');
    // Wer in 0.0.8 schon alles erfüllt hatte, bekommt die neuen Aufgaben der Weltkarte
    expect(load(41).currentQuest()?.title).toBe('Öffne die Weltkarte');
    const g = load(36);
    expect(g.state.army).toEqual([]);
    expect(g.state.stats.recruited).toBe(0);
  });
});

describe('Weltkarte', () => {
  /** Spiel auf Level 10 mit Späherturm, einem Kundschafter und genug Proviant */
  function mapGame(): Game {
    const g = newGame();
    addDone(g, 'zunfthaus');
    addDone(g, 'spaeherturm');
    expect(g.assignJob('kundschafter')).toBe(true);
    g.state.level = WORLD_MAP.level;
    g.state.xp = XP_LEVELS[WORLD_MAP.level - 1];
    g.state.res.food = 100;
    return g;
  }
  /** Uhr vorstellen und die Spiellogik einmal laufen lassen */
  function jump(g: Game, ms: number): void {
    clock += ms;
    g.update(0.6);
  }

  it('öffnet sich erst ab Level 10', () => {
    const g = newGame();
    g.state.level = WORLD_MAP.level - 1;
    expect(g.mapUnlocked()).toBe(false);
    expect(g.openMap()).toBe(false);
    expect(toasts().at(-1)).toBe('Die Weltkarte öffnet sich mit Level 10.');
    expect(g.scoutBlocker()?.short).toBe('ab Level 10');
    g.state.res.food = 100;
    expect(g.sendScout(0, 15)).toBe(false);
    expect(g.state.map.scout).toBeNull();
    g.state.level = WORLD_MAP.level;
    expect(g.openMap()).toBe(true);
    expect(g.state.map.opened).toBe(true);
  });

  it('rund um Eichenau ist alles bekannt, der Rest liegt im Nebel', () => {
    const g = mapGame();
    expect(g.isRevealed(0, 0)).toBe(true);
    expect(g.isRevealed(0, WORLD_MAP.homeSight - 0.1)).toBe(true);
    expect(g.isRevealed(0, WORLD_MAP.homeSight + 0.1)).toBe(false);
    expect(g.isKnown('eichenau')).toBe(true);
    expect(g.state.map.known).toEqual([]);
    expect(g.scoutBlocker(2, 2)?.short).toBe('Schon erkundet');
    expect(g.scoutBlocker(WORLD_MAP.size / 2, 0)?.short).toBe('Zu weit');
    expect(g.scoutBlocker(0, 15)).toBeNull();
    g.state.res.food = SCOUT.cost.food! - 1;
    expect(g.scoutBlocker(0, 15)?.short).toBe('Fehlt: 1 Nahrung');
  });

  it('der Kundschafter kostet Proviant, läuft hin, schaut sich um und kommt zurück', () => {
    const g = mapGame();
    expect(g.sendScout(0, 15)).toBe(true);
    const t = g.state.map.scout!;
    expect(g.state.res.food).toBe(100 - SCOUT.cost.food!);
    expect(g.state.stats.scouts).toBe(1);
    expect(t.out).toBe(15 * SCOUT.msPerUnit);
    expect(g.scoutTripMs(0, 15)).toBe(30 * SCOUT.msPerUnit + SCOUT.lookMs);
    expect(g.scoutRemainingMs()).toBe(g.scoutTripMs(0, 15));
    expect(g.scoutBlocker(0, -15)?.short).toBe('Unterwegs');
    expect(g.sendScout(0, -15)).toBe(false);

    jump(g, t.out / 2);
    expect(g.scoutPhase()).toBe('out');
    expect(g.scoutPos()!.z).toBeCloseTo(7.5);
    // Was er unterwegs sieht, ist sofort aufgedeckt
    expect(g.isRevealed(0, 7 + SCOUT.trailSight - 0.1)).toBe(true);
    expect(g.isRevealed(0, 12)).toBe(false);

    jump(g, t.out / 2 + SCOUT.lookMs / 2);
    expect(g.scoutPhase()).toBe('look');
    expect(g.scoutPos()!.z).toBeCloseTo(15);
    expect(g.state.map.seen).toEqual([]);

    jump(g, SCOUT.lookMs / 2 + 10);
    expect(g.scoutPhase()).toBe('back');
    expect(g.state.map.scout!.seen).toBe(true);
    expect(g.state.map.seen).toHaveLength(2);
    expect(g.isRevealed(0, 15 + SCOUT.sight - 0.1)).toBe(true);
    expect(g.isRevealed(0, 15 + SCOUT.sight + 0.1)).toBe(false);

    jump(g, t.out);
    expect(g.state.map.scout).toBeNull();
    expect(g.scoutPhase()).toBe('home');
    expect(toasts().at(-1)).toMatch(/^\S+ ist wieder zu Hause\.$/);
    // Erkundetes bleibt erkundet
    expect(g.isRevealed(0, 15)).toBe(true);
    expect(g.sendScout(0, -15)).toBe(true);
  });

  it('der Kundschafter zieht auch los, wenn alle Baumeister beschäftigt sind', () => {
    const g = mapGame();
    // Alle Baumeister bekommen eine Baustelle
    for (const b of g.state.buildings.slice(0, g.slots())) b.up = { start: clock, dur: 1e9 };
    expect(g.activeBuilds()).toBe(g.slots());
    expect(g.buildBlocker('haus')?.short).toMatch(/Baumeister/);
    g.state.res.food = 100;
    expect(g.scoutBlocker(0, 15)).toBeNull();
    expect(g.sendScout(0, 15)).toBe(true);
  });

  it('entdeckt Orte schon unterwegs und bekommt dafür Erfahrung', () => {
    const g = mapGame();
    const wolf = placeById('wolfsbau')!;
    const xp = g.state.xp;
    // Ziel hinter dem Wolfsbau: Er liegt fast genau auf dem Weg
    expect(g.sendScout(-9, 13)).toBe(true);
    const t = g.state.map.scout!;
    jump(g, t.out * 0.3);
    expect(g.isKnown(wolf.id)).toBe(false);
    jump(g, t.out * 0.3);
    expect(g.scoutPhase()).toBe('out');
    expect(g.isKnown(wolf.id)).toBe(true);
    expect(g.state.map.known).toEqual([wolf.id]);
    expect(g.state.xp).toBe(xp + WORLD_MAP.xpFind);
    expect(toasts().at(-1)).toBe('Dein Kundschafter hat Wolfsbau entdeckt!');
    expect(events).toContainEqual({ type: 'placeFound', id: wolf.id });
    // Kein zweites Mal (am Ziel sieht er dann noch die Wildpferde am Weidenhang)
    jump(g, t.out);
    expect(g.state.map.known.filter((id) => id === wolf.id)).toHaveLength(1);
  });

  it('läuft um fremde Dörfer herum statt hindurch und entdeckt sie dabei', () => {
    const g = mapGame();
    const fels = placeById('felsenheim')!;
    // Ziel hinter Felsenheim: Geradeaus ginge es mitten durchs Dorf
    const [x, z] = [23, -3];
    expect(segmentDistance(fels.x, fels.z, 0, 0, x, z)).toBeLessThan(1);
    const route = g.scoutRoute(x, z);
    expect(route.length).toBeGreaterThan(2);
    expect(route[0]).toEqual({ x: HOME_PLACE.x, z: HOME_PLACE.z });
    expect(route.at(-1)).toEqual({ x, z });
    expect(polylineDistance(fels.x, fels.z, route)).toBeGreaterThanOrEqual(SCOUT.avoid - 0.01);
    // Der Umweg dauert etwas länger als geradeaus, aber nicht viel
    const straight = Math.hypot(x, z);
    expect(routeLength(route)).toBeGreaterThan(straight);
    expect(routeLength(route)).toBeLessThan(straight * 1.2);
    expect(g.sendScout(x, z)).toBe(true);
    const t = g.state.map.scout!;
    expect(t.route).toEqual(route);
    expect(t.out).toBe(Math.round(routeLength(route) * SCOUT.msPerUnit));
    // Unterwegs bleibt er immer mit Abstand zum Dorf
    for (let i = 1; i < 40; i++) {
      jump(g, t.out / 40);
      const pos = g.scoutPos()!;
      expect(Math.hypot(pos.x - fels.x, pos.z - fels.z)).toBeGreaterThanOrEqual(SCOUT.avoid - 0.01);
    }
    // Im Vorbeigehen sieht er es trotzdem
    expect(g.isKnown(fels.id)).toBe(true);
    // Zurück geht es denselben Weg
    jump(g, t.out / 40 + SCOUT.lookMs + t.out / 2);
    expect(g.scoutPhase()).toBe('back');
    expect(polylineDistance(g.scoutPos()!.x, g.scoutPos()!.z, route)).toBeLessThan(0.01);
  });

  it('ins Zieldorf selbst darf er hinein, Fundorte stören nicht', () => {
    const fels = placeById('felsenheim')!;
    const to = scoutRoute(fels.x, fels.z);
    expect(to.at(-1)).toEqual({ x: fels.x, z: fels.z });
    expect(polylineDistance(fels.x, fels.z, to.slice(0, -1))).toBeGreaterThan(0);
    // Die Ruine ist kein Dorf: geradewegs hin und darüber hinaus
    const ruin = placeById('ruine')!;
    expect(scoutRoute(ruin.x * 1.5, ruin.z * 1.5)).toHaveLength(2);
  });

  it('kein Ziel auf der Karte führt durch ein fremdes Dorf, ein Räuberlager oder eine Tierhöhle', () => {
    const avoid = PLACES.filter((p) => p.kind === 'volk' || p.kind === 'raeuber' || p.kind === 'tiere');
    const half = WORLD_MAP.size / 2 - SCOUT.margin;
    for (let x = -half; x <= half; x += 1.5) {
      for (let z = -half; z <= half; z += 1.5) {
        const route = scoutRoute(x, z);
        expect(route.at(-1)).toEqual({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100 });
        for (const p of avoid) {
          if (Math.hypot(p.x - x, p.z - z) <= SCOUT.avoid) continue;
          expect(polylineDistance(p.x, p.z, route)).toBeGreaterThanOrEqual(SCOUT.avoid - 0.02);
        }
        expect(routeLength(route)).toBeLessThan(Math.hypot(x, z) * 1.6 + 2);
      }
    }
  });

  it('ältere Reisen ohne gespeicherten Weg gehen geradeaus weiter', () => {
    const g = mapGame();
    expect(g.sendScout(23, -3)).toBe(true);
    const t = g.state.map.scout!;
    delete t.route;
    t.out = Math.round(Math.hypot(23, 3) * SCOUT.msPerUnit);
    g.save();
    const loaded = newGame();
    expect(loaded.state.map.scout!.route).toBeUndefined();
    jump(loaded, t.out / 2);
    const pos = loaded.scoutPos()!;
    expect(segmentDistance(pos.x, pos.z, 0, 0, 23, -3)).toBeLessThan(0.01);
    // Ein kaputter Weg im Spielstand wird verworfen
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.map.scout.route = [{ x: 1 }];
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.map.scout!.route).toBeUndefined();
  });

  it('bringt den Schatz eines Fundorts erst bei der Rückkehr nach Hause', () => {
    const g = mapGame();
    const ruin = placeById('ruine')!;
    const gold = g.state.res.gold;
    expect(g.sendScout(ruin.x - 1, ruin.z - 1)).toBe(true);
    const t = g.state.map.scout!;
    jump(g, t.out + SCOUT.lookMs + 10);
    expect(g.isKnown(ruin.id)).toBe(true);
    expect(g.isCarried(ruin.id)).toBe(true);
    expect(g.isLooted(ruin.id)).toBe(false);
    expect(g.state.res.gold).toBe(gold);
    jump(g, t.out);
    expect(g.isLooted(ruin.id)).toBe(true);
    expect(g.state.res.gold).toBe(gold + ruin.treasure!.gold!);
    expect(g.state.stats.gold).toBe(ruin.treasure!.gold!);
    expect(toasts().at(-1)).toMatch(/^\S+ ist zurück und bringt 40 Gold mit!$/);
    expect(g.state.map.looted).toEqual([ruin.id]);
  });

  it('nimmt den Schatz eines schon bekannten Fundorts mit, wenn er daran vorbeikommt', () => {
    const g = mapGame();
    const ruin = placeById('ruine')!;
    // Schon entdeckt, aber noch nicht geholt (zum Beispiel aus einem älteren Spielstand)
    g.state.map.seen.push([ruin.x, ruin.z, ruin.x, ruin.z, 1]);
    g.state.map.known.push(ruin.id);
    const gold = g.state.res.gold;
    // Ziel im Nebel hinter der Ruine: Der Weg führt an ihr vorbei
    expect(g.sendScout(ruin.x * 1.6, ruin.z * 1.6)).toBe(true);
    const t = g.state.map.scout!;
    jump(g, t.out);
    expect(g.isCarried(ruin.id)).toBe(true);
    jump(g, t.out + SCOUT.lookMs + 10);
    expect(g.isLooted(ruin.id)).toBe(true);
    expect(g.state.res.gold).toBe(gold + ruin.treasure!.gold!);
  });

  it('reist weiter, während das Spiel geschlossen ist', () => {
    const g = mapGame();
    const ruin = placeById('ruine')!;
    g.sendScout(ruin.x, ruin.z - 2);
    const trip = g.scoutRemainingMs();
    g.save();
    clock += trip + 1000;
    const later = newGame();
    later.update(0.6);
    expect(later.state.map.scout).toBeNull();
    expect(later.isKnown(ruin.id)).toBe(true);
    expect(later.isLooted(ruin.id)).toBe(true);
    expect(later.state.map.seen.length).toBeGreaterThan(0);
  });

  it('übernimmt ältere Spielstände ohne Weltkarte und räumt kaputte Einträge auf', () => {
    const g = newGame();
    const old = JSON.parse(JSON.stringify(g.state));
    delete old.map;
    delete old.stats.scouts;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    const a = newGame();
    expect(a.state.map).toEqual({ opened: false, seen: [], known: [], looted: [], viewed: [], conquered: [], scout: null, catch: null, shy: {}, news: [], spoils: {} });
    expect(a.state.stats.scouts).toBe(0);

    old.map = { opened: 1, seen: [[0, 0, 5, 5, 2], [1, 2], 'x', [0, 0, 0, 0, NaN]], known: ['wolfsbau', 'gibtsnicht', 'eichenau', 'wolfsbau'], looted: [3], viewed: ['wolfsbau', 7, 'wolfsbau'], raided: { wolfsbau: 123, gibtsnicht: 5, hohlweg: 'x', ruine: 9 }, scout: { x: 1 } };
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    const b = newGame();
    // Was früher eine Weile geplündert war, ist jetzt für immer besiegt
    expect(b.state.map).toEqual({ opened: true, seen: [[0, 0, 5, 5, 2]], known: ['wolfsbau'], looted: [], viewed: ['wolfsbau'], conquered: ['wolfsbau'], scout: null, catch: null, shy: {}, news: [], spoils: {} });
  });

  it('neue Aufgaben nach „Erreiche Level 10“, auch für Spielstände, die schon alles erfüllt hatten', () => {
    const level10 = QUESTS.findIndex((q) => q.title === 'Erreiche Level 10');
    expect(QUESTS[level10 + 1].title).toBe('Öffne die Weltkarte');
    const g = mapGame();
    g.state.quest = level10 + 1;
    g.save();
    const loaded = newGame();
    expect(loaded.currentQuest()?.title).toBe('Öffne die Weltkarte');
    loaded.openMap();
    run(loaded, 0.6);
    // Seit Version 0.0.17: erst den Späherturm bauen (hier steht er schon)
    expect(loaded.currentQuest()?.title).toBe('Baue einen Späherturm');
    run(loaded, 0.6);
    expect(loaded.currentQuest()?.title).toBe('Schicke einen Kundschafter los');
    loaded.sendScout(0, 15);
    run(loaded, 0.6);
    expect(loaded.currentQuest()?.title).toBe('Entdecke 4 Orte');
  });

  it('die Orte liegen auf der Karte, und keiner ist schon von Eichenau aus zu sehen', () => {
    const ids = new Set(PLACES.map((p) => p.id));
    expect(ids.size).toBe(PLACES.length);
    expect(PLACES[0].kind).toBe('heimat');
    for (const p of PLACES.slice(1)) {
      expect(Math.abs(p.x)).toBeLessThan(WORLD_MAP.size / 2 - SCOUT.margin);
      expect(Math.abs(p.z)).toBeLessThan(WORLD_MAP.size / 2 - SCOUT.margin);
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(WORLD_MAP.homeSight);
      if (p.kind === 'fundort') expect(p.treasure).toBeDefined();
      else if (p.kind === 'herde') expect(p.herd).toBeGreaterThan(0);
      else expect(p.power).toBeGreaterThan(0);
    }
    expect(PLACES.filter((p) => p.kind === 'volk')).toHaveLength(4);
    expect(PLACES.filter((p) => p.kind === 'raeuber')).toHaveLength(3);
    expect(PLACES.filter((p) => p.kind === 'herde')).toHaveLength(3);
  });

  /** Soldaten mit so vielen Übungen dazustellen */
  function enlist(g: Game, ...drills: number[]): void {
    for (const d of drills) g.state.army.push({ id: g.state.army.length + 1, house: 0, drills: d, rank: rankOf(d), kind: 'krieger' });
  }

  it('fremde Orte ansehen: nur entdeckte Dörfer, Lager und Höhlen', () => {
    const g = mapGame();
    expect(g.canViewSite('weidenfurt')).toBe(false);
    expect(g.viewSite('weidenfurt')).toBe(false);
    g.state.map.known.push('weidenfurt', 'ruine');
    expect(g.canViewSite('weidenfurt')).toBe(true);
    expect(g.canViewSite('ruine')).toBe(false);
    expect(g.canViewSite('eichenau')).toBe(false);
    expect(g.viewSite('weidenfurt')).toBe(true);
    expect(g.viewSite('weidenfurt')).toBe(true);
    expect(g.state.map.viewed).toEqual(['weidenfurt']);
    expect(newGame().state.map.viewed).toEqual(['weidenfurt']);
    g.state.level = WORLD_MAP.level - 1;
    expect(g.canViewSite('weidenfurt')).toBe(false);
  });

  it('Siegchance aus der Kampfkraft der Armee', () => {
    const g = mapGame();
    const furt = placeById('weidenfurt')!;
    expect(furt.power).toBe(15);
    expect(g.winPercent('weidenfurt')).toBe(0);
    expect(g.winPercent('ruine')).toBe(0);
    enlist(g, 0, 0, 0, 0, 0);
    expect(g.armyPower()).toBe(5);
    expect(g.winPercent('weidenfurt')).toBe(4);
    enlist(g, RANKS[2].drills, RANKS[2].drills, RANKS[2].drills, RANKS[1].drills);
    expect(g.armyPower()).toBe(5 + 3 * RANKS[2].power + RANKS[1].power);
    // 16 gegen 15
    expect(g.winPercent('weidenfurt')).toBe(55);
    expect(g.winPercent('felsenheim')).toBeLessThan(g.winPercent('weidenfurt'));
  });

  it('neue Aufgaben: ein Dorf ansehen und eine Siegchance von 80 % erreichen', () => {
    const view = QUESTS.findIndex((q) => q.title === 'Sieh dir ein fremdes Dorf an');
    expect(QUESTS[view - 1].title).toBe('Stelle eine Armee mit Kampfkraft 15 auf');
    expect(QUESTS[view + 1].title).toBe('Erreiche eine Siegchance von 80 %');
    const g = mapGame();
    g.state.quest = view;
    g.state.map.known.push('wolfsbau', 'weidenfurt');
    g.viewSite('wolfsbau');
    run(g, 0.6);
    expect(g.currentQuest()?.title).toBe('Sieh dir ein fremdes Dorf an');
    g.viewSite('weidenfurt');
    run(g, 0.6);
    expect(g.currentQuest()?.title).toBe('Erreiche eine Siegchance von 80 %');
    enlist(g, 0, 0, 0, 0, 0, 0);
    expect(QUESTS[view + 1].progress(g.state)).toBe(77);
    run(g, 0.6);
    expect(g.currentQuest()?.title).toBe('Erreiche eine Siegchance von 80 %');
    enlist(g, 0);
    run(g, 0.6);
    expect(g.currentQuest()?.title).not.toBe('Erreiche eine Siegchance von 80 %');
  });
});

describe('Kampf und Bogenschützen', () => {
  /** Spiel ab Level 10 mit Kaserne, entdeckten Orten und Soldaten (Übungen je Soldat) */
  function warGame(drills: number[], kind: 'krieger' | 'bogner' = 'krieger', house = 0): Game {
    storage = new MemoryStorage();
    const g = newGame();
    addDone(g, 'kaserne');
    g.state.xp = XP_LEVELS[WORLD_MAP.level - 1];
    g.state.map.known.push('wolfsbau', 'hohlweg', 'weidenfurt');
    for (const d of drills) g.state.army.push({ id: g.state.nextId++, house, drills: d, rank: rankOf(d), kind });
    g.save();
    // Neu laden, damit die Soldaten-Figuren entstehen
    const loaded = newGame();
    expect(loaded.soldiers).toHaveLength(drills.length);
    return loaded;
  }
  /** Alle Soldaten automatisch vor dem Ort aufstellen */
  function deploy(g: Game, id: string, side: 0 | 1 | 2 | 3 = 0) {
    const L = createSite(id)!;
    return autoDeploy(L, g.state.army.map((a) => ({ soldier: a.id, kind: a.kind, rank: rankOf(a.drills) })), side).map(({ soldier, x, z }) => ({ soldier, x, z }));
  }

  it('Bogenschützen erst ab Kaserne Stufe 2', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    expect(g.trainBlocker(k, 'krieger')).toBeNull();
    expect(g.trainBlocker(k, 'bogner')?.short).toBe('Ab Kaserne Stufe 2');
    expect(g.trainSoldier(k.id, 'bogner')).toBe(false);
    expect(toasts().at(-1)).toMatch(/erst ab Kaserne Stufe 2/);
    expect(k.training).toBeUndefined();
    k.level = 2;
    expect(g.trainBlocker(k, 'bogner')).toBeNull();
  });

  it('Bogenschützen ausbilden: eigene Kosten, eigene Ränge', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    k.level = 2;
    const res = { ...g.state.res };
    expect(g.trainSoldier(k.id, 'bogner')).toBe(true);
    expect(g.state.res.wood).toBe(res.wood - TROOPS.bogner.cost.wood!);
    expect(g.state.res.gold).toBe(res.gold - TROOPS.bogner.cost.gold!);
    expect(g.state.res.stone).toBe(res.stone);
    expect(k.training?.kind).toBe('bogner');
    expect(toasts().at(-1)).toMatch(/^\S+ wird (zum Bogenschützen|zur Bogenschützin) ausgebildet/);
    k.training!.start -= 1e9;
    run(g, 0.1);
    expect(g.state.army[0].kind).toBe('bogner');
    expect(g.state.stats.archers).toBe(1);
    expect(g.soldiers[0].troop).toBe('bogner');
    expect(toasts().some((t) => /^\S+ ist als (neuer Bogenschütze|neue Bogenschützin) fertig ausgebildet!/.test(t))).toBe(true);
    expect(g.rankCounts('bogner')).toEqual([1, 0, 0]);
    expect(g.rankCounts('krieger')).toEqual([0, 0, 0]);
    expect(rankName('bogner', 1).name).toBe('Schütze');
    expect(rankName('bogner', 2).name).toBe('Meisterschütze');
    expect(rankName('krieger', 2).name).toBe('Veteran');
  });

  it('Bogenschützen üben mit Abstand und zielen auf eine Strohpuppe', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    k.level = 2;
    const u = addDone(g, 'uebungsplatz');
    u.level = 2;
    for (let i = 0; i < 3; i++) addDone(g, 'haus');
    for (const kind of ['bogner', 'krieger', 'bogner'] as const) {
      expect(g.trainSoldier(k.id, kind)).toBe(true);
      k.training!.start -= 1e9;
      run(g, 0.1);
    }
    // Wer übt, steht genau auf seinem Platz für Bogenschützen
    let shooting = 0;
    run(g, 8, () => {
      for (const v of g.soldiers) {
        if (v.troop !== 'bogner' || v.task?.type !== 'drill' || !g.isWorking(v)) continue;
        const at = g.drillSpot(u, v.task.spot, true).pos;
        expect(Math.hypot(v.pos.x - at.x, v.pos.z - at.z)).toBeLessThan(0.05);
        shooting++;
      }
    });
    expect(shooting).toBeGreaterThan(0);
    const archers = g.soldiers.filter((v) => v.troop === 'bogner');
    expect(archers).toHaveLength(2);
    const c = g.centerOf(u);
    for (const v of archers) {
      expect(v.task?.type).toBe('drill');
      if (v.task?.type !== 'drill') continue;
      expect(v.task.bow).toBe(true);
      const { pos, face } = g.drillSpot(u, v.task.spot, true);
      const sword = g.drillSpot(u, v.task.spot);
      // Weiter weg von der Puppe als ein Krieger und trotzdem auf dem Platz
      expect(Math.hypot(face.x - pos.x, face.z - pos.z)).toBeGreaterThan(0.75);
      expect(Math.abs(pos.x - c.x)).toBeLessThan(1);
      expect(Math.abs(pos.z - c.z)).toBeLessThan(1);
      expect(face).toEqual(g.drillSpot(u, v.task.spot % 2).face);
      expect(Math.hypot(pos.x - sword.pos.x, pos.z - sword.pos.z)).toBeGreaterThan(0.2);
    }
    expect(g.soldiers.find((v) => v.troop === 'krieger')?.task).toMatchObject({ type: 'drill' });
    expect(g.soldiers.find((v) => v.troop === 'krieger')?.task).not.toHaveProperty('bow');
  });

  it('angreifen geht nur mit Soldaten, an entdeckten Orten und außerhalb der Palisade', () => {
    const empty = warGame([]);
    expect(empty.attackBlocker('wolfsbau')?.short).toBe('Keine Soldaten');
    expect(empty.attackBlocker('ruine')?.short).toBe('Nicht möglich');
    expect(empty.attackBlocker('felsenheim')?.short).toBe('Nicht möglich');
    const g = warGame([0, 0]);
    expect(g.attackBlocker('hohlweg')).toBeNull();
    const L = createSite('hohlweg')!;
    const id = g.state.army[0].id;
    expect(g.attack('hohlweg', [{ soldier: id, x: L.core.x0 + 2.5, z: L.core.z0 + 2.5 }])).toBe(false);
    expect(toasts().at(-1)).toBe('So kannst du deine Truppen nicht aufstellen.');
    expect(g.attack('hohlweg', [])).toBe(false);
    const [a] = deploy(g, 'hohlweg');
    expect(g.attack('hohlweg', [a, { ...a }])).toBe(false);
    expect(g.attack('hohlweg', [{ ...a, soldier: 9999 }])).toBe(false);
    expect(g.state.battle).toBeNull();
    expect(g.soldiers).toHaveLength(2);
  });

  it('ein starker Trupp siegt: Beute, Erfahrung, Plünderung und Heimkehr', () => {
    const g = warGame([15, 15, 15, 15, 15, 15]);
    const k = byType(g, 'kaserne');
    const { food, gold } = g.state.res;
    const xp = g.state.xp;
    const start = clock;
    expect(g.attack('wolfsbau', deploy(g, 'wolfsbau'))).toBe(true);
    const b = g.state.battle!;
    expect(b.won).toBe(true);
    expect(b.slain).toBe(4);
    expect(events.some((e) => e.type === 'battleStarted')).toBe(true);
    // Die Soldaten ziehen aus dem Dorf
    expect(g.soldiers).toHaveLength(0);
    expect(g.leavers).toHaveLength(6);
    expect(g.readyTroops()).toHaveLength(0);
    expect(g.inBattle(b.troops[0].soldier)).toBe(true);
    expect(g.attackBlocker('hohlweg')?.short).toBe('Kampf läuft');
    expect(g.dismissSoldier(k.id)).toBe(false);
    expect(toasts().at(-1)).toBe('Alle Soldaten sind gerade im Kampf. Warte, bis sie zurück sind.');
    // Die Grafik spielt mit demselben Startwert genau denselben Kampf ab
    const again = new BattleSim(createSite('wolfsbau')!, b.troops, b.seed).run();
    expect(again.won).toBe(true);
    expect(again.fallen).toEqual(b.fallen);
    expect(Math.round(again.seconds * 1000) + BATTLE.epilogueMs).toBe(b.dur);
    expect(g.battleRemainingMs()).toBe(b.dur);
    // Erst wenn der Kampf vorbei ist, gilt das Ergebnis
    clock += b.dur - 100;
    run(g, 0.05);
    expect(g.state.battle).not.toBeNull();
    clock += 100;
    run(g, 0.05);
    expect(g.state.battle).toBeNull();
    // Die Beute liegt am Kampfort, bis man sie einsammelt
    expect(g.state.res.food).toBe(food);
    expect(g.state.res.gold).toBe(gold);
    expect(g.spoilsTotal('wolfsbau')).toEqual({ food: 60, gold: 10 });
    while (g.spoilsAt('wolfsbau').length) expect(g.collectSpoil('wolfsbau', 0)).toBeGreaterThan(0);
    expect(g.state.res.food).toBe(food + 60);
    expect(g.state.res.gold).toBe(gold + 10);
    // Erfahrung: für den Sieg und für jeden besiegten Wolf
    const gained = BATTLE.xpWin[0] + 4 * BATTLE.xpSlain;
    expect(g.state.xp).toBeGreaterThanOrEqual(xp + gained);
    expect(g.state.stats.wins).toBe(1);
    expect(g.state.stats.jarls).toBe(0);
    // Der Ort bleibt für immer besiegt
    expect(g.isConquered('wolfsbau')).toBe(true);
    expect(g.state.map.conquered).toEqual(['wolfsbau']);
    expect(g.attackBlocker('wolfsbau')?.short).toBe('Besiegt');
    expect(g.soldiers).toHaveLength(6 - b.fallen.length);
    expect(g.state.army).toHaveLength(6 - b.fallen.length);
    const ended = events.find((e) => e.type === 'battleEnded');
    expect(ended?.type === 'battleEnded' && ended.loot).toEqual({ food: 60, gold: 10 });
    expect(ended?.type === 'battleEnded' && ended.xp).toBe(gained);
    expect(toasts().some((t) => t.startsWith(`Sieg bei Wolfsbau! +${gained} EP. Die Beute (60 Nahrung und 10 Gold) liegt dort bereit`))).toBe(true);
    // Die Erfahrung steigt über der Kaserne auf
    expect(events.some((e) => e.type === 'float' && e.text === `+${gained} EP` && e.at.x === g.labelAnchor(k).x)).toBe(true);
    // Auch viel später kommen keine Wölfe zurück, und angreifen lässt er sich nicht mehr
    clock += 24 * 3600_000;
    run(g, 0.5);
    expect(g.attackBlocker('wolfsbau')?.long).toBe('Wolfsbau hast du schon besiegt. Dort wehrt sich niemand mehr.');
    expect(g.attack('wolfsbau', [{ soldier: g.state.army[0].id, x: b.troops[0].x, z: b.troops[0].z }])).toBe(false);
    expect(g.state.battle).toBeNull();
    expect(clock - start).toBeGreaterThan(b.dur);
  });

  it('Erfahrung: ein Dorf bringt doppelt so viel wie ein Lager, besiegte Verteidiger zählen auch bei einer Niederlage', () => {
    const wolves = placeById('wolfsbau');
    const village = placeById('weidenfurt');
    const camp = PLACES.find((p) => p.kind === 'raeuber' && p.difficulty === village?.difficulty);
    if (!isTarget(village) || !isTarget(camp) || !isTarget(wolves)) throw new Error('Orte fehlen');
    expect(battleXp(camp, true, 0).total).toBe(BATTLE.xpWin[camp.difficulty - 1]);
    expect(battleXp(village, true, 0).total).toBe(BATTLE.xpWin[village.difficulty - 1] * BATTLE.xpVillage);
    expect(BATTLE.xpVillage).toBeGreaterThan(1);
    expect(battleXp(village, true, 10)).toEqual({ win: BATTLE.xpWin[village.difficulty - 1] * BATTLE.xpVillage, slain: 10 * BATTLE.xpSlain, total: BATTLE.xpWin[village.difficulty - 1] * BATTLE.xpVillage + 10 * BATTLE.xpSlain });
    expect(battleXp(village, false, 3)).toEqual({ win: 0, slain: 3 * BATTLE.xpSlain, total: 3 * BATTLE.xpSlain });
    expect(battleXp(wolves, false, 0).total).toBe(0);
    // Jeder Sieg über ein Dorf bringt mehr als jeder Sieg über ein Lager oder eine Höhle gleicher Schwierigkeit
    for (const p of PLACES) {
      if (!isTarget(p) || p.kind !== 'volk') continue;
      for (const o of PLACES) if (isTarget(o) && o.kind !== 'volk' && o.difficulty <= p.difficulty) expect(battleXp(p, true, 0).total).toBeGreaterThan(battleXp(o, true, 0).total);
    }
  });

  it('auch eine Niederlage bringt Erfahrung für die besiegten Verteidiger', () => {
    const g = warGame([15, 15, 15]);
    expect(g.attack('weidenfurt', deploy(g, 'weidenfurt'))).toBe(true);
    const b = g.state.battle!;
    // Gegen ein ganzes Dorf verlieren drei Soldaten, ein paar Verteidiger besiegen sie trotzdem
    expect(b.won).toBe(false);
    expect(b.slain).toBeGreaterThan(0);
    const xp = g.state.xp;
    expect(g.finishBattle()).toBe(true);
    expect(g.state.xp).toBe(xp + b.slain * BATTLE.xpSlain);
    expect(toasts().at(-1)).toContain(`trotzdem +${b.slain * BATTLE.xpSlain} EP`);
  });

  it('Gefallene kommen nicht zurück; ihr Platz im Wohnhaus bleibt leer, bis jemand Neues einzieht', () => {
    const first = newGame();
    const house = byType(first, 'haus');
    const g = warGame([0], 'krieger', house.id);
    const home = g.getBuilding(house.id)!;
    const total = villagerTotal(g.state);
    const workers = g.villagers.length;
    const gold = g.state.res.gold;
    // Ein einzelner Rekrut gegen das Räuberlager: Das geht schief
    expect(g.attack('hohlweg', deploy(g, 'hohlweg'))).toBe(true);
    const b = g.state.battle!;
    expect(b.won).toBe(false);
    expect(b.fallen).toEqual([g.state.army[0].id]);
    // Überspringen: Das Ergebnis gilt sofort
    expect(g.finishBattle()).toBe(true);
    expect(g.finishBattle()).toBe(false);
    expect(g.state.army).toHaveLength(0);
    expect(g.soldiers).toHaveLength(0);
    expect(home.vacant).toBe(1);
    expect(villagerTotal(g.state)).toBe(total - 1);
    expect(g.villagers).toHaveLength(workers);
    expect(g.state.stats.fallen).toBe(1);
    expect(g.state.stats.losses).toBe(1);
    expect(g.state.res.gold).toBe(gold);
    expect(g.isConquered('hohlweg')).toBe(false);
    expect(toasts().at(-1)).toBe('Niederlage bei Räuberlager am Hohlweg. Keiner deiner Soldaten hat überlebt.');
    // Nach einer Weile zieht jemand Neues ein
    g.state.res.food = 200;
    run(g, BATTLE.newcomerMs / 1000 - 1);
    expect(home.vacant).toBe(1);
    run(g, 2);
    expect(home.vacant).toBeUndefined();
    expect(g.villagers).toHaveLength(workers + 1);
    expect(villagerTotal(g.state)).toBe(total);
    expect(toasts().some((t) => t.endsWith('ist neu im Dorf und in ein leeres Wohnhaus gezogen.'))).toBe(true);
  });

  it('ein laufender Kampf übersteht das Neuladen', () => {
    const g = warGame([15, 15, 15, 15, 15, 15]);
    expect(g.attack('wolfsbau', deploy(g, 'wolfsbau', 1))).toBe(true);
    const b = g.state.battle!;
    const h = newGame();
    expect(h.state.battle).toEqual(b);
    expect(h.soldiers).toHaveLength(0);
    expect(h.attackBlocker('hohlweg')?.short).toBe('Kampf läuft');
    clock += b.dur;
    run(h, 0.05);
    expect(h.state.battle).toBeNull();
    expect(h.soldiers).toHaveLength(6 - b.fallen.length);
    // Ein kaputter Kampf im Spielstand wird verworfen
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.battle = { place: 'wolfsbau', seed: 1, start: clock, dur: 1000, troops: [{ soldier: 12345, kind: 'krieger', rank: 0, x: 1, z: 1 }], won: true, fallen: [] };
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.battle).toBeNull();
  });

  it('ältere Spielstände: alle Soldaten und die laufende Ausbildung sind Krieger', () => {
    const g = warGame([3, 6]);
    const k = byType(g, 'kaserne');
    k.training = { start: clock, house: 0, kind: 'krieger' };
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    for (const a of raw.army) delete a.kind;
    delete raw.buildings.find((b: BuildingData) => b.type === 'kaserne').training.kind;
    delete raw.battle;
    for (const key of ['wins', 'losses', 'fallen', 'archers', 'jarls']) delete raw.stats[key];
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const h = newGame();
    expect(h.state.army.map((a) => a.kind)).toEqual(['krieger', 'krieger']);
    expect(byType(h, 'kaserne').training?.kind).toBe('krieger');
    expect(h.state.battle).toBeNull();
    expect(h.state.stats.wins).toBe(0);
    expect(h.soldiers.map((v) => v.troop)).toEqual(['krieger', 'krieger']);
  });

  it('neue Aufgaben: Bogenschütze, erster Sieg, ein Jarl und fünf Siege', () => {
    const at = QUESTS.findIndex((q) => q.title === 'Bilde einen Bogenschützen aus');
    const titles = QUESTS.slice(at, at + 4).map((q) => q.title);
    expect(titles).toEqual(['Bilde einen Bogenschützen aus', 'Gewinne deinen ersten Kampf', 'Besiege einen Jarl', 'Gewinne 5 Kämpfe']);
    const s = newGame().state;
    s.stats.archers = 1;
    s.stats.wins = 5;
    s.stats.jarls = 1;
    for (const q of QUESTS.slice(at, at + 4)) expect(q.progress(s)).toBeGreaterThanOrEqual(q.goal);
  });
});

describe('Landschaft der Weltkarte', () => {
  it('ist bei gleichem Startwert immer gleich', () => {
    expect(createWorldMap()).toEqual(createWorldMap());
    expect(createWorldMap(7)).not.toEqual(createWorldMap());
  });

  it('Wälder, Berge, Seen und Fluss lassen die Orte frei', () => {
    const m = createWorldMap();
    expect(m.trees.length).toBeGreaterThan(150);
    expect(m.mountains.length).toBeGreaterThan(10);
    expect(m.roads.length).toBeGreaterThan(3);
    for (const p of PLACES) {
      for (const t of m.trees) expect(Math.hypot(t.x - p.x, t.z - p.z)).toBeGreaterThan(1.5);
      for (const mo of m.mountains) expect(Math.hypot(mo.x - p.x, mo.z - p.z)).toBeGreaterThan(mo.r + 1.5);
      for (const l of m.lakes) expect(Math.hypot(l.x - p.x, l.z - p.z)).toBeGreaterThan(Math.max(l.rx, l.rz) + 0.5);
      expect(polylineDistance(p.x, p.z, m.river)).toBeGreaterThan(1.4);
    }
    for (const t of m.trees) expect(polylineDistance(t.x, t.z, m.river)).toBeGreaterThan(0.9);
  });

  it('Streifen und Abstände', () => {
    expect(segmentDistance(0, 5, -3, 0, 3, 0)).toBe(5);
    expect(segmentDistance(5, 0, -3, 0, 3, 0)).toBe(2);
    expect(segmentDistance(1, 1, 0, 0, 0, 0)).toBeCloseTo(Math.SQRT2);
  });
});

describe('Namen und Berufe', () => {
  /** Zunfthaus und die Arbeitsstätten der Berufe fertig aufstellen; das Holz ist danach leer */
  function guild(g: Game, ...jobs: JobKind[]): BuildingData {
    const hall = addDone(g, 'zunfthaus');
    for (const k of jobs) addDone(g, JOBS[k].work);
    g.state.res.wood = 0;
    return hall;
  }
  const holder = (g: Game, k: JobKind) => g.villagers.find((v) => v.job === k)!;

  it('jeder Bewohner hat einen eigenen Namen, der beim Neuladen bleibt', () => {
    const g = newGame();
    const names = g.villagers.map((v) => g.personOf(v)?.name);
    expect(names.every((n) => !!n)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    expect(g.state.people).toHaveLength(g.villagers.length);
    addDone(g, 'haus');
    expect(g.state.people).toHaveLength(g.villagers.length);
    const loaded = newGame();
    expect(loaded.villagers.map((v) => loaded.personOf(v)?.name).sort()).toEqual(g.villagers.map((v) => g.personOf(v)?.name).sort());
  });

  it('alte Spielstände bekommen Namen, auch für Fortgezogene', () => {
    const g = newGame();
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 + 1);
    expect(g.villagers).toHaveLength(3);
    const old: any = JSON.parse(JSON.stringify(g.state));
    delete old.people;
    delete old.stats.jobs;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    const loaded = newGame();
    expect(loaded.state.people).toHaveLength(4);
    expect(loaded.state.people.filter((p) => p.away)).toHaveLength(1);
    expect(loaded.villagers.every((v) => !!loaded.personOf(v))).toBe(true);
    expect(loaded.state.stats.jobs).toBe(0);
  });

  it('wer wegen Hunger fortzieht, kommt mit Namen und Beruf zurück', () => {
    const g = newGame();
    guild(g, 'holzfaeller');
    g.assignJob('holzfaeller');
    const names = new Set(g.state.people.map((p) => p.name));
    g.state.res.food = 0;
    run(g, FOOD.leaveAfterMs / 1000 + 1);
    // Helfer gehen zuerst, wer einen Beruf hat, bleibt
    expect(g.villagers.filter((v) => v.job)).toHaveLength(1);
    const gone = g.state.people.find((p) => p.away)!;
    expect(gone.job).toBeUndefined();
    expect(toasts().some((t) => t === `${gone.name} hat das Dorf verlassen, weil es nichts zu essen gab.`)).toBe(true);
    g.state.res.food = 200;
    run(g, FOOD.returnEveryMs / 1000 + 0.5);
    expect(toasts()).toContain(`${gone.name} ist ins Dorf zurückgekehrt.`);
    expect(new Set(g.state.people.map((p) => p.name))).toEqual(names);
    expect(g.state.people.some((p) => p.away)).toBe(false);
  });

  it('Berufe gibt es erst mit Zunfthaus und Arbeitsstätte; zwei Helfer bleiben immer', () => {
    const g = newGame();
    expect(g.jobBlocker('holzfaeller')?.short).toBe('Kein Zunfthaus');
    expect(g.assignJob('holzfaeller')).toBe(false);
    const hall = addDone(g, 'zunfthaus');
    expect(g.jobBlocker('holzfaeller')?.short).toBe(`Braucht ${BUILDINGS.saege.name}`);
    expect(g.jobSlots('holzfaeller')).toBe(0);
    addDone(g, 'saege');
    expect(g.jobSlots('holzfaeller')).toBe(JOBS.holzfaeller.slots[0]);
    expect(g.jobBlocker('holzfaeller')).toBeNull();
    expect(g.assignJob('holzfaeller')).toBe(true);
    const p = g.state.people.find((q) => q.job === 'holzfaeller')!;
    expect(toasts().at(-1)).toBe(`${p.name} ist jetzt ${p.f ? 'Holzfällerin' : 'Holzfäller'}.`);
    expect(g.villagers.find((v) => v.person === p.id)?.job).toBe('holzfaeller');
    expect(g.state.stats.jobs).toBe(1);
    expect(g.assignJob('holzfaeller')).toBe(true);
    expect(g.jobBlocker('holzfaeller')?.short).toBe('Alle Plätze besetzt');
    addDone(g, 'muehle');
    expect(g.helpers()).toHaveLength(GUILD.minHelpers);
    expect(g.jobBlocker('bauer')?.short).toBe('Zu wenig Helfer');
    expect(g.helperCount()).toBe(GUILD.minHelpers);
    // Wer am wenigsten kann, wird wieder Helfer; seine Erfahrung bleibt
    const [best, least] = g.jobHolders('holzfaeller');
    best.exp = { holzfaeller: 30 };
    least.exp = { holzfaeller: 10 };
    expect(g.unassignJob('holzfaeller')).toBe(true);
    expect(least.job).toBeUndefined();
    expect(expIn(least, 'holzfaeller')).toBe(10);
    expect(best.job).toBe('holzfaeller');
    // Wer schon Erfahrung hat, bekommt den Beruf zuerst wieder
    expect(g.assignJob('holzfaeller')).toBe(true);
    expect(least.job).toBe('holzfaeller');
    // Ohne Zunfthaus gibt es keine Berufe mehr
    expect(g.demolish(hall.id)).toBe(true);
    expect(g.state.people.some((q) => q.job)).toBe(false);
    expect(g.villagers.some((v) => v.job)).toBe(false);
    expect(toasts().at(-1)).toContain('sind wieder Helfer.');
  });

  it('Leute mit Beruf arbeiten von selbst, aber mit Pausen', () => {
    const g = newGame();
    guild(g, 'holzfaeller');
    expect(g.assignJob('holzfaeller')).toBe(true);
    const v = holder(g, 'holzfaeller');
    const p = g.personOf(v)!;
    run(g, 1);
    expect(v.task?.type).toBe('chop');
    for (let i = 0; i < 120 && !expIn(p, 'holzfaeller'); i++) run(g, 0.5);
    expect(expIn(p, 'holzfaeller')).toBe(JOBS.holzfaeller.exp);
    expect(g.state.res.wood).toBeGreaterThan(0);
    // Jetzt eine Pause
    expect(v.task).toBeNull();
    run(g, JOB_RANKS[0].restMs / 1000 - 2);
    expect(v.task).toBeNull();
    expect(g.figureInfo(v.id)?.doing).toMatch(/macht eine Pause|ist zu Hause|geht nach Hause/);
    run(g, 3);
    expect(v.task?.type).toBe('chop');
    // Antippen schickt einen Helfer, nicht den Holzfäller
    const busy = new Set(g.villagers.filter((w) => w.task).map((w) => w.id));
    const tree = world.trees.findIndex((t, i) => g.treeAlive(i) && !g.isTreeBusy(i) && Math.hypot(t.x - 14, t.z - 14) < 8);
    expect(g.tapTree(tree)).toBe(true);
    const sent = g.villagers.find((w) => w.task && !busy.has(w.id))!;
    expect(sent.job).toBeUndefined();
  });

  it('ein voller Holzvorrat ohne Markt lässt die Holzfäller ruhen', () => {
    const g = newGame();
    guild(g, 'holzfaeller');
    g.state.res.wood = g.capacity('wood');
    g.assignJob('holzfaeller');
    run(g, 3);
    expect(holder(g, 'holzfaeller').task).toBeNull();
    expect(g.figureInfo(holder(g, 'holzfaeller').id)?.doing).toMatch(/sucht Arbeit|ist zu Hause|geht nach Hause/);
  });

  it('Bauern ernten reife Felder, Steinhauer bauen Stein ab', () => {
    const g = newGame();
    addDone(g, 'haus');
    guild(g, 'bauer', 'steinhauer');
    g.state.res.food = 0;
    g.state.res.stone = 0;
    expect(g.assignJob('bauer')).toBe(true);
    expect(g.assignJob('steinhauer')).toBe(true);
    const field = g.state.buildings.find((b) => b.type === 'feld' && b.done)!;
    expect(field).toBeDefined();
    field.planted = clock - 1e9;
    run(g, 1);
    expect(holder(g, 'bauer').task).toEqual({ type: 'harvest', building: field.id });
    expect(holder(g, 'steinhauer').task?.type).toBe('mine');
    run(g, 60);
    expect(g.state.res.food).toBeGreaterThan(0);
    expect(g.state.res.stone).toBeGreaterThan(0);
  });

  it('Erfahrung macht bereit für die nächste Stufe, der Aufstieg kostet Gold, ein besseres Zunfthaus lehrt schneller', () => {
    const g = newGame();
    const hall = guild(g, 'holzfaeller');
    g.assignJob('holzfaeller');
    const v = holder(g, 'holzfaeller');
    const p = g.personOf(v)!;
    expect(g.worksToNextRank(p)).toBe(JOB_RANKS[1].exp / JOBS.holzfaeller.exp);
    hall.level = 2;
    expect(g.worksToNextRank(p)).toBe(Math.ceil(JOB_RANKS[1].exp / (JOBS.holzfaeller.exp * GUILD.learn[1])));
    hall.level = 1;
    // Stufen werden schneller, aber nicht viel
    for (let i = 1; i < JOB_RANKS.length; i++) {
      expect(JOB_RANKS[i].exp).toBeGreaterThan(JOB_RANKS[i - 1].exp);
      expect(JOB_RANKS[i].work).toBeLessThan(JOB_RANKS[i - 1].work);
      expect(JOB_RANKS[i].restMs).toBeLessThan(JOB_RANKS[i - 1].restMs);
    }
    const chop = g.workDurationMs({ type: 'chop', tree: 0 });
    p.exp = { holzfaeller: JOB_RANKS[1].exp - JOBS.holzfaeller.exp };
    v.jobRank = g.jobRank(p);
    expect(g.workDurationMs({ type: 'chop', tree: 0 }, v)).toBeCloseTo(chop);
    for (let i = 0; i < 120 && !g.jobReady(p); i++) run(g, 0.5);
    // Bereit, aber noch nicht aufgestiegen; mehr Erfahrung sammelt er nicht
    expect(g.jobReady(p)).toBe(true);
    expect(g.jobRank(p)).toBe(0);
    expect(v.ready).toBe(true);
    expect(g.worksToNextRank(p)).toBe(0);
    expect(g.readyWorkers()).toEqual([p]);
    const er = p.f ? 'sie' : 'er';
    expect(toasts()).toContain(`${p.name} hat genug gelernt: Im Zunfthaus kann ${er} für ${PROMOTION.job[0]} Gold ${p.f ? 'Gesellin' : 'Geselle'} werden.`);
    for (let i = 0; i < 40; i++) run(g, 0.5);
    expect(expIn(p, 'holzfaeller')).toBe(JOB_RANKS[1].exp);
    expect(g.workDurationMs({ type: 'chop', tree: 0 }, v)).toBeCloseTo(chop);
    // Aufstieg gegen Gold
    g.state.res.gold = PROMOTION.job[0] - 1;
    expect(g.promoteWorkerBlocker(p)?.short).toBe('Fehlt: 1 Gold');
    expect(g.promoteWorker(p.id)).toBe(false);
    g.state.res.gold = PROMOTION.job[0];
    expect(g.promoteWorker(p.id)).toBe(true);
    expect(g.state.res.gold).toBe(0);
    expect(g.jobRank(p)).toBe(1);
    expect(v.jobRank).toBe(1);
    expect(v.ready).toBe(false);
    expect(g.state.stats.promoted).toBe(1);
    expect(events.some((e) => e.type === 'villagerChanged' && e.promoted && e.villager === v)).toBe(true);
    expect(toasts().at(-1)).toBe(`${p.name} ist jetzt ${p.f ? 'Gesellin (Holzfällerin)' : 'Geselle (Holzfäller)'} und arbeitet jetzt etwas schneller. Lohn ab jetzt: ${WAGES.gold[1]} Gold.`);
    expect(g.workDurationMs({ type: 'chop', tree: 0 }, v)).toBeCloseTo(chop * JOB_RANKS[1].work);
    for (let i = 0; i < 40 && expIn(p, 'holzfaeller') === JOB_RANKS[1].exp; i++) run(g, 0.5);
    expect(expIn(p, 'holzfaeller')).toBeGreaterThan(JOB_RANKS[1].exp);
    expect(v.restUntil).toBeGreaterThan(clock + JOB_RANKS[1].restMs - 1000);
    // Die Erfahrung bleibt beim Neuladen
    const loaded = newGame();
    const q = loaded.state.people.find((x) => x.id === p.id)!;
    expect(q.job).toBe('holzfaeller');
    expect(loaded.jobRank(q)).toBe(1);
    expect(loaded.villagers.find((w) => w.person === p.id)?.jobRank).toBe(1);
  });

  it('wird die Arbeitsstätte abgerissen, werden die Leute wieder Helfer', () => {
    const g = newGame();
    guild(g, 'holzfaeller');
    g.assignJob('holzfaeller');
    const p = g.state.people.find((q) => q.job)!;
    expect(g.demolish(byType(g, 'saege').id)).toBe(true);
    expect(p.job).toBeUndefined();
    expect(toasts().at(-1)).toContain(`${p.name} ist wieder ${p.f ? 'Helferin' : 'Helfer'}.`);
    expect(g.villagers.some((v) => v.job)).toBe(false);
  });

  it('ein Soldat nimmt seinen Namen mit in die Kaserne und wieder heraus', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    const before = g.state.people.map((p) => p.name);
    expect(g.trainSoldier(k.id)).toBe(true);
    const who = k.training!.who!;
    expect(before).toContain(who.name);
    expect(g.state.people.map((p) => p.name)).not.toContain(who.name);
    expect(toasts().at(-1)).toMatch(new RegExp(`^${who.name} wird (zum Krieger|zur Kriegerin) ausgebildet`));
    // Übersteht das Neuladen während der Ausbildung; ein Soldat aus einem älteren Spielstand
    // ohne Namen bekommt dabei einen, der im Dorf noch frei ist
    g.state.army.push({ id: 999, house: 0, drills: 0, rank: 0, kind: 'bogner' });
    g.save();
    const loaded = newGame();
    const old = loaded.state.army.find((a) => a.id === 999)!;
    expect(old.name).toBeTruthy();
    expect(loaded.state.people.map((p) => p.name)).not.toContain(old.name);
    expect(old.name).not.toBe(who.name);
    const k2 = byType(loaded, 'kaserne');
    expect(k2.training?.who).toEqual(who);
    k2.training!.start -= 1e9;
    run(loaded, 0.1);
    const sol = loaded.state.army.find((a) => a.id !== 999)!;
    expect(sol.name).toBe(who.name);
    const fig = loaded.soldiers.find((v) => v.soldier === sol.id)!;
    expect(loaded.figureInfo(fig.id)).toMatchObject({ name: who.name, title: who.f ? 'Kriegerin · Rekrutin' : 'Krieger · Rekrut' });
    expect(loaded.figureInfo(fig.id)?.progress?.text).toBe(`Noch ${RANKS[1].drills} Übungen bis ${who.f ? 'Kämpferin' : 'Kämpfer'}`);
  });

  it('beim Antippen zeigt jede Figur Namen, Beruf und Stufe', () => {
    const g = newGame();
    guild(g, 'holzfaeller');
    const helper = g.villagers[0];
    const p0 = g.personOf(helper)!;
    expect(g.figureInfo(helper.id)).toMatchObject({ name: p0.name, title: p0.f ? 'Helferin' : 'Helfer' });
    expect(g.figureInfo(helper.id)?.progress).toBeUndefined();
    g.assignJob('holzfaeller');
    const v = holder(g, 'holzfaeller');
    const p = g.personOf(v)!;
    const info = g.figureInfo(v.id)!;
    expect(info.title).toBe(p.f ? 'Holzfällerin · Lehrling' : 'Holzfäller · Lehrling');
    expect(info.progress).toEqual({ value: 0, text: `Noch ${JOB_RANKS[1].exp} Arbeiten bis ${p.f ? 'Gesellin' : 'Geselle'}` });
    p.exp = { holzfaeller: JOB_RANKS[2].exp };
    p.ranks = { holzfaeller: 2 };
    expect(g.figureInfo(v.id)?.title).toBe(p.f ? 'Holzfällerin · Meisterin' : 'Holzfäller · Meister');
    expect(g.figureInfo(v.id)?.progress?.text).toBe('Hat ausgelernt');
    run(g, 1);
    expect(g.figureInfo(v.id)?.doing).toMatch(/Holz hacken|hackt Holz/);
    expect(g.figureInfo(g.builders[0].id)).toMatchObject({ name: 'Gernot', title: 'Baumeister' });
    expect(g.figureInfo(-5)).toBeNull();
  });

  it('Spielstände aus Version 0.0.11 zeigen auf die richtige Aufgabe', () => {
    const ins = QUEST_INSERTS.find((q) => q.version === 5)!;
    expect(QUESTS[ins.at - 1].title).toBe('Baue eine Mühle');
    expect(QUESTS.slice(ins.at, ins.at + 2).map((q) => q.title)).toEqual(['Baue ein Zunfthaus', 'Gib einem Bewohner einen Beruf']);
    const load = (quest: number) => {
      const old: any = { ...newGame().state, quest, qv: 4 };
      delete old.people;
      storage.setItem(SAVE_KEY, JSON.stringify(old));
      return newGame().currentQuest()?.title;
    };
    expect(load(ins.at - 1)).toBe('Baue eine Mühle');
    expect(load(ins.at)).toBe('Baue ein Zunfthaus');
    // Damals folgte „Werte ein Feld auf Stufe 2 auf“, danach „Erreiche Level 4“
    expect(load(ins.at + 1)).toBe('Erreiche Level 4');
    const at = QUESTS.findIndex((q) => q.title === 'Habe 4 Bewohner mit Beruf');
    expect(QUESTS.slice(at, at + 3).map((q) => q.title)).toEqual(['Habe 4 Bewohner mit Beruf', 'Ein Lehrling wird Geselle', 'Baue einen Stall']);
  });

  it('Spielstände aus Version 0.0.12 bekommen die Fischerhütte als nächste Aufgabe', () => {
    const ins = QUEST_INSERTS.find((q) => q.version === 6)!;
    expect(QUESTS[ins.at - 1].title).toBe('Gib einem Bewohner einen Beruf');
    expect(QUESTS.slice(ins.at, ins.at + 2).map((q) => q.title)).toEqual(['Baue eine Fischerhütte', 'Fange 5 Fische']);
    expect(QUESTS[ins.at + 2].title).toBe('Werte ein Feld auf Stufe 2 auf');
    const load = (quest: number) => {
      const old: any = { ...newGame().state, quest, qv: 5 };
      delete old.stats.fish;
      storage.setItem(SAVE_KEY, JSON.stringify(old));
      return newGame();
    };
    expect(load(ins.at - 1).currentQuest()?.title).toBe('Gib einem Bewohner einen Beruf');
    expect(load(ins.at).currentQuest()?.title).toBe('Baue eine Fischerhütte');
    expect(load(ins.at).state.stats.fish).toBe(0);
    expect(load(ins.at + 1).currentQuest()?.title).toBe('Erreiche Level 4');
  });
});

describe('Lohn', () => {
  /** Zunfthaus und Sägewerk fertig; danach so viel Gold wie angegeben */
  function guild(g: Game, gold: number): void {
    addDone(g, 'zunfthaus');
    addDone(g, 'saege');
    g.state.res.wood = 0;
    g.state.res.gold = gold;
  }
  const worker = (g: Game) => g.villagers.find((v) => v.job === 'holzfaeller')!;

  it('das erste Zunfthaus bringt eine Kasse für die ersten Löhne, ein neues nicht mehr', () => {
    const g = newGame();
    const hall = addDone(g, 'zunfthaus');
    expect(g.state.res.gold).toBe(500 + WAGES.startGold);
    expect(toasts().some((t) => t.includes(`${WAGES.startGold} Gold für die ersten Löhne`))).toBe(true);
    // Verdient ist das Gold nicht: Die Aufgabe „Verdiene 15 Gold“ zählt es nicht
    expect(g.state.stats.gold).toBe(0);
    expect(g.demolish(hall.id)).toBe(true);
    addDone(g, 'zunfthaus');
    expect(g.state.res.gold).toBe(500);
  });

  it('wer einen Beruf bekommt, erhält gleich den ersten Lohn; ohne Gold gibt es keinen Beruf', () => {
    const g = newGame();
    guild(g, 0);
    expect(g.jobBlocker('holzfaeller')?.short).toBe('Kein Gold für Lohn');
    expect(g.jobBlocker('holzfaeller')?.long).toContain(`${WAGES.gold[0]} Gold Lohn für ${WAGE_MINUTES} Minuten`);
    expect(g.assignJob('holzfaeller')).toBe(false);
    g.state.res.gold = 5;
    expect(g.assignJob('holzfaeller')).toBe(true);
    const p = g.personOf(worker(g))!;
    expect(g.state.res.gold).toBe(5 - WAGES.gold[0]);
    expect(g.state.stats.wages).toBe(WAGES.gold[0]);
    expect(p.paid).toBe(clock + WAGES.periodMs);
    expect(g.isPaid(p)).toBe(true);
    expect(g.wageTotal()).toBe(WAGES.gold[0]);
    expect(events.some((e) => e.type === 'float' && e.text === `Lohn −${WAGES.gold[0]} Gold`)).toBe(true);
  });

  it('ist die Lohnzeit um, zahlt das Dorf von selbst weiter, solange Gold da ist', () => {
    const g = newGame();
    guild(g, 10);
    g.assignJob('holzfaeller');
    const p = g.personOf(worker(g))!;
    run(g, WAGES.periodMs / 1000 + 1);
    expect(g.state.res.gold).toBe(10 - 2 * WAGES.gold[0]);
    expect(g.isPaid(p)).toBe(true);
    expect(g.unpaidWorkers()).toHaveLength(0);
  });

  it('ohne Lohn legen sie die Arbeit nieder und machen weiter, sobald wieder Gold da ist', () => {
    const g = newGame();
    guild(g, WAGES.gold[0]);
    g.assignJob('holzfaeller');
    const v = worker(g);
    const p = g.personOf(v)!;
    expect(g.state.res.gold).toBe(0);
    run(g, 1);
    expect(v.task?.type).toBe('chop');
    // Lohnzeit vorbei, kein Gold mehr
    p.paid = clock;
    run(g, 0.6);
    expect(g.unpaidWorkers()).toEqual([p]);
    expect(toasts().at(-1)).toContain(`Kein Gold für den Lohn: ${p.name} arbeitet nicht weiter`);
    expect(toasts().at(-1)).toContain('Markt');
    // Die angefangene Arbeit macht er fertig, dann nichts mehr
    for (let i = 0; i < 60 && v.task; i++) run(g, 0.5);
    expect(v.task).toBeNull();
    run(g, JOB_RANKS[0].restMs / 1000 + 5);
    expect(v.task).toBeNull();
    expect(g.figureInfo(v.id)?.doing).toBe('wartet auf Lohn');
    // Nur eine Meldung, nicht jede halbe Sekunde
    expect(toasts().filter((t) => t.startsWith('Kein Gold für den Lohn'))).toHaveLength(1);
    g.state.res.gold = 3;
    run(g, 1);
    expect(g.isPaid(p)).toBe(true);
    expect(g.state.res.gold).toBe(3 - WAGES.gold[0]);
    expect(toasts()).toContain('Der Lohn ist bezahlt. Alle arbeiten wieder.');
    expect(v.task?.type).toBe('chop');
  });

  it('Gesellen und Meister verdienen mehr; reicht das Gold nicht, kommen die Günstigsten zuerst dran', () => {
    const g = newGame();
    addDone(g, 'haus');
    guild(g, 10);
    g.assignJob('holzfaeller');
    g.assignJob('holzfaeller');
    const [a, b] = g.jobHolders('holzfaeller');
    a.exp = { holzfaeller: JOB_RANKS[1].exp };
    b.exp = { holzfaeller: 0 };
    // Bereit allein reicht nicht: Erst der Aufstieg bringt mehr Lohn
    expect(g.wageOf(a)).toBe(WAGES.gold[0]);
    a.ranks = { holzfaeller: 1 };
    expect(g.wageOf(a)).toBe(WAGES.gold[1]);
    expect(g.wageOf(b)).toBe(WAGES.gold[0]);
    a.exp = { holzfaeller: JOB_RANKS[2].exp };
    a.ranks = { holzfaeller: 2 };
    expect(g.wageOf(a)).toBe(WAGES.gold[2]);
    expect(g.wageTotal()).toBe(WAGES.gold[2] + WAGES.gold[0]);
    g.state.res.gold = WAGES.gold[2];
    a.paid = clock;
    b.paid = clock;
    run(g, 0.6);
    expect(g.isPaid(b)).toBe(true);
    expect(g.isPaid(a)).toBe(false);
    expect(g.state.res.gold).toBe(WAGES.gold[2] - WAGES.gold[0]);
  });

  it('offline wird kein Lohn fällig: Nach der Rückkehr zahlt das Dorf nur einmal', () => {
    const g = newGame();
    guild(g, 10);
    g.assignJob('holzfaeller');
    g.save();
    clock += 10 * WAGES.periodMs;
    const loaded = newGame();
    run(loaded, 1);
    expect(loaded.state.res.gold).toBe(10 - 2 * WAGES.gold[0]);
    expect(loaded.unpaidWorkers()).toHaveLength(0);
  });

  it('wer wieder Helfer wird, bekommt keinen Lohn mehr', () => {
    const g = newGame();
    guild(g, 10);
    g.assignJob('holzfaeller');
    expect(g.unassignJob('holzfaeller')).toBe(true);
    expect(g.state.people.some((p) => p.paid !== undefined)).toBe(false);
    run(g, WAGES.periodMs / 1000 + 1);
    expect(g.state.res.gold).toBe(10 - WAGES.gold[0]);
  });

  it('alte Spielstände mit Zunfthaus bekommen die Kasse einmal, beim zweiten Laden nicht mehr', () => {
    const g = newGame();
    guild(g, 0);
    const old: any = JSON.parse(JSON.stringify(g.state));
    delete old.stats.wages;
    storage.setItem(SAVE_KEY, JSON.stringify(old));
    const loaded = newGame();
    expect(loaded.state.res.gold).toBe(WAGES.startGold);
    expect(loaded.state.stats.wages).toBe(0);
    loaded.save();
    expect(newGame().state.res.gold).toBe(WAGES.startGold);
    // Ohne Zunfthaus gibt es nichts
    const plain: any = JSON.parse(JSON.stringify(newGame().state));
    plain.buildings = plain.buildings.filter((b: BuildingData) => b.type !== 'zunfthaus');
    plain.stats.built = {};
    plain.res.gold = 0;
    delete plain.stats.wages;
    storage.setItem(SAVE_KEY, JSON.stringify(plain));
    expect(newGame().state.res.gold).toBe(0);
  });
});
