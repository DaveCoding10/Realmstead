/*
 * Version 0.0.18: Level 12 und 13, die Bergwand am oberen Dorfrand, die Mine mit Eisen und Kohle,
 * die Berufe Bergmann und Schmied und Eisenwaffen für die Soldaten.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { BattleSim, autoDeploy, troopStats } from '../src/game/battle';
import { createSite } from '../src/game/sites';
import {
  BUILDINGS,
  BUILD_CATEGORIES,
  EFFECTS,
  LUXURY,
  FORGE,
  JOBS,
  JOB_ORDER,
  MINE,
  QUESTS,
  QUEST_VERSION,
  SAVE_KEY,
  WEAPONS,
  XP_LEVELS,
  YIELD,
  armyPower,
  atLevel,
  effectText,
  rankOf,
  troopPowerOf,
  type TroopKind,
} from '../src/game/config';
import { Game, PATH_RULE, cliffRule, cliffTurn } from '../src/game/game';
import type { BuildingData, BuildingType, GameEvent, PersonData } from '../src/game/types';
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
  g.state.level = Math.max(g.state.level, 12);
  g.state.buildings.find((b) => b.type === 'lager')!.level = 5;
  Object.assign(g.state.res, { wood: 1000, stone: 1000, food: 500, gold: 500 });
  expect(g.placeBuilding(type, ...freeSpot(g, type))).toBe(true);
  const b = g.state.buildings[g.state.buildings.length - 1];
  b.start -= 1e9;
  run(g, 0.1);
  expect(b.done).toBe(true);
  return b;
}

/** Level 12 mit Zunfthaus, Mine und Schmiede */
function mineGame(): { g: Game; mine: BuildingData; smithy: BuildingData } {
  const g = newGame();
  g.state.xp = XP_LEVELS[11];
  addDone(g, 'zunfthaus');
  const mine = addDone(g, 'mine');
  const smithy = addDone(g, 'schmiede');
  g.state.res.food = 500;
  return { g, mine, smithy };
}

/** Soldaten direkt in die Kaserne stellen und neu laden, damit ihre Figuren entstehen */
function withSoldiers(g: Game, kinds: TroopKind[], drills = 0): Game {
  if (!g.state.buildings.some((b) => b.type === 'kaserne')) addDone(g, 'kaserne');
  for (const kind of kinds) g.state.army.push({ id: g.state.nextId++, house: 0, drills, rank: rankOf(drills), kind });
  g.save();
  return newGame();
}

const holder = (g: Game, k: 'bergmann' | 'schmied'): PersonData => g.jobHolders(k)[0];
/** Feld unter einer Figur */
const cellAt = (p: { x: number; z: number }) => ({ x: Math.floor(p.x + world.size / 2), z: Math.floor(p.z + world.size / 2) });
const figureOf = (g: Game, p: PersonData) => g.villagers.find((v) => v.person === p.id)!;

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Level 12 und 13', () => {
  it('gibt es jetzt: Die Mine kommt mit Level 12, ihre zweite Stufe mit Level 13', () => {
    expect(XP_LEVELS.length).toBeGreaterThanOrEqual(13);
    expect(XP_LEVELS[11]).toBeGreaterThan(XP_LEVELS[10]);
    expect(XP_LEVELS[12]).toBeGreaterThan(XP_LEVELS[11]);
    expect(BUILDINGS.mine.level).toBe(12);
    expect(BUILDINGS.mine.upgrades[0].level).toBe(13);
    const g = newGame();
    g.state.level = 11;
    g.state.xp = XP_LEVELS[10];
    (g as unknown as { gainXP(n: number): void }).gainXP(XP_LEVELS[11] - XP_LEVELS[10]);
    expect(g.state.level).toBe(12);
    expect(g.xpRange()).toEqual({ lo: XP_LEVELS[11], hi: XP_LEVELS[12] });
  });

  it('neue Aufgaben stehen am Ende der Liste; alte Spielstände müssen nichts umrechnen', () => {
    const titles = QUESTS.map((q) => q.title);
    const at = titles.indexOf('Erreiche Level 11');
    expect(at).toBeGreaterThan(titles.indexOf('Verbessere ein Pferd'));
    expect(titles.slice(at, at + 7)).toEqual([
      'Erreiche Level 11',
      'Erreiche Level 12',
      'Baue eine Mine',
      'Hole 20 Eisen aus dem Berg',
      'Lass eine Waffe schmieden',
      'Rüste 4 Soldaten mit Eisenwaffen aus',
      'Werte die Mine auf Stufe 2 auf',
    ]);
    expect(QUEST_VERSION).toBe(8);
    expect(QUESTS.find((q) => q.title === 'Baue eine Mine')?.build).toBe('mine');
  });
});

