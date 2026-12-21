import type { FeastKind, JobKind, RaiderKind, ShipKind, SiegeKind, TroopKind } from './config';

/**
 * Rohstoffe, die der Spieler sammelt (Eisen und Kohle seit Version 0.0.18, aus der Mine; Felle seit 0.0.20,
 * vom Jäger; Wein, Salz und Gewürze seit 0.0.22, aus fernen Städten)
 */
export type ResKey = 'wood' | 'food' | 'stone' | 'gold' | 'iron' | 'coal' | 'furs' | 'wine' | 'salt' | 'spice';
/** Waren aus fernen Städten: für Feste und zum teuren Verkauf am Markt */
export type LuxuryKey = 'wine' | 'salt' | 'spice';
export type Resources = Record<ResKey, number>;
export type Cost = Partial<Resources>;
/** Waren, die man am Markt gegen Gold handeln kann (Felle nur verkaufen) */
export type TradeKey = 'wood' | 'food' | 'stone' | 'furs';
/** Erze aus der Mine */
export type OreKey = 'iron' | 'coal';

export type BuildingType =
  | 'haus'
  | 'feld'
  | 'lager'
  | 'brunnen'
  | 'saege'
  | 'muehle'
  | 'steinbruch'
  | 'zunfthaus'
  | 'fischerhuette'
  | 'jaegerhuette'
  | 'markt'
  | 'baeckerei'
  | 'schmiede'
  | 'kaserne'
  | 'uebungsplatz'
  | 'stall'
  | 'spaeherturm'
  | 'mine'
  | 'bogenturm'
  | 'katapult'
  | 'hafen';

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
  /** Stufe des Gebäudes, beginnt bei 1 */
  level: number;
  /** Drehung in Vierteldrehungen im Uhrzeigersinn (Tür 0 = Süden, 1 = Westen, 2 = Norden, 3 = Osten) */
  rot: number;
  /** Laufende Aufwertung auf die nächste Stufe */
  up?: { start: number; dur: number };
  /** Nur Felder: Zeitpunkt der Aussaat */
  planted?: number;
  /** Nur Bäckerei: Beginn des aktuellen Backens; fehlt = wartet auf Getreide */
  baking?: number;
  /** Nur Wohnhäuser: so viele Bewohner sind wegen Hunger fortgezogen */
  away?: number;
  /** Nur Wohnhäuser: so viele Plätze sind frei, weil ihr Soldat im Kampf gefallen ist */
  vacant?: number;
  /** Nur Kaserne: laufende Ausbildung eines Bewohners aus diesem Wohnhaus (mit seinem Namen) */
  training?: { start: number; house: number; kind: TroopKind; who?: Identity; /** Nur Reiter: das Pferd, das er bekommt */ horse?: number };
}

/** Name eines Bewohners; f = Frau (für Bezeichnungen wie „Bäckerin“) */
export interface Identity {
  name: string;
  f?: boolean;
  /** Erfahrung je Beruf; sie bleibt, auch wenn er den Beruf wechselt oder Soldat wird */
  exp?: Partial<Record<JobKind, number>>;
  /**
   * Stufe je Beruf (Index in JOB_RANKS). Seit Version 0.0.16 steigt niemand von selbst auf:
   * Mit genug Erfahrung ist er bereit, und der Aufstieg im Zunfthaus kostet Gold.
   */
  ranks?: Partial<Record<JobKind, number>>;
}

/** Ein Bewohner eines Wohnhauses. Gespeichert, damit Name, Beruf und Erfahrung bleiben. */
export interface PersonData extends Identity {
  id: number;
  /** Wohnhaus */
  house: number;
  /** Beruf; fehlt = Helfer, der macht, was du antippst */
  job?: JobKind;
  /** Wegen Hunger fortgezogen; kommt zurück, sobald wieder Nahrung da ist */
  away?: boolean;
  /** Lohn bezahlt bis zu diesem Zeitpunkt; fehlt oder vorbei = ohne Lohn, er arbeitet nicht */
  paid?: number;
}

