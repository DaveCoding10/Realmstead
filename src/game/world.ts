/*
 * Die feste Landschaft: Fluss, Wald und Felsen.
 * Sie wird aus einem Startwert erzeugt und deshalb nicht gespeichert.
 */
import { MAP_SEED, MAP_SIZE } from './config';
import { mulberry32 } from './rng';
import type { Vec2 } from './types';

export interface Tile {
  water: boolean;
  /** Index in World.trees oder -1 */
  tree: number;
  /** Index in World.rocks oder -1 */
  rock: number;
}
export interface TreeDef {
  x: number;
  z: number;
  kind: 'pine' | 'leaf';
  scale: number;
  rot: number;
}
export interface RockDef {
  x: number;
  z: number;
  scale: number;
  rot: number;
}
export interface World {
  size: number;
  seed: number;
  tiles: Tile[][];
  trees: TreeDef[];
  rocks: RockDef[];
}

/** Lichtung um das Startdorf */
const VILLAGE_CENTER = { x: 13.5, z: 14 };
const VILLAGE_CLEAR_RADIUS = 4.6;
/** Ein paar Bäume nahe am Dorf, damit man sofort Holz hacken kann */
const NEAR_TREES: [number, number][] = [[10, 10], [9, 11], [16, 10], [17, 10], [18, 11], [9, 16], [10, 17], [16, 18], [18, 17], [11, 19], [16, 19]];

export function createWorld(seed = MAP_SEED, size = MAP_SIZE): World {
  const rnd = mulberry32(seed);
  const tiles: Tile[][] = [];
  for (let x = 0; x < size; x++) {
    const col: Tile[] = [];
    for (let z = 0; z < size; z++) col.push({ water: false, tree: -1, rock: -1 });
    tiles.push(col);
  }

  // Fluss am westlichen Rand
  for (let z = 0; z < size; z++) {
    const cx = Math.round(4 + 1.6 * Math.sin(z / 3.5));
    tiles[cx][z].water = true;
    tiles[cx + 1][z].water = true;
  }

  // Wald: dicht im Nordosten, locker am Rand, keine Bäume auf der Lichtung
  const trees: TreeDef[] = [];
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      const t = tiles[x][z];
      const roll = rnd();
      const kind = rnd() < 0.6 ? 'pine' : 'leaf';
      const scale = 0.85 + rnd() * 0.3;
      const rot = rnd() * 6.28;
      if (t.water) continue;
      let p = 0.07;
      if (x >= 19 && z <= 11) p = 0.62;
      else if (z <= 3 || x >= 25) p = 0.3;
      else if (x <= 3) p = 0.25;
      if (Math.hypot(x - VILLAGE_CENTER.x, z - VILLAGE_CENTER.z) < VILLAGE_CLEAR_RADIUS) p = 0;
      if (roll < p) {
        t.tree = trees.length;
        trees.push({ x, z, kind, scale, rot });
      }
    }
  }
  for (const [x, z] of NEAR_TREES) {
    const t = tiles[x][z];
    const kind = rnd() < 0.5 ? 'pine' : 'leaf';
    const scale = 0.85 + rnd() * 0.3;
    const rot = rnd() * 6.28;
    if (t.tree < 0 && !t.water) {
      t.tree = trees.length;
      trees.push({ x, z, kind, scale, rot });
    }
  }

  // Felsen im Südosten (später für den Steinbruch)
  const rocks: RockDef[] = [];
  for (let i = 0; i < 14; i++) {
    const x = 19 + Math.floor(rnd() * 8);
    const z = 18 + Math.floor(rnd() * 9);
    const scale = 0.7 + rnd() * 0.5;
    const rot = rnd() * 6;
    const t = tiles[x]?.[z];
    if (t && !t.water && t.tree < 0 && t.rock < 0) {
      t.rock = rocks.length;
      rocks.push({ x, z, scale, rot });
    }
  }
  return { size, seed, tiles, trees, rocks };
}

/** Mittelpunkt eines Rasterfeldes in Welt-Koordinaten */
export function tileCenter(x: number, z: number, size = MAP_SIZE): Vec2 {
  return { x: x - size / 2 + 0.5, z: z - size / 2 + 0.5 };
}

/** Mittelpunkt eines Gebäudes mit Breite w und Tiefe h */
export function footprintCenter(x: number, z: number, w: number, h: number, size = MAP_SIZE): Vec2 {
  return { x: x + w / 2 - size / 2, z: z + h / 2 - size / 2 };
}

/** Welt-Koordinaten → Rasterfeld */
export function worldToTile(p: Vec2, size = MAP_SIZE): { x: number; z: number } {
  return { x: Math.floor(p.x + size / 2), z: Math.floor(p.z + size / 2) };
}