describe('Bergwand und Mine', () => {
  it('die Mine ist ein Rohstoff-Gebäude für Bergleute und steht an der Bergwand', () => {
    const def = BUILDINGS.mine;
    expect([def.w, def.h]).toEqual([2, 2]);
    expect(def.cliff).toBe(true);
    expect(def.maxCount).toBe(1);
    expect(BUILD_CATEGORIES.find((c) => c.entries.includes('mine'))?.id).toBe('rohstoffe');
    expect(JOBS.bergmann.work).toBe('mine');
    expect(JOBS.schmied.work).toBe('schmiede');
    expect(JOB_ORDER).toContain('bergmann');
    expect(JOB_ORDER).toContain('schmied');
    expect(effectText('mine', 1)).toBe(`Platz für 2 Bergleute · ${MINE.ore[0]} Eisen oder Kohle je Gang in den Stollen`);
    expect(effectText('lager', 1)).toBe(`Platz für je ${EFFECTS.storage[0]} Holz, Nahrung, Stein, Eisen, Kohle und Felle, dazu je ${LUXURY.store[0]} Wein, Salz und Gewürze`);
  });

  it('steht nur in der obersten Reihe, nie gedreht und wie alle Gebäude an einem Weg', () => {
    const g = newGame();
    g.state.level = 12;
    // Ein Weg von oben nach unten in der Mitte, daneben ist Platz
    const x = 8;
    for (let z = 0; z < 4; z++) g.state.paths.push([x + 2, z]);
    g.save();
    const h = newGame();
    expect(h.tileFree(x, 0) && h.tileFree(x + 1, 0) && h.tileFree(x, 1) && h.tileFree(x + 1, 1)).toBe(true);
    expect(h.placeBlocker('mine', x, 0)).toBeNull();
    expect(h.placeBlocker('mine', x, 1)).toBe(cliffRule('mine'));
    expect(h.placeBlocker('mine', x, 0, 1)).toBe(cliffTurn('mine'));
    expect(h.placeBlocker('mine', x, 0, 2)).toBe(cliffTurn('mine'));
    expect(cliffRule('mine')).toBe('Die Mine steht direkt an der Bergwand am oberen Rand deines Dorfes.');
    // Ohne Weg daneben geht es auch an der Bergwand nicht
    expect(h.placeBlocker('mine', 6, 0)).toBe(PATH_RULE);
    expect(h.cliffCells().every((c) => c.z === 0 && h.tileFree(c.x, c.z))).toBe(true);
    expect(h.cliffCells().some((c) => c.x === x)).toBe(true);
  });

  it('lässt sich an der Bergwand entlang verschieben, aber nicht drehen und nicht ins Dorf hinein', () => {
    const { g, mine } = mineGame();
    const rot = mine.rot;
    expect(rot).toBe(0);
    expect(g.rotateBuilding(mine.id)).toBe(false);
    expect(mine.rot).toBe(0);
    expect(toasts().at(-1)).toBe(cliffTurn('mine'));
    expect(g.moveBlocker(mine.id, mine.x, mine.z + 1)).not.toBeNull();
    expect(g.moveBlocker(mine.id, mine.x, mine.z, 1)).toBe(cliffTurn('mine'));
  });
});

