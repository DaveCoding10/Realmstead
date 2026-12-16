/*
 * Die Seekarte ohne Grafik: ein vereinfachtes Bild von Europa mit Küsten, Flüssen und den
 * Seewegen von Eichenau zu den fernen Städten. Alles ist feste Zahlen und lässt sich testen.
 * Punkte stehen hier als [Länge, Breite] in Grad und werden mit seaPoint umgerechnet.
 */
import { SEA, SHIPS, seaPoint, type ShipKind } from './config';
import type { BattleData, FleetData, Vec2 } from './types';

type LonLat = [number, number];
const pts = (list: LonLat[]): Vec2[] => list.map(([lon, lat]) => seaPoint(lon, lat));

/** Ausschnitt der Seekarte (für Kamera und Meer) */
export const SEA_CHART = { x0: -16, x1: 28, z0: -8, z1: 43 };

/** Eichenau an seinem Fluss: Hier legen die Schiffe ab */
export const HOME_PORT: Vec2 = seaPoint(9.6, 53.65);

/** Land: das Festland, Skandinavien, Inseln und Afrika (Vielecke, auch über den Rand der Karte hinaus) */
const LAND: { name: string; coast: LonLat[] }[] = [
  {
    name: 'Festland',
    coast: [
      [24, 57.6], [21.5, 57.5], [21.0, 56.5], [21.1, 55.7], [20.6, 55.0], [19.6, 54.45], [18.6, 54.7], [16.5, 54.55], [14.2, 53.95],
      [12.1, 54.2], [10.95, 53.98], [11.1, 54.4], [10.2, 54.4], [9.9, 54.8], [9.75, 55.5], [10.25, 55.85], [10.6, 56.25], [10.3, 56.9],
      [10.6, 57.75], [9.4, 57.15], [8.6, 57.1], [8.1, 56.55], [8.1, 55.55], [8.4, 54.9], [8.6, 54.35], [8.9, 54.1], [8.8, 53.9],
      [8.5, 53.75], [8.1, 53.55], [7.0, 53.65], [6.0, 53.45], [5.0, 53.25], [4.75, 52.95], [4.55, 52.4], [4.1, 52.0], [3.6, 51.5],
      [3.2, 51.35], [2.55, 51.1], [1.65, 50.9], [1.58, 50.25], [1.2, 49.95], [0.2, 49.7], [0.1, 49.5], [-0.2, 49.3], [-1.15, 49.35],
      [-1.3, 49.7], [-1.95, 49.7], [-1.6, 48.65], [-2.7, 48.55], [-3.6, 48.8], [-4.75, 48.45], [-4.4, 47.8], [-3.0, 47.5],
      [-2.2, 47.2], [-1.9, 46.6], [-1.2, 46.15], [-1.25, 45.4], [-1.2, 44.6], [-1.5, 43.5], [-1.8, 43.38], [-3.8, 43.47],
      [-5.8, 43.6], [-7.7, 43.75], [-9.0, 43.3], [-9.3, 42.9], [-8.9, 42.1], [-8.75, 41.2], [-9.0, 40.2], [-9.45, 38.8],
      [-8.9, 38.5], [-8.8, 37.95], [-8.95, 37.0], [-7.9, 37.0], [-7.4, 37.2], [-6.45, 36.85], [-6.25, 36.5], [-5.95, 36.15],
      [-5.6, 36.02], [-5.35, 36.15], [-4.4, 36.7], [-3.0, 36.75], [-2.1, 36.75], [-1.6, 37.3], [-0.7, 37.6], [-0.4, 38.3],
      [0.2, 38.75], [-0.3, 39.45], [0.0, 40.0], [0.9, 40.8], [2.1, 41.3], [3.2, 41.9], [3.2, 42.45], [3.05, 43.0], [4.0, 43.55],
      [4.85, 43.35], [6.0, 43.1], [7.4, 43.7], [8.4, 44.2], [8.9, 44.4], [9.8, 44.05], [10.5, 43.0], [11.15, 42.4], [12.25, 41.75],
      [13.0, 41.25], [14.0, 40.85], [15.0, 40.25], [15.65, 40.05], [15.7, 38.95], [15.7, 38.0], [16.1, 38.0], [16.6, 38.45],
      [17.15, 39.0], [16.6, 40.15], [17.2, 40.45], [18.0, 40.2], [18.45, 39.85], [18.4, 40.3], [17.9, 40.65], [16.6, 41.2],
      [15.9, 41.55], [16.1, 41.9], [15.2, 41.95], [14.2, 42.45], [13.6, 43.5], [12.4, 44.45], [12.3, 45.2], [13.75, 45.65],
      [13.6, 45.0], [14.4, 45.3], [15.2, 44.3], [15.9, 43.55], [16.9, 43.25], [17.6, 42.9], [18.5, 42.45], [19.1, 42.0],
      [19.5, 41.6], [19.4, 40.85], [19.4, 40.4], [20.1, 39.6], [20.7, 38.8], [21.1, 38.3], [24, 38.0],
    ],
  },
  {
    name: 'Skandinavien',
    coast: [
      [5.0, 62.5], [5.2, 60.4], [5.6, 58.95], [6.6, 58.1], [8.0, 58.1], [9.4, 58.85], [10.5, 59.3], [11.2, 59.05], [11.85, 58.3],
      [11.9, 57.7], [12.4, 56.9], [12.7, 56.05], [12.9, 55.4], [14.2, 55.4], [14.4, 56.0], [15.9, 56.1], [16.5, 56.6], [16.6, 57.6],
      [16.8, 58.2], [18.1, 59.0], [18.9, 59.75], [19.0, 60.3], [18.5, 60.8], [17.5, 62.5],
    ],
  },
  { name: 'Seeland', coast: [[11.1, 55.7], [11.9, 55.95], [12.55, 56.0], [12.4, 55.25], [11.9, 55.1], [11.2, 55.2]] },
  { name: 'Fünen', coast: [[10.05, 55.55], [10.6, 55.6], [10.85, 55.3], [10.6, 55.05], [10.1, 55.1]] },
  {
    name: 'Britannien',
    coast: [
      [1.45, 51.38], [1.35, 51.15], [0.95, 50.92], [0.25, 50.74], [-0.8, 50.77], [-1.95, 50.6], [-3.45, 50.6], [-3.64, 50.22],
      [-4.15, 50.35], [-5.2, 49.96], [-5.71, 50.06], [-5.48, 50.2], [-4.6, 50.75], [-4.53, 51.0], [-3.4, 51.2], [-2.7, 51.55],
      [-3.17, 51.45], [-3.95, 51.6], [-5.25, 51.73], [-5.3, 51.88], [-4.1, 52.45], [-4.75, 52.8], [-4.6, 53.3], [-3.85, 53.33],
      [-3.1, 53.35], [-3.05, 53.8], [-2.9, 54.05], [-3.6, 54.6], [-3.3, 54.95], [-4.4, 54.7], [-4.85, 54.65], [-4.7, 55.45],
      [-4.85, 55.9], [-5.75, 55.3], [-5.65, 56.0], [-6.2, 56.72], [-5.75, 57.4], [-5.6, 58.0], [-5.0, 58.62], [-3.37, 58.67],
      [-3.03, 58.64], [-3.1, 58.43], [-3.8, 57.65], [-4.2, 57.48], [-3.3, 57.7], [-2.0, 57.69], [-2.08, 57.15], [-2.45, 56.7],
      [-2.58, 56.28], [-3.2, 56.05], [-2.5, 56.0], [-2.0, 55.77], [-1.42, 55.0], [-0.6, 54.49], [-0.08, 54.12], [0.12, 53.58],
      [0.3, 53.15], [0.2, 52.85], [1.3, 52.93], [1.73, 52.6], [1.75, 52.48], [1.6, 52.05], [1.3, 51.95], [0.95, 51.75], [0.7, 51.53],
    ],
  },
  {
    name: 'Irland',
    coast: [
      [-6.36, 52.17], [-6.0, 52.98], [-6.1, 53.3], [-6.05, 53.38], [-6.2, 53.72], [-6.3, 54.0], [-5.45, 54.45], [-5.6, 54.6],
      [-6.15, 55.22], [-7.38, 55.38], [-8.3, 55.15], [-8.75, 54.65], [-8.6, 54.3], [-10.0, 54.25], [-10.15, 53.95], [-10.2, 53.4],
      [-9.1, 53.2], [-9.95, 52.55], [-10.45, 52.12], [-9.8, 51.45], [-8.5, 51.65], [-7.85, 51.95], [-6.93, 52.12],
    ],
  },
  { name: 'Korsika', coast: [[8.6, 41.45], [9.2, 41.37], [9.4, 41.6], [9.55, 42.15], [9.45, 42.65], [9.4, 43.0], [8.75, 42.55], [8.6, 42.0], [8.8, 41.65]] },
  { name: 'Sardinien', coast: [[9.15, 41.22], [8.2, 40.95], [8.45, 40.5], [8.4, 39.9], [8.4, 39.1], [8.65, 38.9], [9.0, 39.1], [9.6, 39.15], [9.65, 39.6], [9.75, 40.6], [9.55, 41.0]] },
  { name: 'Sizilien', coast: [[12.45, 37.8], [13.3, 38.2], [15.55, 38.26], [15.1, 37.5], [15.1, 36.7], [14.4, 36.75], [12.6, 37.6]] },
  { name: 'Mallorca', coast: [[2.35, 39.55], [3.0, 39.95], [3.45, 39.7], [3.05, 39.27]] },
  {
    name: 'Afrika',
    coast: [
      [-12, 28], [-9.7, 30.4], [-9.25, 32.4], [-8.5, 33.25], [-7.6, 33.62], [-6.8, 34.05], [-6.2, 35.15], [-5.85, 35.65], [-5.3, 35.62],
      [-4.3, 35.2], [-2.95, 35.3], [-1.9, 35.15], [-0.65, 35.72], [1.3, 36.5], [3.05, 36.78], [5.1, 36.75], [6.5, 37.05],
      [7.75, 36.92], [9.85, 37.35], [10.3, 36.8], [11.05, 37.08], [10.6, 36.4], [10.85, 35.75], [11.1, 35.5], [10.75, 34.75],
      [10.1, 33.9], [11.5, 33.1], [15.2, 32.3], [20, 31.5], [24, 32], [24, 28],
    ],
  },
];