/** Ein Soldat. Gespeichert, weil er mit jeder Übung besser wird. */
export interface SoldierData extends Partial<Identity> {
  id: number;
  /** Wohnhaus, aus dem er kommt; wird er entlassen, kehrt er dorthin zurück */
  house: number;
  /** Übungen auf dem Übungsplatz; mit genug davon kann er befördert werden */
  drills: number;
  /** Rang (Index in den Rängen der Truppenart); steigt nur durch eine Beförderung gegen Gold */
  rank: number;
  /** Krieger, Bogenschütze oder Reiter */
  kind: TroopKind;
  /** Trägt eine Eisenwaffe aus der Schmiede (passend zu seiner Truppenart) */
  weapon?: boolean;
}

/** Ein Pferd im Stall */
export interface HorseData {
  id: number;
  name: string;
  /** Stufe 1 bis HORSE_LEVELS.length; wird gegen Gold verbessert */
  level: number;
  /** Id des Reiters in state.army, der auf ihm reitet */
  rider?: number;
  /** Späherpferd: Darauf reitet nur der Kundschafter (höchstens eins, nie mit Reiter) */
  scout?: true;
}

/** Ein Soldat, wie er zum Kampf aufgestellt wurde */
export interface TroopData {
  /** Id in state.army */
  soldier: number;
  kind: TroopKind;
  /** Rang beim Aufbruch */
  rank: number;
  /** Nur Reiter: Stufe seines Pferdes beim Aufbruch */
  horse?: number;
  /** Mit Eisenwaffe aus der Schmiede */
  weapon?: boolean;
  /** Nur Krieger: trägt eine Sturmleiter (seit Version 0.0.22) */
  ladder?: boolean;
  /** Platz auf dem Plan des Ortes (Rasterfelder, Kommazahlen) */
  x: number;
  z: number;
}

/** Ein laufender Kampf; das Ergebnis steht schon beim Angriff fest und gilt ab start + dur */
export interface BattleData {
  /** Schlüssel des Ortes */
  place: string;
  /** Startwert der Simulation: Gleicher Startwert und gleiche Aufstellung ergeben denselben Kampf */
  seed: number;
  start: number;
  /** Millisekunden bis zum Ergebnis */
  dur: number;
  troops: TroopData[];
  won: boolean;
  /** Ids der gefallenen Soldaten */
  fallen: number[];
  /** Besiegte Verteidiger (ohne Türme) */
  slain: number;
  /** Kampf um eine ferne Stadt (seit Version 0.0.21): Die Truppen kamen mit Schiffen, start ist die Ankunft */
  sea?: true;
  /** Rammböcke vor Ort (seit Version 0.0.22), wie viele davon heil geblieben sind und wie viele Löcher sie schlugen */
  rams?: { x: number; z: number }[];
  ramsLeft?: number;
  holes?: number;
}

/** Ein Schiff aus dem Hafen (seit Version 0.0.21) */
export interface ShipData {
  id: number;
  kind: ShipKind;
  /** Jedes Schiff bekommt einen Namen */
  name: string;
}

/** Ein bestelltes Schiff (oder seit Version 0.0.22 Belagerungsgerät): Der Schiffsbauer baut es Arbeitsgang für Arbeitsgang */
export interface ShipOrder {
  kind: ShipKind | SiegeKind;
  /** Erledigte Arbeitsgänge */
  work: number;
}

/**
 * Die Flotte auf See: Sie segelt zur fernen Stadt (Ankunft = Beginn des Kampfes),
 * nach dem Kampf mit den Überlebenden heim und ist dann wieder im Hafen.
 */
