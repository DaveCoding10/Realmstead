import { beforeEach, describe, expect, it } from 'vitest';
import { canDeploy, deployCells } from '../src/game/battle';
import { RANKS, WORLD_MAP, XP_LEVELS, rankOf, troopPower } from '../src/game/config';
import { Game } from '../src/game/game';
import { createSite } from '../src/game/sites';
import { createWorld } from '../src/game/world';
import { Deployment } from '../src/ui/deploy';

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

const world = createWorld();
let clock = 1_700_000_000_000;

/** Spiel mit Kaserne und Soldaten: so viele Krieger und Bogenschützen mit diesen Übungen */
function warGame(krieger: number[], bogner: number[]): Game {
  const storage = new MemoryStorage();
  const g = new Game(world, { now: () => clock, random: () => 0.5, storage });
  g.state.xp = XP_LEVELS[WORLD_MAP.level - 1];
  g.state.level = WORLD_MAP.level;
  g.state.map.known.push('hohlweg', 'weidenfurt');
  for (const d of krieger) g.state.army.push({ id: g.state.nextId++, house: 0, drills: d, rank: rankOf(d), kind: 'krieger' });
  for (const d of bogner) g.state.army.push({ id: g.state.nextId++, house: 0, drills: d, rank: rankOf(d), kind: 'bogner' });
  return g;
}

/** Ein erlaubtes Feld nahe der Mitte des Südrands */
function southCell(id: string): { x: number; z: number } {
  const L = createSite(id)!;
  const cells = deployCells(L);
  for (let z = L.size - 1; z >= 0; z--) {
    for (let d = 0; d < L.size; d++) {
      const x = Math.floor(L.size / 2) + (d % 2 ? -1 : 1) * Math.ceil(d / 2);
      if (x >= 0 && x < L.size && cells[x * L.size + z]) return { x: x + 0.5, z: z + 0.5 };
    }
  }
  throw new Error('kein Feld');
}

describe('Truppen aufstellen', () => {
  beforeEach(() => {
    clock = 1_700_000_000_000;
  });

  it('stellt die erfahrensten zuerst auf und wechselt die Truppenart, wenn eine leer ist', () => {
    const g = warGame([0, 20], [6]);
    const d = new Deployment(g, createSite('hohlweg')!);
    expect(d.kind).toBe('krieger');
    expect(d.total('krieger')).toBe(2);
    expect(d.total('bogner')).toBe(1);
    const p = southCell('hohlweg');
    expect(d.place(p.x, p.z)).toBe('ok');
    expect(d.placed[0].rank).toBe(RANKS.length - 1);
    expect(d.place(p.x, p.z)).toBe('ok');
    // Beide Krieger stehen, als Nächstes kommt der Bogenschütze
    expect(d.kind).toBe('bogner');
    expect(d.place(p.x, p.z)).toBe('ok');
    expect(d.placed.map((t) => t.kind)).toEqual(['krieger', 'krieger', 'bogner']);
    expect(d.place(p.x, p.z)).toBe('none');
    expect(d.power()).toBe(troopPower(d.placed));
  });

  it('Figuren an derselben Stelle rücken auseinander und bleiben auf erlaubten Feldern', () => {
    const g = warGame([0, 0, 0, 0, 0], []);
    const L = createSite('weidenfurt')!;
    const d = new Deployment(g, L);
    const p = southCell('weidenfurt');
    for (let i = 0; i < 5; i++) expect(d.place(p.x, p.z)).toBe('ok');
    for (const a of d.placed) {
      expect(canDeploy(L, a.x, a.z)).toBe(true);
      for (const b of d.placed) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.3);
    }
  });

  it('im Ort oder außerhalb des Plans darf niemand stehen', () => {
    const g = warGame([0], []);
    const L = createSite('hohlweg')!;
    const d = new Deployment(g, L);
    expect(d.place((L.core.x0 + L.core.x1) / 2, (L.core.z0 + L.core.z1) / 2)).toBe('bad');
    expect(d.place(-1, 3)).toBe('bad');
    expect(d.placed).toHaveLength(0);
  });

  it('zurücknehmen und „Alle aufstellen“ auf der Seite der schon Aufgestellten', () => {
    const g = warGame([0, 0, 5], [0, 0]);
    const L = createSite('hohlweg')!;
    const d = new Deployment(g, L);
    const p = southCell('hohlweg');
    d.place(p.x, p.z);
    const first = d.placed[0].soldier;
    d.remove(first);
    expect(d.placed).toHaveLength(0);
    d.place(p.x, p.z);
    expect(d.placeAll()).toBe(4);
    expect(d.placed).toHaveLength(5);
    expect(new Set(d.placed.map((t) => t.soldier)).size).toBe(5);
    // Alle stehen im Süden, auf erlaubten Feldern
    for (const t of d.placed) {
      expect(canDeploy(L, t.x, t.z)).toBe(true);
      expect(t.z).toBeGreaterThan(L.size / 2);
    }
    expect(d.placeAll()).toBe(0);
    // Das Spiel nimmt die Aufstellung an
    expect(g.attack('hohlweg', d.orders())).toBe(true);
    expect(g.state.battle?.troops).toHaveLength(5);
  });

  it('Soldaten im Kampf stehen nicht zur Wahl', () => {
    const g = warGame([0, 0], []);
    const d = new Deployment(g, createSite('hohlweg')!);
    const p = southCell('hohlweg');
    d.place(p.x, p.z);
    expect(g.attack('hohlweg', d.orders())).toBe(true);
    const again = new Deployment(g, createSite('weidenfurt')!);
    expect(again.total('krieger')).toBe(1);
  });
});