/** Küsten als Vielecke auf der Seekarte */
export const COASTS: { name: string; points: Vec2[] }[] = LAND.map((l) => ({ name: l.name, points: pts(l.coast) }));

/** Flüsse von der Mündung landeinwärts: Eichenaus Fluss, Themse, Seine, Guadalquivir und Tiber */
const RIVER_LINES: Record<string, LonLat[]> = {
  heimat: [[8.75, 53.92], [9.1, 53.88], [9.4, 53.78], [9.6, 53.65]],
  london: [[1.0, 51.47], [0.6, 51.48], [0.2, 51.49], [-0.12, 51.5]],
  paris: [[0.12, 49.48], [0.6, 49.42], [1.05, 49.43], [1.5, 49.1], [2.0, 48.95], [2.35, 48.85]],
  sevilla: [[-6.42, 36.84], [-6.25, 37.05], [-6.0, 37.39]],
  rom: [[12.25, 41.75], [12.4, 41.83], [12.48, 41.9]],
};
export const RIVERS: Vec2[][] = Object.values(RIVER_LINES).map(pts);

/** Von Eichenau den Fluss hinab und durch die Nordsee bis vor die Straße von Dover */
const NORTH_SEA: LonLat[] = [[9.6, 53.65], [9.4, 53.78], [9.1, 53.88], [8.75, 53.92], [8.2, 54.1], [7.0, 54.0], [4.6, 53.5], [3.0, 52.4]];
/** Durch die Straße von Dover in den Ärmelkanal */
const CHANNEL: LonLat[] = [[2.2, 51.3], [1.5, 51.03], [0.8, 50.45]];
/** Den Kanal hinab bis vor Cornwall */
const WEST: LonLat[] = [[-1.5, 50.15], [-4.0, 49.9], [-6.2, 49.6]];
/** Um die Bretagne, über die Biskaya und an Portugal entlang bis vor das Kap St. Vinzenz */
const ATLANTIC: LonLat[] = [[-6.0, 48.3], [-9.9, 43.4], [-9.9, 38.6], [-9.3, 36.75]];
const river = (id: string): LonLat[] => RIVER_LINES[id];