export interface FleetData {
  place: string;
  /** Ids der Schiffe und der Soldaten an Bord */
  ships: number[];
  soldiers: number[];
  /** Abfahrt im Hafen */
  depart: number;
  /** Dauer einer Fahrt (hin oder zurück) in Millisekunden */
  sail: number;
  /** Ankunft zu Hause; steht erst fest, wenn der Kampf vorbei ist (bei einer Handelsfahrt gleich beim Ablegen) */
  back?: number;
  /** Handelsfahrt (seit Version 0.0.22) statt Angriff */
  trade?: TradeTrip;
  /** Rammböcke an Bord, die heil heimkommen */
  rams?: number;
}

/**
 * Eine Handelsfahrt: Was verkauft und gekauft wird, steht beim Ablegen fest (zu den Preisen von
 * dann). Fehlt Gold für den Einkauf, wird es gleich bezahlt; Waren und übriges Gold kommen mit heim.
 */
export interface TradeTrip {
  /** Verkauf: Felle und Holz (Holz in Bündeln zu TRADE.woodBundle) */
  sell: { furs: number; wood: number };
  /** Einkauf: Waren der Stadt */
  buy: Partial<Record<LuxuryKey, number>>;
  /** Gold, das mit heimkommt */
  gold: number;
  /** Wert des ganzen Handels in Gold (Verkauf und Einkauf): Ab TRADE.minValue wird die Stadt freundlicher */
  value: number;
  /** Ist der Handel in der Stadt schon abgeschlossen (die Haltung gestiegen)? */
  done?: boolean;
}

/** Was der Spieler für eine Handelsfahrt einplant: Holz in Stück (ein Vielfaches von TRADE.woodBundle) */
export interface TradePlan {
  furs: number;
  wood: number;
  buy: Partial<Record<LuxuryKey, number>>;
}

/** Ein Fest im Markt (seit Version 0.0.22): Bis until arbeiten alle schneller */
export interface FeastData {
  kind: FeastKind;
  start: number;
  until: number;
}

/** Zustand eines Felsens, nur gespeichert, wenn schon an ihm gearbeitet wurde */
export interface RockState {
  /** Wie oft man noch Stein abbauen kann; 0 = nur noch Geröll */
  s: number;
  /** Zeitpunkt, an dem aus dem Geröll wieder ein Felsen wird */
  re: number;
  /** Dauerhaft entfernt (überbaut oder ein Weg darauf) */
  gone: boolean;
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
  mine: number;
  path: number;
  /** Gebaute Zaunfelder */
  fence: number;
  /** Am Markt verdientes Gold */
  gold: number;
  /** Abgeholte Bleche Brot */
  bread: number;
  /** Bewohner, die wegen Hunger fortgezogen sind */
  left: number;
  /** Ausgebildete Soldaten */
  recruited: number;
  /** Übungen auf dem Übungsplatz */
  drill: number;
  /** Losgeschickte Kundschafter */
  scouts: number;
  /** Gewonnene und verlorene Kämpfe */
  wins: number;
  losses: number;
  /** Im Kampf gefallene Soldaten */
  fallen: number;
  /** Ausgebildete Bogenschützen */
  archers: number;
  /** Vergebene Berufe (zählt jedes Mal, wenn jemand einen Beruf bekommt) */
  jobs: number;
  /** Beförderungen im Beruf (zum Gesellen oder Meister) */
  promoted: number;
  /** Besiegte Dörfer (Völker mit Jarl) */
  jarls: number;
  /** Gefangene Fische (jeder Fang zählt einmal) */
  fish: number;
  /** Gold, das insgesamt als Lohn gezahlt wurde */
  wages: number;
  /** Gefangene Wildpferde, ausgebildete Reiter, verbesserte Pferde */
  horses: number;
  riders: number;
  horseUps: number;
  /** Beförderte Soldaten (gegen Gold) */
  ranked: number;
  /** Aus der Mine geholtes Eisen und Kohle, geschmiedete Waffen */
  iron: number;
  coal: number;
  forged: number;
  /** Jagden, von denen ein Jäger heimgekommen ist, und die Felle, die er mitgebracht hat */
  hunts: number;
  furs: number;
  /** Eingesammelte Haufen Beute, abgewehrte und verlorene Überfälle, besiegte Räuber im eigenen Dorf */
  spoils: number;
  repelled: number;
  raided: number;
  robbers: number;
  /** Fertige Schiffe, Fahrten zu fernen Städten und besiegte ferne Städte (seit Version 0.0.21) */
  ships: number;
  voyages: number;
  cities: number;
  /** Handelsfahrten, Feste, gebautes Belagerungsgerät und Mauerlöcher (seit Version 0.0.22) */
  trades: number;
  feasts: number;
  siege: number;
  breaches: number;
  built: Partial<Record<BuildingType, number>>;
}

