/*
 * Die Weltkarte ohne Grafik: Landschaft (Fluss, Seen, Berge, Wälder, Straßen),
 * erkundete Gebiete und der Weg des Kundschafters. Alles hängt nur vom Startwert
 * WORLD_MAP.seed und von Zeitpunkten ab und lässt sich deshalb testen.
 */
import { HOME_PLACE, HORSES, PLACES, SCOUT, WORLD_MAP } from './config';
import { mulberry32 } from './rng';
import type { CatchTrip, ScoutTrip, Strip, Vec2 } from './types';

/* ---------- Geometrie ---------- */

/** Abstand eines Punktes zur Strecke a → b */
export function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Abstand eines Punktes zu einer Linie aus mehreren Punkten */
export function polylineDistance(px: number, pz: number, line: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, segmentDistance(px, pz, line[i - 1].x, line[i - 1].z, line[i].x, line[i].z));
  return best;
}

export const inStrip = (x: number, z: number, s: Strip): boolean => segmentDistance(x, z, s[0], s[1], s[2], s[3]) <= s[4];
export const inStrips = (x: number, z: number, strips: Strip[]): boolean => strips.some((s) => inStrip(x, z, s));

/** Die Umgebung von Eichenau, die man immer sieht */
export const HOME_STRIP: Strip = [HOME_PLACE.x, HOME_PLACE.z, HOME_PLACE.x, HOME_PLACE.z, WORLD_MAP.homeSight];

/** Liegt ein Punkt auf der Karte (mit Abstand zum Rand)? */
export function onMap(x: number, z: number, margin = 0): boolean {
  const half = WORLD_MAP.size / 2 - margin;
  return Math.abs(x) <= half && Math.abs(z) <= half;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/* ---------- Kundschafter ---------- */

export type ScoutPhase = 'out' | 'look' | 'back' | 'home';

/** Orte, um die der Kundschafter herumläuft: fremde Dörfer, Räuberlager und Tierhöhlen */
const AVOID_KINDS = new Set(['volk', 'raeuber', 'tiere']);
/** Ecken des Vielecks, mit dem ein Kreis um einen Ort angenähert wird */
const RING_POINTS = 16;

/** Länge einer Linie aus mehreren Punkten */
export function routeLength(line: Vec2[]): number {
  let n = 0;
  for (let i = 1; i < line.length; i++) n += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
  return n;
}

/** Punkt auf einer Linie: 0 = Anfang, 1 = Ende (nach Länge, nicht nach Punkten) */
export function pointAlong(line: Vec2[], frac: number): Vec2 {
  const total = routeLength(line);
  let rest = Math.max(0, Math.min(1, frac)) * total;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (rest <= len || i === line.length - 1) {
      const k = len > 0 ? Math.min(1, rest / len) : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
    }
    rest -= len;
  }
  return { ...line[line.length - 1] };
}

const routeCache = new Map<string, Vec2[]>();

/**
 * Kürzester Weg von Eichenau zum Ziel, der an fremden Dörfern, Räuberlagern und Tierhöhlen
 * vorbeiführt statt mitten hindurch. Liegt das Ziel bei einem dieser Orte, darf er dorthin.
 * Gesucht wird auf den Ecken von Vielecken rund um die Orte (Sichtbarkeitsgraph).
 */
export function scoutRoute(x: number, z: number): Vec2[] {
  const key = `${round2(x)},${round2(z)}`;
  const hit = routeCache.get(key);
  if (hit) return hit.map((p) => ({ ...p }));
  const r = SCOUT.avoid;
  const from: Vec2 = { x: HOME_PLACE.x, z: HOME_PLACE.z };
  const to: Vec2 = { x, z };
  const blocks = PLACES.filter((p) => AVOID_KINDS.has(p.kind) && Math.hypot(p.x - x, p.z - z) > r && Math.hypot(p.x - from.x, p.z - from.z) > r);
  /** Führt die Strecke a → b durch einen der Orte? */
  const blocked = (a: Vec2, b: Vec2): boolean => blocks.some((p) => segmentDistance(p.x, p.z, a.x, a.z, b.x, b.z) < r - 1e-6);
  let route: Vec2[];
  if (!blocked(from, to)) {
    route = [from, to];
  } else {
    // Ecken außen um jeden Ort, so weit draußen, dass auch die Kanten den Kreis nicht schneiden
    const ring = (r + 0.05) / Math.cos(Math.PI / RING_POINTS);
    const nodes: Vec2[] = [from, to];
    for (const p of blocks) {
      for (let i = 0; i < RING_POINTS; i++) {
        const a = (i / RING_POINTS) * Math.PI * 2;
        const n = { x: p.x + Math.cos(a) * ring, z: p.z + Math.sin(a) * ring };
        if (blocks.every((q) => Math.hypot(q.x - n.x, q.z - n.z) >= r) && onMap(n.x, n.z)) nodes.push(n);
      }
    }
    // Dijkstra über alle Ecken, die sich ohne Hindernis sehen
    const dist = nodes.map(() => Infinity);
    const prev = nodes.map(() => -1);
    const done = nodes.map(() => false);
    dist[0] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === 1) break;
      done[u] = true;
      for (let v = 0; v < nodes.length; v++) {
        if (done[v]) continue;
        const d = dist[u] + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].z - nodes[u].z);
        if (d < dist[v] && !blocked(nodes[u], nodes[v])) {
          dist[v] = d;
          prev[v] = u;
        }
      }
    }
    if (prev[1] < 0) {
      route = [from, to];
    } else {
      route = [];
      for (let i = 1; i >= 0; i = prev[i]) route.unshift(nodes[i]);
    }
  }
  route = route.map((p) => ({ x: round2(p.x), z: round2(p.z) }));
  route[route.length - 1] = { x: round2(x), z: round2(z) };
  if (routeCache.size > 200) routeCache.clear();
  routeCache.set(key, route);
  return route.map((p) => ({ ...p }));
}

