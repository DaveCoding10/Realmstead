/*
 * Version 0.0.16: Stall, Wildpferde fangen, Futter, Pferde verbessern, Reiter,
 * Aufstieg gegen Gold und die Übernahme älterer Spielstände.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { autoDeploy, troopStats } from '../src/game/battle';
import {
  BUILDINGS,
  COMBAT,
  FOOD,
  HORSES,
  HORSE_LEVELS,
  JOB_RANKS,
  PROMOTION,
  QUESTS,
  RANKS,
  RIDER_RANKS,
  SAVE_KEY,
  TROOPS,
  WORLD_MAP,
  XP_LEVELS,
  YIELD,
  placeById,
  troopPower,
} from '../src/game/config';
import { Game, PATH_RULE } from '../src/game/game';
import { createSite } from '../src/game/sites';
import type { BuildingData, BuildingType, GameEvent, PersonData } from '../src/game/types';
import { createWorld, type World } from '../src/game/world';
import { catchOutMs, createWorldMap } from '../src/game/worldmap';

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

/** Level 10 mit Kaserne und Stall; die Herden sind entdeckt */
function horseGame(): { g: Game; k: BuildingData; st: BuildingData } {
  const g = newGame();
  const k = addDone(g, 'kaserne');
  const st = addDone(g, 'stall');
  g.state.xp = XP_LEVELS[WORLD_MAP.level - 1];
  g.state.map.known.push('weidenhang', 'pferdeau', 'rossheide', 'wolfsbau');
  return { g, k, st };
}

/** Pferde in den Stall stellen */
function addHorses(g: Game, ...levels: number[]): void {
  for (const level of levels) g.state.horses.push({ id: g.state.nextId++, name: `Pferd ${g.state.nextId}`, level });
}

/** Ausbildung sofort beenden */
function train(g: Game, k: BuildingData, kind: 'krieger' | 'reiter' = 'krieger'): void {
  expect(g.trainSoldier(k.id, kind)).toBe(true);
  k.training!.start -= 1e9;
  run(g, 0.1);
  expect(k.training).toBeUndefined();
}

/** Zunfthaus bauen und Helfer zu Pferdeknechten machen (Lehrlinge) */
function grooms(g: Game, n: number): PersonData[] {
  if (!g.guildHall()) addDone(g, 'zunfthaus');
  for (let i = 0; i < n; i++) expect(g.assignJob('pferdeknecht')).toBe(true);
  return g.jobHolders('pferdeknecht');
}

/** Ganze Reise der Pferdeknechte abwarten */
function finishCatch(g: Game): void {
  jump(g, g.catchRemainingMs() + 10);
  expect(g.state.map.catch).toBeNull();
}

beforeEach(() => {
  clock = 1_700_000_000_000;
  storage = new MemoryStorage();
  events = [];
});

describe('Stall', () => {
  it('gibt es ab Level 10 einmal, er braucht eine Kaserne und hat Platz für Pferde', () => {
    const g = newGame();
    g.state.level = 10;
    expect(g.buildBlocker('stall')?.short).toBe('Braucht Kaserne');
    addDone(g, 'kaserne');
    expect(g.buildBlocker('stall')).toBeNull();
    const st = addDone(g, 'stall');
    expect(g.buildBlocker('stall')?.short).toBe('Schon vorhanden');
    expect(g.stallCapacity()).toBe(HORSES.stalls[0]);
    st.level = 2;
    expect(g.stallCapacity()).toBe(HORSES.stalls[1]);
    expect(QUESTS.some((q) => q.build === 'stall')).toBe(true);
  });

  it('lässt sich nicht abreißen, solange Pferde darin stehen', () => {
    const { g, st } = horseGame();
    addHorses(g, 1);
    expect(g.demolishBlocker(st)?.short).toBe('Pferde wohnen hier');
    expect(g.releaseHorse(g.state.horses[0].id)).toBe(true);
    expect(g.state.horses).toHaveLength(0);
    expect(g.demolishBlocker(st)).toBeNull();
  });
});