/** Seewege: Punkte von Eichenau bis in die Stadt (die letzte Strecke führt an Land oder den Fluss hinauf) */
const ROUTES: Record<string, LonLat[]> = {
  london: [...NORTH_SEA, [2.2, 51.47], ...river('london')],
  paris: [...NORTH_SEA, ...CHANNEL, [0.0, 49.62], ...river('paris')],
  dublin: [...NORTH_SEA, ...CHANNEL, ...WEST, [-5.8, 52.0], [-5.4, 52.9], [-5.8, 53.35], [-6.26, 53.35]],
  sevilla: [...NORTH_SEA, ...CHANNEL, ...WEST, ...ATLANTIC, [-6.7, 36.6], ...river('sevilla')],
  rom: [
    ...NORTH_SEA, ...CHANNEL, ...WEST, ...ATLANTIC,
    [-6.6, 36.2], [-5.6, 35.83], [-3.5, 36.1], [0.0, 37.15], [4.0, 38.4], [9.8, 38.55], [10.8, 40.0], [12.0, 41.55], ...river('rom'),
  ],
};

/** Seeweg von Eichenau zu einer fernen Stadt; leer für unbekannte Orte */
export function seaRoute(id: string): Vec2[] {
  const r = ROUTES[id];
  return r ? pts(r) : [];
}