describe('Bergleute', () => {
  it('gehen in den Stollen, verschwinden dort und bringen Eisen', () => {
    const { g, mine } = mineGame();
    expect(g.assignJob('bergmann')).toBe(true);
    const p = holder(g, 'bergmann');
    const v = figureOf(g, p);
    // Berufstätige suchen sich alle halbe Sekunde Arbeit
    run(g, 0.6);
    expect(v.task).toEqual({ type: 'dig', building: mine.id, ore: 'iron' });
    expect(g.figureInfo(v.id)?.doing).toBe('geht zur Mine');
    for (let i = 0; i < 1200 && !v.inside; i++) run(g, 0.05);
    expect(v.inside).toBe(true);
    expect(g.diggers()).toContain(v);
    expect(g.figureInfo(v.id)?.doing).toBe('arbeitet im Stollen');
    // Er steht im Eingang des Stollens, hinten in der Mine
    const portal = g.minePortal(mine);
    expect(Math.hypot(v.pos.x - portal.x, v.pos.z - portal.z)).toBeLessThan(0.01);
    const iron = g.state.res.iron;
    run(g, MINE.digMs / 1000 + 0.2);
    expect(v.inside).toBe(false);
    expect(g.state.res.iron).toBe(iron + MINE.ore[0]);
    expect(g.state.stats.iron).toBe(MINE.ore[0]);
    expect(p.exp?.bergmann).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'float' && e.text === `+${MINE.ore[0]} Eisen`)).toBe(true);
    // Er kommt vor der Mine heraus, nicht mitten im Gebäude, und geht später wieder hinein (dann für Kohle)
    const out = cellAt(v.pos);
    expect(g.state.buildings.some((b) => b.x <= out.x && out.x < b.x + g.dims(b).w && b.z <= out.z && out.z < b.z + g.dims(b).h)).toBe(false);
    for (let i = 0; i < 4000 && !(v.task?.type === 'dig' && v.inside); i++) run(g, 0.05);
    expect(v.task).toEqual({ type: 'dig', building: mine.id, ore: 'coal' });
    expect(v.inside).toBe(true);
  });

  it('wer im Stollen seinen Beruf verliert oder wessen Mine abgerissen wird, steht danach vor der Mine', () => {
    const { g, mine } = mineGame();
    expect(g.assignJob('bergmann')).toBe(true);
    expect(g.assignJob('bergmann')).toBe(true);
    const [a, b] = g.jobHolders('bergmann').map((p) => figureOf(g, p));
    run(g, 0.6);
    for (let i = 0; i < 1200 && !(a.inside && b.inside); i++) run(g, 0.05);
    expect(a.inside && b.inside).toBe(true);
    const below = (v: typeof a) => cellAt(v.pos).z >= mine.z + g.dims(mine).h;
    // Ohne Beruf gräbt er zu Ende und kommt dann heraus
    const quit = g.jobHolders('bergmann').map((p) => figureOf(g, p)).sort((x, y) => (x.person ?? 0) - (y.person ?? 0));
    expect(g.unassignJob('bergmann')).toBe(true);
    const helper = quit.find((v) => !v.job)!;
    run(g, MINE.digMs / 1000 + 0.3);
    expect(helper.inside).toBeFalsy();
    expect(below(helper)).toBe(true);
    // Wird die Mine abgerissen, steht der andere gleich vor dem Platz, wo sie war
    const other = quit.find((v) => v !== helper)!;
    run(g, 0.6);
    for (let i = 0; i < 2400 && !other.inside; i++) run(g, 0.05);
    expect(other.inside).toBe(true);
    expect(g.demolish(mine.id)).toBe(true);
    run(g, 0.2);
    expect(other.inside).toBeFalsy();
    expect(below(other)).toBe(true);
  });

  it('holen das knappere Erz: etwa 2 Eisen auf 1 Kohle', () => {
    const { g } = mineGame();
    Object.assign(g.state.res, { iron: 0, coal: 0 });
    expect(g.nextOre()).toBe('iron');
    g.state.res.iron = 2;
    expect(g.nextOre()).toBe('coal');
    g.state.res.coal = 1;
    expect(g.nextOre()).toBe('iron');
    g.state.res.iron = 3;
    expect(g.nextOre()).toBe('coal');
    g.state.res.coal = 2;
    expect(g.nextOre()).toBe('iron');
    // Ist ein Erz voll, holen sie das andere; sind beide voll, ruht die Arbeit
    g.state.res.iron = g.capacity('iron');
    expect(g.nextOre()).toBe('coal');
    g.state.res.coal = g.capacity('coal');
    expect(g.nextOre()).toBeNull();
    g.state.res.iron = 0;
    expect(g.nextOre()).toBe('iron');
  });

  it('arbeiten nicht, solange die Mine im Bau ist oder das Lager für beide Erze voll ist', () => {
    const { g, mine } = mineGame();
    expect(g.assignJob('bergmann')).toBe(true);
    const v = figureOf(g, holder(g, 'bergmann'));
    Object.assign(g.state.res, { iron: g.capacity('iron'), coal: g.capacity('coal') });
    run(g, 2);
    expect(v.task).toBeNull();
    expect(g.figureInfo(v.id)?.doing).toBe('wartet: Das Lager ist voll');
    Object.assign(g.state.res, { iron: 0, coal: 0 });
    mine.done = false;
    mine.start = clock;
    run(g, 2);
    expect(v.task).toBeNull();
  });

  it('Eisen und Kohle passen ins Lager wie Holz und Stein, der Markt handelt sie nicht', () => {
    const { g } = mineGame();
    expect(g.capacity('iron')).toBe(g.capacity('stone'));
    expect(g.capacity('coal')).toBe(g.capacity('stone'));
  });
});