describe('Wildpferde fangen', () => {
  it('Herden liegen auf freien Wiesen und verändern die Landschaft der Weltkarte nicht', () => {
    const map = createWorldMap();
    for (const id of ['weidenhang', 'pferdeau', 'rossheide']) {
      const p = placeById(id)!;
      expect(p.kind).toBe('herde');
      expect(p.herd).toBeGreaterThan(0);
      // Kein Wald, See oder Berg mitten auf der Herde
      expect(map.trees.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 0.6)).toBe(false);
      expect(map.lakes.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < Math.max(l.rx, l.rz) + 0.3)).toBe(false);
    }
  });

  it('erst mit fertigem Stall, dann kostet es Proviant und dauert hin und zurück', () => {
    const g = newGame();
    g.state.level = WORLD_MAP.level;
    g.state.map.known.push('pferdeau');
    expect(g.catchBlocker('pferdeau')?.short).toBe('Braucht einen Stall');
    expect(g.catchBlocker('wolfsbau')?.short).toBe('Nicht möglich');
    expect(g.catchBlocker('weidenhang')?.short).toBe('Nicht möglich');
    addDone(g, 'kaserne');
    addDone(g, 'stall');
    // Nur Pferdeknechte fangen Pferde; zwei Lehrlinge führen zwei Pferde nach Hause
    expect(g.catchBlocker('pferdeau')?.short).toBe('Kein Pferdeknecht');
    grooms(g, 2);
    g.state.res.food = HORSES.catchCost.food! - 1;
    expect(g.catchBlocker('pferdeau')?.short).toBe('Fehlt: 1 Nahrung');
    g.state.res.food = 100;
    expect(g.catchBlocker('pferdeau')).toBeNull();
    const xp = g.state.xp;
    expect(g.catchHorses('pferdeau')).toBe(true);
    expect(g.state.res.food).toBe(100 - HORSES.catchCost.food!);
    const p = placeById('pferdeau')!;
    expect(g.state.map.catch?.out).toBe(catchOutMs(p.x, p.z));
    expect(g.catchRemainingMs()).toBe(g.catchTripMs('pferdeau'));
    expect(g.catchPhase()).toBe('out');
    expect(g.catchBlocker('weidenhang')?.short).toBe('Nicht möglich');
    expect(g.catchBlocker('pferdeau')?.short).toBe('Unterwegs');
    expect(events.some((e) => e.type === 'catchChanged')).toBe(true);
    jump(g, g.state.map.catch!.out + 10);
    expect(g.catchPhase()).toBe('look');
    const at = g.catchPos()!;
    expect(Math.hypot(at.x - p.x, at.z - p.z)).toBeLessThan(0.01);
    expect(g.state.horses).toHaveLength(0);
    finishCatch(g);
    expect(g.state.horses).toHaveLength(p.herd!);
    expect(g.state.horses.every((h) => h.level === 1 && h.rider === undefined)).toBe(true);
    expect(new Set(g.state.horses.map((h) => h.name)).size).toBe(p.herd);
    expect(g.state.stats.horses).toBe(p.herd);
    expect(g.state.xp).toBe(xp + HORSES.xpCatch * p.herd!);
    expect(toasts().at(-1)).toMatch(/^Deine Pferdeknechte sind zurück und bringen .+ mit! Die Pferde stehen jetzt im Stall\.$/);
    expect(events.some((e) => e.type === 'horsesChanged')).toBe(true);
    // Die Herde ist jetzt scheu, eine andere nicht
    expect(g.catchBlocker('pferdeau')?.short).toBe('Herde ist scheu');
    jump(g, HORSES.shyMs);
    expect(g.catchBlocker('pferdeau')).toBeNull();
  });

  it('nur so viele, wie in den Stall passen', () => {
    const { g } = horseGame();
    grooms(g, 2);
    addHorses(g, 1, 1);
    expect(g.stallRoom()).toBe(1);
    expect(g.catchHorses('rossheide')).toBe(true);
    finishCatch(g);
    expect(g.state.horses).toHaveLength(HORSES.stalls[0]);
    expect(g.state.stats.horses).toBe(1);
    expect(g.catchBlocker('weidenhang')?.short).toBe('Stall voll');
  });

  it('Pferde und die Reise der Pferdeknechte bleiben beim Neuladen', () => {
    const { g } = horseGame();
    grooms(g, 1);
    addHorses(g, 2);
    expect(g.catchHorses('weidenhang')).toBe(true);
    g.save();
    const loaded = newGame();
    expect(loaded.state.horses).toEqual(g.state.horses);
    expect(loaded.state.map.catch).toEqual(g.state.map.catch);
    // Ohne Stall gibt es keine Pferde
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    raw.buildings = raw.buildings.filter((b: BuildingData) => b.type !== 'stall');
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(newGame().state.horses).toEqual([]);
  });
});