/**
 * Dauer des Hinwegs zu einem Ziel in Millisekunden (auf dem Weg um fremde Orte herum);
 * factor < 1 für einen erfahrenen Kundschafter oder einen zu Pferd
 */
export function scoutOutMs(x: number, z: number, factor = 1): number {
  return Math.round(routeLength(scoutRoute(x, z)) * SCOUT.msPerUnit * factor);
}

/** Weg einer Reise; ältere Reisen ohne gespeicherten Weg gehen geradeaus */
export function tripRoute(t: ScoutTrip): Vec2[] {
  return t.route && t.route.length >= 2 ? t.route : [{ x: HOME_PLACE.x, z: HOME_PLACE.z }, { x: t.x, z: t.z }];
}

/** Hin, umschauen und zurück */
export const tripMs = (t: ScoutTrip): number => t.out * 2 + SCOUT.lookMs;

export function scoutPhase(t: ScoutTrip, now: number): ScoutPhase {
  const e = now - t.start;
  if (e < t.out) return 'out';
  if (e < t.out + SCOUT.lookMs) return 'look';
  if (e < tripMs(t)) return 'back';
  return 'home';
}

/** Wie weit er auf dem Weg zum Ziel ist: 0 = zu Hause, 1 = am Ziel */
export function scoutLeg(t: ScoutTrip, now: number): number {
  const e = Math.max(0, now - t.start);
  if (e < t.out) return t.out > 0 ? e / t.out : 1;
  if (e < t.out + SCOUT.lookMs) return 1;
  return Math.max(0, 1 - (e - t.out - SCOUT.lookMs) / Math.max(1, t.out));
}

/** Wo der Kundschafter gerade ist */
export function scoutPos(t: ScoutTrip, now: number): Vec2 {
  return pointAlong(tripRoute(t), scoutLeg(t, now));
}

/**
 * Was der Kundschafter auf dieser Reise bis jetzt gesehen hat: den Weg bis zu seinem
 * weitesten Punkt und, sobald er am Ziel ist, einen Kreis, der beim Umschauen wächst.
 */
export function tripStrips(t: ScoutTrip, now: number): Strip[] {
  const e = Math.max(0, now - t.start);
  const reach = e >= t.out ? 1 : t.out > 0 ? e / t.out : 1;
  const line = tripRoute(t);
  const out: Strip[] = [];
  let rest = reach * routeLength(line);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const k = len > 0 ? Math.min(1, rest / len) : 1;
    out.push([a.x, a.z, round2(a.x + (b.x - a.x) * k), round2(a.z + (b.z - a.z) * k), t.trail ?? SCOUT.trailSight]);
    rest -= len;
    if (rest <= 0) break;
  }
  if (e >= t.out) {
    const look = Math.min(1, (e - t.out) / SCOUT.lookMs);
    const trail = t.trail ?? SCOUT.trailSight;
    out.push([t.x, t.z, t.x, t.z, round2(trail + ((t.sight ?? SCOUT.sight) - trail) * look)]);
  }
  return out;
}

/* ---------- Pferdeknechte ---------- */

/** Dauer des Hinwegs der Pferdeknechte zu einer Herde in Millisekunden; factor < 1 für erfahrene */
export function catchOutMs(x: number, z: number, factor = 1): number {
  return Math.round(routeLength(scoutRoute(x, z)) * HORSES.catchMsPerUnit * factor);
}

/** Hin, Pferde einfangen und zurück */
export const catchMs = (t: CatchTrip): number => t.out * 2 + HORSES.catchMs;

