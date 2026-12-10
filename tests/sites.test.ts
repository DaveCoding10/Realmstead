import { describe, expect, it } from 'vitest';
import { DEFENDERS, MAX_DIFFICULTY, PLACES, SITE, defensePower, isTarget, winChance, winPercent, type DefenderKind } from '../src/game/config';
import { SITE_SIZES, createSite, type SiteLayout } from '../src/game/sites';
import type { Cost } from '../src/game/types';

const targets = PLACES.filter(isTarget);
/** Wert einer Beute: Gold zählt fünffach (so etwa tauscht der Markt) */
const lootValue = (c: Cost): number => (c.wood ?? 0) + (c.food ?? 0) + (c.stone ?? 0) + (c.gold ?? 0) * 5;

/** Wer oder was auf jedem Feld steht */
function occupancy(L: SiteLayout): Map<string, string> {
  const cells = new Map<string, string>();
  const claim = (x: number, z: number, what: string) => {
    const key = `${x},${z}`;
    expect(cells.get(key), `${L.id}: ${what} auf ${key} (schon ${cells.get(key)})`).toBeUndefined();
    cells.set(key, what);
  };
  for (const b of L.buildings) for (let x = b.x; x < b.x + b.w; x++) for (let z = b.z; z < b.z + b.h; z++) claim(x, z, b.kind);
  for (const w of L.walls) claim(w.x, w.z, 'wall');
  for (const w of L.water) claim(w.x, w.z, 'water');
  for (const w of L.paths) claim(w.x, w.z, 'path');
  return cells;
}

describe('Fremde Orte: Jarle, Schwierigkeit und Beute', () => {
  it('jedes Dorf hat einen Jarl, Räuber einen Hauptmann', () => {
    for (const p of PLACES.filter((p) => p.kind === 'volk')) {
      expect(p.leader).toMatch(/^Jarl [A-ZÄÖÜ][a-zäöüß]+$/);
      expect(p.defense?.jarl).toBe(1);
    }
    expect(PLACES.find((p) => p.id === 'weidenfurt')?.leader).toBe('Jarl Kalf');
    for (const p of PLACES.filter((p) => p.kind === 'raeuber')) expect(p.leader).toMatch(/^Hauptmann /);
  });

  it('alle Völker, Räuber und Tiere kann man angreifen; Fundorte und Eichenau nicht', () => {
    for (const p of PLACES) expect(isTarget(p)).toBe(p.kind === 'volk' || p.kind === 'raeuber' || p.kind === 'tiere');
    for (const p of targets) {
      expect(p.difficulty).toBeGreaterThanOrEqual(1);
      expect(p.difficulty).toBeLessThanOrEqual(MAX_DIFFICULTY);
      expect(p.power).toBe(defensePower(p.defense));
    }
  });

  it('je schwerer ein Ort, desto stärker die Verteidiger und desto mehr Beute', () => {
    for (const a of targets) {
      for (const b of targets) {
        if (a.difficulty >= b.difficulty) continue;
        expect(a.power, `${a.id} vor ${b.id}`).toBeLessThan(b.power);
        expect(lootValue(a.loot), `${a.id} vor ${b.id}`).toBeLessThan(lootValue(b.loot));
      }
    }
    // Jeder Schwierigkeitsgrad kommt vor
    expect(new Set(targets.map((p) => p.difficulty)).size).toBe(MAX_DIFFICULTY);
  });

  it('Siegchance: ohne Soldaten keine, bei gleicher Kampfkraft die Hälfte, mehr Soldaten helfen', () => {
    expect(winChance(0, 10)).toBe(0);
    expect(winChance(10, 10)).toBeCloseTo(0.5);
    expect(winChance(15, 10)).toBeCloseTo(0.771, 2);
    expect(winChance(20, 10)).toBeCloseTo(0.889, 2);
    let last = 0;
    for (let own = 1; own <= 60; own++) {
      const c = winChance(own, 20);
      expect(c).toBeGreaterThan(last);
      last = c;
    }
    expect(winPercent(0, 10)).toBe(0);
    expect(winPercent(1, 41)).toBe(1);
    expect(winPercent(500, 4)).toBe(99);
    expect(winPercent(10, 10)).toBe(50);
  });
});