/**
 * Erkundeter Streifen auf der Weltkarte: alles, was höchstens r vom Weg (x1, z1) → (x2, z2)
 * entfernt liegt. Ein Kreis hat gleiche Anfangs- und Endpunkte.
 */
export type Strip = [x1: number, z1: number, x2: number, z2: number, r: number];

/** Ein Kundschafter unterwegs auf der Weltkarte */
export interface ScoutTrip {
  /** Ziel */
  x: number;
  z: number;
  /** Aufbruch (Millisekunden seit 1970), damit er auch bei geschlossener App weiterläuft */
  start: number;
  /** Dauer des Hinwegs in Millisekunden; der Rückweg dauert genauso lange */
  out: number;
  /** Weg von Eichenau zum Ziel um fremde Orte herum (fehlt bei älteren Reisen: gerade Linie) */
  route?: Vec2[];
  /** Was er gesehen hat, steht schon in MapState.seen */
  seen: boolean;
  /** Fundorte, deren Schätze er mit nach Hause bringt */
  carry: string[];
  /** Seit Version 0.0.17: der Kundschafter (Id in state.people); fehlt bei älteren Reisen */
  who?: number;
  /** Das Pferd, auf dem er reitet (Id in state.horses) */
  horse?: number;
  /** So weit sieht er am Ziel und links und rechts vom Weg (fehlt: SCOUT.sight und SCOUT.trailSight) */
  sight?: number;
  trail?: number;
}

/** Pferdeknechte unterwegs zu einer Herde Wildpferde */
export interface CatchTrip {
  /** Die Herde (Schlüssel aus PLACES) */
  place: string;
  /** Aufbruch (Millisekunden seit 1970) */
  start: number;
  /** Dauer des Hinwegs in Millisekunden; der Rückweg dauert genauso lange */
  out: number;
  /** Weg von Eichenau zur Herde */
  route: Vec2[];
  /** Seit Version 0.0.17: die Pferdeknechte (Ids in state.people); fehlt bei älteren Reisen */
  who?: number[];
  /** So viele Pferde können sie höchstens nach Hause führen (fehlt: die ganze Herde) */
  max?: number;
}

/** Stand der Weltkarte */
export interface MapState {
  /** Wurde die Weltkarte schon einmal geöffnet? */
  opened: boolean;
  /** Erkundete Gebiete (ohne die Umgebung von Eichenau, die man immer sieht) */
  seen: Strip[];
  /** Entdeckte Orte (Schlüssel aus PLACES, ohne Eichenau) */
  known: string[];
  /** Fundorte, deren Schatz schon zu Hause ist */
  looted: string[];
  /** Fremde Orte, die man sich schon aus der Nähe angesehen hat */
  viewed: string[];
  /** Besiegte Orte (seit Version 0.0.20 für immer): keine Verteidiger mehr, nicht mehr angreifbar */
  conquered: string[];
  /** Der Kundschafter, solange er unterwegs ist */
  scout: ScoutTrip | null;
  /** Die Pferdeknechte, solange sie unterwegs sind */
  catch: CatchTrip | null;
  /** Herden, die bis zu diesem Zeitpunkt scheu sind und sich nicht fangen lassen */
  shy: Record<string, number>;
  /** Wer seit dem letzten Blick auf die Weltkarte zurückgekommen ist (Punkt am Knopf „Weltkarte“); spoils = ein Sieg mit Beute */
  news: NewsKind[];
  /** Beute nach einem Sieg, die noch am Kampfort liegt (Ort → Haufen) */
  spoils: Record<string, SpoilPile[]>;
}

