/*
 * Balancing: Alle Zahlen des Spiels an einem Ort.
 * Kosten, Bauzeiten, Erträge, Level-Stufen und Aufgaben lassen sich hier ändern,
 * ohne den Rest des Codes anzufassen.
 */
import type { BuildingType, Cost, GameState, ResKey, Resources } from './types';

/** Größe der Karte in Feldern (quadratisch) */
export const MAP_SIZE = 28;
/** Startwert für die Kartenerzeugung: gleicher Wert ergibt dieselbe Karte */
export const MAP_SEED = 20261209;
export const SAVE_KEY = 'realmstead-save-v1';
/** Spielstand des ersten Browser-Prototyps, wird einmalig übernommen */
export const LEGACY_SAVE_KEY = 'eichenau-prototyp-v1';
export const VILLAGE_NAME = 'Eichenau';

export const START_RESOURCES: Resources = { wood: 30, food: 10, stone: 0, gold: 0 };

export const START_LAYOUT: {
  buildings: { type: BuildingType; x: number; z: number; ripeInSec?: number }[];
  paths: [number, number][];
} = {
  buildings: [
    { type: 'haus', x: 12, z: 12 },
    { type: 'haus', x: 15, z: 12 },
    { type: 'feld', x: 14, z: 15, ripeInSec: 8 },
  ],
  paths: [[11, 13], [12, 13], [13, 13], [14, 13], [15, 13], [16, 13], [13, 14], [13, 15], [13, 16]],
};

/** Erfahrung, ab der ein Level erreicht ist (Index 1 = Level 2, Index 2 = Level 3 …) */
export const XP_LEVELS = [0, 30, 80, 150, 230, 330, 460, 620, 820, 1060, 1350];

/** Zeiten in Millisekunden, Laufgeschwindigkeit in Feldern pro Sekunde */
export const TIMING = {
  chopMs: 2500,
  harvestMs: 3000,
  growMs: 25000,
  regrowMs: 60000,
  walkSpeed: 1.6,
  walkSpeedPath: 2.8,
};

export const YIELD = {
  woodPerChop: 5,
  /** So oft lässt sich ein Baum hacken, bevor ein Stumpf bleibt */
  woodPerTree: 3,
  foodPerHarvest: 15,
  xpChop: 2,
  xpHarvest: 4,
  /** Holz pro Wegfeld */
  pathCost: 1,
};

export const BONUS = {
  /** Sägewerk: Faktor auf Holz pro Hieb */
  saegeWood: 1.6,
  /** Mühle: Faktor auf Nahrung pro Ernte */
  muehleFood: 1.5,
  /** Brunnen: Faktor auf die Arbeitszeit */
  brunnenWork: 0.8,
};

export const VILLAGERS_PER_HOUSE = 2;
/** Wie viele Gebäude gleichzeitig gebaut werden dürfen */
export const slotsFor = (level: number): number => (level >= 3 ? 2 : 1);

export const RES_NAMES: Record<ResKey, string> = { wood: 'Holz', food: 'Nahrung', stone: 'Stein', gold: 'Gold' };

