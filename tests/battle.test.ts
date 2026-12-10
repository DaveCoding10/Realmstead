import { describe, expect, it } from 'vitest';
import { BattleSim, STEP, autoDeploy, blockedCells, canDeploy, deployCells } from '../src/game/battle';
import { COMBAT, PLACES, isTarget, troopPower, winPercent, type TroopKind } from '../src/game/config';
import { createSite } from '../src/game/sites';

const targets = PLACES.filter(isTarget);

/** n Soldaten einer Art und eines Rangs */
function army(kind: TroopKind, rank: number, n: number, from = 1): { soldier: number; kind: TroopKind; rank: number }[] {
  return Array.from({ length: n }, (_, i) => ({ soldier: from + i, kind, rank }));
}

describe('Aufstellen', () => {
  it('nur außerhalb der Palisade und auf freien Feldern', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      const cells = deployCells(L);
      const blocked = blockedCells(L);
      const g = COMBAT.deployGap;
      let count = 0;
      for (let x = 0; x < L.size; x++) {
        for (let z = 0; z < L.size; z++) {
          if (!cells[x * L.size + z]) continue;
          count++;
          expect(blocked[x * L.size + z], `${p.id} ${x},${z}`).toBe(0);
          const inCore = x >= L.core.x0 - g && x <= L.core.x1 + g && z >= L.core.z0 - g && z <= L.core.z1 + g;
          expect(inCore, `${p.id} ${x},${z}`).toBe(false);
        }
      }
      expect(count, p.id).toBeGreaterThan(60);
      for (const w of L.walls) expect(canDeploy(L, w.x + 0.5, w.z + 0.5, cells)).toBe(false);
      for (const u of L.units) expect(canDeploy(L, u.x, u.z, cells)).toBe(false);
      expect(canDeploy(L, -0.5, 3, cells)).toBe(false);
      expect(canDeploy(L, 3, L.size + 0.2, cells)).toBe(false);
    }
  });

  it('automatisch: alle auf erlaubten Feldern, Krieger näher am Ort als Bogenschützen', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      for (const side of [0, 1, 2, 3] as const) {
        const troops = autoDeploy(L, [...army('bogner', 0, 4), ...army('krieger', 1, 6, 10)], side);
        expect(troops).toHaveLength(10);
        for (const t of troops) expect(canDeploy(L, t.x, t.z), `${p.id} Seite ${side}`).toBe(true);
        const c = L.size / 2;
        const dist = (k: TroopKind) => {
          const list = troops.filter((t) => t.kind === k);
          return list.reduce((n, t) => n + Math.hypot(t.x - c, t.z - c), 0) / list.length;
        };
        expect(dist('krieger'), `${p.id} Seite ${side}`).toBeLessThanOrEqual(dist('bogner') + 0.5);
      }
    }
  });
});

