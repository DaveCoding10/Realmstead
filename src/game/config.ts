/*
 * Balancing: Alle Zahlen des Spiels an einem Ort.
 * Kosten, Bauzeiten, Erträge, Stufen, Level und Aufgaben lassen sich hier ändern,
 * ohne den Rest des Codes anzufassen.
 */
import { formatDuration } from './format';
import type { BuildingType, Cost, GameState, LuxuryKey, OreKey, ResKey, Resources, TradeKey } from './types';

/** Größe der Karte in Feldern (quadratisch) */
export const MAP_SIZE = 28;
/** Startwert für die Kartenerzeugung: gleicher Wert ergibt dieselbe Karte */
export const MAP_SEED = 20261209;
export const SAVE_KEY = 'realmstead-save-v1';
/** Spielstand des ersten Browser-Prototyps, wird einmalig übernommen */
export const LEGACY_SAVE_KEY = 'eichenau-prototyp-v1';
export const VILLAGE_NAME = 'Eichenau';

export const START_RESOURCES: Resources = { wood: 30, food: 20, stone: 0, gold: 0, iron: 0, coal: 0, furs: 0, wine: 0, salt: 0, spice: 0 };

export const START_LAYOUT: {
  buildings: { type: BuildingType; x: number; z: number; ripeInSec?: number }[];
  paths: [number, number][];
} = {
  buildings: [
    { type: 'haus', x: 12, z: 12 },
    { type: 'haus', x: 15, z: 12 },
    { type: 'feld', x: 14, z: 15, ripeInSec: 8 },
    { type: 'lager', x: 11, z: 15 },
  ],
  paths: [[11, 13], [12, 13], [13, 13], [14, 13], [15, 13], [16, 13], [13, 14], [13, 15], [13, 16]],
};

/** Erfahrung, ab der ein Level erreicht ist (Index 1 = Level 2, Index 2 = Level 3 …) */
export const XP_LEVELS = [0, 60, 170, 350, 600, 950, 1400, 2000, 2800, 3800, 5000, 6500, 8200, 10200];

/** Zeiten in Millisekunden, Laufgeschwindigkeit in Feldern pro Sekunde */
export const TIMING = {
  chopMs: 3000,
  harvestMs: 3000,
  mineMs: 4000,
  /** Wachstum eines Feldes auf Stufe 1 */
  growMs: 45000,
  /** Bis aus einem Stumpf wieder ein Baum wird */
  regrowMs: 90000,
  /** Bis aus Geröll wieder ein Felsen wird (wenn nichts darauf gebaut wurde) */
  rockRegrowMs: 240000,
  /** Gehtempo in Feldern pro Sekunde ohne Auftrag: spazieren, heimgehen */
  walkIdle: 0.9,
  /** Gehtempo auf dem Weg zur Arbeit (Bäume, Felder, Felsen, Baustellen) */
  walkWork: 2.0,
  /** Auf Wegen ist man so viel schneller */
  pathBonus: 1.75,
};

/**
 * Zäune: Holzzäune auf einzelnen Feldern, die sich mit Nachbarzäunen verbinden. Sie sind Schmuck:
 * Bewohner gehen außen herum, steigen aber darüber, wenn es nicht anders geht. So sperrt kein Zaun jemanden ein.
 * Ein Zaunfeld lässt sich kostenlos zum Tor machen: Dort gehen sie hindurch wie über die Wiese.
 */
export const FENCE = {
  /** Holz pro Zaunfeld */
  cost: 2,
  /** Ab diesem Level */
  level: 2,
  /** So viel länger dauert es, über einen Zaun zu steigen, als ein Feld zu durchqueren */
  climb: 6,
};

export const YIELD = {
  woodPerChop: 5,
  /** So oft lässt sich ein Baum hacken, bevor ein Stumpf bleibt */
  woodPerTree: 3,
  /** So oft lässt sich an einem Felsen Stein abbauen, bevor nur Geröll bleibt */
  tripsPerRock: 5,
  foodPerHarvest: 12,
  xpChop: 1,
  xpHarvest: 2,
  xpMine: 1,
  /** Holz pro Wegfeld */
  pathCost: 1,
};

/** Essen: Bewohner verbrauchen Nahrung, solange das Spiel geöffnet ist */
export const FOOD = {
  perVillagerPerMin: 1.5,
  /** Ohne Nahrung dauert die Arbeit so viel länger … */
  hungerWork: 1.5,
  /** … und die Bewohner laufen langsamer */
  hungerWalk: 0.7,
  /** So lange ohne Nahrung, bis der erste Bewohner das Dorf verlässt */
  leaveAfterMs: 60000,
  /** Danach verlässt alle so viele Millisekunden ein weiterer das Dorf */
  leaveEveryMs: 30000,
  /** So viele Bewohner bleiben immer, damit jemand die Felder ernten kann */
  minVillagers: 2,
  /** Ab so viel Nahrung im Lager kehren Fortgezogene zurück … */
  returnFood: 20,
  /** … einer alle so viele Millisekunden */
  returnEveryMs: 30000,
};

/** Bäckerei: backt aus Getreide (Nahrung) Brot, das mehr satt macht */
export const BAKERY = {
  /** So viel Nahrung braucht ein Blech Brot */
  grain: 10,
  /** Die Bäckerei nimmt sich nur Getreide, wenn danach noch so viel für die Bewohner übrig bleibt */
  reserve: 10,
  /** So viel Nahrung bringt das fertige Brot, je Stufe */
  bread: [24, 32],
  /** Backzeit je Stufe */
  bakeMs: [50000, 40000],
};

/** Kaserne und Übungsplätze: Bewohner werden zu Soldaten ausgebildet und lernen zu kämpfen */
export const ARMY = {
  /** Plätze für Soldaten je Stufe der Kaserne */
  capacity: [4, 8, 12],
  /** Ausbildung eines Soldaten je Stufe der Kaserne */
  trainMs: [90000, 70000, 50000],
  /** Ausrüstung für einen neuen Soldaten */
  cost: { wood: 20, stone: 10, gold: 5 } as Cost,
  /** So viele Bewohner bleiben mindestens Arbeiter */
  minWorkers: 2,
  /** Erfahrung für den Spieler, wenn ein Soldat fertig ausgebildet ist */
  xpTrain: 5,
  /** Übungsplatz: so viele Soldaten üben gleichzeitig, je Stufe */
  drillSpots: [2, 4],
  /** Dauer einer Übung je Stufe des Übungsplatzes */
  drillMs: [30000, 20000],
  /** Pause nach einer Übung, bevor ein Soldat wieder üben geht */
  restMs: 10000,
  /** Erfahrung für den Spieler pro Übung */
  xpDrill: 1,
};

export interface RankDef {
  name: string;
  plural: string;
  /** für „zum …“ */
  dative: string;
  /** Ab so vielen Übungen */
  drills: number;
  /** Kampfkraft */
  power: number;
}

/** Ränge der Krieger: ab so vielen Übungen, und wie stark sie kämpfen */
export const RANKS: RankDef[] = [
  { name: 'Rekrut', plural: 'Rekruten', dative: 'Rekruten', drills: 0, power: 1 },
  { name: 'Kämpfer', plural: 'Kämpfer', dative: 'Kämpfer', drills: 5, power: 2 },
  { name: 'Veteran', plural: 'Veteranen', dative: 'Veteranen', drills: 15, power: 3 },
];

/** Ränge der Bogenschützen (gleiche Übungen und Kampfkraft wie bei den Kriegern) */
export const BOW_RANKS: RankDef[] = [
  { name: 'Jungschütze', plural: 'Jungschützen', dative: 'Jungschützen', drills: 0, power: 1 },
  { name: 'Schütze', plural: 'Schützen', dative: 'Schützen', drills: 5, power: 2 },
  { name: 'Meisterschütze', plural: 'Meisterschützen', dative: 'Meisterschützen', drills: 15, power: 3 },
];

/** Ränge der Reiter: Sie reiten auf einem Pferd aus dem Stall und sind von Anfang an stärker */
export const RIDER_RANKS: RankDef[] = [
  { name: 'Jungreiter', plural: 'Jungreiter', dative: 'Jungreiter', drills: 0, power: 2 },
  { name: 'Lanzenreiter', plural: 'Lanzenreiter', dative: 'Lanzenreiter', drills: 5, power: 3 },
  { name: 'Ritter', plural: 'Ritter', dative: 'Ritter', drills: 15, power: 4 },
];

/** Eigene Truppenarten: Krieger kämpfen mit dem Schwert, Bogenschützen schießen aus der Ferne, Reiter reiten */
export type TroopKind = 'krieger' | 'bogner' | 'reiter';
export const TROOP_ORDER: TroopKind[] = ['krieger', 'bogner', 'reiter'];
export interface TroopDef {
  name: string;
  plural: string;
  cost: Cost;
  ranks: RankDef[];
  text: string;
  /** Ab dieser Stufe der Kaserne */
  minLevel: number;
  /** Braucht ein freies Pferd aus dem Stall */
  horse?: boolean;
}
export const TROOPS: Record<TroopKind, TroopDef> = {
  krieger: {
    name: 'Krieger',
    plural: 'Krieger',
    cost: ARMY.cost,
    ranks: RANKS,
    minLevel: 1,
    text: 'Kämpft mit Schwert und Schild, hält viel aus und bricht Palisaden auf.',
  },
  bogner: {
    name: 'Bogenschütze',
    plural: 'Bogenschützen',
    cost: { wood: 30, gold: 10 },
    ranks: BOW_RANKS,
    minLevel: 2,
    text: 'Schießt aus der Ferne und über Mauern hinweg, hält aber wenig aus.',
  },
  reiter: {
    name: 'Reiter',
    plural: 'Reiter',
    cost: { wood: 20, gold: 20 },
    ranks: RIDER_RANKS,
    minLevel: 1,
    horse: true,
    text: 'Reitet auf einem Pferd aus dem Stall: schnell, stark und schwer aufzuhalten. Ein besseres Pferd macht ihn noch stärker.',
  },
};

/** Name eines Soldaten mit Rang, z. B. „Kämpfer“ oder „Meisterschütze“ */
export const rankName = (kind: TroopKind, rank: number): RankDef => TROOPS[kind].ranks[Math.max(0, Math.min(rank, TROOPS[kind].ranks.length - 1))];

/* ---------- Berufe ---------- */

/** Berufe: Wer einen hat, arbeitet von selbst. Vergeben werden sie im Zunfthaus. */
export type JobKind = 'holzfaeller' | 'bauer' | 'steinhauer' | 'fischer' | 'jaeger' | 'baecker' | 'pferdeknecht' | 'kundschafter' | 'bergmann' | 'schmied' | 'schiffsbauer';
export const JOB_ORDER: JobKind[] = ['holzfaeller', 'bauer', 'steinhauer', 'fischer', 'jaeger', 'baecker', 'bergmann', 'schmied', 'schiffsbauer', 'pferdeknecht', 'kundschafter'];

export interface JobDef {
  name: string;
  /** Für Frauen, zum Beispiel „Bäuerin“ */
  female: string;
  plural: string;
  /** Arbeitsstätte: Ohne sie gibt es den Beruf nicht; ihre Stufe bestimmt die Plätze */
  work: BuildingType;
  /** Die Arbeitsstätte im Satz: „im Sägewerk“, „eine Mühle“ (Akkusativ), „die Mühle“ (Akkusativ) */
  at: { in: string; a: string; the: string };
  /** Plätze je Stufe der Arbeitsstätte */
  slots: number[];
  /** Was er von selbst tut */
  text: string;
  /** Erfahrung je erledigter Arbeit (Bäcker arbeiten seltener, dafür zählt jedes Brot mehr) */
  exp: number;
  /** Wie eine Arbeit heißt, wenn es nicht „Arbeit“ ist (Einzahl, Mehrzahl) */
  unit?: [string, string];
  /** Den Beruf gibt es erst ab diesem Level (sonst ab der Arbeitsstätte) */
  level?: number;
}

export const JOBS: Record<JobKind, JobDef> = {
  holzfaeller: {
    name: 'Holzfäller', female: 'Holzfällerin', plural: 'Holzfäller', work: 'saege', slots: [2, 3], exp: 1,
    at: { in: 'im Sägewerk', a: 'ein Sägewerk', the: 'das Sägewerk' },
    text: 'Fällt von selbst Bäume in der Nähe des Sägewerks.',
  },
  bauer: {
    name: 'Bauer', female: 'Bäuerin', plural: 'Bauern', work: 'muehle', slots: [2, 3], exp: 1,
    at: { in: 'in der Mühle', a: 'eine Mühle', the: 'die Mühle' },
    text: 'Erntet von selbst, sobald ein Feld reif ist.',
  },
  steinhauer: {
    name: 'Steinhauer', female: 'Steinhauerin', plural: 'Steinhauer', work: 'steinbruch', slots: [2, 3], exp: 1,
    at: { in: 'im Steinbruch', a: 'einen Steinbruch', the: 'den Steinbruch' },
    text: 'Baut von selbst Stein an den Felsen ab.',
  },
  fischer: {
    name: 'Fischer', female: 'Fischerin', plural: 'Fischer', work: 'fischerhuette', slots: [2, 3], exp: 1,
    at: { in: 'in der Fischerhütte', a: 'eine Fischerhütte', the: 'die Fischerhütte' },
    text: 'Angelt von selbst am Wasser bei der Fischerhütte. Jeder Fang bringt Nahrung.',
  },
  jaeger: {
    name: 'Jäger', female: 'Jägerin', plural: 'Jäger', work: 'jaegerhuette', slots: [2, 3], exp: 3, unit: ['Jagd', 'Jagden'],
    at: { in: 'in der Jägerhütte', a: 'eine Jägerhütte', the: 'die Jägerhütte' },
    text: 'Zieht von selbst hinaus in den Wald und kommt nach einer Weile mit Fleisch und Fellen zurück.',
  },
  baecker: {
    name: 'Bäcker', female: 'Bäckerin', plural: 'Bäcker', work: 'baeckerei', slots: [1, 1], exp: 3,
    at: { in: 'in der Bäckerei', a: 'eine Bäckerei', the: 'die Bäckerei' },
    text: 'Holt das fertige Brot von selbst aus der Bäckerei.',
  },
  pferdeknecht: {
    name: 'Pferdeknecht', female: 'Pferdemagd', plural: 'Pferdeknechte', work: 'stall', slots: [2, 3], exp: 1,
    at: { in: 'im Stall', a: 'einen Stall', the: 'den Stall' },
    text: 'Pflegt von selbst die Pferde im Stall. Auf der Weltkarte fängt er Wildpferde, wenn du ihn schickst.',
  },
  kundschafter: {
    name: 'Kundschafter', female: 'Kundschafterin', plural: 'Kundschafter', work: 'spaeherturm', slots: [1, 1], exp: 10, unit: ['Reise', 'Reisen'],
    at: { in: 'im Späherturm', a: 'einen Späherturm', the: 'den Späherturm' },
    text: 'Erkundet die Weltkarte, wenn du ihn losschickst. Mit einem freien Pferd aus dem Stall reitet er und ist schneller.',
  },
  bergmann: {
    name: 'Bergmann', female: 'Bergfrau', plural: 'Bergleute', work: 'mine', slots: [2, 3], exp: 1,
    at: { in: 'in der Mine', a: 'eine Mine', the: 'die Mine' },
    text: 'Holt von selbst Eisen und Kohle aus dem Stollen der Mine.',
  },
  schmied: {
    name: 'Schmied', female: 'Schmiedin', plural: 'Schmiede', work: 'schmiede', slots: [1, 2], exp: 3, unit: ['Waffe', 'Waffen'], level: 12,
    at: { in: 'in der Schmiede', a: 'eine Schmiede', the: 'die Schmiede' },
    text: 'Schmiedet aus Eisen und Kohle die Waffen, die du in der Schmiede bestellst.',
  },
  schiffsbauer: {
    name: 'Schiffsbauer', female: 'Schiffsbauerin', plural: 'Schiffsbauer', work: 'hafen', slots: [1, 2], exp: 2, unit: ['Arbeitsgang', 'Arbeitsgänge'],
    at: { in: 'im Hafen', a: 'einen Hafen', the: 'den Hafen' },
    text: 'Baut die Schiffe, die du im Hafen bestellst. Zwei Schiffsbauer bauen doppelt so schnell.',
  },
};