describe('Schmied und Waffen', () => {
  it('Waffen kosten Eisen und Kohle und geben im Kampf mehr Schaden und Kampfkraft', () => {
    for (const k of ['krieger', 'bogner', 'reiter'] as TroopKind[]) {
      expect(WEAPONS[k].cost.iron).toBeGreaterThan(0);
      expect(WEAPONS[k].cost.coal).toBeGreaterThan(0);
      expect(troopStats(k, 0, 1, true).dmg).toBeGreaterThan(troopStats(k, 0, 1, false).dmg);
      expect(troopStats(k, 0, 1, true).hp).toBe(troopStats(k, 0, 1, false).hp);
      expect(troopPowerOf(k, 0, 1, true)).toBe(troopPowerOf(k, 0, 1, false) + WEAPONS[k].power);
    }
  });

  it('bestellen: braucht Schmiede, Level 12 und Eisen und Kohle; höchstens 5 auf einmal', () => {
    const g = newGame();
    expect(g.orderBlocker('krieger')?.short).toBe('Braucht Schmiede');
    addDone(g, 'schmiede');
    g.state.level = 11;
    expect(g.orderBlocker('krieger')?.short).toBe('Ab Level 12');
    g.state.level = 12;
    Object.assign(g.state.res, { iron: 0, coal: 0 });
    expect(g.orderBlocker('krieger')?.short).toBe(`Fehlt: ${WEAPONS.krieger.cost.iron} Eisen, ${WEAPONS.krieger.cost.coal} Kohle`);
    expect(g.orderWeapon('krieger')).toBe(false);
    Object.assign(g.state.res, { iron: 100, coal: 100 });
    expect(g.orderWeapon('krieger')).toBe(true);
    expect(g.state.res.iron).toBe(100 - WEAPONS.krieger.cost.iron!);
    expect(g.state.res.coal).toBe(100 - WEAPONS.krieger.cost.coal!);
    expect(g.state.forge).toEqual(['krieger']);
    expect(toasts().at(-1)).toBe('Eisenschwert bestellt. Mache im Zunfthaus einen Helfer zum Schmied, sonst schmiedet sie niemand.');
    for (let i = 1; i < FORGE.queue; i++) expect(g.orderWeapon('bogner')).toBe(true);
    expect(g.orderBlocker('krieger')?.short).toBe('Genug bestellt');
    expect(g.orderWeapon('krieger')).toBe(false);
    expect(g.state.forge).toHaveLength(FORGE.queue);
  });

  it('abbestellen gibt Eisen und Kohle zurück; die Schmiede lässt sich dann erst abreißen', () => {
    const g = newGame();
    const smithy = addDone(g, 'schmiede');
    Object.assign(g.state.res, { iron: 50, coal: 50, wood: 100 });
    expect(g.orderWeapon('reiter')).toBe(true);
    expect(g.demolishBlocker(smithy)?.short).toBe('Waffen bestellt');
    expect(g.openOrders()).toBe(1);
    expect(g.cancelWeapon()).toBe(true);
    expect(g.state.forge).toEqual([]);
    expect(Object.fromEntries((['iron', 'coal', 'wood'] as const).map((k) => [k, g.state.res[k]]))).toEqual({ iron: 50, coal: 50, wood: 100 });
    expect(toasts().at(-1)).toBe('Eisenlanze abbestellt. Du bekommst 5 Eisen · 2 Kohle · 10 Holz zurück.');
    expect(g.cancelWeapon()).toBe(false);
    expect(g.demolishBlocker(smithy)).toBeNull();
  });

  it('den Beruf Schmied gibt es erst ab Level 12', () => {
    const { g } = mineGame();
    g.state.xp = XP_LEVELS[10];
    g.state.level = 11;
    expect(g.jobBlocker('schmied')?.short).toBe('Ab Level 12');
    expect(g.assignJob('schmied')).toBe(false);
    g.state.level = 12;
    expect(g.jobBlocker('schmied')).toBeNull();
    expect(g.assignJob('schmied')).toBe(true);
  });

  it('der Schmied schmiedet die Bestellung; ein Soldat ohne Waffe bekommt sie, die Kampfkraft steigt', () => {
    const base = mineGame().g;
    const g = withSoldiers(base, ['krieger', 'krieger']);
    expect(g.soldiers).toHaveLength(2);
    expect(g.assignJob('schmied')).toBe(true);
    const smith = figureOf(g, holder(g, 'schmied'));
    // Ohne Bestellung wartet er
    run(g, 1);
    expect(smith.task).toBeNull();
    expect(g.figureInfo(smith.id)?.doing).toBe('wartet auf eine Bestellung');
    Object.assign(g.state.res, { iron: 50, coal: 50 });
    const power = armyPower(g.state);
    expect(g.orderWeapon('krieger')).toBe(true);
    expect(g.orderWeapon('krieger')).toBe(true);
    run(g, 0.6);
    expect(smith.task?.type).toBe('forge');
    // Er hat die erste angefangen: Abbestellen geht nur noch bei der zweiten
    expect(g.openOrders()).toBe(1);
    for (let i = 0; i < 2400 && g.state.stats.forged < 1; i++) run(g, 0.05);
    expect(g.state.stats.forged).toBe(1);
    expect(g.state.forge).toEqual(['krieger']);
    expect(g.state.army.filter((a) => a.weapon)).toHaveLength(1);
    expect(g.soldiers.filter((v) => v.weapon)).toHaveLength(1);
    expect(armyPower(g.state)).toBe(power + WEAPONS.krieger.power);
    expect(events.some((e) => e.type === 'float' && e.text === '+1 Eisenschwert')).toBe(true);
    expect(holder(g, 'schmied').exp?.schmied).toBe(JOBS.schmied.exp);
  });

  it('ohne passenden Soldaten kommt die Waffe in die Waffenkammer; ein neuer Soldat nimmt sie mit', () => {
    const { g } = mineGame();
    const k = addDone(g, 'kaserne');
    expect(g.assignJob('schmied')).toBe(true);
    Object.assign(g.state.res, { iron: 50, coal: 50 });
    expect(g.orderWeapon('krieger')).toBe(true);
    for (let i = 0; i < 2400 && g.state.stats.forged < 1; i++) run(g, 0.05);
    expect(g.armoryCount('krieger')).toBe(1);
    expect(g.trainSoldier(k.id, 'krieger')).toBe(true);
    k.training!.start -= 1e9;
    run(g, 0.1);
    expect(g.state.army[0].weapon).toBe(true);
    expect(g.armoryCount('krieger')).toBe(0);
    expect(g.soldiers[0].weapon).toBe(true);
    // Wird er entlassen, bleibt die Waffe in der Waffenkammer
    expect(g.dismissSoldier(k.id, g.state.army[0].id)).toBe(true);
    expect(g.armoryCount('krieger')).toBe(1);
  });

  it('beim Angriff zählt die Waffe mit: Der Kampf merkt sie sich und schlägt härter zu', () => {
    const base = newGame();
    base.state.map.known.push('wolfsbau');
    const g = withSoldiers(base, ['krieger', 'krieger', 'krieger']);
    g.state.army[0].weapon = true;
    const L = createSite('wolfsbau')!;
    const placed = autoDeploy(L, g.state.army.map((a) => ({ soldier: a.id, kind: a.kind, rank: a.rank })), 0).map(({ soldier, x, z }) => ({ soldier, x, z }));
    expect(g.attack('wolfsbau', placed)).toBe(true);
    const troops = g.state.battle!.troops;
    expect(troops.find((t) => t.soldier === g.state.army[0].id)?.weapon).toBe(true);
    expect(troops.filter((t) => t.weapon)).toHaveLength(1);
    // Die Simulation gibt dem Soldaten mit Waffe mehr Schaden
    const sim = new BattleSim(L, troops, 1);
    const own = sim.fighters.filter((f) => f.side === 'a');
    const armed = own.find((f) => f.soldier === g.state.army[0].id)!;
    const plain = own.find((f) => f.soldier !== g.state.army[0].id)!;
    expect(armed.s.dmg).toBeGreaterThan(plain.s.dmg);
  });
});

