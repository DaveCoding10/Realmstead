/** Rohstoffe, die der Spieler sammelt */
export type ResKey = 'wood' | 'food' | 'stone' | 'gold';
export type Resources = Record<ResKey, number>;
export type Cost = Partial<Resources>;

export type BuildingType = 'haus' | 'feld' | 'brunnen' | 'saege' | 'muehle' | 'steinbruch' | 'kaserne';

/** Punkt auf dem Boden (Welt-Koordinaten, 1 Einheit = 1 Feld) */
export interface Vec2 {
  x: number;
  z: number;
}
export interface Vec3 extends Vec2 {
  y: number;
}

export interface BuildingData {
  id: number;
  type: BuildingType;
  /** Linke obere Ecke auf dem Raster */
  x: number;
  z: number;
  /** Baubeginn (Millisekunden seit 1970), damit Bauten auch bei geschlossener App weiterlaufen */
  start: number;
  /** Bauzeit in Sekunden */
  dur: number;
  done: boolean;
  /** Nur Felder: Zeitpunkt der Aussaat */
  planted?: number;
}

/** Zustand eines Baumes, nur gespeichert, wenn er schon angehackt wurde */
export interface TreeState {
  /** Wie oft man ihn noch hacken kann */
  w: number;
  /** Zeitpunkt, an dem der Stumpf wieder zum Baum wird */
  re: number;
  /** Dauerhaft entfernt (zum Beispiel überbaut) */
  gone: boolean;
}

export interface Stats {
  chop: number;
  harvest: number;
  path: number;
  built: Partial<Record<BuildingType, number>>;
}

/** Alles, was gespeichert wird */
export interface GameState {
  v: 1;
  res: Resources;
  xp: number;
  level: number;
  nextId: number;
  buildings: BuildingData[];
  paths: [number, number][];
  trees: Record<number, TreeState>;
  stats: Stats;
  quest: number;
}

export type Task = { type: 'chop'; tree: number } | { type: 'harvest'; building: number };

/** Bewohner leben nur im Speicher; beim Laden entstehen sie neu an ihren Häusern */
export interface Villager {
  id: number;
  home: Vec2;
  pos: Vec2;
  dest: Vec2 | null;
  task: Task | null;
  workStart: number;
  idleUntil: number;
  facing: Vec2 | null;
  /** Blickrichtung als Winkel um die Hochachse */
  heading: number;
  walking: boolean;
}

/** Nachrichten von der Spiellogik an Grafik und Oberfläche */
export type GameEvent =
  | { type: 'toast'; text: string }
  | { type: 'float'; text: string; at: Vec3; delay?: number }
  | { type: 'levelUp'; level: number; unlocks: string[] }
  | { type: 'buildingAdded'; building: BuildingData }
  | { type: 'buildingDone'; building: BuildingData }
  | { type: 'treeChanged'; index: number }
  | { type: 'pathAdded'; x: number; z: number }
  | { type: 'pathRemoved'; x: number; z: number }
  | { type: 'villagerAdded'; villager: Villager }
  | { type: 'reset' };