/** „Arbeit“ oder „Arbeiten“ (Kundschafter: „Reise“ oder „Reisen“) */
export const workUnit = (k: JobKind, n: number): string => {
  const [one, many] = JOBS[k].unit ?? ['Arbeit', 'Arbeiten'];
  return n === 1 ? one : many;
};

/**
 * Stufen im Beruf. Wer arbeitet, sammelt langsam Erfahrung. Mit jeder Stufe geht die Arbeit
 * etwas schneller und die Pause nach jeder Arbeit wird kürzer. Gemächlich bleibt es trotzdem.
 */
export interface JobRankDef {
  name: string;
  female: string;
  /** Ab so viel Erfahrung */
  exp: number;
  /** Faktor auf die Arbeitszeit */
  work: number;
  /** Pause nach jeder Arbeit */
  restMs: number;
}
export const JOB_RANKS: JobRankDef[] = [
  { name: 'Lehrling', female: 'Lehrling', exp: 0, work: 1, restMs: 20000 },
  { name: 'Geselle', female: 'Gesellin', exp: 60, work: 0.9, restMs: 14000 },
  { name: 'Meister', female: 'Meisterin', exp: 200, work: 0.8, restMs: 9000 },
];

/**
 * Aufstieg gegen Gold: Wer genug Erfahrung (Beruf) oder Übungen (Soldaten) hat, steigt nicht
 * von selbst auf. Er ist dann bereit, und der Aufstieg kostet Gold.
 */
export const PROMOTION = {
  /** Gold für den Aufstieg zum Gesellen und zum Meister */
  job: [15, 40],
  /** Gold für die Beförderung zum zweiten und dritten Rang der Soldaten */
  troop: [15, 40],
};
/** Gold für den Aufstieg auf eine Stufe (1 = zweite Stufe) */
export const promoteGold = (kind: keyof typeof PROMOTION, toRank: number): number => PROMOTION[kind][toRank - 1] ?? 0;

/* ---------- Pferde ---------- */

/** Stufen eines Pferdes: Gold für die Verbesserung, Kampfkraft für den Reiter, Faktoren im Kampf */
export interface HorseLevelDef {
  name: string;
  plural: string;
  /** Gold, um ein Pferd auf diese Stufe zu verbessern */
  gold: number;
  /** So viel Kampfkraft gibt das Pferd seinem Reiter dazu */
  power: number;
  /** Faktor auf Lebenspunkte und Schaden des Reiters */
  combat: number;
  /** Faktor auf sein Tempo */
  speed: number;
  /** Ab dieser Stufe des Stalls */
  stall: number;
}
export const HORSE_LEVELS: HorseLevelDef[] = [
  { name: 'Wildpferd', plural: 'Wildpferde', gold: 0, power: 0, combat: 1, speed: 1, stall: 1 },
  { name: 'Reitpferd', plural: 'Reitpferde', gold: 20, power: 1, combat: 1.2, speed: 1.1, stall: 1 },
  { name: 'Schlachtross', plural: 'Schlachtrösser', gold: 50, power: 2, combat: 1.4, speed: 1.2, stall: 2 },
];

/** Pferde wohnen im Stall, fressen mit und werden auf der Weltkarte gefangen */
export const HORSES = {
  /** Plätze im Stall je Stufe */
  stalls: [3, 5],
  /** Nahrung je Pferd und Minute */
  food: 1,
  /** Ohne Nahrung läuft nach dieser Zeit ein Pferd davon … */
  runAfterMs: 90000,
  /** … und danach alle so viele Millisekunden ein weiteres */
  runEveryMs: 60000,
  /** Fangen auf der Weltkarte: Proviant für die Pferdeknechte */
  catchCost: { food: 30 } as Cost,
  /** Millisekunden pro Karten-Einheit, hin wie zurück */
  catchMsPerUnit: 3000,
  /** So lange dauert das Einfangen bei der Herde */
  catchMs: 8000,
  /** Danach ist die Herde so lange scheu und lässt sich nicht fangen */
  shyMs: 20 * 60 * 1000,
  /** Erfahrung je gefangenem Pferd und je Verbesserung */
  xpCatch: 20,
  xpTrain: 10,
  /** So viele Pferde führt ein Pferdeknecht nach Hause (Lehrling, Geselle, Meister) */
  lead: [1, 2, 3],
  /** Erfahrung im Beruf für jeden Pferdeknecht, je gefangenem Pferd */
  catchExp: 4,
  /** So lange striegelt ein Pferdeknecht ein Pferd (Lehrling, ohne Brunnen und Werkzeug) */
  groomMs: 7000,
};
export const HORSE_NAMES = ['Blitz', 'Falbe', 'Stern', 'Wind', 'Donner', 'Ronja', 'Fuchs', 'Mondschein', 'Asche', 'Hafer', 'Sturm', 'Flocke', 'Rabe', 'Funke', 'Nebel', 'Brauner', 'Schimmel', 'Lotte', 'Goldie', 'Herbst'];

/** Fischer angeln am Ufer in der Nähe der Fischerhütte */
export const FISHING = {
  /** So lange sitzt ein Fischer am Wasser, bis etwas anbeißt (Lehrling, ohne Brunnen und Werkzeug) */
  fishMs: 8000,
  /** Nahrung je Fang, nach Stufe der Fischerhütte */
  catch: [4, 6],
  /** So weit (in Feldern) von der Hütte entfernt angeln sie höchstens */
  reach: 6,
};

/**
 * Jäger ziehen am Waldrand aus dem Dorf hinaus, jagen draußen eine Weile und tragen
 * Fleisch (Nahrung) und Felle zur Jägerhütte. Eine Jagd dauert länger als ein Fang am Fluss,
 * bringt dafür aber viel auf einmal.
 */
export const HUNTING = {
  /** So lange ist ein Jäger draußen im Wald (Lehrling, ohne Brunnen und Werkzeug) */
  huntMs: 40000,
  /** So lange lädt er die Beute an der Hütte ab */
  unloadMs: 1500,
  /** Nahrung je Jagd, nach Stufe der Jägerhütte */
  meat: [12, 18],
  /** Felle je Jagd, nach Stufe der Jägerhütte */
  furs: [1, 2],
  /** Ein Feld am Kartenrand ist Waldrand, wenn so viele Bäume in der Nähe stehen … */
  forestTrees: 3,
  /** … und zwar höchstens so weit entfernt (in Feldern) */
  forestReach: 3.5,
};

/**
 * Mine an der Bergwand: Bergleute gehen in den Stollen und holen Eisen und Kohle.
 * Sie holen von selbst das Erz, das gerade knapper ist: Auf 2 Eisen kommt etwa 1 Kohle.
 */
export const MINE = {
  /** So lange ist ein Bergmann im Stollen (Lehrling, ohne Brunnen und Werkzeug) */
  digMs: 12000,
  /** Erz je Gang in den Stollen, nach Stufe der Mine */
  ore: [2, 3],
  /** So viel Eisen soll auf 1 Kohle kommen (Waffen brauchen mehr Eisen als Kohle) */
  ironPerCoal: 2,
  /** Erfahrung für den Spieler je Gang */
  xpDig: 2,
};

/** Die Schmiede schmiedet bestellte Waffen; arbeiten kann nur ein Schmied (Beruf) */
export const FORGE = {
  /** So lange schmiedet ein Schmied an einer Waffe (Lehrling, ohne Brunnen und Werkzeug) */
  forgeMs: 30000,
  /** So viele Waffen lassen sich höchstens zugleich bestellen */
  queue: 5,
  /** Erfahrung für den Spieler je fertiger Waffe */
  xp: 6,
};

/* ---------- Schiffe und Seefahrt (seit Version 0.0.21) ---------- */

export type ShipKind = 'knarr' | 'langschiff';
export const SHIP_ORDER: ShipKind[] = ['knarr', 'langschiff'];
export interface ShipDef {
  name: string;
  plural: string;
  /** Akkusativ mit Artikel: „eine Knarr“, „ein Langschiff“ */
  a: string;
  /** Mit bestimmtem Artikel am Satzanfang: „Die Knarr“, „Das Langschiff“ */
  the: string;
  /** Plätze an Bord (ein Reiter braucht zwei, siehe SHIPYARD.seats) */
  seats: number;
  /** Ladung auf einer Handelsfahrt: so viele Felle, Waren oder Bündel Holz (seit Version 0.0.22) */
  cargo: number;
  cost: Cost;
  /** So viele Arbeitsgänge braucht der Schiffsbauer */
  steps: number;
  /** Ab dieser Stufe des Hafens */
  minLevel: number;
  /** Fahrtempo (1 = gemächlich); die Flotte segelt so schnell wie ihr langsamstes Schiff */
  speed: number;
  text: string;
}
export const SHIPS: Record<ShipKind, ShipDef> = {
  knarr: {
    name: 'Knarr', plural: 'Knarren', a: 'eine Knarr', the: 'Die Knarr', seats: 5, cargo: 40, cost: { wood: 220, iron: 10, gold: 30 }, steps: 8, minLevel: 1, speed: 1,
    text: 'Ein breites Schiff mit Segel. Platz für 5 Soldaten oder 40 Ladungen Waren.',
  },
  langschiff: {
    name: 'Langschiff', plural: 'Langschiffe', a: 'ein Langschiff', the: 'Das Langschiff', seats: 10, cargo: 15, cost: { wood: 400, iron: 30, gold: 60 }, steps: 14, minLevel: 2, speed: 1.3,
    text: 'Lang, schmal und schnell, mit Rudern und Segel. Platz für 10 Soldaten, aber nur 15 Ladungen Waren.',
  },
};
/** Namen für neue Schiffe, der Reihe nach (danach mit Nummer) */
export const SHIP_NAMES = ['Seewolf', 'Möwe', 'Sturmvogel', 'Wellenreiter', 'Nordwind', 'Graue Gans', 'Eisvogel', 'Drachenkopf', 'Seeschlange', 'Rabe'];

/** Hafen und Schiffsbau */
export const SHIPYARD = {
  /** Liegeplätze je Stufe des Hafens: so viele Schiffe (fertige und bestellte) hat er höchstens */
  berths: [2, 3],
  /** Ein Arbeitsgang des Schiffsbauers (Lehrling, ohne Brunnen und Werkzeug) */
  workMs: 30000,
  /** Erfahrung für den Spieler je Arbeitsgang und je fertigem Schiff */
  xpWork: 2,
  xpShip: 40,
  /** Plätze, die ein Soldat an Bord braucht: Ein Reiter nimmt sein Pferd mit */
  seats: { krieger: 1, bogner: 1, reiter: 2 } as Record<TroopKind, number>,
};

/** Fahrten zu fernen Städten */
export const SEA = {
  /** Ablegen, Anlegen und der Weg den Fluss hinab: so lange dauert jede Fahrt mindestens */
  baseMs: 30000,
  /** Millisekunden je Einheit auf der Seekarte (bei Tempo 1) */
  msPerUnit: 6000,
  /** Proviant für jeden Soldaten an Bord */
  food: 10,
};

/* ---------- Handel mit fernen Städten und Feste (seit Version 0.0.22) ---------- */

/** Waren aus fernen Städten, in dieser Reihenfolge */
export const LUXURY_KEYS: LuxuryKey[] = ['wine', 'salt', 'spice'];
export const isLuxury = (k: ResKey): k is LuxuryKey => (LUXURY_KEYS as ResKey[]).includes(k);

/** Was eine ferne Stadt kauft und verkauft: Grundpreise in Gold, wenn sie freundlich ist */
export interface TradeDef {
  /** So viel zahlt sie für 1 Fell und für ein Bündel Holz (TRADE.woodBundle Stück) */
  furs: number;
  wood: number;
  /** So viel verlangt sie für 1 Stück ihrer Waren */
  goods: Partial<Record<LuxuryKey, number>>;
}

/** Handelsfahrten mit Schiffen, ganz ohne Soldaten */
export const TRADE = {
  /** So viel Holz ist ein Bündel: eine Ladung an Bord */
  woodBundle: 10,
  /** Proviant für die Mannschaft je Schiff */
  food: 10,
  /** So lange liegen die Schiffe zum Handeln im Hafen der Stadt */
  stayMs: 15000,
  /** Ab so viel Vertrauen ist eine Stadt misstrauisch bzw. freundlich; darunter feindselig */
  trust: { misstrauisch: 2, freundlich: 4 },
  /** Mehr Vertrauen sammelt sich nicht an */
  maxTrust: 6,
  /** Ein Handel stimmt die Stadt nur freundlicher, wenn er mindestens so viel Gold wert ist */
  minValue: 10,
  /** Preise nach Haltung: Die Stadt zahlt Grundpreis × Faktor und verlangt Grundpreis ÷ Faktor */
  factor: { freundlich: 1, friedlich: 1, misstrauisch: 0.75, feindselig: 0.5 } as Record<Mood, number>,
  /** So viele Stück jeder Ware gibt die Stadt je Fahrt her */
  offer: { freundlich: 20, friedlich: 20, misstrauisch: 12, feindselig: 6 } as Record<Mood, number>,
  /** Erfahrung je Handelsfahrt */
  xp: 20,
};

/** Waren im eigenen Dorf: eigener Platz im Lager, teurer Verkauf am Markt */
export const LUXURY = {
  /** Platz je Ware ohne Lager und je Stufe des Lagers */
  base: 20,
  store: [30, 50, 80, 120, 160],
  /** So viel Gold zahlt der Markt für 1 Stück (weniger, als die Städte verlangen) */
  price: { wine: 3, salt: 2, spice: 5 } as Record<LuxuryKey, number>,
};

export type FeastKind = 'klein' | 'gross';
export const FEAST_ORDER: FeastKind[] = ['klein', 'gross'];
export interface FeastDef {
  name: string;
  cost: Cost;
  /** So lange dauert das Fest */
  minutes: number;
  /** Faktor auf die Dauer jeder Arbeit, solange gefeiert wird (0,8 = 20 % schneller) */
  factor: number;
  xp: number;
}
/** Feste im Markt: Wein, Salz und Gewürze machen alle fröhlich, für eine Weile arbeiten sie schneller */
export const FEASTS: Record<FeastKind, FeastDef> = {
  klein: { name: 'Kleines Fest', cost: { wine: 4, salt: 4 }, minutes: 10, factor: 0.8, xp: 40 },
  gross: { name: 'Großes Fest', cost: { wine: 8, salt: 6, spice: 4 }, minutes: 20, factor: 0.7, xp: 120 },
};

/* ---------- Rammbock und Sturmleitern (seit Version 0.0.22) ---------- */

export type SiegeKind = 'rammbock' | 'leiter';
export const SIEGE_ORDER: SiegeKind[] = ['rammbock', 'leiter'];
export interface SiegeDef {
  name: string;
  plural: string;
  /** Akkusativ mit Artikel: „einen Rammbock“ */
  a: string;
  /** Mit bestimmtem Artikel am Satzanfang */
  the: string;
  cost: Cost;
  /** So viele Arbeitsgänge braucht der Schiffsbauer */
  steps: number;
  /** Plätze an Bord */
  seats: number;
  /** So viele hat das Dorf höchstens (fertige und bestellte) */
  max: number;
  /** Kampfkraft gegen einen Ort mit Mauer (gegen Orte ohne Mauer hilft es nicht) */
  power: number;
  text: string;
}
/** Kampfkraft des Belagerungsgeräts: Es hilft nur gegen Orte mit Mauer oder Palisade */
export const siegePower = (walled: boolean, rams: number, ladders: number): number =>
  walled ? rams * SIEGE.rammbock.power + ladders * SIEGE.leiter.power : 0;