describe('Speichern und Laden', () => {
  it('Erz, Bestellungen, Waffenkammer und Waffen der Soldaten bleiben erhalten', () => {
    const g = withSoldiers(mineGame().g, ['krieger', 'bogner']);
    Object.assign(g.state.res, { iron: 33, coal: 12 });
    g.state.forge = ['bogner', 'krieger'];
    g.state.armory = { reiter: 2 };
    g.state.army[0].weapon = true;
    g.save();
    const loaded = newGame();
    expect(loaded.state.res.iron).toBe(33);
    expect(loaded.state.res.coal).toBe(12);
    expect(loaded.state.forge).toEqual(['bogner', 'krieger']);
    expect(loaded.state.armory).toEqual({ reiter: 2 });
    expect(loaded.state.army[0].weapon).toBe(true);
    expect(loaded.state.army[1].weapon).toBeUndefined();
    expect(loaded.soldiers.find((v) => v.soldier === loaded.state.army[0].id)?.weapon).toBe(true);
  });

  it('ältere Spielstände bekommen 0 Eisen und Kohle, keine Bestellungen und eine leere Waffenkammer', () => {
    const g = newGame();
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete raw.res.iron;
    delete raw.res.coal;
    delete raw.forge;
    delete raw.armory;
    delete raw.stats.iron;
    delete raw.stats.coal;
    delete raw.stats.forged;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = newGame();
    expect(loaded.state.res.iron).toBe(0);
    expect(loaded.state.res.coal).toBe(0);
    expect(loaded.state.forge).toEqual([]);
    expect(loaded.state.armory).toEqual({});
    expect(loaded.state.stats.forged).toBe(0);
  });

  it('Unsinn im Spielstand fällt weg', () => {
    const g = newGame();
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.forge = ['krieger', 'drache', 3, 'reiter', 'bogner', 'bogner', 'bogner', 'bogner'];
    raw.armory = { krieger: 2.7, bogner: -1, drache: 4, reiter: 'viel' };
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const loaded = newGame();
    expect(loaded.state.forge).toEqual(['krieger', 'reiter', 'bogner', 'bogner', 'bogner']);
    expect(loaded.state.armory).toEqual({ krieger: 2 });
  });

  it('ein Reiter ohne Pferd kämpft zu Fuß; seine Lanze kommt in die Waffenkammer', () => {
    const g = newGame();
    addDone(g, 'kaserne');
    g.state.army.push({ id: g.state.nextId++, house: 0, drills: 0, rank: 0, kind: 'reiter', weapon: true });
    g.save();
    const loaded = newGame();
    expect(loaded.state.army[0].kind).toBe('krieger');
    expect(loaded.state.army[0].weapon).toBeUndefined();
    expect(loaded.state.armory).toEqual({ reiter: 1 });
  });
});

describe('Mine ausbauen', () => {
  it('Stufe 2 kostet Eisen und bringt mehr Erz je Gang und Platz für einen dritten Bergmann', () => {
    expect(BUILDINGS.mine.upgrades[0].cost.iron).toBeGreaterThan(0);
    expect(atLevel(MINE.ore, 2)).toBeGreaterThan(atLevel(MINE.ore, 1));
    expect(atLevel(JOBS.bergmann.slots, 2)).toBe(3);
  });
});