/** Was die Pferdeknechte gerade tun: hingehen, einfangen ('look'), heimkehren, zu Hause */
export function catchPhase(t: CatchTrip, now: number): ScoutPhase {
  const e = now - t.start;
  if (e < t.out) return 'out';
  if (e < t.out + HORSES.catchMs) return 'look';
  if (e < catchMs(t)) return 'back';
  return 'home';
}

/** Wo die Pferdeknechte gerade sind */
export function catchPos(t: CatchTrip, now: number): Vec2 {
  const e = Math.max(0, now - t.start);
  const leg = e < t.out ? (t.out > 0 ? e / t.out : 1) : e < t.out + HORSES.catchMs ? 1 : Math.max(0, 1 - (e - t.out - HORSES.catchMs) / Math.max(1, t.out));
  return pointAlong(t.route, leg);
}

/* ---------- Landschaft ---------- */

export interface Lake {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  /** Kleiner Tümpel im Moor statt eines klaren Sees */
  swamp: boolean;
}
export interface Mountain {
  x: number;
  z: number;
  /** Radius am Fuß und Höhe */
  r: number;
  h: number;
  /** Schneekuppe */
  snow: boolean;
  rot: number;
}
export interface MapTree {
  x: number;
  z: number;
  scale: number;
  pine: boolean;
}
export interface WorldMapData {
  size: number;
  /** Fluss von Norden nach Süden */
  river: Vec2[];
  lakes: Lake[];
  mountains: Mountain[];
  trees: MapTree[];
  /** Feldwege zwischen den Orten */
  roads: Vec2[][];
  /** Gebiete mit dunklerem Waldboden, Sumpf und Fels für den Boden */
  forests: { x: number; z: number; r: number }[];
  swamp: { x: number; z: number; r: number };
  rocky: { x: number; z: number; r: number }[];
}

const place = (id: string): Vec2 => {
  const p = PLACES.find((q) => q.id === id) ?? HOME_PLACE;
  return { x: p.x, z: p.z };
};

/** Der Fluss: von Norden nach Süden, am Ostrand von Eichenau vorbei durch die Furt bei Weidenfurt */
function makeRiver(rnd: () => number): Vec2[] {
  const half = WORLD_MAP.size / 2 + 1;
  const phase = (rnd() - 0.5) * 0.2;
  const line: Vec2[] = [];
  for (let z = -half; z <= half + 0.01; z += 0.75) {
    line.push({ x: round2(6 + 2.5 * Math.sin(0.22 * z + phase) - 0.05 * z), z: round2(z) });
  }
  return line;
}

/** Feldweg mit leichten Biegungen von a über Zwischenpunkte nach b */
function makeRoad(rnd: () => number, points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.round(len / 1.5));
    const bend = (rnd() - 0.5) * 0.12 * len;
    const nx = -(b.z - a.z) / (len || 1);
    const nz = (b.x - a.x) / (len || 1);
    for (let s = i === 1 ? 0 : 1; s <= steps; s++) {
      const t = s / steps;
      const off = Math.sin(t * Math.PI) * bend;
      out.push({ x: round2(a.x + (b.x - a.x) * t + nx * off), z: round2(a.z + (b.z - a.z) * t + nz * off) });
    }
  }
  return out;
}