/** Was der Schiffsbauer baut: ein Schiff oder Belagerungsgerät */
export const isSiegeKind = (k: unknown): k is SiegeKind => typeof k === 'string' && k in SIEGE;
export const yardDef = (k: ShipKind | SiegeKind): { name: string; plural: string; a: string; the: string; steps: number; cost: Cost } => (isSiegeKind(k) ? SIEGE[k] : SHIPS[k]);

export const SIEGE: Record<SiegeKind, SiegeDef> = {
  rammbock: {
    name: 'Rammbock', plural: 'Rammböcke', a: 'einen Rammbock', the: 'Der Rammbock', cost: { wood: 160, iron: 20 }, steps: 5, seats: 3, max: 2, power: 4,
    text: 'Ein schwerer Stamm mit Eisenkopf unter einem Dach. Er rollt zur Mauer und schlägt schnell ein großes Loch hinein. Bleibt er heil, kommt er wieder mit.',
  },
  leiter: {
    name: 'Sturmleiter', plural: 'Sturmleitern', a: 'eine Sturmleiter', the: 'Die Sturmleiter', cost: { wood: 40, iron: 2 }, steps: 2, seats: 1, max: 8, power: 0.5,
    text: 'Ein Krieger trägt sie zur Mauer und klettert direkt hinüber. Andere Krieger folgen ihm. Die Leiter bleibt dort.',
  },
};

/**
 * Punkt auf der Seekarte aus Länge und Breite (Grad). Die Seekarte ist ein vereinfachtes Bild
 * von Europa: x wächst nach Osten, z nach Süden, ein Breitengrad sind 2 Einheiten.
 */
export const seaPoint = (lon: number, lat: number): { x: number; z: number } => ({
  x: Math.round(lon * 135) / 100,
  z: Math.round((55 - lat) * 200) / 100,
});

/** Eine Eisenwaffe für eine Truppenart */
export interface WeaponDef {
  /** Kurzer Name für Knöpfe */
  name: string;
  /** Nach einer Zahl: „1 Eisenschwert“, „1 Köcher Eisenpfeile“ */
  single: string;
  /** Nach einer Zahl über 1: „3 Eisenschwerter“ */
  plural: string;
  /** Mit Artikel im Akkusativ: „schmiedet eine Eisenlanze“ */
  a: string;
  cost: Cost;
  /** So viel Kampfkraft gibt sie ihrem Soldaten dazu */
  power: number;
  /** Faktor auf den Schaden im Kampf */
  dmg: number;
  text: string;
}
/** Eisenwaffen aus der Schmiede: Jeder Soldat kann eine tragen, passend zu seiner Truppenart */
export const WEAPONS: Record<TroopKind, WeaponDef> = {
  krieger: {
    name: 'Eisenschwert', single: 'Eisenschwert', plural: 'Eisenschwerter', a: 'ein Eisenschwert',
    cost: { iron: 4, coal: 2 }, power: 1, dmg: 1.35, text: 'für Krieger',
  },
  bogner: {
    name: 'Eisenpfeile', single: 'Köcher Eisenpfeile', plural: 'Köcher Eisenpfeile', a: 'einen Köcher Eisenpfeile',
    cost: { iron: 3, coal: 2, wood: 10 }, power: 1, dmg: 1.35, text: 'für Bogenschützen',
  },
  reiter: {
    name: 'Eisenlanze', single: 'Eisenlanze', plural: 'Eisenlanzen', a: 'eine Eisenlanze',
    cost: { iron: 5, coal: 2, wood: 10 }, power: 1, dmg: 1.35, text: 'für Reiter',
  },
};
/** „1 Eisenschwert“, „3 Eisenschwerter“, „2 Köcher Eisenpfeile“ */
export const weaponCount = (k: TroopKind, n: number): string => `${n} ${n === 1 ? WEAPONS[k].single : WEAPONS[k].plural}`;

/** Zunfthaus und Berufe */
export const GUILD = {
  /** So viele Bewohner bleiben immer Helfer, die machen, was du antippst */
  minHelpers: 2,
  /** Faktor auf die Erfahrung je Stufe des Zunfthauses */
  learn: [1, 1.5],
  /** Holzfäller suchen Bäume höchstens so weit (in Feldern) vom Sägewerk entfernt */
  reach: 10,
};

/**
 * Lohn: Wer einen Beruf hat, bekommt Gold. Ist die bezahlte Zeit um, zahlt das Dorf von selbst
 * den nächsten Lohn. Fehlt das Gold, legt er die Arbeit nieder, bis wieder genug da ist.
 * Gezahlt wird nur, solange das Spiel offen ist.
 */
export const WAGES = {
  /** So lange reicht ein Lohn */
  periodMs: 5 * 60 * 1000,
  /** Gold je Lohn, nach Stufe im Beruf (Lehrling, Geselle, Meister) */
  gold: [1, 2, 3],
  /** Kasse des neuen Zunfthauses: Damit sind die ersten Löhne bezahlt, bis es einen Markt gibt */
  startGold: 20,
};
/** Lohnzeit in Minuten, für Texte */
export const WAGE_MINUTES = Math.round(WAGES.periodMs / 60000);

/** Stufe im Beruf (Index in JOB_RANKS) bei so viel Erfahrung */
export function jobRankOf(exp: number): number {
  let r = 0;
  for (let i = 1; i < JOB_RANKS.length; i++) if (exp >= JOB_RANKS[i].exp) r = i;
  return r;
}

/** Weibliche Form einer Bezeichnung: „Kriegerin“, „Bogenschützin“, „Bäuerin“; „Lehrling“ bleibt */
export function femaleTitle(title: string): string {
  const fixed: Record<string, string> = { Bauer: 'Bäuerin', Lehrling: 'Lehrling', Baumeister: 'Baumeisterin' };
  for (const job of Object.values(JOBS)) fixed[job.name] = job.female;
  for (const r of JOB_RANKS) fixed[r.name] = r.female;
  if (fixed[title]) return fixed[title];
  return title.endsWith('e') ? `${title.slice(0, -1)}in` : `${title}in`;
}

/** Bezeichnung passend zum Bewohner */
export const titleFor = (title: string, f?: boolean): string => (f ? femaleTitle(title) : title);

/** Namen für Bewohner; jeder bekommt einen, der im Dorf noch frei ist */
export const NAMES: { m: string[]; f: string[] } = {
  m: [
    'Albrecht', 'Arnold', 'Anselm', 'Benno', 'Berthold', 'Bernhard', 'Dietrich', 'Eberhard', 'Egbert', 'Florian',
    'Friedrich', 'Gerhard', 'Gottfried', 'Gunther', 'Hans', 'Hartmut', 'Heinrich', 'Hermann', 'Hugo', 'Jakob',
    'Konrad', 'Kuno', 'Leopold', 'Lothar', 'Ludwig', 'Martin', 'Matthias', 'Notker', 'Otto', 'Roland',
    'Rudolf', 'Siegfried', 'Ulrich', 'Volkmar', 'Walther', 'Wilhelm', 'Wolfram', 'Bruno', 'Eckhard', 'Lambert',
  ],
  f: [
    'Adelheid', 'Adele', 'Agnes', 'Anna', 'Barbara', 'Beatrix', 'Bertha', 'Brunhild', 'Christina', 'Dorothea',
    'Edith', 'Elsbeth', 'Frieda', 'Gertrud', 'Gisela', 'Grete', 'Hedwig', 'Helena', 'Hildegard', 'Ida',
    'Irmgard', 'Isolde', 'Jutta', 'Katharina', 'Klara', 'Kunigunde', 'Lena', 'Liutgard', 'Magda', 'Margarete',
    'Mechthild', 'Notburga', 'Ottilie', 'Regina', 'Richardis', 'Rosamunde', 'Sophia', 'Ursula', 'Walburga', 'Wiltrud',
  ],
};
/** Die Baumeister wohnen am Lager und haben feste Namen */
export const BUILDER_NAMES = ['Gernot', 'Wilmar', 'Hartwig'];

/**
 * Plätze auf dem Übungsplatz, vom Mittelpunkt aus bei Drehung 0 (Eingang im Süden, +z).
 * Auf den Plätzen 0 und 1 schlagen Krieger auf Strohpuppen ein, auf 2 und 3 (ab Stufe 2)
 * kämpfen zwei gegeneinander. Die Grafik stellt die Puppen an die Stellen `face` von 0 und 1.
 * Bogenschützen stehen auf jedem Platz weiter hinten (`bow`) und schießen auf eine Puppe.
 */
export const DRILL_LAYOUT: { at: [number, number]; face: [number, number]; bow: [number, number] }[] = [
  { at: [-0.5, -0.08], face: [-0.5, -0.62], bow: [-0.5, 0.26] },
  { at: [0.5, -0.08], face: [0.5, -0.62], bow: [0.5, 0.26] },
  { at: [-0.4, 0.55], face: [0.4, 0.55], bow: [-0.12, 0.66] },
  { at: [0.4, 0.55], face: [-0.4, 0.55], bow: [0.12, 0.66] },
];

/** Rang (Index in RANKS) nach so vielen Übungen */
export function rankOf(drills: number): number {
  let r = 0;
  for (let i = 1; i < RANKS.length; i++) if (drills >= RANKS[i].drills) r = i;
  return r;
}

/* ---------- Weltkarte ---------- */

/**
 * Die Weltkarte: ein eigenes Land rund um Eichenau, gemessen in Karten-Einheiten.
 * Eichenau liegt in der Mitte (0, 0), x wächst nach Osten, z nach Süden.
 */
export const WORLD_MAP = {
  /** Ab diesem Level lässt sich die Weltkarte öffnen */
  level: 10,
  /** Breite und Höhe der Karte */
  size: 48,
  /**
   * Startwert für Wälder, Berge und Seen. Absichtlich nicht MAP_SEED:
   * So bleibt die Dorfkarte (und mit ihr die Baum-Nummern im Spielstand) unverändert.
   */
  seed: 1503,
  /** So weit sieht man rund um Eichenau auch ohne Kundschafter */
  homeSight: 7,
  /** Erfahrung für jeden entdeckten Ort */
  xpFind: 15,
};

/** Der Kundschafter erkundet die Weltkarte: Er läuft hin, schaut sich um und kommt zurück */
export const SCOUT = {
  /** Proviant für eine Reise */
  cost: { food: 25 } as Cost,
  /** Millisekunden pro Karten-Einheit, hin wie zurück */
  msPerUnit: 3500,
  /** So lange schaut er sich am Ziel um */
  lookMs: 4000,
  /** So weit sieht er unterwegs links und rechts vom Weg … */
  trailSight: 2.2,
  /** … und am Ziel ringsum */
  sight: 5,
  /** Abstand der Ziele zum Kartenrand */
  margin: 1,
  /**
   * Um fremde Dörfer, Räuberlager und Tierhöhlen macht er einen Bogen mit diesem Abstand.
   * Kleiner als trailSight, damit er sie beim Vorbeigehen trotzdem entdeckt.
   */
  avoid: 2,
  /** So viel weiter sieht er je Stufe im Beruf (Lehrling, Geselle, Meister), am Ziel und am Weg */
  rankSight: [0, 1, 2],
  rankTrail: [0, 0.3, 0.6],
  /** So viel weiter sieht er am Ziel je Stufe des Späherturms */
  towerSight: [0, 1],
  /** Zu Pferd ist er so viel schneller, je Stufe des Pferdes (Wildpferd, Reitpferd, Schlachtross) */
  ride: [1.5, 1.75, 2],
};

export type PlaceKind = 'heimat' | 'volk' | 'raeuber' | 'tiere' | 'fundort' | 'herde' | 'stadt';
export type Mood = 'friedlich' | 'freundlich' | 'misstrauisch' | 'feindselig';

/** Wer einen fremden Ort verteidigt. Wachtürme zählen mit, weil von dort Bogenschützen schießen. */
export type DefenderKind = 'jarl' | 'herr' | 'krieger' | 'bogner' | 'turm' | 'hauptmann' | 'raeuber' | 'wolf' | 'baer';

export const DEFENDERS: Record<DefenderKind, { name: string; plural: string; power: number }> = {
  jarl: { name: 'Jarl', plural: 'Jarle', power: 5 },
  herr: { name: 'Stadtherr', plural: 'Stadtherren', power: 6 },
  krieger: { name: 'Krieger', plural: 'Krieger', power: 2 },
  bogner: { name: 'Bogenschütze', plural: 'Bogenschützen', power: 2 },
  turm: { name: 'Wachturm', plural: 'Wachtürme', power: 3 },
  hauptmann: { name: 'Räuberhauptmann', plural: 'Räuberhauptmänner', power: 3 },
  raeuber: { name: 'Räuber', plural: 'Räuber', power: 1 },
  wolf: { name: 'Wolf', plural: 'Wölfe', power: 1 },
  baer: { name: 'Bär', plural: 'Bären', power: 10 },
};
/** Reihenfolge in Listen */
export const DEFENDER_ORDER: DefenderKind[] = ['jarl', 'herr', 'hauptmann', 'krieger', 'bogner', 'raeuber', 'wolf', 'baer', 'turm'];

/** Schwierigkeitsgrad 1 bis 5: Je schwerer ein Ort, desto mehr Beute liegt dort */
export const DIFFICULTY_NAMES = ['Leicht', 'Mittel', 'Schwer', 'Sehr schwer', 'Gefährlich'];
export const MAX_DIFFICULTY = DIFFICULTY_NAMES.length;

/**
 * Siegchance = eigene Kampfkraft hoch k geteilt durch (eigene hoch k + Verteidiger hoch k).
 * Bei gleicher Kampfkraft 50 %, mit anderthalbfacher etwa 77 %, mit doppelter etwa 89 %.
 */
export const BATTLE = {
  steepness: 3,
  /** Erfahrung für einen Sieg je Schwierigkeit 1 … 5 */
  xpWin: [30, 50, 80, 120, 180],
  /** Ein Dorf samt Jarl zu besiegen bringt so viel mal mehr Erfahrung als ein Räuberlager oder eine Höhle */
  xpVillage: 2,
  /** … und eine ferne Stadt noch mehr */
  xpCity: 3,
  /** Erfahrung für jeden besiegten Verteidiger, auch wenn der Kampf verloren geht */
  xpSlain: 2,
  /** Nach dem letzten Schlag noch so lange zusehen, bevor das Ergebnis kommt */
  epilogueMs: 1500,
  /** Für einen gefallenen Soldaten zieht nach so langer Zeit ein neuer Bewohner ins leere Haus */
  newcomerMs: 2 * 60 * 1000,
};

/** Nach einem Sieg liegt die Beute am Kampfort; der Spieler sammelt sie selbst ein */
export const SPOILS = {
  /** So viel Gold kommt in einen Sack … */
  goldPerPile: 25,
  /** … und so viel von allem anderen auf einen Haufen */
  goodsPerPile: 80,
  /** Höchstens so viele Haufen je Rohstoff */
  pilesPerRes: 3,
  /** Höchstens so viele Haufen liegen an einem Ort */
  maxPiles: 10,
  /** Reihenfolge der Haufen: Gold zuerst */
  order: ['gold', 'food', 'wood', 'stone', 'iron', 'coal'] as ResKey[],
};

/** Erfahrung aus einem Kampf: für den Sieg und für jeden besiegten Verteidiger */
export function battleXp(p: PlaceDef & { difficulty: number }, won: boolean, slain: number): { win: number; slain: number; total: number } {
  const win = won ? (BATTLE.xpWin[p.difficulty - 1] ?? 0) * (p.kind === 'volk' ? BATTLE.xpVillage : p.kind === 'stadt' ? BATTLE.xpCity : 1) : 0;
  const forSlain = Math.max(0, slain) * BATTLE.xpSlain;
  return { win, slain: forSlain, total: win + forSlain };
}