describe('Pferde fressen mit', () => {
  it('jedes Pferd braucht Nahrung', () => {
    const { g } = horseGame();
    const before = g.foodPerMinute();
    addHorses(g, 1, 1);
    expect(g.foodPerMinute()).toBeCloseTo(before + 2 * HORSES.food);
    expect(FOOD.perVillagerPerMin).toBeGreaterThan(0);
  });

  it('ohne Nahrung läuft zuerst ein Pferd ohne Reiter davon, zuletzt das eines Reiters', () => {
    const { g, k } = horseGame();
    addHorses(g, 2);
    train(g, k, 'reiter');
    addHorses(g, 1);
    const sol = g.state.army[0];
    expect(sol.kind).toBe('reiter');
    g.state.res.food = 0;
    run(g, HORSES.runAfterMs / 1000 + 0.5);
    expect(g.state.horses).toHaveLength(1);
    expect(g.horseOf(sol.id)).toBeDefined();
    expect(toasts().some((t) => t.includes('hatte Hunger und ist davongelaufen!'))).toBe(true);
    run(g, HORSES.runEveryMs / 1000 + 0.5);
    expect(g.state.horses).toHaveLength(0);
    expect(sol.kind).toBe('krieger');
    expect(g.soldiers[0].troop).toBe('krieger');
    expect(toasts().at(-1)).toContain('kämpft jetzt zu Fuß');
  });

  it('wer wieder Nahrung hat, behält seine Pferde', () => {
    const { g } = horseGame();
    addHorses(g, 1);
    g.state.res.food = 0;
    run(g, HORSES.runAfterMs / 2000);
    g.state.res.food = 200;
    run(g, 1);
    g.state.res.food = 0;
    run(g, HORSES.runAfterMs / 2000 + 1);
    expect(g.state.horses).toHaveLength(1);
  });
});

describe('Pferde verbessern', () => {
  it('kostet Gold, das Schlachtross braucht Stall Stufe 2', () => {
    const { g, st } = horseGame();
    addHorses(g, 1);
    const h = g.state.horses[0];
    g.state.res.gold = HORSE_LEVELS[1].gold - 1;
    expect(g.horseUpgradeBlocker(h)?.short).toBe('Fehlt: 1 Gold');
    expect(g.upgradeHorse(h.id)).toBe(false);
    g.state.res.gold = 200;
    const xp = g.state.xp;
    expect(g.upgradeHorse(h.id)).toBe(true);
    expect(h.level).toBe(2);
    expect(g.state.res.gold).toBe(200 - HORSE_LEVELS[1].gold);
    expect(g.state.stats.horseUps).toBe(1);
    expect(g.state.xp).toBe(xp + HORSES.xpTrain);
    expect(g.horseUpgradeBlocker(h)?.short).toBe('Ab Stall Stufe 2');
    st.level = 2;
    expect(g.upgradeHorse(h.id)).toBe(true);
    expect(h.level).toBe(3);
    expect(g.horseUpgradeBlocker(h)?.short).toBe('Bestes Pferd');
  });
});