export type NewsKind = 'scout' | 'catch' | 'spoils';

/** Ein Haufen Beute am Kampfort: Gold in Säcken, Vorräte in Körben und Bündeln */
export interface SpoilPile {
  k: ResKey;
  n: number;
  /** Platz auf dem Plan des Ortes (Rasterfeld mit Kommastelle) */
  x: number;
  z: number;
}

/** Neuigkeit auf der Weltkarte: jemand ist zurück, Beute wartet oder eine Herde ist nicht mehr scheu */
export type MapNews = { kind: NewsKind } | { kind: 'herd'; place: string };

/** Alles, was gespeichert wird */
export interface GameState {
  v: 2;
  res: Resources;
  xp: number;
  level: number;
  nextId: number;
  buildings: BuildingData[];
  /** Soldaten der Kaserne */
  army: SoldierData[];
  /** Pferde im Stall */
  horses: HorseData[];
  /**
   * Seit Version 0.0.16: Aufstieg nur gegen Gold. Fehlt das Feld (älterer Stand), bekommen
   * alle ihre Stufen beim Laden aus Erfahrung und Übungen.
   */
  promo?: 1;
  /** Alle Bewohner der Wohnhäuser mit Namen und Beruf (ohne Soldaten) */
  people: PersonData[];
  /** Weltkarte: erkundete Gebiete, entdeckte Orte und der Kundschafter */
  map: MapState;
  /** Der laufende Kampf, oder null */
  battle: BattleData | null;
  paths: [number, number][];
  /** Zaunfelder */
  fences: [number, number][];
  /** Zaunfelder mit Tor: Hier gehen Bewohner hindurch, statt darüber zu steigen */
  gates: [number, number][];
  trees: Record<number, TreeState>;
  rocks: Record<number, RockState>;
  stats: Stats;
  /** Nummer der aktuellen Aufgabe in QUESTS */
  quest: number;
  /** Stand der Aufgabenliste, zu dem `quest` passt (siehe QUEST_INSERTS) */
  qv: number;
  /** Überschuss, den der Markt schon angenommen hat, der aber noch kein ganzes Gold ergibt */
  surplus: Partial<Record<TradeKey, number>>;
  /** Bestellte Waffen (schon bezahlt), der Reihe nach; der Schmied arbeitet sie ab */
  forge: TroopKind[];
  /** Fertige Waffen, die noch auf einen Soldaten ohne Waffe warten (Waffenkammer) */
  armory: Partial<Record<TroopKind, number>>;
  /** Überfall von Räubern, solange er angekündigt ist oder läuft */
  raid: RaidData | null;
  /** Wann der nächste Überfall kommt (0 = noch nicht geplant) */
  raidNext: number;
  /** Schiffe des Hafens, bestellte Schiffe und die Flotte auf See (seit Version 0.0.21) */
  ships: ShipData[];
  shipyard: ShipOrder[];
  fleet: FleetData | null;
  /** Vertrauen der fernen Städte (seit Version 0.0.22); fehlt eine Stadt, gilt ihre Haltung aus der Liste */
  trust: Record<string, number>;
  /** Rammböcke und Sturmleitern im Dorf (seit Version 0.0.22) */
  siege: Partial<Record<SiegeKind, number>>;
  /** Das laufende Fest, oder null */
  feast: FeastData | null;
}

/** Ein Überfall von Räubern auf das eigene Dorf */
export interface RaidData {
  /** warn = Räuber im Anmarsch, fight = sie sind im Dorf */
  phase: 'warn' | 'fight';
  /** Ankunft der Räuber; ab dann läuft die Simulation */
  at: number;
  seed: number;
  /** Randfeld, über das sie hereinkommen, und die Seite des Dorfes */
  entry: { x: number; z: number };
  side: 'sued' | 'ost';
  band: RaiderKind[];
  /** Ab dem Kampf: Soldaten, die mitkämpfen, mit ihrem Startpunkt (Rasterfeld als Kommazahl) */
  troops?: { soldier: number; x: number; z: number }[];
}