/** Siegchance (0 bis 1) einer Armee gegen Verteidiger */
export function winChance(own: number, enemy: number): number {
  if (own <= 0) return 0;
  if (enemy <= 0) return 1;
  const a = own ** BATTLE.steepness;
  return a / (a + enemy ** BATTLE.steepness);
}

/** Siegchance in ganzen Prozent; 0 % nur ohne Soldaten, 100 % nie (ein Kampf ist nie ganz sicher) */
export function winPercent(own: number, enemy: number): number {
  const c = winChance(own, enemy);
  return c <= 0 ? 0 : Math.max(1, Math.min(99, Math.round(c * 100)));
}

/** Fremde Orte aus der Nähe: so groß ist ein Plan (Felder) und sein Startwert */
export const SITE = { size: 24, seed: 7331 };

/** Werte eines Kämpfers in der Schlacht */
export interface FighterStats {
  /** Lebenspunkte */
  hp: number;
  /** Schaden pro Treffer (schwankt um ±20 %) */
  dmg: number;
  /** Sekunden zwischen zwei Angriffen */
  every: number;
  /** Reichweite in Feldern; im Nahkampf von Rand zu Rand */
  range: number;
  /** Felder pro Sekunde */
  speed: number;
  /** Schießt mit Pfeilen */
  ranged: boolean;
  /** Ab dieser Entfernung zu einem Angreifer wird ein Verteidiger aufmerksam */
  aggro: number;
  /** Halbe Breite der Figur (Abstand zu anderen) */
  radius: number;
}

const melee = (hp: number, dmg: number, o: Partial<FighterStats> = {}): FighterStats => ({ hp, dmg, every: 1, range: 0.3, speed: 1.5, ranged: false, aggro: 6, radius: 0.22, ...o });
const bow = (hp: number, dmg: number, o: Partial<FighterStats> = {}): FighterStats => ({ hp, dmg, every: 1.5, range: 4.5, speed: 1.4, ranged: true, aggro: 6, radius: 0.22, ...o });
/** Reiter sind schnell und brauchen mehr Platz */
const RIDE: Partial<FighterStats> = { speed: 2.5, radius: 0.3, every: 1.1 };

/** Kampf: Werte aller Kämpfer, Mauern und Türme */
export const COMBAT = {
  /** Eigene Truppen je Rang */
  troops: {
    krieger: [melee(45, 7), melee(80, 12), melee(115, 17)],
    bogner: [bow(28, 6), bow(48, 10), bow(68, 14)],
    reiter: [melee(85, 12, RIDE), melee(120, 17, RIDE), melee(160, 22, RIDE)],
  } as Record<TroopKind, FighterStats[]>,
  /** Verteidiger (Wachtürme stehen in tower) */
  defenders: {
    jarl: melee(280, 22, { aggro: 4, speed: 1.3, radius: 0.27 }),
    herr: melee(340, 24, { aggro: 4, speed: 1.3, radius: 0.27 }),
    krieger: melee(95, 12),
    bogner: bow(66, 10),
    hauptmann: melee(150, 14, { aggro: 5 }),
    raeuber: melee(46, 6),
    wolf: melee(38, 6, { every: 0.8, speed: 2.3, aggro: 7, radius: 0.24 }),
    baer: melee(700, 34, { every: 1.4, speed: 1.2, aggro: 5, radius: 0.42, range: 0.35 }),
  } as Record<Exclude<DefenderKind, 'turm'>, FighterStats>,
  /** Wachturm: Wächter darin schießen selbst, ein Bogenschütze oben schießt zusätzlich und weiter */
  tower: { hp: 420, dmg: 10, every: 1.8, range: 5 },
  towerRange: 1.5,
  /** Palisade und Mauer: Lebenspunkte je Feld und wie viele Felder Umweg ein Krieger dafür in Kauf nimmt */
  wall: { holz: { hp: 90, detour: 5 }, stein: { hp: 200, detour: 10 } },
  /**
   * Rammbock (seit Version 0.0.22): langsam und zäh, er greift keine Menschen an. Bricht ein
   * Mauerfeld, fallen die Felder links und rechts mit (ein großes Loch); danach rammt er Türme.
   */
  ram: melee(520, 75, { every: 2, speed: 0.9, radius: 0.42, aggro: 0 }),
  /** Unter seinem Dach richten Pfeile nur so viel Schaden an */
  ramArrow: 0.25,
  /** Das geschlossene Stadttor ferner Städte: Lebenspunkte je Feld */
  gate: { hp: 320 },
  /** Kommen die Angreifer nirgends mehr heran (nur noch Bogenschützen vor geschlossener Mauer), ziehen sie nach so vielen Sekunden ab */
  stuckSeconds: 3,
  /**
   * Sturmleitern: so viele Sekunden zum Anlegen; danach sammeln sich die Krieger gather Sekunden
   * davor und klettern dann gemeinsam hinüber. Die Mauer zählt dabei wie climb Felder mehr Weg,
   * oben geht es etwas langsamer (climbSpeed).
   */
  ladder: { set: 1.5, climb: 0.5, climbSpeed: 0.9, gather: 2.5 },
  /** Pfeile fliegen so viele Felder pro Sekunde */
  arrowSpeed: 9,
  /** Hat ein Verteidiger Alarm geschlagen, kommen nach so vielen Sekunden alle anderen (Horn) */
  hornDelay: 2,
  /** Verteidiger gehen vorher langsam Streife … */
  patrolSpeed: 0.55,
  /** … und bleiben an den Enden kurz stehen */
  patrolPause: 1.6,
  /** Nach so vielen Sekunden ziehen sich die Angreifer zurück (Niederlage) */
  maxSeconds: 180,
  /** So viele Felder Abstand zur Palisade (oder zur Höhle) muss man beim Aufstellen halten */
  deployGap: 1,
};

/* ---------- Überfälle auf das eigene Dorf (seit Version 0.0.19) ---------- */

export type RaiderKind = 'raeuber' | 'schuetze' | 'hauptmann';

/** Räuber, die das Dorf überfallen; sie sind etwas zäher als die Räuber in ihren Lagern */
export const RAIDERS: Record<RaiderKind, { name: string; plural: string; stats: FighterStats }> = {
  raeuber: { name: 'Räuber', plural: 'Räuber', stats: melee(70, 8, { speed: 1.45 }) },
  schuetze: { name: 'Räuber mit Bogen', plural: 'Räuber mit Bogen', stats: bow(50, 7, { range: 4 }) },
  hauptmann: { name: 'Räuberhauptmann', plural: 'Räuberhauptmänner', stats: melee(180, 15, { speed: 1.35, radius: 0.25 }) },
};

/** Überfälle: Räuber ziehen zum Lager, plündern und fliehen mit der Beute */
export const RAID = {
  /** Ab diesem Level kommen Räuber */
  level: 11,
  /** Frühestens so lange nach dem Öffnen des Spiels kommt ein Überfall (nur, während gespielt wird) */
  afterLoadMs: 4 * 60_000,
  /** Der allererste Überfall kommt so lange, nachdem Überfälle möglich sind */
  firstMs: 5 * 60_000,
  /** Pause zwischen zwei Überfällen (zufällig dazwischen) */
  gapMs: [18 * 60_000, 30 * 60_000] as [number, number],
  /** So lange vorher kommt die Warnung; die Soldaten sammeln sich an der Kaserne */
  warnMs: 45_000,
  /** Abstand der Räuber beim Hereinkommen (Sekunden) */
  enterGap: 0.8,
  /** So lange plündert ein Räuber am Lager, dann flieht er mit der Beute */
  plunderSec: 3,
  /** Mit Beute rennen sie so viel schneller */
  fleeSpeed: 1.15,
  /** Räuber greifen Soldaten an, die ihnen so nahe kommen (Felder) */
  engage: 2,
  /** Spätestens dann ziehen die übrigen Räuber ab */
  maxSeconds: 240,
  /** Jeder Räuber, der mit Beute entkommt, nimmt diesen Anteil der Vorräte mit, zusammen höchstens stealMax */
  stealEach: 0.05,
  stealMax: 0.25,
  steal: ['gold', 'food', 'wood', 'stone'] as ResKey[],
  /** Erfahrung je besiegtem Räuber, dazu für einen ganz abgewehrten Überfall */
  xpEach: 5,
  xpRepel: 40,
  /** Kopfgeld in Gold je besiegtem Räuber, wenn keiner entkommt */
  bountyEach: 3,
  /** Verwundete Soldaten ruhen sich so lange aus, bevor sie wieder üben */
  woundMs: 3 * 60_000,
  /** Nach dem Ende eines Kampfes um einen fremden Ort kommen Räuber frühestens so viel später */
  afterBattleMs: 60_000,
  /** War das Spiel so lange nicht offen (oder im Hintergrund), gilt das wie neu geöffnet */
  pauseMs: 60_000,
};

/** Wer bei einem Überfall kommt: mehr Räuber mit höherem Level, ab Level 12 mit Bögen, ab 13 mit Hauptmann */
export function raidBand(level: number, roll: number): RaiderKind[] {
  const n = 3 + Math.max(0, level - RAID.level) * 2 + (roll < 0.5 ? 0 : 1);
  const archers = level >= 12 ? Math.floor(n / 3) : 0;
  const leader = level >= 13 ? 1 : 0;
  const out: RaiderKind[] = [];
  for (let i = 0; i < n - archers - leader; i++) out.push('raeuber');
  if (leader) out.splice(Math.floor(out.length / 2), 0, 'hauptmann');
  for (let i = 0; i < archers; i++) out.push('schuetze');
  return out;
}

/** Verteidigung des eigenen Dorfes: Werte je Stufe */
export const DEFENSE = {
  /** Bogenschützenturm: Reichweite (Felder), Schaden, Sekunden zwischen zwei Schüssen */
  bogenturm: [
    { range: 5.5, dmg: 11, every: 1.5 },
    { range: 6.5, dmg: 16, every: 1.25 },
  ],
  /** Katapult: wirft Steine weit, nicht ganz nah; trifft alle Räuber rund um den Einschlag */
  katapult: [
    { range: 9, min: 2.5, dmg: 36, every: 5.5, splash: 1.4 },
    { range: 10.5, min: 2.5, dmg: 50, every: 4.6, splash: 1.7 },
  ],
  /** Steine fliegen so viele Felder pro Sekunde (dazu kommt die Zeit zum Ausholen) */
  stoneSpeed: 7,
  stoneWindup: 0.55,
};

/** Ein Ort auf der Weltkarte */
export interface PlaceDef {
  /** Fester Schlüssel, so steht er im Spielstand */
  id: string;
  name: string;
  kind: PlaceKind;
  x: number;
  z: number;
  /** Kurze Beschreibung im Fenster des Ortes */
  text: string;
  /** Nur Völker: Name des Volkes und Haltung gegenüber Eichenau */
  people?: string;
  mood?: Mood;
  /** Nur ferne Städte: Handel (seit Version 0.0.22) */
  trade?: TradeDef;
  /** Anführer mit Titel: In jedem Dorf herrscht ein Jarl, Räuber folgen einem Hauptmann */
  leader?: string;
  /** Orte, die man angreifen kann: Schwierigkeit 1 bis 5, Verteidiger und Beute bei einem Sieg */
  difficulty?: number;
  defense?: Partial<Record<DefenderKind, number>>;
  loot?: Cost;
  /** Kampfkraft aller Verteidiger zusammen (wird aus defense berechnet) */
  power?: number;
  /** Nur Fundorte: was der Kundschafter mit nach Hause bringt */
  treasure?: Cost;
  /** Nur Herden: so viele Wildpferde lassen sich auf einmal fangen */
  herd?: number;
}

/** Kampfkraft einer Gruppe von Verteidigern */
export function defensePower(d: Partial<Record<DefenderKind, number>>): number {
  return (Object.keys(d) as DefenderKind[]).reduce((n, k) => n + (d[k] ?? 0) * DEFENDERS[k].power, 0);
}

const place = (p: PlaceDef): PlaceDef => (p.defense ? { ...p, power: defensePower(p.defense) } : p);

export const PLACES: PlaceDef[] = (
  [
  { id: 'eichenau', name: VILLAGE_NAME, kind: 'heimat', x: 0, z: 0, text: 'Dein Dorf. Von hier aus brechen deine Kundschafter auf.' },
  {
    id: 'wolfsbau',
    name: 'Wolfsbau',
    kind: 'tiere',
    x: -5,
    z: 7,
    difficulty: 1,
    defense: { wolf: 4 },
    loot: { food: 60, gold: 10 },
    text: 'Ein Rudel Wölfe haust zwischen den Felsen. Die Bauern fürchten um ihr Vieh.',
  },
  { id: 'ruine', name: 'Alte Ruine', kind: 'fundort', x: -9, z: -4, treasure: { gold: 40 }, text: 'Mauerreste einer alten Burg. Zwischen den Steinen glänzt etwas.' },
  {
    id: 'hohlweg',
    name: 'Räuberlager am Hohlweg',
    kind: 'raeuber',
    x: 8,
    z: -6,
    leader: 'Hauptmann Lutz',
    difficulty: 1,
    defense: { hauptmann: 1, raeuber: 3 },
    loot: { wood: 40, food: 40, gold: 15 },
    text: 'Ein paar Strauchdiebe lauern hier Händlern auf, die zu den Bergen ziehen.',
  },
  {
    id: 'baerenhoehle',
    name: 'Bärenhöhle',
    kind: 'tiere',
    x: 12,
    z: 7,
    difficulty: 2,
    defense: { baer: 1 },
    loot: { food: 120, gold: 25 },
    text: 'Ein riesiger Braunbär bewacht seine Höhle. Niemand wagt sich in die Nähe.',
  },
  { id: 'hof', name: 'Verlassener Hof', kind: 'fundort', x: -2, z: -13, treasure: { wood: 80, food: 50 }, text: 'Die Bauern sind längst fort. In der Scheune liegen noch Holz und Vorräte.' },
  {
    id: 'tannengrund',
    name: 'Tannengrund',
    kind: 'volk',
    x: -14,
    z: -11,
    people: 'Grauwälder',
    leader: 'Jarl Grimwald',
    mood: 'misstrauisch',
    difficulty: 3,
    defense: { jarl: 1, krieger: 4, bogner: 2, turm: 1 },
    loot: { wood: 200, food: 80, gold: 40 },
    text: 'Holzfäller tief im Tannenwald. Sie mögen keine Fremden, handeln aber gern mit Pelzen.',
  },
  {
    id: 'dornwald',
    name: 'Räuberlager im Dornwald',
    kind: 'raeuber',
    x: -17,
    z: 4,
    leader: 'Hauptmann Ekbert',
    difficulty: 2,
    defense: { hauptmann: 1, raeuber: 6, turm: 1 },
    loot: { wood: 80, food: 60, gold: 30 },
    text: 'Versteckt zwischen Dornenhecken teilen Räuber ihre Beute.',
  },
  {
    id: 'weidenfurt',
    name: 'Weidenfurt',
    kind: 'volk',
    x: 1.6,
    z: 17,
    people: 'Flusshändler',
    leader: 'Jarl Kalf',
    mood: 'friedlich',
    difficulty: 2,
    defense: { jarl: 1, krieger: 3, bogner: 2 },
    loot: { food: 80, gold: 50 },
    text: 'Ein Handelsdorf an der Furt über den Fluss. Hier kommen Waren aus aller Welt vorbei.',
  },
  { id: 'mine', name: 'Verlassene Mine', kind: 'fundort', x: 15, z: -13, treasure: { stone: 80, gold: 25 }, text: 'Der Stollen ist eingestürzt, doch vor dem Eingang liegen noch Steine und etwas Gold.' },
  {
    id: 'felsenheim',
    name: 'Felsenheim',
    kind: 'volk',
    x: 19,
    z: -3,
    people: 'Bergsippe',
    leader: 'Jarl Brandolf',
    mood: 'feindselig',
    difficulty: 5,
    defense: { jarl: 1, krieger: 8, bogner: 4, turm: 4 },
    loot: { wood: 150, stone: 300, gold: 120 },
    text: 'Eine Festung hoch in den Bergen. Die Bergsippe verteidigt ihre Pässe gegen jeden.',
  },
  {
    id: 'nebelmoor',
    name: 'Nebelmoor',
    kind: 'volk',
    x: -17,
    z: 16,
    people: 'Moorleute',
    leader: 'Jarl Morla',
    mood: 'misstrauisch',
    difficulty: 4,
    defense: { jarl: 1, krieger: 5, bogner: 6, turm: 1 },
    loot: { wood: 100, food: 200, gold: 80 },
    text: 'Pfahlhütten im ewigen Nebel. Das Moorvolk kennt geheime Pfade durch den Sumpf.',
  },
  {
    id: 'raeuberburg',
    name: 'Räuberburg am Schwarzfels',
    kind: 'raeuber',
    x: 17,
    z: 17,
    leader: 'Hauptmann Kunz',
    difficulty: 3,
    defense: { hauptmann: 1, raeuber: 10, turm: 4 },
    loot: { wood: 100, stone: 100, gold: 70 },
    text: 'Der Räuberhauptmann Kunz hat sich in einer alten Burg verschanzt.',
  },
  // Version 0.0.16: Wildpferde. Sie stehen auf freien Wiesen und verändern die Karte nicht (siehe createWorldMap)
  { id: 'weidenhang', name: 'Wildpferde am Weidenhang', kind: 'herde', x: -11, z: 9, herd: 2, text: 'Eine kleine Herde Wildpferde grast am Hang. Mit einem Stall kannst du hier Pferde fangen.' },
  { id: 'pferdeau', name: 'Pferdeweide in der Au', kind: 'herde', x: 9.5, z: 14, herd: 2, text: 'Auf der saftigen Wiese am Fluss weiden Wildpferde. Mit einem Stall kannst du hier Pferde fangen.' },
  { id: 'rossheide', name: 'Rossheide', kind: 'herde', x: -19, z: -5, herd: 3, text: 'Eine große Herde zieht über die weite Heide. Der Weg ist lang, dafür fängst du hier mehr Pferde.' },
  ] satisfies PlaceDef[]
).map(place);