/** Länge einer Linie aus mehreren Punkten */
export function lineLength(line: Vec2[]): number {
  let n = 0;
  for (let i = 1; i < line.length; i++) n += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
  return n;
}

/** Punkt auf einer Linie: 0 = Anfang, 1 = Ende (nach Länge), mit Fahrtrichtung */
export function alongLine(line: Vec2[], frac: number): { x: number; z: number; dir: number } {
  if (!line.length) return { x: HOME_PORT.x, z: HOME_PORT.z, dir: 0 };
  let rest = Math.max(0, Math.min(1, frac)) * lineLength(line);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (rest <= len || i === line.length - 1) {
      const k = len > 0 ? Math.min(1, rest / len) : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, dir: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    rest -= len;
  }
  const last = line[line.length - 1];
  return { x: last.x, z: last.z, dir: 0 };
}

/** Dauer einer Fahrt (hin oder zurück) zu einer fernen Stadt mit Schiffen dieser Arten */
export function sailMs(id: string, kinds: ShipKind[]): number {
  const speed = kinds.length ? Math.min(...kinds.map((k) => SHIPS[k].speed)) : 1;
  return Math.round(SEA.baseMs + (lineLength(seaRoute(id)) * SEA.msPerUnit) / speed);
}

export type FleetPhase = 'out' | 'there' | 'back' | 'home';

/** Wo die Flotte gerade ist: unterwegs hin, an der Stadt, auf der Heimfahrt oder schon zu Hause */
export function fleetState(f: FleetData, battle: BattleData | null, now: number): { phase: FleetPhase; x: number; z: number; dir: number; leg: number } {
  const route = seaRoute(f.place);
  const arrive = f.depart + f.sail;
  if (now < arrive) {
    const leg = f.sail > 0 ? (now - f.depart) / f.sail : 1;
    return { phase: 'out', ...alongLine(route, leg), leg };
  }
  const back = f.back ?? (battle?.place === f.place ? battle.start + battle.dur + f.sail : now + f.sail);
  const leave = back - f.sail;
  if (f.back === undefined || now < leave) {
    const p = alongLine(route, 1);
    return { phase: 'there', ...p, leg: 1 };
  }
  if (now < back) {
    const leg = f.sail > 0 ? 1 - (now - leave) / f.sail : 0;
    const p = alongLine(route, leg);
    return { phase: 'back', x: p.x, z: p.z, dir: p.dir + Math.PI, leg };
  }
  return { phase: 'home', x: HOME_PORT.x, z: HOME_PORT.z, dir: 0, leg: 0 };
}

/** Liegt ein Punkt der Seekarte an Land? */
export function onLand(x: number, z: number): boolean {
  return COASTS.some((c) => insidePolygon(x, z, c.points));
}

function insidePolygon(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
