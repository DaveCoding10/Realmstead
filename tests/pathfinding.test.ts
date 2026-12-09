import { describe, expect, it } from 'vitest';
import { findPath, type PathGrid } from '../src/game/pathfinding';

/** Quadratisches Raster aus Text: # = Wand, = = Weg, . = Wiese */
function gridFrom(rows: string[]): PathGrid {
  const size = rows.length;
  const at = (x: number, z: number) => rows[z][x];
  return {
    size,
    minCost: 0.5,
    walkable: (x, z) => at(x, z) !== '#',
    cost: (x, z) => (at(x, z) === '=' ? 0.5 : 1),
  };
}

describe('Wegfindung', () => {
  it('geht auf freier Fläche direkt (auch diagonal)', () => {
    const g = gridFrom(['....', '....', '....', '....']);
    const r = findPath(g, { x: 0, z: 0 }, [{ x: 3, z: 3 }]);
    expect(r?.cells).toEqual([{ x: 0, z: 0 }, { x: 1, z: 1 }, { x: 2, z: 2 }, { x: 3, z: 3 }]);
  });

  it('läuft um eine Wand herum durch die Lücke', () => {
    const g = gridFrom(['.....', '####.', '.....', '.####', '.....']);
    const r = findPath(g, { x: 0, z: 0 }, [{ x: 0, z: 4 }]);
    expect(r).not.toBeNull();
    expect(r!.cells.some((c) => c.x === 4 && c.z === 1)).toBe(true);
    expect(r!.cells.some((c) => c.x === 0 && c.z === 3)).toBe(true);
    for (const c of r!.cells) expect(g.walkable(c.x, c.z)).toBe(true);
  });

  it('schneidet keine Ecken', () => {
    const g = gridFrom(['.#', '..']);
    const r = findPath(g, { x: 0, z: 0 }, [{ x: 1, z: 1 }]);
    expect(r?.cells).toEqual([{ x: 0, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 1 }]);
  });

  it('nimmt einen Umweg über den Weg, wenn er schneller ist', () => {
    const g = gridFrom(['.......', '=======', '.......', '.......', '.......', '.......', '.......']);
    const direct = gridFrom(['.......', '.......', '.......', '.......', '.......', '.......', '.......']);
    const viaRoad = findPath(g, { x: 0, z: 0 }, [{ x: 6, z: 0 }]);
    const plain = findPath(direct, { x: 0, z: 0 }, [{ x: 6, z: 0 }]);
    expect(viaRoad!.cells.filter((c) => c.z === 1).length).toBeGreaterThan(3);
    expect(viaRoad!.cost).toBeLessThan(plain!.cost);
  });

  it('meldet, wenn kein Weg existiert', () => {
    const g = gridFrom(['..#..', '..#..', '..#..', '..#..', '..#..']);
    expect(findPath(g, { x: 0, z: 0 }, [{ x: 4, z: 0 }])).toBeNull();
  });

  it('darf auf einem blockierten Feld starten und wählt das nächste Ziel', () => {
    const g = gridFrom(['#....', '.....', '.....', '.....', '.....']);
    const r = findPath(g, { x: 0, z: 0 }, [{ x: 4, z: 0 }, { x: 1, z: 1 }]);
    expect(r?.cells.at(-1)).toEqual({ x: 1, z: 1 });
  });
});