/**
 * Ferne Städte auf der Seekarte (seit Version 0.0.21): Händler erzählen von ihnen, mit Schiffen
 * aus dem Hafen segeln deine Truppen dorthin. x und z sind Punkte auf der Seekarte, nicht auf der Weltkarte.
 */
export const SEA_PLACES: PlaceDef[] = (
  [
    {
      id: 'dublin',
      name: 'Dublin',
      kind: 'stadt',
      ...seaPoint(-6.26, 53.35),
      people: 'Iren',
      leader: 'König Ruadh',
      mood: 'misstrauisch',
      difficulty: 3,
      defense: { herr: 1, krieger: 5, bogner: 3, turm: 2 },
      loot: { food: 220, wood: 150, gold: 120 },
      trade: { furs: 4, wood: 2, goods: { salt: 3 } },
      text: 'Eine Hafenstadt an der Küste Irlands. Hier legen Händler aus allen Himmelsrichtungen an.',
    },
    {
      id: 'london',
      name: 'London',
      kind: 'stadt',
      ...seaPoint(-0.12, 51.5),
      people: 'Angelsachsen',
      leader: 'Graf Edwin',
      mood: 'misstrauisch',
      difficulty: 3,
      defense: { herr: 1, krieger: 6, bogner: 4, turm: 2 },
      loot: { wood: 200, food: 200, gold: 160 },
      trade: { furs: 4, wood: 2, goods: { wine: 5, salt: 3 } },
      text: 'Eine geschäftige Stadt an der Themse, umgeben von einer alten Mauer.',
    },
    {
      id: 'paris',
      name: 'Paris',
      kind: 'stadt',
      ...seaPoint(2.35, 48.85),
      people: 'Franken',
      leader: 'Graf Odo',
      mood: 'feindselig',
      difficulty: 4,
      defense: { herr: 1, krieger: 8, bogner: 6, turm: 3 },
      loot: { food: 250, stone: 200, gold: 240 },
      trade: { furs: 5, wood: 2, goods: { wine: 4 } },
      text: 'Die Stadt liegt auf einer Insel in der Seine. Ihre Brücken und Mauern sind gut bewacht.',
    },
    {
      id: 'sevilla',
      name: 'Sevilla',
      kind: 'stadt',
      ...seaPoint(-6.0, 37.39),
      people: 'Mauren',
      leader: 'Emir Abdallah',
      mood: 'feindselig',
      difficulty: 4,
      defense: { herr: 1, krieger: 9, bogner: 7, turm: 3 },
      loot: { gold: 300, food: 200, iron: 60 },
      trade: { furs: 6, wood: 3, goods: { spice: 8, salt: 3 } },
      text: 'Eine reiche Stadt am großen Fluss im Süden, mit Gärten, Palästen und starken Mauern.',
    },
    {
      id: 'rom',
      name: 'Rom',
      kind: 'stadt',
      ...seaPoint(12.48, 41.9),
      people: 'Römer',
      leader: 'Herzog Lambert',
      mood: 'feindselig',
      difficulty: 5,
      defense: { herr: 1, krieger: 12, bogner: 8, turm: 4 },
      loot: { gold: 450, stone: 300, iron: 80 },
      trade: { furs: 6, wood: 3, goods: { spice: 7, wine: 4 } },
      text: 'Die ewige Stadt am Tiber. Hinter hohen Mauern lagern Gold und Marmor aus alter Zeit.',
    },
  ] satisfies PlaceDef[]
).map(place);

export const KIND_NAMES: Record<PlaceKind, string> = { heimat: 'Dein Dorf', volk: 'Fremdes Volk', raeuber: 'Räuber', tiere: 'Wilde Tiere', fundort: 'Fundort', herde: 'Wildpferde', stadt: 'Ferne Stadt' };
/** Eine ferne Stadt, die man nur mit Schiffen erreicht? */
export const isSeaPlace = (p: PlaceDef | undefined): boolean => !!p && p.kind === 'stadt';
/** Eine Herde Wildpferde? */
export const isHerd = (p: PlaceDef | undefined): p is PlaceDef & { herd: number } => !!p && p.kind === 'herde' && !!p.herd;
export const MOOD_NAMES: Record<Mood, string> = { friedlich: 'friedlich', freundlich: 'freundlich', misstrauisch: 'misstrauisch', feindselig: 'feindselig' };

/** Vertrauen, mit dem eine ferne Stadt startet: aus ihrer Haltung in SEA_PLACES */
export const baseTrust = (p: PlaceDef): number =>
  p.mood === 'freundlich' || p.mood === 'friedlich' ? TRADE.trust.freundlich : p.mood === 'misstrauisch' ? TRADE.trust.misstrauisch : 0;
/** Haltung aus dem Vertrauen */
export const moodOfTrust = (trust: number): Mood => (trust >= TRADE.trust.freundlich ? 'freundlich' : trust >= TRADE.trust.misstrauisch ? 'misstrauisch' : 'feindselig');
/** Vertrauen einer fernen Stadt im Spielstand */
export const trustOf = (s: GameState, p: PlaceDef): number => s.trust[p.id] ?? baseTrust(p);
/** Haltung eines Ortes: ferne Städte ändern sie durch Handel und Angriffe, alle anderen behalten sie */
export const moodOf = (s: GameState, p: PlaceDef): Mood | undefined => (isSeaPlace(p) ? moodOfTrust(trustOf(s, p)) : p.mood);

export const placeById = (id: string): PlaceDef | undefined => PLACES.find((p) => p.id === id) ?? SEA_PLACES.find((p) => p.id === id);
/** Kann man diesen Ort angreifen (und vorher ansehen)? */
export const isTarget = (p: PlaceDef | undefined): p is PlaceDef & { difficulty: number; defense: Partial<Record<DefenderKind, number>>; loot: Cost; power: number } =>
  !!p && !!p.defense && !!p.difficulty && !!p.loot;
export const HOME_PLACE = PLACES[0];

/** Entdeckte Orte einer Art */
export function knownOf(s: GameState, kind: PlaceKind): number {
  return s.map.known.filter((id) => placeById(id)?.kind === kind).length;
}

/** Platz je Rohstoff, solange es kein Lager gibt */
export const STORAGE_BASE = 100;

/** Wirkung der Gebäude je Stufe (Index 0 = Stufe 1) */
export const EFFECTS = {
  /** Bewohner je Wohnhaus */
  houseVillagers: [2, 3, 4],
  /** Faktor auf die Wachstumszeit eines Feldes */
  fieldGrow: [1, 0.75, 0.55],
  /** Platz für Holz, Nahrung und Stein (Eisen und Kohle bekommen ebenso viel) */
  storage: [150, 300, 500, 800, 1200],
  /** Sägewerk: Faktor auf Holz pro Hieb */
  sawWood: [1.6, 2],
  /** Mühle: Faktor auf Nahrung pro Ernte */
  millFood: [1.5, 1.8],
  /** Brunnen: Faktor auf die Arbeitszeit */
  wellWork: [0.8, 0.65],
  /** Steinbruch: Stein pro Abbau an einem Felsen */
  quarryStone: [4, 6],
  /** Schmiede: Faktor auf die Arbeitszeit der Bewohner und die Bauzeit (Werkzeuge) */
  smithTools: [0.85, 0.7],
};

/**
 * Markt: Tauschkurse je Stufe (Index 0 = Stufe 1). Gehandelt wird immer um 1 Gold.
 * Beim Kaufen bekommt man für 1 Gold weniger, als man beim Verkaufen dafür hergibt,
 * sonst ließe sich Gold durch Hin- und Hertauschen vermehren.
 */
export const MARKET: { sell: Record<TradeKey, number[]>; buy: Partial<Record<TradeKey, number[]>> } = {
  /** So viel gibt man für 1 Gold her */
  sell: { wood: [10, 8, 6], food: [10, 8, 6], stone: [5, 4, 3], furs: [1, 1, 1] },
  /** So viel bekommt man für 1 Gold (Felle kauft man nicht, die bringt der Jäger) */
  buy: { wood: [4, 5, 5], food: [4, 5, 5], stone: [2, 2, 2] },
};
/** Reihenfolge der Waren im Markt */
export const TRADE_GOODS: TradeKey[] = ['wood', 'food', 'stone', 'furs'];
/** Handelt der Markt mit dieser Ware? */
export const isTradeKey = (k: ResKey): k is TradeKey => (TRADE_GOODS as ResKey[]).includes(k);

/** Wert für eine Stufe; über der letzten Stufe gilt der letzte Wert */
export const atLevel = (values: number[], level: number): number => values[Math.max(0, Math.min(level, values.length) - 1)];

/** Wie viele Gebäude gleichzeitig gebaut oder aufgewertet werden dürfen */
/** Grundfläche eines Gebäudes; bei einer Vierteldrehung (rot 1 oder 3) sind Breite und Tiefe getauscht */
export function footprint(type: BuildingType, rot = 0): { w: number; h: number } {
  const d = BUILDINGS[type];
  return rot % 2 ? { w: d.h, h: d.w } : { w: d.w, h: d.h };
}

/** Anzahl der Baumeister = Bauten gleichzeitig */
export const slotsFor = (level: number): number => (level >= 7 ? 3 : level >= 3 ? 2 : 1);

/** Was freie Bewohner tun */
export const IDLE = {
  /** Wahrscheinlichkeit, eine Weile ins Haus zu gehen */
  homeChance: 0.4,
  /** So lange bleibt ein Bewohner dann drinnen (ein Auftrag holt ihn sofort heraus) */
  homeMinMs: 20000,
  homeMaxMs: 60000,
  /** Wahrscheinlichkeit, über die Wege zu spazieren statt vor dem Haus zu bleiben */
  strollChance: 0.75,
  /** Pause an jedem Ziel */
  pauseMinMs: 1500,
  pauseMaxMs: 5000,
};

/**
 * Höchstzahl je Level (Eintrag 0 = Level 1). Die Zahlen sind so gewählt, dass alle Aufgaben
 * machbar bleiben, zum Beispiel „Habe 8 Bewohner“ auf Level 2 mit 4 Häusern.
 */
export const LIMITS: Partial<Record<BuildingType, number[]>> = {
  haus: [3, 4, 4, 5, 6, 6, 7, 7, 8, 8],
  feld: [2, 3, 3, 4, 4, 5, 5, 6, 6, 7],
  // Verteidigung: erst ab Level 11 (Türme) und 12 (Katapult) überhaupt baubar
  bogenturm: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 4],
  katapult: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2],
};

/** Wie viele Gebäude dieser Art auf einem Level erlaubt sind; undefined = keine Grenze je Level */
export function limitFor(type: BuildingType, level: number): number | undefined {
  const values = LIMITS[type];
  return values ? atLevel(values, level) : undefined;
}

/** Nächstes Level, ab dem mehr Gebäude dieser Art erlaubt sind, oder null */
export function nextLimitLevel(type: BuildingType, level: number): number | null {
  const now = limitFor(type, level);
  if (now === undefined) return null;
  for (let l = level + 1; l < XP_LEVELS.length; l++) if ((limitFor(type, l) ?? 0) > now) return l;
  return null;
}

/** Abreißen: Anteil der Kosten, den man zurückbekommt (eine Baustelle gibt alles zurück) */
export const DEMOLISH = { refund: 0.5 };

export const RES_NAMES: Record<ResKey, string> = {
  wood: 'Holz', food: 'Nahrung', stone: 'Stein', gold: 'Gold', iron: 'Eisen', coal: 'Kohle', furs: 'Felle', wine: 'Wein', salt: 'Salz', spice: 'Gewürze',
};
/** Name eines Rohstoffs zu einer Menge: „1 Fell“, „1 Gewürz“, sonst wie in RES_NAMES („3 Felle“, „1 Holz“) */
export const resName = (k: ResKey, n: number): string => (n === 1 && k === 'furs' ? 'Fell' : n === 1 && k === 'spice' ? 'Gewürz' : RES_NAMES[k]);
/** Erze aus der Mine, in dieser Reihenfolge */
export const ORE_KEYS: OreKey[] = ['iron', 'coal'];

export interface UpgradeDef {
  cost: Cost;
  /** Bauzeit in Sekunden */
  time: number;
  /** Ab diesem Level verfügbar */
  level: number;
  xp: number;
}

export interface BuildingDef {
  name: string;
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
  /** So viel höher schweben sie je weiterer Stufe (wenn das Gebäude wächst) */
  labelRise?: number;
  /** Höchstens so viele davon im Dorf */
  maxCount?: number;
  /** Mehrzahl, für die Höchstzahl je Level (siehe LIMITS) */
  plural?: string;
  /** Tipp, wenn die Höchstzahl erreicht ist */
  limitTip?: string;
  /** Aufwertungen: Eintrag 0 führt auf Stufe 2, Eintrag 1 auf Stufe 3 … */
  upgrades: UpgradeDef[];
  /** Dieses Gebäude muss schon (fertig) stehen */
  requires?: BuildingType;
  /** Muss mit einer Seite direkt am Wasser stehen (Fischerhütte) */
  shore?: boolean;
  /** Steht mit der Rückseite direkt an der Bergwand am oberen Kartenrand und lässt sich nicht drehen (Mine) */
  cliff?: boolean;
  comingSoon?: boolean;
}