describe('Reiter', () => {
  it('brauchen einen Stall und ein freies Pferd', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    expect(g.trainBlocker(k, 'reiter')?.short).toBe('Braucht einen Stall');
    addDone(g, 'stall');
    expect(g.trainBlocker(k, 'reiter')?.short).toBe('Kein freies Pferd');
    addHorses(g, 1, 2);
    expect(g.trainBlocker(k, 'reiter')).toBeNull();
    // Er bekommt das beste Pferd; es ist ihm schon während der Ausbildung versprochen
    expect(g.trainSoldier(k.id, 'reiter')).toBe(true);
    const best = g.state.horses.find((h) => h.level === 2)!;
    expect(k.training?.horse).toBe(best.id);
    expect(g.freeHorses().map((h) => h.id)).not.toContain(best.id);
    expect(g.releaseHorse(best.id)).toBe(false);
    k.training!.start -= 1e9;
    run(g, 0.1);
    const sol = g.state.army[0];
    expect(sol.kind).toBe('reiter');
    expect(best.rider).toBe(sol.id);
    expect(g.state.stats.riders).toBe(1);
    expect(g.soldiers[0]).toMatchObject({ troop: 'reiter', horse: 2 });
    expect(g.armyPower()).toBe(RIDER_RANKS[0].power + HORSE_LEVELS[1].power);
    expect(toasts().some((t) => t.includes(`reitet auf ${best.name}`))).toBe(true);
    // Ein besseres Pferd macht ihn stärker
    g.state.buildings.find((b) => b.type === 'stall')!.level = 2;
    expect(g.upgradeHorse(best.id)).toBe(true);
    expect(g.soldiers[0].horse).toBe(3);
    expect(g.armyPower()).toBe(RIDER_RANKS[0].power + HORSE_LEVELS[2].power);
  });

  it('wird er entlassen, bleibt sein Pferd im Stall', () => {
    const { g, k } = horseGame();
    addHorses(g, 1);
    train(g, k, 'reiter');
    const sol = g.state.army[0];
    expect(g.dismissSoldier(k.id, sol.id)).toBe(true);
    expect(g.state.army).toHaveLength(0);
    expect(g.state.horses).toHaveLength(1);
    expect(g.state.horses[0].rider).toBeUndefined();
  });

  it('fällt er im Kampf, kehrt sein Pferd allein zurück', () => {
    const { g, k } = horseGame();
    addHorses(g, 1);
    train(g, k, 'reiter');
    const sol = g.state.army[0];
    g.state.battle = { place: 'wolfsbau', seed: 1, start: clock, dur: 0, troops: [{ soldier: sol.id, kind: 'reiter', rank: 0, horse: 1, x: 1, z: 1 }], won: false, fallen: [sol.id], slain: 0 };
    expect(g.finishBattle()).toBe(true);
    expect(g.state.army).toHaveLength(0);
    expect(g.state.horses[0].rider).toBeUndefined();
    expect(toasts().at(-1)).toContain('Ein Pferd kehrt ohne Reiter in den Stall zurück.');
  });

  it('kämpfen stärker als Krieger, ein besseres Pferd hilft, und sie stehen vorne', () => {
    expect(troopStats('reiter', 0).hp).toBeGreaterThan(troopStats('krieger', 0).hp);
    expect(troopStats('reiter', 0).speed).toBeGreaterThan(troopStats('krieger', 0).speed);
    expect(troopStats('reiter', 0, 3).hp).toBe(Math.round(COMBAT.troops.reiter[0].hp * HORSE_LEVELS[2].combat));
    expect(troopStats('reiter', 0, 3).speed).toBeGreaterThan(troopStats('reiter', 0, 1).speed);
    // Für Krieger zählt kein Pferd
    expect(troopStats('krieger', 1, 3)).toEqual(troopStats('krieger', 1));
    expect(troopPower([{ kind: 'reiter', rank: 0, horse: 2 }])).toBe(RIDER_RANKS[0].power + HORSE_LEVELS[1].power);
    const L = createSite('wolfsbau')!;
    const placed = autoDeploy(L, [
      { soldier: 1, kind: 'bogner', rank: 0 },
      { soldier: 2, kind: 'reiter', rank: 0, horse: 1 },
      { soldier: 3, kind: 'krieger', rank: 0 },
    ]);
    const south = (id: number) => placed.find((t) => t.soldier === id)!.z;
    // Bogenschützen stehen hinten (weiter im Süden)
    expect(south(1)).toBeGreaterThan(south(2));
    expect(placed.find((t) => t.soldier === 2)?.horse).toBe(1);
  });

  it('ziehen mit der Stufe ihres Pferdes in den Kampf', () => {
    const { g, k } = horseGame();
    addHorses(g, 3);
    train(g, k, 'reiter');
    const sol = g.state.army[0];
    const L = createSite('wolfsbau')!;
    const [t] = autoDeploy(L, [{ soldier: sol.id, kind: 'reiter', rank: 0 }]);
    expect(g.attack('wolfsbau', [{ soldier: sol.id, x: t.x, z: t.z }])).toBe(true);
    expect(g.state.battle?.troops[0]).toMatchObject({ kind: 'reiter', horse: 3 });
    // Im Kampf frisst sein Pferd nicht mit
    expect(g.homeHorses()).toHaveLength(0);
  });

  it('sind teurer und von Anfang an stark', () => {
    expect(TROOPS.reiter.horse).toBe(true);
    expect(TROOPS.reiter.ranks).toBe(RIDER_RANKS);
    expect(RIDER_RANKS.map((r) => r.drills)).toEqual(RANKS.map((r) => r.drills));
  });
});