export interface BuildingDef {
  name: string;
  desc: string;
  /** Text beim Antippen des fertigen Gebäudes */
  info: string;
  w: number;
  h: number;
  cost: Cost;
  /** Bauzeit in Sekunden */
  time: number;
  /** Ab diesem Level verfügbar */
  level: number;
  xp: number;
  /** Höhe, in der Beschriftungen über dem Gebäude schweben */
  labelHeight: number;
  comingSoon?: boolean;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  haus: { name: 'Wohnhaus', desc: '+2 Bewohner, die für dich arbeiten', info: 'Wohnhaus: Hier wohnen 2 Bewohner.', w: 1, h: 1, cost: { wood: 30, food: 10 }, time: 20, level: 1, xp: 10, labelHeight: 1.1 },
  feld: { name: 'Feld', desc: 'Getreide wächst nach und wird zu Nahrung', info: 'Feld', w: 2, h: 2, cost: { wood: 15 }, time: 8, level: 1, xp: 4, labelHeight: 0.55 },
  brunnen: { name: 'Brunnen', desc: 'Bewohner arbeiten 20 % schneller', info: 'Brunnen: Deine Bewohner arbeiten 20 % schneller.', w: 1, h: 1, cost: { wood: 20 }, time: 12, level: 2, xp: 8, labelHeight: 1.0 },
  saege: { name: 'Sägewerk', desc: '+60 % Holz pro Baum', info: 'Sägewerk: +60 % Holz pro Baum.', w: 2, h: 2, cost: { wood: 50 }, time: 30, level: 2, xp: 15, labelHeight: 1.0 },
  muehle: { name: 'Mühle', desc: '+50 % Nahrung pro Ernte', info: 'Mühle: +50 % Nahrung pro Ernte.', w: 1, h: 1, cost: { wood: 40, food: 20 }, time: 30, level: 3, xp: 15, labelHeight: 1.4 },
  steinbruch: { name: 'Steinbruch', desc: 'Stein aus den Felsen abbauen', info: 'Steinbruch', w: 2, h: 2, cost: { wood: 60 }, time: 40, level: 4, xp: 15, labelHeight: 1.0, comingSoon: true },
  kaserne: { name: 'Kaserne', desc: 'Soldaten für Angriffe ausbilden', info: 'Kaserne', w: 2, h: 2, cost: { wood: 200, stone: 120 }, time: 2700, level: 10, xp: 40, labelHeight: 1.2, comingSoon: true },
};

/** Reihenfolge im Baumenü */
export const BUILD_ORDER: BuildingType[] = ['haus', 'feld', 'brunnen', 'saege', 'muehle', 'steinbruch', 'kaserne'];

/** Zusätzliche Freischaltungen, die kein Gebäude sind */
export const EXTRA_UNLOCKS: Record<number, string[]> = {
  3: ['Zweiter Baumeister: 2 Bauten gleichzeitig'],
  10: ['Die Weltkarte'],
};

export interface QuestDef {
  title: string;
  tip: string;
  goal: number;
  xp: number;
  progress: (s: GameState) => number;
}

export const QUESTS: QuestDef[] = [
  { title: 'Hacke 2 Bäume', tip: 'Tippe auf einen Baum. Ein Bewohner geht hin und hackt Holz.', goal: 2, xp: 10, progress: (s) => s.stats.chop },
  { title: 'Ernte das Weizenfeld', tip: 'Sobald das Feld golden ist, tippe darauf.', goal: 1, xp: 10, progress: (s) => s.stats.harvest },
  { title: 'Baue ein neues Feld', tip: 'Tippe auf „Bauen“ und wähle das Feld.', goal: 1, xp: 10, progress: (s) => s.stats.built.feld ?? 0 },
  { title: 'Lege 4 Wegfelder', tip: 'Tippe auf „Wege“. Auf Wegen laufen deine Bewohner schneller.', goal: 4, xp: 10, progress: (s) => s.stats.path },
  { title: 'Baue ein Wohnhaus', tip: 'Ein neues Haus bringt 2 Bewohner, die für dich arbeiten.', goal: 1, xp: 20, progress: (s) => s.stats.built.haus ?? 0 },
  { title: 'Erreiche Level 3', tip: 'Bauen, Ernten und Holzhacken geben Erfahrung.', goal: 3, xp: 25, progress: (s) => s.level },
  { title: 'Baue eine Mühle', tip: 'Die Mühle bringt 50 % mehr Nahrung pro Ernte.', goal: 1, xp: 30, progress: (s) => s.stats.built.muehle ?? 0 },
  { title: 'Erreiche Level 5', tip: 'Danach geht es mit Stein, Markt und Weltkarte weiter.', goal: 5, xp: 0, progress: (s) => s.level },
];