const MIN = 60;

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  haus: {
    name: 'Wohnhaus', w: 1, h: 1, cost: { wood: 30, food: 15 }, time: 45, level: 1, xp: 10, labelHeight: 1.1, labelRise: 0.3,
    plural: 'Wohnhäuser',
    limitTip: 'Werte deine Wohnhäuser auf, dann passen mehr Bewohner hinein.',
    upgrades: [
      { cost: { wood: 60, stone: 30, food: 20 }, time: 3 * MIN, level: 4, xp: 25 },
      { cost: { wood: 150, stone: 100, food: 40, gold: 15 }, time: 10 * MIN, level: 7, xp: 50 },
    ],
  },
  feld: {
    name: 'Feld', w: 2, h: 2, cost: { wood: 20 }, time: 20, level: 1, xp: 5, labelHeight: 0.55,
    plural: 'Felder',
    limitTip: 'Werte deine Felder auf, dann wächst das Getreide schneller.',
    upgrades: [
      { cost: { wood: 40 }, time: MIN, level: 3, xp: 10 },
      { cost: { wood: 80, stone: 40, gold: 10 }, time: 4 * MIN, level: 6, xp: 25 },
    ],
  },
  lager: {
    name: 'Lager', w: 2, h: 1, cost: { wood: 50 }, time: 40, level: 1, xp: 8, labelHeight: 1.0, maxCount: 1,
    upgrades: [
      { cost: { wood: 60 }, time: MIN, level: 2, xp: 15 },
      { cost: { wood: 120, stone: 40 }, time: 3 * MIN, level: 4, xp: 30 },
      { cost: { wood: 200, stone: 120, gold: 20 }, time: 8 * MIN, level: 6, xp: 50 },
      { cost: { wood: 350, stone: 250, gold: 60 }, time: 20 * MIN, level: 9, xp: 80 },
    ],
  },
  brunnen: {
    name: 'Brunnen', w: 1, h: 1, cost: { wood: 40 }, time: MIN, level: 2, xp: 10, labelHeight: 1.0, maxCount: 1,
    upgrades: [{ cost: { wood: 80, stone: 80 }, time: 4 * MIN, level: 5, xp: 30 }],
  },
  saege: {
    name: 'Sägewerk', w: 2, h: 2, cost: { wood: 70 }, time: 2 * MIN, level: 2, xp: 15, labelHeight: 1.0, maxCount: 1,
    upgrades: [{ cost: { wood: 150, stone: 80 }, time: 6 * MIN, level: 5, xp: 35 }],
  },
  muehle: {
    name: 'Mühle', w: 1, h: 1, cost: { wood: 60, food: 30 }, time: 2 * MIN, level: 3, xp: 20, labelHeight: 1.4, maxCount: 1,
    upgrades: [{ cost: { wood: 200, stone: 120, food: 80, gold: 30 }, time: 10 * MIN, level: 8, xp: 45 }],
  },
  steinbruch: {
    name: 'Steinbruch', w: 2, h: 2, cost: { wood: 100 }, time: 3 * MIN, level: 3, xp: 20, labelHeight: 1.0, maxCount: 1,
    upgrades: [{ cost: { wood: 200, stone: 150, gold: 30 }, time: 10 * MIN, level: 8, xp: 45 }],
  },
  zunfthaus: {
    name: 'Zunfthaus', w: 2, h: 1, cost: { wood: 90, food: 30 }, time: 2 * MIN, level: 3, xp: 20, labelHeight: 1.35, maxCount: 1,
    upgrades: [{ cost: { wood: 180, stone: 100, gold: 20 }, time: 8 * MIN, level: 6, xp: 40 }],
  },
  fischerhuette: {
    name: 'Fischerhütte', w: 2, h: 1, cost: { wood: 60 }, time: 90, level: 3, xp: 15, labelHeight: 1.0, maxCount: 1, requires: 'zunfthaus', shore: true,
    upgrades: [{ cost: { wood: 120, stone: 60 }, time: 5 * MIN, level: 5, xp: 30 }],
  },
  jaegerhuette: {
    name: 'Jägerhütte', w: 2, h: 1, cost: { wood: 80, stone: 30 }, time: 2 * MIN, level: 4, xp: 20, labelHeight: 1.15, maxCount: 1, requires: 'zunfthaus',
    upgrades: [{ cost: { wood: 150, stone: 80, gold: 20 }, time: 6 * MIN, level: 6, xp: 35 }],
  },
  markt: {
    name: 'Markt', w: 2, h: 2, cost: { wood: 100, stone: 30, food: 20 }, time: 3 * MIN, level: 4, xp: 30, labelHeight: 1.15, maxCount: 1,
    upgrades: [
      { cost: { wood: 160, stone: 80 }, time: 6 * MIN, level: 6, xp: 40 },
      { cost: { wood: 260, stone: 160, gold: 40 }, time: 12 * MIN, level: 8, xp: 60 },
    ],
  },
  baeckerei: {
    name: 'Bäckerei', w: 1, h: 1, cost: { wood: 120, stone: 60, food: 30 }, time: 4 * MIN, level: 5, xp: 35, labelHeight: 1.25, maxCount: 1, requires: 'muehle',
    upgrades: [{ cost: { wood: 160, stone: 90, gold: 20 }, time: 8 * MIN, level: 7, xp: 45 }],
  },
  schmiede: {
    name: 'Schmiede', w: 2, h: 1, cost: { wood: 140, stone: 80, gold: 15 }, time: 5 * MIN, level: 6, xp: 40, labelHeight: 1.2, maxCount: 1,
    upgrades: [{ cost: { wood: 220, stone: 160, gold: 40 }, time: 12 * MIN, level: 8, xp: 55 }],
  },
  kaserne: {
    name: 'Kaserne', w: 2, h: 2, cost: { wood: 300, stone: 200, gold: 100 }, time: 15 * MIN, level: 8, xp: 60, labelHeight: 1.35, maxCount: 1,
    upgrades: [
      { cost: { wood: 400, stone: 300, gold: 150 }, time: 20 * MIN, level: 9, xp: 70 },
      { cost: { wood: 600, stone: 450, gold: 250 }, time: 30 * MIN, level: 10, xp: 90 },
    ],
  },
  uebungsplatz: {
    name: 'Übungsplatz', w: 2, h: 2, cost: { wood: 120, stone: 60 }, time: 3 * MIN, level: 8, xp: 30, labelHeight: 0.95, maxCount: 2, requires: 'kaserne',
    plural: 'Übungsplätze',
    upgrades: [{ cost: { wood: 200, stone: 120, gold: 30 }, time: 6 * MIN, level: 9, xp: 40 }],
  },
  stall: {
    name: 'Stall', w: 2, h: 2, cost: { wood: 180, stone: 80, gold: 30 }, time: 4 * MIN, level: 10, xp: 50, labelHeight: 1.15, maxCount: 1, requires: 'kaserne',
    plural: 'Ställe',
    upgrades: [{ cost: { wood: 260, stone: 160, gold: 60 }, time: 8 * MIN, level: 10, xp: 60 }],
  },
  spaeherturm: {
    name: 'Späherturm', w: 1, h: 1, cost: { wood: 120, stone: 60, food: 20 }, time: 3 * MIN, level: 10, xp: 40, labelHeight: 1.75, maxCount: 1, requires: 'zunfthaus',
    plural: 'Spähertürme',
    upgrades: [{ cost: { wood: 200, stone: 140, gold: 30 }, time: 6 * MIN, level: 10, xp: 50 }],
  },
  mine: {
    name: 'Mine', w: 2, h: 2, cost: { wood: 300, stone: 250, gold: 80 }, time: 8 * MIN, level: 12, xp: 70, labelHeight: 1.35, maxCount: 1, cliff: true,
    plural: 'Minen',
    upgrades: [{ cost: { wood: 400, stone: 350, gold: 120, iron: 40 }, time: 15 * MIN, level: 13, xp: 90 }],
  },
  bogenturm: {
    name: 'Bogenschützenturm', w: 1, h: 1, cost: { wood: 160, stone: 120, gold: 30 }, time: 4 * MIN, level: 11, xp: 45, labelHeight: 2.25,
    plural: 'Bogenschützentürme',
    limitTip: 'Werte deine Türme auf, dann schießen sie weiter und stärker.',
    upgrades: [{ cost: { wood: 220, stone: 260, gold: 60, iron: 15 }, time: 8 * MIN, level: 12, xp: 60 }],
  },
  katapult: {
    name: 'Katapult', w: 2, h: 2, cost: { wood: 320, stone: 160, gold: 90, iron: 20 }, time: 8 * MIN, level: 12, xp: 70, labelHeight: 1.6,
    plural: 'Katapulte',
    limitTip: 'Werte dein Katapult auf, dann wirft es weiter und trifft härter.',
    upgrades: [{ cost: { wood: 400, stone: 250, gold: 120, iron: 40 }, time: 15 * MIN, level: 13, xp: 90 }],
  },
  hafen: {
    name: 'Hafen', w: 2, h: 2, cost: { wood: 350, stone: 200, gold: 80 }, time: 8 * MIN, level: 13, xp: 80, labelHeight: 1.3, maxCount: 1, requires: 'zunfthaus', shore: true,
    plural: 'Häfen',
    upgrades: [{ cost: { wood: 500, stone: 300, gold: 150, iron: 40 }, time: 15 * MIN, level: 14, xp: 100 }],
  },
};

/** Reihenfolge im Baumenü */
export const BUILD_ORDER: BuildingType[] = ['haus', 'feld', 'lager', 'brunnen', 'saege', 'muehle', 'steinbruch', 'mine', 'zunfthaus', 'fischerhuette', 'jaegerhuette', 'markt', 'baeckerei', 'schmiede', 'kaserne', 'uebungsplatz', 'stall', 'spaeherturm', 'hafen', 'bogenturm', 'katapult'];

/** Ein Eintrag im Baumenü: ein Gebäude oder der Zaun */
export type BuildEntry = BuildingType | 'zaun';
export type BuildCategoryId = 'wohnen' | 'nahrung' | 'rohstoffe' | 'handwerk' | 'militaer';
export interface BuildCategory {
  id: BuildCategoryId;
  name: string;
  /** Kurzer Satz über dem Inhalt des Reiters */
  text: string;
  entries: BuildEntry[];
}

/** Reiter im Baumenü; jedes Gebäude steht in genau einem */
export const BUILD_CATEGORIES: BuildCategory[] = [
  { id: 'wohnen', name: 'Wohnen', text: 'Platz für deine Bewohner und alles, was das Dorf schöner macht.', entries: ['haus', 'brunnen', 'zaun'] },
  { id: 'nahrung', name: 'Nahrung', text: 'Felder, Mühle, Fischer, Jäger und Bäcker machen dein Dorf satt.', entries: ['feld', 'muehle', 'fischerhuette', 'jaegerhuette', 'baeckerei'] },
  { id: 'rohstoffe', name: 'Rohstoffe', text: 'Mehr Holz und Stein, Eisen und Kohle aus dem Berg und ein Lager, in das alles hineinpasst.', entries: ['lager', 'saege', 'steinbruch', 'mine'] },
  { id: 'handwerk', name: 'Handwerk', text: 'Berufe, Handel mit Gold, Werkzeuge und Waffen.', entries: ['zunfthaus', 'markt', 'schmiede'] },
  { id: 'militaer', name: 'Militär', text: 'Soldaten, Pferde, Kundschafter, Schiffe und Türme gegen Räuber.', entries: ['kaserne', 'uebungsplatz', 'stall', 'spaeherturm', 'hafen', 'bogenturm', 'katapult'] },
];

/** In welchem Reiter ein Eintrag steht */
export const categoryOf = (entry: BuildEntry): BuildCategory | undefined => BUILD_CATEGORIES.find((c) => c.entries.includes(entry));

export const maxLevelOf = (type: BuildingType): number => BUILDINGS[type].upgrades.length + 1;

/** Was ein Gebäude auf einer Stufe bewirkt, als Satz für die Oberfläche */
export function effectText(type: BuildingType, level: number): string {
  const pct = (f: number) => Math.round(Math.abs(f - 1) * 100);
  switch (type) {
    case 'haus':
      return `${atLevel(EFFECTS.houseVillagers, level)} Bewohner, die für dich arbeiten und essen`;
    case 'feld':
      return `Getreide wächst in ${formatDuration((TIMING.growMs * atLevel(EFFECTS.fieldGrow, level)) / 1000)}`;
    case 'lager':
      return `Platz für je ${atLevel(EFFECTS.storage, level)} Holz, Nahrung, Stein, Eisen, Kohle und Felle, dazu je ${atLevel(LUXURY.store, level)} Wein, Salz und Gewürze`;
    case 'brunnen':
      return `Bewohner arbeiten ${pct(atLevel(EFFECTS.wellWork, level))} % schneller`;
    case 'saege':
      return `+${pct(atLevel(EFFECTS.sawWood, level))} % Holz pro Hieb`;
    case 'muehle':
      return `+${pct(atLevel(EFFECTS.millFood, level))} % Nahrung pro Ernte`;
    case 'steinbruch':
      return `Bewohner bauen an den Felsen ${atLevel(EFFECTS.quarryStone, level)} Stein pro Gang ab`;
    case 'zunfthaus': {
      const learn = atLevel(GUILD.learn, level);
      return `Hier vergibst du Berufe${learn > 1 ? ` · Lernen geht ${pct(learn)} % schneller` : ''}`;
    }
    case 'fischerhuette':
      return `Platz für ${atLevel(JOBS.fischer.slots, level)} Fischer · ${atLevel(FISHING.catch, level)} Nahrung je Fang`;
    case 'jaegerhuette': {
      const furs = atLevel(HUNTING.furs, level);
      return `Platz für ${atLevel(JOBS.jaeger.slots, level)} Jäger · ${atLevel(HUNTING.meat, level)} Nahrung und ${furs} ${furs === 1 ? 'Fell' : 'Felle'} je Jagd`;
    }
    case 'markt': {
      const r = (k: TradeKey) => atLevel(MARKET.sell[k], level);
      return `1 Gold für ${r('wood')} Holz, ${r('food')} Nahrung, ${r('stone')} Stein oder ${r('furs')} Fell`;
    }
    case 'baeckerei':
      return `Backt aus ${BAKERY.grain} Nahrung in ${formatDuration(atLevel(BAKERY.bakeMs, level) / 1000)} Brot für ${atLevel(BAKERY.bread, level)} Nahrung`;
    case 'schmiede':
      return `Werkzeuge: Bewohner arbeiten und Baumeister bauen ${pct(atLevel(EFFECTS.smithTools, level))} % schneller · ${atLevel(JOBS.schmied.slots, level) === 1 ? 'Platz für 1 Schmied, der Waffen schmiedet' : `Platz für ${atLevel(JOBS.schmied.slots, level)} Schmiede, die Waffen schmieden`}`;
    case 'mine':
      return `Platz für ${atLevel(JOBS.bergmann.slots, level)} Bergleute · ${atLevel(MINE.ore, level)} Eisen oder Kohle je Gang in den Stollen`;
    case 'kaserne':
      return `Platz für ${atLevel(ARMY.capacity, level)} Soldaten · Ausbildung dauert ${formatDuration(atLevel(ARMY.trainMs, level) / 1000)}`;
    case 'uebungsplatz':
      return `${atLevel(ARMY.drillSpots, level)} Soldaten üben gleichzeitig · eine Übung dauert ${formatDuration(atLevel(ARMY.drillMs, level) / 1000)}`;
    case 'stall':
      return `Platz für ${atLevel(HORSES.stalls, level)} Pferde und ${atLevel(JOBS.pferdeknecht.slots, level)} Pferdeknechte`;
    case 'spaeherturm': {
      const more = atLevel(SCOUT.towerSight, level);
      return `Platz für ${atLevel(JOBS.kundschafter.slots, level)} Kundschafter${more ? ` · er sieht am Ziel ${more} ${more === 1 ? 'Feld' : 'Felder'} weiter` : ''}`;
    }
    case 'bogenturm': {
      const t = DEFENSE.bogenturm[Math.min(level, DEFENSE.bogenturm.length) - 1];
      return `Schießt auf Räuber bis ${String(t.range).replace('.', ',')} Felder weit · ${t.dmg} Schaden je Pfeil`;
    }
    case 'katapult': {
      const c = DEFENSE.katapult[Math.min(level, DEFENSE.katapult.length) - 1];
      return `Wirft Steine bis ${String(c.range).replace('.', ',')} Felder weit (nicht ganz nah) · ${c.dmg} Schaden für alle Räuber am Einschlag`;
    }
    case 'hafen': {
      const kinds = SHIP_ORDER.filter((k) => SHIPS[k].minLevel <= level).map((k) => SHIPS[k].plural);
      const n = atLevel(JOBS.schiffsbauer.slots, level);
      return `${atLevel(SHIPYARD.berths, level)} Liegeplätze für ${kinds.join(' und ')} · Platz für ${n} Schiffsbauer`;
    }
  }
}