/** Erzeugt die Landschaft der Weltkarte; gleicher Startwert ergibt dieselbe Karte */
export function createWorldMap(seed = WORLD_MAP.seed): WorldMapData {
  const rnd = mulberry32(seed);
  const river = makeRiver(rnd);

  const roads = [
    makeRoad(rnd, [place('eichenau'), place('weidenfurt')]),
    makeRoad(rnd, [place('eichenau'), { x: -7, z: -6 }, place('tannengrund')]),
    makeRoad(rnd, [place('eichenau'), { x: 8, z: -4.4 }, place('felsenheim')]),
    makeRoad(rnd, [place('eichenau'), place('hof')]),
    makeRoad(rnd, [place('weidenfurt'), { x: -6, z: 15 }, place('nebelmoor')]),
  ];

  // Herden (seit Version 0.0.16) stehen auf freien Wiesen: Sie zählen hier nicht, sonst änderte sich die ganze Karte
  const nearPlace = (x: number, z: number, d: number): boolean => PLACES.some((p) => p.kind !== 'herde' && Math.hypot(p.x - x, p.z - z) < d + (p.kind === 'heimat' ? 1 : 0));
  const nearRoad = (x: number, z: number, d: number): boolean => roads.some((r) => polylineDistance(x, z, r) < d);

  // Seen: der Spiegelsee im Süden und Tümpel rund um das Nebelmoor
  const lakes: Lake[] = [{ x: -8, z: 20, rx: 3, rz: 1.9, rot: 0.3, swamp: false }];
  const swamp = { x: -17.5, z: 17, r: 5.5 };
  for (let i = 0, tries = 0; i < 8 && tries < 200; tries++) {
    const a = rnd() * Math.PI * 2;
    const d = 1.8 + rnd() * (swamp.r - 1.2);
    const l: Lake = { x: round2(swamp.x + Math.cos(a) * d), z: round2(swamp.z + Math.sin(a) * d), rx: round2(0.6 + rnd() * 0.8), rz: round2(0.4 + rnd() * 0.5), rot: round2(rnd() * 3), swamp: true };
    if (!onMap(l.x, l.z, 1.5) || nearPlace(l.x, l.z, 2.2) || nearRoad(l.x, l.z, 1.4)) continue;
    lakes.push(l);
    i++;
  }
  const inLake = (x: number, z: number, pad: number): boolean =>
    lakes.some((l) => {
      const c = Math.cos(-l.rot);
      const s = Math.sin(-l.rot);
      const dx = x - l.x;
      const dz = z - l.z;
      const u = dx * c - dz * s;
      const v = dx * s + dz * c;
      return (u / (l.rx + pad)) ** 2 + (v / (l.rz + pad)) ** 2 < 1;
    });

  // Berge: Ketten im Nordosten (um Felsenheim), im Südosten (am Schwarzfels) und im Nordwesten
  const ranges: [Vec2, Vec2, number][] = [
    [{ x: 12, z: -23 }, { x: 23, z: -7 }, 1.6],
    [{ x: 22, z: 3 }, { x: 22, z: 22 }, 1.8],
    [{ x: -23, z: -22 }, { x: -6, z: -23 }, 2.2],
  ];
  const mountains: Mountain[] = [];
  for (const [a, b, gap] of ranges) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    for (let d = 0; d <= len; d += gap) {
      for (let k = 0; k < 2; k++) {
        const t = d / len;
        const x = round2(a.x + (b.x - a.x) * t + (rnd() - 0.5) * 3.2);
        const z = round2(a.z + (b.z - a.z) * t + (rnd() - 0.5) * 3.2);
        const r = round2(1.1 + rnd() * 1);
        if (!onMap(x, z, 0.3) || nearPlace(x, z, r + 1.8) || polylineDistance(x, z, river) < r + 0.6 || nearRoad(x, z, r + 0.4)) continue;
        if (mountains.some((m) => Math.hypot(m.x - x, m.z - z) < (m.r + r) * 0.55)) continue;
        const h = round2(1.3 + rnd() * 1.6);
        mountains.push({ x, z, r, h, snow: h > 2.3, rot: round2(rnd() * 6) });
      }
    }
  }
  const inMountain = (x: number, z: number, pad: number): boolean => mountains.some((m) => Math.hypot(m.x - x, m.z - z) < m.r + pad);

  // Wälder: der große Tannenwald, der Dornwald und kleine Haine überall im Land
  const forests = [
    { x: -13, z: -13, r: 7 },
    { x: -17, z: 4, r: 4.8 },
    { x: -4, z: 3.5, r: 1.8 },
    { x: 3, z: -4, r: 1.6 },
  ];
  for (let i = 0; i < 10; i++) forests.push({ x: round2((rnd() - 0.5) * (WORLD_MAP.size - 6)), z: round2((rnd() - 0.5) * (WORLD_MAP.size - 6)), r: round2(1.4 + rnd() * 1.8) });
  const trees: MapTree[] = [];
  for (const [i, f] of forests.entries()) {
    const n = Math.round(f.r * f.r * (i < 2 ? 3.4 : 2.6));
    for (let k = 0; k < n; k++) {
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * f.r;
      const x = round2(f.x + Math.cos(a) * d);
      const z = round2(f.z + Math.sin(a) * d);
      if (!onMap(x, z, 0.4) || nearPlace(x, z, 1.7) || polylineDistance(x, z, river) < 1 || nearRoad(x, z, 0.55) || inLake(x, z, 0.3) || inMountain(x, z, 0.2)) continue;
      if (trees.some((t) => Math.abs(t.x - x) < 0.45 && Math.abs(t.z - z) < 0.45)) continue;
      trees.push({ x, z, scale: round2(0.8 + rnd() * 0.45), pine: i === 0 ? rnd() < 0.9 : rnd() < 0.4 });
    }
  }

  const rocky = mountains.map((m) => ({ x: m.x, z: m.z, r: round2(m.r + 1.2) }));
  return { size: WORLD_MAP.size, river, lakes, mountains, trees, roads, forests, swamp, rocky };
}

/** Die halbe Kartenbreite, für die Grenzen der Kamera */
export const MAP_HALF = WORLD_MAP.size / 2;