describe('Plan eines fremden Ortes', () => {
  it('gibt es nur für Orte, die man angreifen kann, und er ist jedes Mal gleich', () => {
    for (const p of PLACES) {
      const L = createSite(p.id);
      if (!isTarget(p)) {
        expect(L).toBeNull();
        continue;
      }
      expect(L).toEqual(createSite(p.id));
    }
    expect(createSite('gibtsnicht')).toBeNull();
  });

  it('nichts überlappt, alles liegt auf dem Plan', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      expect(L.size).toBe(SITE.size);
      const cells = occupancy(L);
      for (const key of cells.keys()) {
        const [x, z] = key.split(',').map(Number);
        expect(x >= 0 && z >= 0 && x < L.size && z < L.size, `${p.id} ${key}`).toBe(true);
      }
      for (const b of L.buildings) expect([b.w, b.h]).toEqual(SITE_SIZES[b.kind]);
      for (const t of [...L.trees, ...L.rocks]) {
        const key = `${Math.floor(t.x)},${Math.floor(t.z)}`;
        expect(cells.get(key), `${p.id}: Baum oder Fels auf ${key}`).toBeUndefined();
      }
    }
  });

  it('alle Verteidiger stehen da, Bogenschützen auch oben auf den Türmen', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      const counts: Partial<Record<DefenderKind, number>> = {};
      for (const u of L.units) counts[u.kind] = (counts[u.kind] ?? 0) + 1;
      const towers = L.buildings.filter((b) => b.kind === 'turm');
      expect(towers.length, p.id).toBe(p.defense.turm ?? 0);
      for (const k of Object.keys(DEFENDERS) as DefenderKind[]) {
        if (k !== 'turm') expect(counts[k] ?? 0, `${p.id} ${k}`).toBe(p.defense[k] ?? 0);
      }
      const cells = occupancy(L);
      const spots = new Set<string>();
      for (const u of L.units) {
        const key = `${Math.floor(u.x)},${Math.floor(u.z)}`;
        expect(spots.has(key), `${p.id}: zwei Figuren auf ${key}`).toBe(false);
        spots.add(key);
        const under = cells.get(key);
        if (u.onTower) expect(under).toBe('turm');
        else expect(under === undefined || under === 'path', `${p.id}: ${u.kind} auf ${under}`).toBe(true);
        // Streife nur über freie Felder
        if (!u.patrol) continue;
        for (let i = 0; i <= 20; i++) {
          const x = Math.floor(u.x + ((u.patrol.x - u.x) * i) / 20);
          const z = Math.floor(u.z + ((u.patrol.z - u.z) * i) / 20);
          const c = cells.get(`${x},${z}`);
          expect(c === undefined || c === 'path', `${p.id}: Streife über ${c}`).toBe(true);
        }
      }
    }
  });

  it('Dörfer haben ein Langhaus mit dem Jarl davor, Palisade und Tor; Höhlen sind offen', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      const halls = L.buildings.filter((b) => b.kind === 'halle');
      if (p.kind === 'volk') {
        expect(halls).toHaveLength(1);
        const jarl = L.units.find((u) => u.kind === 'jarl')!;
        expect(jarl.z).toBeCloseTo(halls[0].z + halls[0].h + 0.5);
        expect(jarl.x).toBeGreaterThan(halls[0].x);
        expect(jarl.x).toBeLessThan(halls[0].x + halls[0].w);
        expect(L.buildings.filter((b) => b.kind === 'lager')).toHaveLength(1);
      } else expect(halls).toHaveLength(0);
      if (p.kind === 'tiere') {
        expect(L.wall).toBeNull();
        expect(L.gate).toBeNull();
        expect(L.buildings.some((b) => b.kind === 'hoehle')).toBe(true);
        continue;
      }
      expect(L.wall).not.toBeNull();
      const g = L.gate!;
      // Das Tor liegt in der Südseite der Palisade, davor führt ein Weg hinaus
      const south = Math.max(...L.walls.map((w) => w.z));
      expect(g.z).toBe(south);
      expect(L.walls.some((w) => w.z === g.z && w.x >= g.x && w.x < g.x + g.w)).toBe(false);
      expect(L.paths.some((w) => w.z === L.size - 1 && w.x === g.x)).toBe(true);
      // Kein Baum innerhalb der Palisade
      const xs = L.walls.map((w) => w.x);
      const zs = L.walls.map((w) => w.z);
      for (const t of L.trees) {
        const inside = t.x > Math.min(...xs) && t.x < Math.max(...xs) + 1 && t.z > Math.min(...zs) && t.z < Math.max(...zs) + 1;
        expect(inside, `${p.id}: Baum in der Palisade`).toBe(false);
      }
    }
  });
});