/** Zusätzliche Freischaltungen, die kein Gebäude sind */
export const EXTRA_UNLOCKS: Record<number, string[]> = {
  2: ['Zäune: Schmücke dein Dorf mit Holzzäunen'],
  3: ['Zweiter Baumeister: 2 Bauten gleichzeitig'],
  7: ['Dritter Baumeister: 3 Bauten gleichzeitig'],
  10: ['Die Weltkarte: Schicke Kundschafter aus und entdecke fremde Völker'],
  11: ['Räuber überfallen ab jetzt dein Dorf: Soldaten und Bogenschützentürme verteidigen es'],
  12: ['Eisen und Kohle: Die Mine steht oben an der Bergwand', 'Waffen: Ein Schmied schmiedet Eisenwaffen für deine Soldaten'],
  13: ['Seefahrt: Mit Schiffen aus dem Hafen segeln deine Truppen nach Dublin, London, Paris, Sevilla und Rom'],
  14: ['Langschiff: schneller und mit Platz für 10 Soldaten'],
};

/* ---------- Hilfen, um den Spielstand für Aufgaben auszuwerten ---------- */

/** Fertige Gebäude eines Typs ab einer Stufe */
export function builtCount(s: GameState, type: BuildingType, minLevel = 1): number {
  return s.buildings.filter((b) => b.type === type && b.done && b.level >= minLevel).length;
}

/** Höchste Stufe eines fertigen Gebäudetyps, 0 wenn es keins gibt */
export function bestLevel(s: GameState, type: BuildingType): number {
  return s.buildings.reduce((m, b) => (b.type === type && b.done ? Math.max(m, b.level) : m), 0);
}

/** Kampfkraft eines Soldaten: sein Rang, bei Reitern dazu die Stufe seines Pferdes, dazu seine Eisenwaffe */
export function troopPowerOf(kind: TroopKind, rank: number, horse = 1, weapon = false): number {
  const base = rankName(kind, rank).power + (weapon ? WEAPONS[kind].power : 0);
  return kind === 'reiter' ? base + (HORSE_LEVELS[Math.max(0, Math.min(horse, HORSE_LEVELS.length) - 1)]?.power ?? 0) : base;
}

/** Stufe des Pferdes, auf dem ein Soldat reitet (1, wenn er keines hat) */
export function horseLevelOf(s: GameState, soldier: number): number {
  return s.horses.find((h) => h.rider === soldier)?.level ?? 1;
}

/** Kampfkraft aller Soldaten zusammen (jeder Rang zählt anders, Reiter mit ihrem Pferd, dazu Eisenwaffen) */
export function armyPower(s: GameState): number {
  return s.army.reduce((n, sol) => n + troopPowerOf(sol.kind, sol.rank, horseLevelOf(s, sol.id), !!sol.weapon), 0);
}

/** Kampfkraft einer Gruppe von Soldaten mit Rang (zum Beispiel der aufgestellten) */
export function troopPower(list: { kind?: TroopKind; rank: number; horse?: number; weapon?: boolean }[]): number {
  return list.reduce((n, t) => n + troopPowerOf(t.kind ?? 'krieger', t.rank, t.horse, !!t.weapon), 0);
}

/** Soldaten ab einem Rang */
export function soldiersAtRank(s: GameState, rank: number): number {
  return s.army.filter((sol) => sol.rank >= rank).length;
}

/**
 * Wie viele Bewohner in den fertigen Wohnhäusern leben (ohne die Fortgezogenen und ohne
 * die leeren Plätze gefallener Soldaten). Soldaten zählen mit: Sie gehören weiter zum Dorf.
 */
export function villagerTotal(s: GameState): number {
  return s.buildings.reduce((n, b) => (b.type === 'haus' && b.done ? n + Math.max(0, atLevel(EFFECTS.houseVillagers, b.level) - (b.away ?? 0) - (b.vacant ?? 0)) : n), 0);
}

/* ---------- Aufgaben ---------- */

export interface QuestDef {
  title: string;
  tip: string;
  goal: number;
  xp: number;
  progress: (s: GameState) => number;
  /** Diese Aufgabe verlangt einen Neubau: Das Baumenü öffnet sich dort und hebt das Gebäude hervor */
  build?: BuildingType;
}

const reachLevel = (level: number, xp: number, tip = 'Holzhacken, Ernten, Steinabbau, Bauen und Aufgaben geben Erfahrung.'): QuestDef => ({
  title: `Erreiche Level ${level}`,
  tip,
  goal: level,
  xp,
  progress: (s) => s.level,
});