/** Ausgang eines Überfalls für die Meldung */
export interface RaidResult {
  slain: number;
  escaped: number;
  total: number;
  stolen: Cost;
  xp: number;
  bounty: number;
  down: number;
}

export type Task =
  | { type: 'chop'; tree: number }
  | { type: 'harvest'; building: number }
  | { type: 'mine'; rock: number }
  /** Nur Fischer: am Ufer neben diesem Wasserfeld angeln */
  | { type: 'fish'; x: number; z: number }
  /** Nur Jäger: an diesem Randfeld hinaus in den Wald ziehen und dort jagen */
  | { type: 'hunt'; x: number; z: number }
  /** Nur Jäger: die Jagdbeute (Fleisch und Felle) zur Jägerhütte tragen */
  | { type: 'haul'; building: number }
  /** Nur Baumeister: an einer Baustelle oder Aufwertung arbeiten */
  | { type: 'build'; building: number }
  /** Nur Soldaten: auf einem Übungsplatz an einem Platz üben (bow = als Bogenschütze) */
  | { type: 'drill'; building: number; spot: number; bow?: boolean }
  /** Nur Pferdeknechte: vor dem Stall die Pferde striegeln und füttern */
  | { type: 'groom'; building: number }
  /** Nur Bergleute: im Stollen der Mine Erz abbauen */
  | { type: 'dig'; building: number; ore: OreKey }
  /** Nur Schmiede: an der Schmiede eine bestellte Waffe schmieden */
  | { type: 'forge'; building: number }
  /** Nur Schiffsbauer: an der Helling des Hafens am bestellten Schiff arbeiten */
  | { type: 'shipwork'; building: number };

/** Bewohner arbeiten für Rohstoffe, Baumeister bauen, Soldaten üben */
export type Role = 'worker' | 'builder' | 'soldier';