describe('Kampf', () => {
  it('gleiche Aufstellung und gleicher Startwert ergeben genau denselben Kampf', () => {
    const L = createSite('weidenfurt')!;
    const troops = autoDeploy(L, [...army('krieger', 1, 5), ...army('bogner', 1, 3, 10)], 1);
    const a = new BattleSim(L, troops, 42);
    const b = new BattleSim(L, troops, 42);
    for (let i = 0; i < 300; i++) {
      a.step();
      b.step();
    }
    expect(a.fighters.map((f) => [f.x, f.z, f.hp])).toEqual(b.fighters.map((f) => [f.x, f.z, f.hp]));
    expect(a.run()).toEqual(b.run());
    // Ein anderer Startwert ergibt einen anderen Verlauf
    const c = new BattleSim(L, troops, 43);
    for (let i = 0; i < 300; i++) c.step();
    expect(c.fighters.map((f) => f.hp)).not.toEqual(b.fighters.map((f) => f.hp));
  });

  it('eine viel stärkere Armee siegt überall, eine viel schwächere verliert', () => {
    for (const p of targets) {
      const L = createSite(p.id)!;
      const strong = autoDeploy(L, army('krieger', 1, Math.ceil(p.power * 0.75)));
      expect(winPercent(troopPower(strong), p.power)).toBeGreaterThan(75);
      const won = new BattleSim(L, strong, 1).run();
      expect(won.won, `${p.id} stark`).toBe(true);
      expect(won.slain).toBe(L.units.length);
      const weak = autoDeploy(L, army('krieger', 0, Math.max(1, Math.floor(p.power * 0.5))));
      const lost = new BattleSim(L, weak, 1).run();
      expect(lost.won, `${p.id} schwach`).toBe(false);
      expect(lost.fallen.length).toBeGreaterThan(0);
      expect(lost.seconds).toBeLessThanOrEqual(COMBAT.maxSeconds + STEP);
    }
  });

  it('Krieger brechen durch die Palisade, wenn der Weg zum Tor weit ist', () => {
    const L = createSite('tannengrund')!;
    // Von Norden: Das Tor liegt im Süden
    const sim = new BattleSim(L, autoDeploy(L, army('krieger', 2, 12), 2), 3);
    sim.run();
    expect(sim.walls.some((w) => w.dead)).toBe(true);
  });

  it('Bogenschützen schießen über die Palisade, brechen sie aber nicht auf', () => {
    const L = createSite('weidenfurt')!;
    const sim = new BattleSim(L, autoDeploy(L, army('bogner', 2, 8), 2), 5);
    const o = sim.run();
    expect(sim.walls.every((w) => !w.dead)).toBe(true);
    expect(o.slain).toBeGreaterThan(0);
  });

  it('stürzt ein Wachturm ein, fällt der Bogenschütze oben mit', () => {
    const L = createSite('felsenheim')!;
    const sim = new BattleSim(L, autoDeploy(L, army('krieger', 2, 20)), 9);
    const o = sim.run();
    expect(o.won).toBe(true);
    expect(sim.towers.every((t) => t.dead)).toBe(true);
    const onTowers = sim.fighters.filter((f) => f.tower >= 0);
    expect(onTowers.length).toBe(4);
    for (const f of onTowers) {
      expect(f.dead).toBe(true);
      expect(f.diedAt).toBeLessThanOrEqual(sim.towers[f.tower].diedAt);
    }
  });

  it('Verteidiger gehen Streife, bis jemand in die Nähe kommt; dann bläst einer ins Horn', () => {
    const L = createSite('weidenfurt')!;
    // Ein einzelner Rekrut, so weit weg von allen Verteidigern wie möglich
    const cells = deployCells(L);
    let far = { x: 0, z: 0, d: -1 };
    for (let x = 0; x < L.size; x++) {
      for (let z = 0; z < L.size; z++) {
        if (!cells[x * L.size + z]) continue;
        const d = Math.min(...L.units.map((u) => Math.hypot(u.x - x - 0.5, u.z - z - 0.5)));
        if (d > far.d) far = { x: x + 0.5, z: z + 0.5, d };
      }
    }
    expect(far.d).toBeGreaterThan(COMBAT.defenders.krieger.aggro + 1);
    const sim = new BattleSim(L, [{ soldier: 1, kind: 'krieger', rank: 0, x: far.x, z: far.z }], 1);
    const start = sim.fighters.filter((f) => f.side === 'd' && f.patrol).map((f) => [f.x, f.z]);
    expect(start.length).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) sim.step();
    expect(sim.hornAt).toBe(-1);
    expect(sim.fighters.filter((f) => f.side === 'd').every((f) => !f.alert)).toBe(true);
    for (let i = 0; i < 40; i++) sim.step();
    const moved = sim.fighters.filter((f) => f.side === 'd' && f.patrol).map((f) => [f.x, f.z]);
    expect(moved).not.toEqual(start);
    // Läuft er weiter heran, merken es die Wachen
    let horn = false;
    for (let i = 0; i < 600 && !horn; i++) {
      sim.step();
      horn = sim.events.some((e) => e.type === 'horn');
    }
    expect(horn).toBe(true);
    expect(sim.hornAt).toBeGreaterThan(0);
  });

  it('Bogenschützen und Türme schießen Pfeile, die erst beim Ankommen treffen', () => {
    const L = createSite('felsenheim')!;
    // Von Osten, an einem Turm vorbei
    const sim = new BattleSim(L, autoDeploy(L, [...army('krieger', 2, 8), ...army('bogner', 2, 6, 20)], 1), 2);
    const high = new Set<boolean>();
    for (let i = 0; i < 2400 && !sim.done; i++) {
      sim.step();
      for (const a of sim.arrows) {
        high.add(a.high);
        expect(a.t1).toBeGreaterThan(a.t0);
      }
    }
    // Pfeile von Türmen (hoch) und von deinen Bogenschützen (vom Boden)
    expect([...high].sort()).toEqual([false, true]);
  });
});