export const QUESTS: QuestDef[] = [
  { title: 'Hacke 3 Bäume', tip: 'Tippe auf einen Baum. Ein Bewohner geht hin und hackt Holz.', goal: 3, xp: 10, progress: (s) => s.stats.chop },
  { title: 'Ernte das Weizenfeld', tip: 'Sobald das Feld golden ist, tippe darauf.', goal: 1, xp: 10, progress: (s) => s.stats.harvest },
  { title: 'Baue ein neues Feld', tip: 'Deine Bewohner essen. Mehr Felder bringen mehr Nahrung. Tippe auf „Bauen“ und wähle einen Platz direkt an einem Weg.', goal: 1, xp: 10, progress: (s) => s.stats.built.feld ?? 0, build: 'feld' },
  { title: 'Lege 4 Wegfelder', tip: 'Tippe auf „Wege“. Auf Wegen laufen deine Bewohner schneller, und neue Gebäude stehen immer direkt an einem Weg.', goal: 4, xp: 10, progress: (s) => s.stats.path },
  { title: 'Baue ein Wohnhaus', tip: 'Ein neues Haus bringt 2 Bewohner. Denk daran: Sie wollen auch essen.', goal: 1, xp: 15, progress: (s) => s.stats.built.haus ?? 0, build: 'haus' },
  { title: 'Ernte 8 Mal', tip: 'Behalte deine Nahrung im Blick. Ohne Essen arbeiten deine Bewohner langsamer.', goal: 8, xp: 15, progress: (s) => s.stats.harvest },
  reachLevel(2, 10),
  { title: 'Baue das Lager auf Stufe 2 aus', tip: 'Tippe auf dein Lager und dann auf „Aufwerten“. Ein größeres Lager fasst mehr.', goal: 2, xp: 20, progress: (s) => bestLevel(s, 'lager') },
  { title: 'Baue einen Brunnen', tip: 'Mit einem Brunnen arbeiten deine Bewohner schneller.', goal: 1, xp: 20, progress: (s) => builtCount(s, 'brunnen'), build: 'brunnen' },
  { title: 'Baue ein Sägewerk', tip: 'Das Sägewerk bringt mehr Holz pro Hieb.', goal: 1, xp: 25, progress: (s) => builtCount(s, 'saege'), build: 'saege' },
  { title: 'Habe 8 Bewohner', tip: 'Baue weitere Wohnhäuser, aber sorge für genug Nahrung.', goal: 8, xp: 25, progress: villagerTotal },
  reachLevel(3, 15),
  { title: 'Baue einen Steinbruch', tip: 'Danach können deine Bewohner an den Felsen im Südosten Stein abbauen.', goal: 1, xp: 30, progress: (s) => builtCount(s, 'steinbruch'), build: 'steinbruch' },
  { title: 'Baue 10 Mal Stein ab', tip: 'Tippe auf einen Felsen. Nach ein paar Gängen ist er abgebaut und der Platz frei.', goal: 10, xp: 25, progress: (s) => s.stats.mine },
  { title: 'Baue eine Mühle', tip: 'Die Mühle bringt mehr Nahrung pro Ernte.', goal: 1, xp: 30, progress: (s) => builtCount(s, 'muehle'), build: 'muehle' },
  // Version 0.0.12: Zunfthaus und Berufe (siehe QUEST_INSERTS)
  { title: 'Baue ein Zunfthaus', tip: 'Im Zunfthaus gibst du Bewohnern einen Beruf. Dann arbeiten sie von selbst und bekommen dafür Lohn in Gold.', goal: 1, xp: 25, progress: (s) => builtCount(s, 'zunfthaus'), build: 'zunfthaus' },
  {
    title: 'Gib einem Bewohner einen Beruf',
    tip: 'Tippe auf das Zunfthaus und dann beim Holzfäller auf „+“. Er braucht ein Sägewerk. Seinen Lohn zahlst du anfangs aus der Kasse der Zunft.',
    goal: 1,
    xp: 25,
    progress: (s) => s.stats.jobs,
  },
  // Version 0.0.13: Fischerhütte und Fischer (siehe QUEST_INSERTS)
  {
    title: 'Baue eine Fischerhütte',
    tip: 'Sie steht direkt am Fluss und an einem Weg. Lege zuerst einen Weg bis ans Ufer.',
    goal: 1,
    xp: 25,
    progress: (s) => builtCount(s, 'fischerhuette'),
    build: 'fischerhuette',
  },
  { title: 'Fange 5 Fische', tip: 'Mache im Zunfthaus einen Helfer zum Fischer. Er angelt von selbst am Fluss.', goal: 5, xp: 25, progress: (s) => s.stats.fish },
  { title: 'Werte ein Feld auf Stufe 2 auf', tip: 'Tippe auf ein Feld, das gerade wächst, und dann auf „Aufwerten“.', goal: 1, xp: 25, progress: (s) => builtCount(s, 'feld', 2) },
  reachLevel(4, 20),
  { title: 'Baue einen Markt', tip: 'Am Markt tauschst du Holz, Nahrung und Stein gegen Gold. Gold brauchst du für die großen Aufwertungen.', goal: 1, xp: 30, progress: (s) => builtCount(s, 'markt'), build: 'markt' },
  { title: 'Verdiene 15 Gold', tip: 'Tippe auf den Markt und verkaufe, was du übrig hast. Ist das Lager voll, verkauft der Markt den Rest von selbst. Gold brauchst du auch für den Lohn deiner Arbeiter.', goal: 15, xp: 30, progress: (s) => s.stats.gold },
  // Version 0.0.20: Jägerhütte und Jäger (siehe QUEST_INSERTS)
  {
    title: 'Baue eine Jägerhütte',
    tip: 'Von der Jägerhütte ziehen Jäger hinaus in den Wald. Am besten steht sie nah am Waldrand.',
    goal: 1,
    xp: 30,
    progress: (s) => builtCount(s, 'jaegerhuette'),
    build: 'jaegerhuette',
  },
  { title: 'Bringe 3 Felle heim', tip: 'Mache im Zunfthaus einen Helfer zum Jäger. Er bringt Fleisch und Felle. Felle verkaufst du am Markt.', goal: 3, xp: 30, progress: (s) => s.stats.furs },
  { title: 'Werte ein Wohnhaus auf Stufe 2 auf', tip: 'Ein größeres Haus bringt einen weiteren Bewohner.', goal: 1, xp: 40, progress: (s) => builtCount(s, 'haus', 2) },
  { title: 'Baue das Lager auf Stufe 3 aus', tip: 'Für größere Bauten brauchst du mehr Platz im Lager.', goal: 3, xp: 40, progress: (s) => bestLevel(s, 'lager') },
  { title: 'Habe 4 Felder', tip: 'Mehr Bewohner brauchen mehr Felder.', goal: 4, xp: 30, progress: (s) => builtCount(s, 'feld'), build: 'feld' },
  reachLevel(5, 30),
  { title: 'Baue eine Bäckerei', tip: 'Die Bäckerei backt aus Getreide Brot, das mehr satt macht. Sie braucht eine Mühle.', goal: 1, xp: 35, progress: (s) => builtCount(s, 'baeckerei'), build: 'baeckerei' },
  { title: 'Hole 3 Mal frisches Brot', tip: 'Ist das Brot fertig, tippe auf die Bäckerei. Ein Bewohner holt es ab.', goal: 3, xp: 30, progress: (s) => s.stats.bread },
  { title: 'Werte das Sägewerk auf Stufe 2 auf', tip: 'Doppelt so viel Holz pro Hieb.', goal: 2, xp: 50, progress: (s) => bestLevel(s, 'saege') },
  { title: 'Werte den Brunnen auf Stufe 2 auf', tip: 'Deine Bewohner arbeiten noch schneller.', goal: 2, xp: 40, progress: (s) => bestLevel(s, 'brunnen') },
  { title: 'Habe 16 Bewohner', tip: 'Neue Häuser und Aufwertungen bringen Bewohner.', goal: 16, xp: 50, progress: villagerTotal },
  reachLevel(6, 40),
  { title: 'Baue eine Schmiede', tip: 'Mit Werkzeugen aus der Schmiede arbeiten und bauen alle schneller.', goal: 1, xp: 40, progress: (s) => builtCount(s, 'schmiede'), build: 'schmiede' },
  { title: 'Werte ein Feld auf Stufe 3 auf', tip: 'Das Getreide wächst fast doppelt so schnell.', goal: 1, xp: 60, progress: (s) => builtCount(s, 'feld', 3) },
  { title: 'Baue das Lager auf Stufe 4 aus', tip: 'Die großen Aufwertungen kosten viel Holz und Stein.', goal: 4, xp: 60, progress: (s) => bestLevel(s, 'lager') },
  reachLevel(7, 50),
  { title: 'Werte ein Wohnhaus auf Stufe 3 auf', tip: 'Ab jetzt hast du drei Baumeister.', goal: 1, xp: 80, progress: (s) => builtCount(s, 'haus', 3) },
  { title: 'Habe 24 Bewohner', tip: 'Ein großes Dorf braucht viele Felder.', goal: 24, xp: 80, progress: villagerTotal },
  reachLevel(8, 60),
  { title: 'Baue eine Kaserne', tip: 'In der Kaserne werden deine Bewohner zu Soldaten ausgebildet.', goal: 1, xp: 60, progress: (s) => builtCount(s, 'kaserne'), build: 'kaserne' },
  { title: 'Bilde 3 Soldaten aus', tip: 'Tippe auf die Kaserne und dann auf „Krieger“. Ein Bewohner geht hin und lernt dort.', goal: 3, xp: 50, progress: (s) => s.stats.recruited },
  { title: 'Baue einen Übungsplatz', tip: 'Auf dem Übungsplatz lernen deine Soldaten zu kämpfen.', goal: 1, xp: 40, progress: (s) => builtCount(s, 'uebungsplatz'), build: 'uebungsplatz' },
  { title: 'Werte die Mühle auf Stufe 2 auf', tip: 'Noch mehr Nahrung pro Ernte.', goal: 2, xp: 80, progress: (s) => bestLevel(s, 'muehle') },
  { title: 'Werte den Steinbruch auf Stufe 2 auf', tip: 'Mehr Stein pro Gang zu den Felsen.', goal: 2, xp: 80, progress: (s) => bestLevel(s, 'steinbruch') },
  reachLevel(9, 70),
  { title: 'Befördere einen Rekruten zum Kämpfer', tip: `Soldaten üben von selbst auf dem Übungsplatz. Nach ${RANKS[1].drills} Übungen kannst du einen Rekruten in der Kaserne für ${PROMOTION.troop[0]} Gold befördern.`, goal: 1, xp: 60, progress: (s) => soldiersAtRank(s, 1) },
  { title: 'Werte die Kaserne auf Stufe 2 auf', tip: 'Eine größere Kaserne hat Platz für mehr Soldaten und bildet schneller aus.', goal: 2, xp: 80, progress: (s) => bestLevel(s, 'kaserne') },
  { title: 'Baue das Lager auf Stufe 5 aus', tip: 'Das größte Lager des Reiches.', goal: 5, xp: 100, progress: (s) => bestLevel(s, 'lager') },
  reachLevel(10, 0, 'Mit Level 10 öffnet sich die Weltkarte.'),
  // Version 0.0.9: Weltkarte (neue Aufgaben am Ende brauchen keinen Eintrag in QUEST_INSERTS)
  { title: 'Öffne die Weltkarte', tip: 'Tippe unten rechts auf „Weltkarte“.', goal: 1, xp: 20, progress: (s) => (s.map.opened ? 1 : 0) },
  // Version 0.0.17: Späherturm (siehe QUEST_INSERTS)
  {
    title: 'Baue einen Späherturm',
    tip: 'Im Späherturm wohnt dein Kundschafter. Ohne ihn erkundet niemand die Weltkarte.',
    goal: 1,
    xp: 30,
    progress: (s) => builtCount(s, 'spaeherturm'),
    build: 'spaeherturm',
  },
  {
    title: 'Schicke einen Kundschafter los',
    tip: `Mache im Zunfthaus einen Helfer zum Kundschafter. Tippe dann auf der Weltkarte in den Nebel und auf „Losschicken“. Er braucht ${SCOUT.cost.food} Nahrung als Proviant.`,
    goal: 1,
    xp: 30,
    progress: (s) => s.stats.scouts,
  },
  { title: 'Entdecke 4 Orte', tip: 'Was dein Kundschafter unterwegs sieht, steht danach auf der Karte. Schicke ihn in alle Richtungen.', goal: 4, xp: 50, progress: (s) => s.map.known.length },
  { title: 'Finde einen Schatz', tip: 'In Ruinen und verlassenen Orten liegt oft noch etwas. Dein Kundschafter bringt es mit nach Hause.', goal: 1, xp: 50, progress: (s) => s.map.looted.length },
  { title: 'Entdecke 3 Räuberlager', tip: 'Räuber verstecken sich gern in Wäldern und hinter Felsen.', goal: 3, xp: 70, progress: (s) => knownOf(s, 'raeuber') },
  { title: 'Entdecke alle 4 fremden Völker', tip: 'Die Völker leben weit draußen: im Wald, in den Bergen, am Fluss und im Moor.', goal: 4, xp: 100, progress: (s) => knownOf(s, 'volk') },
  { title: 'Stelle eine Armee mit Kampfkraft 15 auf', tip: 'Mit deiner Armee greifst du Räuber, wilde Tiere und fremde Dörfer an. Kämpfer zählen doppelt, Veteranen dreifach.', goal: 15, xp: 80, progress: armyPower },
  // Version 0.0.10: fremde Dörfer ansehen und die Siegchance verbessern
  {
    title: 'Sieh dir ein fremdes Dorf an',
    tip: 'Tippe auf der Weltkarte auf ein Dorf und dann auf „Dorf ansehen“. So siehst du, wie es verteidigt wird.',
    goal: 1,
    xp: 25,
    progress: (s) => s.map.viewed.filter((id) => placeById(id)?.kind === 'volk').length,
  },
  {
    title: 'Erreiche eine Siegchance von 80 %',
    tip: 'Deine Siegchance steht im Fenster jedes Ortes. Mehr Soldaten und Übung erhöhen sie. Fang mit einem leichten Ort an.',
    goal: 80,
    xp: 60,
    progress: bestWinPercent,
  },
  // Version 0.0.11: Bogenschützen und die ersten Kämpfe
  {
    title: 'Bilde einen Bogenschützen aus',
    tip: 'Ab Kaserne Stufe 2: Tippe auf die Kaserne und dann auf „Bogenschütze“. Bogenschützen schießen aus der Ferne und über Palisaden hinweg.',
    goal: 1,
    xp: 40,
    progress: (s) => s.stats.archers,
  },
  {
    title: 'Gewinne deinen ersten Kampf',
    tip: 'Tippe auf der Weltkarte auf einen Ort und dann auf „Angreifen“. Stelle deine Truppen rund um den Ort auf. Fang mit einem leichten Ort an.',
    goal: 1,
    xp: 80,
    progress: (s) => s.stats.wins,
  },
  {
    title: 'Besiege einen Jarl',
    tip: 'Greife ein fremdes Dorf an. Krieger brechen durch die Palisade, Bogenschützen schießen über sie hinweg.',
    goal: 1,
    xp: 120,
    progress: (s) => s.stats.jarls,
  },
  { title: 'Gewinne 5 Kämpfe', tip: 'Besiegte Orte bleiben dein. Schicke deinen Kundschafter weiter hinaus, um neue Ziele zu finden.', goal: 5, xp: 150, progress: (s) => s.stats.wins },
  // Version 0.0.12: Berufe
  {
    title: 'Habe 4 Bewohner mit Beruf',
    tip: 'Im Zunfthaus vergibst du Berufe. Ein besseres Sägewerk, eine bessere Mühle oder ein besserer Steinbruch haben mehr Plätze.',
    goal: 4,
    xp: 60,
    progress: (s) => s.people.filter((p) => p.job && !p.away).length,
  },
  {
    title: 'Ein Lehrling wird Geselle',
    tip: `Wer einen Beruf hat, sammelt mit jeder Arbeit Erfahrung. Nach ${JOB_RANKS[1].exp} Arbeiten kannst du ihn im Zunfthaus für ${PROMOTION.job[0]} Gold zum Gesellen machen.`,
    goal: 1,
    xp: 80,
    progress: (s) => s.people.filter((p) => Object.values(p.ranks ?? {}).some((r) => (r ?? 0) >= 1)).length,
  },
  // Version 0.0.16: Stall, Pferde und Reiter
  { title: 'Baue einen Stall', tip: 'Im Stall wohnen Pferde. Jeder Reiter braucht ein eigenes.', goal: 1, xp: 50, progress: (s) => builtCount(s, 'stall'), build: 'stall' },
  {
    title: 'Fange ein Wildpferd',
    tip: 'Mache im Zunfthaus einen Helfer zum Pferdeknecht. Tippe dann auf der Weltkarte auf eine Herde und auf „Pferde fangen“.',
    goal: 1,
    xp: 40,
    progress: (s) => s.stats.horses,
  },
  { title: 'Bilde einen Reiter aus', tip: 'Tippe auf die Kaserne und dann auf „Reiter“. Er bekommt ein freies Pferd aus dem Stall.', goal: 1, xp: 60, progress: (s) => s.stats.riders },
  { title: 'Verbessere ein Pferd', tip: 'Tippe auf den Stall. Ein besseres Pferd macht seinen Reiter stärker und schneller.', goal: 1, xp: 50, progress: (s) => s.stats.horseUps },
  // Version 0.0.18: Mine, Bergleute, Schmied und Eisenwaffen
  reachLevel(11, 60, 'Kämpfe, Aufgaben und Bauten geben Erfahrung. Mit Level 12 kannst du oben an der Bergwand eine Mine bauen.'),
  reachLevel(12, 80, 'Gewinne Kämpfe auf der Weltkarte und baue weiter. Mit Level 12 kannst du oben an der Bergwand eine Mine bauen.'),
  {
    title: 'Baue eine Mine',
    tip: 'Die Mine steht oben an der Bergwand. Lege zuerst einen Weg bis an den oberen Rand deines Dorfes.',
    goal: 1,
    xp: 60,
    progress: (s) => builtCount(s, 'mine'),
    build: 'mine',
  },
  { title: 'Hole 20 Eisen aus dem Berg', tip: 'Mache im Zunfthaus Helfer zu Bergleuten. Sie holen von selbst Eisen und Kohle aus dem Stollen.', goal: 20, xp: 50, progress: (s) => s.stats.iron },
  {
    title: 'Lass eine Waffe schmieden',
    tip: 'Mache im Zunfthaus einen Helfer zum Schmied. Tippe dann auf die Schmiede und bestelle ein Eisenschwert.',
    goal: 1,
    xp: 50,
    progress: (s) => s.stats.forged,
  },
  {
    title: 'Rüste 4 Soldaten mit Eisenwaffen aus',
    tip: 'Jede fertige Waffe bekommt ein Soldat ohne Waffe. Mit Eisenwaffe kämpft er stärker, und deine Kampfkraft steigt.',
    goal: 4,
    xp: 80,
    progress: (s) => s.army.filter((a) => a.weapon).length,
  },
  { title: 'Werte die Mine auf Stufe 2 auf', tip: 'Ab Level 13: Ein tieferer Stollen bringt mehr Erz je Gang und Platz für einen dritten Bergmann.', goal: 2, xp: 100, progress: (s) => bestLevel(s, 'mine') },
  // Version 0.0.19: Verteidigung gegen Räuber, Beute einsammeln, Späherpferd
  {
    title: 'Baue einen Bogenschützenturm',
    tip: 'Räuber überfallen dein Dorf. Ein Turm zwischen Dorfrand und Lager schießt von selbst auf sie.',
    goal: 1,
    xp: 60,
    progress: (s) => builtCount(s, 'bogenturm'),
    build: 'bogenturm',
  },
  { title: 'Wehre einen Überfall ab', tip: 'Kommen Räuber, kämpfen deine Soldaten und Türme von selbst. Keiner darf mit Beute entkommen.', goal: 1, xp: 60, progress: (s) => s.stats.repelled },
  { title: 'Sammle Beute ein', tip: 'Nach einem Sieg auf der Weltkarte liegt die Beute im besiegten Ort. Tippe dort die Säcke und Haufen an.', goal: 1, xp: 40, progress: (s) => s.stats.spoils },
  {
    title: 'Mache ein Pferd zum Späherpferd',
    tip: 'Tippe auf den Stall und dort beim Pferd auf das Auge. Darauf reitet dann nur noch dein Kundschafter.',
    goal: 1,
    xp: 40,
    progress: (s) => (s.horses.some((h) => h.scout) ? 1 : 0),
  },
  {
    title: 'Baue ein Katapult',
    tip: 'Ab Level 12: Das Katapult wirft Steine weit über das Dorf und trifft mehrere Räuber auf einmal.',
    goal: 1,
    xp: 80,
    progress: (s) => builtCount(s, 'katapult'),
    build: 'katapult',
  },
  { title: 'Wehre 5 Überfälle ab', tip: 'Mehr Türme, ein Katapult und gut ausgebildete Soldaten halten die Räuber vom Lager fern.', goal: 5, xp: 120, progress: (s) => s.stats.repelled },
  // Version 0.0.21: Hafen, Schiffe und ferne Städte
  reachLevel(13, 100, 'Kämpfe, Aufgaben und Bauten geben Erfahrung. Mit Level 13 kannst du am Fluss einen Hafen bauen.'),
  {
    title: 'Baue einen Hafen',
    tip: 'Ab Level 13: Der Hafen steht direkt am Fluss. Dort baut ein Schiffsbauer Schiffe für deine Truppen.',
    goal: 1,
    xp: 80,
    progress: (s) => builtCount(s, 'hafen'),
    build: 'hafen',
  },
  {
    title: 'Lass ein Schiff bauen',
    tip: 'Mache im Zunfthaus einen Helfer zum Schiffsbauer. Tippe dann auf den Hafen und bestelle eine Knarr.',
    goal: 1,
    xp: 80,
    progress: (s) => s.stats.ships,
  },
  {
    title: 'Segle zu einer fernen Stadt',
    tip: 'Öffne im Hafen die Seekarte, tippe auf eine Stadt und stelle deine Truppen auf. Die Schiffe bringen sie hin.',
    goal: 1,
    xp: 60,
    progress: (s) => s.stats.voyages,
  },
  { title: 'Besiege eine ferne Stadt', tip: 'Dublin und London sind am leichtesten. Mehr Schiffe nehmen mehr Soldaten mit.', goal: 1, xp: 150, progress: (s) => s.stats.cities },
  reachLevel(14, 120, 'Ferne Städte geben viel Erfahrung. Mit Level 14 kannst du den Hafen aufwerten und Langschiffe bauen.'),
  { title: 'Werte den Hafen auf Stufe 2 auf', tip: 'Ab Level 14: Dann baut dein Schiffsbauer auch Langschiffe mit 10 Plätzen.', goal: 2, xp: 120, progress: (s) => bestLevel(s, 'hafen') },
  // Version 0.0.22: Handel, Feste, Rammbock und Sturmleitern
  {
    title: 'Handle mit einer fernen Stadt',
    tip: 'Tippe auf der Seekarte auf eine Stadt und wähle „Handeln“. Felle und Holz tauschst du dort gegen Gold, Wein, Salz oder Gewürze.',
    goal: 1,
    xp: 60,
    progress: (s) => s.stats.trades,
  },
  { title: 'Feiere ein Fest im Markt', tip: 'Bring Wein und Salz aus London mit und tippe auf den Markt. Beim Fest arbeiten alle schneller.', goal: 1, xp: 60, progress: (s) => s.stats.feasts },
  {
    title: 'Mach eine ferne Stadt freundlich',
    tip: 'Jede Handelsfahrt stimmt eine Stadt freundlicher. Freundliche Städte zahlen mehr und verkaufen dir mehr.',
    goal: 1,
    xp: 100,
    progress: (s) => SEA_PLACES.filter((p) => moodOf(s, p) === 'freundlich').length,
  },
  { title: 'Lass Belagerungsgerät bauen', tip: 'Bestelle im Hafen einen Rammbock oder Sturmleitern. Der Schiffsbauer baut sie aus Holz und etwas Eisen.', goal: 1, xp: 60, progress: (s) => s.stats.siege },
  {
    title: 'Schlage mit dem Rammbock ein Loch in eine Mauer',
    tip: 'Stelle den Rammbock vor einer Stadt auf. Er rollt zur Mauer und schlägt ein großes Loch hinein.',
    goal: 1,
    xp: 100,
    progress: (s) => s.stats.breaches,
  },
];

/** Beste Siegchance (in Prozent) gegen einen entdeckten Ort */
export function bestWinPercent(s: GameState): number {
  const own = armyPower(s);
  return s.map.known.reduce((best, id) => {
    const p = placeById(id);
    return isTarget(p) ? Math.max(best, winPercent(own, p.power)) : best;
  }, 0);
}

/**
 * Aufgaben, die nachträglich in die Liste eingefügt wurden: ab welchem Stand der Liste,
 * an welcher Stelle und wie viele. Gespeichert wird nur die Nummer der aktuellen Aufgabe,
 * deshalb rechnet normalizeState ältere Spielstände damit um.
 */
export const QUEST_INSERTS: { version: number; at: number; count: number }[] = [
  // Version 0.0.5: Markt bauen, Gold verdienen (direkt nach „Erreiche Level 4“)
  { version: 2, at: 17, count: 2 },
  // Version 0.0.6: Bäckerei und Brot (nach „Erreiche Level 5“), Schmiede (nach „Erreiche Level 6“).
  // Jede Stelle zählt in der Liste, in der die Einträge davor schon eingefügt sind.
  { version: 3, at: 23, count: 2 },
  { version: 3, at: 29, count: 1 },
  // Version 0.0.8: Kaserne, Soldaten und Übungsplatz (nach „Erreiche Level 8“),
  // Beförderung und Kaserne Stufe 2 (nach „Erreiche Level 9“)
  { version: 4, at: 36, count: 3 },
  { version: 4, at: 42, count: 2 },
  // Version 0.0.12: Zunfthaus und erster Beruf (nach „Baue eine Mühle“)
  { version: 5, at: 15, count: 2 },
  // Version 0.0.13: Fischerhütte und Fischer (nach „Gib einem Bewohner einen Beruf“)
  { version: 6, at: 17, count: 2 },
  // Version 0.0.17: Späherturm (nach „Öffne die Weltkarte“)
  { version: 7, at: 51, count: 1 },
  // Version 0.0.20: Jägerhütte und Jäger (nach „Verdiene 15 Gold“)
  { version: 8, at: 23, count: 2 },
];
/** Aktueller Stand der Aufgabenliste */
export const QUEST_VERSION = QUEST_INSERTS.reduce((v, ins) => Math.max(v, ins.version), 1);