/** Bewohner und Baumeister leben nur im Speicher; beim Laden entstehen sie neu */
export interface Villager {
  id: number;
  role: Role;
  /** Zieht aus dem Dorf fort und geht zum Kartenrand */
  leaving?: boolean;
  /** Ist gerade drinnen im Wohnhaus (unsichtbar, aber frei für Aufträge) */
  inside?: boolean;
  /** Bergmann im Stollen oder Jäger im Wald: Hier kommt er wieder heraus */
  exit?: Vec2;
  /** Ist auf dem Weg zur eigenen Haustür, um hineinzugehen */
  entering?: boolean;
  /** Geht zur Kaserne, um dort Soldat zu werden */
  recruit?: boolean;
  /** Nur Soldaten: Id in state.army */
  soldier?: number;
  /** Nur Soldaten: Rang (Index in den Rängen der Truppenart), damit die Grafik die Ausrüstung zeigt */
  rank?: number;
  /** Nur Soldaten: Krieger, Bogenschütze oder Reiter */
  troop?: TroopKind;
  /** Nur Reiter: Stufe seines Pferdes, damit die Grafik das Pferd zeigt */
  horse?: number;
  /** Nur Soldaten: trägt eine Eisenwaffe, damit die Grafik sie zeigt */
  weapon?: boolean;
  /** Bewohner auf einem Pferd aus dem Stall (Id in state.horses), etwa der Kundschafter auf dem Weg hinaus */
  mount?: number;
  /** Bewohner und Soldaten: bereit für den nächsten Aufstieg (kostet Gold) */
  ready?: boolean;
  /** Soldaten und Berufstätige: Pause nach einer Übung oder Arbeit bis zu diesem Zeitpunkt */
  restUntil?: number;
  /** Soldat: bei einem Überfall verwundet; er ruht sich bis restUntil aus */
  wounded?: boolean;
  /** Bewohner: Id in state.people */
  person?: number;
  /** Bewohner mit Beruf: welcher und die Stufe darin (Index in JOB_RANKS), für die Grafik */
  job?: JobKind;
  jobRank?: number;
  /** Id des Wohnhauses (Baumeister wohnen am Lager, hier 0; Soldaten in der Kaserne) */
  house: number;
  /** Kleine Verschiebung, damit nicht alle Bewohner auf demselben Punkt stehen */
  jitter: Vec2;
  pos: Vec2;
  /** Noch abzulaufende Wegpunkte; leer = steht */
  route: Vec2[];
  task: Task | null;
  workStart: number;
  idleUntil: number;
  /** Punkt, zu dem der Bewohner bei der Arbeit schaut */
  face: Vec2 | null;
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
  | { type: 'buildingRemoved'; building: BuildingData }
  | { type: 'buildingDone'; building: BuildingData }
  | { type: 'upgradeStarted'; building: BuildingData }
  | { type: 'buildingUpgraded'; building: BuildingData }
  | { type: 'buildingMoved'; building: BuildingData }
  /** Der Spieler möchte sich ein Gebäude genauer ansehen */
  | { type: 'inspect'; building: BuildingData }
  | { type: 'treeChanged'; index: number }
  | { type: 'rockChanged'; index: number }
  /** Ein Fischer hat etwas gefangen (Wasserfeld) */
  | { type: 'fishCaught'; x: number; z: number }
  | { type: 'pathAdded'; x: number; z: number }
  | { type: 'pathRemoved'; x: number; z: number }
  | { type: 'fenceChanged' }
  | { type: 'villagerAdded'; villager: Villager }
  /** Ein Bewohner hat das Dorf verlassen (die Figur ist schon vom Spielfeld gegangen) */
  | { type: 'villagerRemoved'; id: number }
  /** Ein Soldat hat sich verändert: höherer Rang, bereit zur Beförderung oder ein anderes Pferd */
  | { type: 'soldierPromoted'; villager: Villager }
  /** Ein Bewohner hat einen Beruf bekommen, abgegeben oder ist im Beruf aufgestiegen */
  | { type: 'villagerChanged'; villager: Villager; promoted?: boolean }
  /** Auf der Weltkarte wurde ein Ort entdeckt */
  | { type: 'placeFound'; id: string }
  /** Der Kundschafter ist aufgebrochen oder zurückgekehrt */
  | { type: 'scoutChanged' }
  /** Die Pferdeknechte sind aufgebrochen oder zurückgekehrt */
  | { type: 'catchChanged' }
  /** Ein Pferd ist dazugekommen, verbessert worden, fortgelaufen oder hat einen Reiter bekommen */
  | { type: 'horsesChanged' }
  /** Ein Kampf hat begonnen oder ist vorbei (das Ergebnis steht in battle) */
  | { type: 'battleStarted'; battle: BattleData }
  | { type: 'battleEnded'; battle: BattleData; loot: Cost; xp: number }
  /** Die Flotte ist ausgelaufen, an der fernen Stadt angekommen oder wieder im Hafen */
  | { type: 'fleetChanged'; phase: 'out' | 'landed' | 'home' }
  /** Ein Schiff ist fertig, wurde bestellt oder abbestellt, oder der Schiffsbauer kam voran (auch Belagerungsgerät) */
  | { type: 'shipsChanged' }
  /** Ein Fest im Markt hat begonnen oder ist vorbei */
  | { type: 'feastChanged'; on: boolean }
  /** Räuber sind im Anmarsch (warn), im Dorf (fight) oder fort (end, mit Ergebnis) */
  | { type: 'raidChanged'; phase: 'warn' | 'fight' | 'end'; result?: RaidResult }
  /** Ein Haufen Beute am Kampfort wurde (ganz oder zum Teil) eingesammelt */
  | { type: 'spoilCollected'; place: string; k: ResKey; n: number; x: number; z: number; left: number; sold?: number; gold?: number }
  | { type: 'reset' };
