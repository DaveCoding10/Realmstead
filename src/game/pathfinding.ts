/*
 * Wegfindung auf dem Raster (A*-Suche).
 * Bewohner laufen um Gebäude, Bäume, Felsen und Wasser herum und nehmen
 * gern Wege, weil sie dort schneller sind.
 */

export interface Cell {
  x: number;
  z: number;
}

export interface PathGrid {
  size: number;
  /** Darf man dieses Feld betreten? */
  walkable(x: number, z: number): boolean;
  /** Zeit, um ein Feld zu durchqueren (kleiner = schneller, z. B. auf Wegen) */
  cost(x: number, z: number): number;
  /** Kleinste mögliche Feldzeit, für die Schätzung der Restzeit */
  minCost: number;
}

export interface PathResult {
  /** Felder vom Start (eingeschlossen) bis zum erreichten Ziel */
  cells: Cell[];
  /** Geschätzte Laufzeit */
  cost: number;
}

const DIRS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** Kleiner Min-Heap für die offene Liste */
export class Heap {
  private readonly items: { k: number; f: number }[] = [];
  get size(): number {
    return this.items.length;
  }
  push(k: number, f: number): void {
    const a = this.items;
    a.push({ k, f });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): number {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top.k;
  }
}

/**
 * Sucht den schnellsten Weg vom Start zu einem der Ziele.
 * Der Start darf blockiert sein (z. B. wenn gerade auf dem Feld gebaut wurde),
 * Ziele müssen betretbar sein. Diagonal geht es nur, wenn beide Nachbarfelder frei sind.
 */
export function findPath(grid: PathGrid, start: Cell, goals: Cell[]): PathResult | null {
  const n = grid.size;
  const key = (x: number, z: number) => x * n + z;
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < n && z < n;
  const goalSet = new Set(goals.filter((g) => inside(g.x, g.z) && grid.walkable(g.x, g.z)).map((g) => key(g.x, g.z)));
  if (!goalSet.size || !inside(start.x, start.z)) return null;
  const goalList = [...goalSet].map((k) => ({ x: Math.floor(k / n), z: k % n }));

  // Schätzung: Luftlinie (mit Diagonalen) mal der kleinsten Feldzeit
  const { minCost } = grid;
  const h = (x: number, z: number) => {
    let best = Infinity;
    for (const g of goalList) {
      const dx = Math.abs(g.x - x);
      const dz = Math.abs(g.z - z);
      best = Math.min(best, (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)) * minCost);
    }
    return best;
  };

  const startKey = key(start.x, start.z);
  const g = new Map<number, number>([[startKey, 0]]);
  const from = new Map<number, number>();
  const closed = new Set<number>();
  const open = new Heap();
  open.push(startKey, h(start.x, start.z));

  while (open.size) {
    const cur = open.pop();
    if (closed.has(cur)) continue;
    closed.add(cur);
    const cx = Math.floor(cur / n);
    const cz = cur % n;
    if (goalSet.has(cur)) {
      const cells: Cell[] = [];
      for (let k: number | undefined = cur; k !== undefined; k = from.get(k)) cells.push({ x: Math.floor(k / n), z: k % n });
      return { cells: cells.reverse(), cost: g.get(cur) ?? 0 };
    }
    const here = grid.walkable(cx, cz) ? grid.cost(cx, cz) : minCost;
    for (const [dx, dz] of DIRS) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!inside(nx, nz) || !grid.walkable(nx, nz)) continue;
      const diagonal = dx !== 0 && dz !== 0;
      if (diagonal && (!grid.walkable(cx + dx, cz) || !grid.walkable(cx, cz + dz))) continue;
      const nk = key(nx, nz);
      if (closed.has(nk)) continue;
      const step = ((here + grid.cost(nx, nz)) / 2) * (diagonal ? Math.SQRT2 : 1);
      const ng = (g.get(cur) ?? 0) + step;
      if (ng < (g.get(nk) ?? Infinity)) {
        g.set(nk, ng);
        from.set(nk, cur);
        open.push(nk, ng + h(nx, nz));
      }
    }
  }
  return null;
}