describe('Aufstieg gegen Gold: ältere Spielstände', () => {
  it('vor Version 0.0.16 ergeben sich Stufen und Ränge wie früher aus Erfahrung und Übungen', () => {
    const g = newGame();
    const k = addDone(g, 'kaserne');
    train(g, k);
    g.state.army[0].drills = RANKS[1].drills + 1;
    const p = g.state.people[0];
    p.exp = { holzfaeller: JOB_RANKS[1].exp + 5, bauer: JOB_RANKS[2].exp };
    g.save();
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!);
    delete raw.promo;
    delete raw.horses;
    for (const a of raw.army) delete a.rank;
    for (const q of raw.people) delete q.ranks;
    storage.setItem(SAVE_KEY, JSON.stringify(raw));
    const old = newGame();
    expect(old.state.promo).toBe(1);
    expect(old.state.horses).toEqual([]);
    expect(old.state.army[0].rank).toBe(1);
    expect(old.state.people[0].ranks).toEqual({ holzfaeller: 1, bauer: 2 });
    // Gespeichert mit Version 0.0.16: Wer bereit ist, steigt nicht von selbst auf
    old.state.people[0].exp = { holzfaeller: JOB_RANKS[1].exp };
    old.state.people[0].ranks = {};
    old.state.army[0].drills = RANKS[2].drills;
    old.save();
    const now = newGame();
    expect(now.jobRank(now.state.people[0], 'holzfaeller')).toBe(0);
    expect(now.jobReady(now.state.people[0], 'holzfaeller')).toBe(true);
    expect(now.state.army[0].rank).toBe(1);
    expect(now.soldierReady(now.state.army[0])).toBe(true);
    expect(now.soldiers[0].ready).toBe(true);
  });

  it('Reiter ohne Pferd kämpfen nach dem Laden zu Fuß', () => {
    const { g } = horseGame();
    g.state.army.push({ id: g.state.nextId++, house: 0, drills: 0, rank: 0, kind: 'reiter' });
    g.save();
    expect(newGame().state.army[0].kind).toBe('krieger');
  });

  it('die Aufgabe „Ein Lehrling wird Geselle“ zählt erst den Aufstieg', () => {
    const g = newGame();
    const q = QUESTS.find((x) => x.title === 'Ein Lehrling wird Geselle')!;
    g.state.people[0].exp = { holzfaeller: JOB_RANKS[1].exp };
    expect(q.progress(g.state)).toBe(0);
    g.state.people[0].ranks = { holzfaeller: 1 };
    expect(q.progress(g.state)).toBe(1);
    expect(PROMOTION.job[0]).toBeGreaterThan(0);
  });
});

describe('Zäune verschieben', () => {
  it('ein Zaunfeld lässt sich kostenlos auf ein freies Feld setzen', () => {
    const g = newGame();
    g.state.level = 10;
    g.state.res.wood = 100;
    let from: [number, number] | null = null;
    let to: [number, number] | null = null;
    for (let x = 2; x < world.size - 2 && !to; x++) {
      for (let z = 2; z < world.size - 2 && !to; z++) {
        if (!g.tileFree(x, z)) continue;
        if (!from) from = [x, z];
        else to = [x, z];
      }
    }
    expect(g.addFence(...from!)).toBe('added');
    const wood = g.state.res.wood;
    // Nicht auf einen Weg oder ein Gebäude
    const [px, pz] = g.state.paths[0];
    expect(g.moveFence(...from!, px, pz)).toBe(false);
    expect(g.moveFence(...from!, ...to!)).toBe(true);
    expect(g.hasFence(...from!)).toBe(false);
    expect(g.hasFence(...to!)).toBe(true);
    expect(g.state.fences).toEqual([to]);
    expect(g.state.res.wood).toBe(wood);
    expect(events.at(-1)).toEqual({ type: 'fenceChanged' });
    expect(newGame().hasFence(...to!)).toBe(true);
    expect(g.moveFence(...from!, ...to!)).toBe(false);
  });
});
