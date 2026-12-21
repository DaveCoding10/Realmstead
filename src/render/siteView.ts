/*
 * Ein fremder Ort aus der Nähe: Dorf, Räuberlager oder Tierhöhle mit allen Verteidigern.
 * Eigene Szene und Kamera, der Renderer ist derselbe wie im Dorf. Jeder Ort wird beim ersten
 * Ansehen aufgebaut und danach wiederverwendet. Die Ansicht ändert den Spielstand nie.
 *
 * Drei Zustände:
 * - Ansehen: Die Wachen gehen Streife.
 * - Aufstellen: Eine helle Fläche zeigt, wo eigene Truppen stehen dürfen, dort stehen sie.
 * - Kampf: Eine eigene Simulation mit demselben Startwert wie im Spiel spielt den Kampf ab.
 *   Danach ist der Ort verwüstet und wird beim nächsten Ansehen neu aufgebaut.
 * - Besiegt: Niemand lebt mehr dort. Die Verteidiger liegen am Boden, Rauch steigt auf,
 *   die Fahne von Eichenau weht, und die Vorräte des Ortes sind fort.
 */
import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  type Quaternion,
  SRGBColorSpace,
  Scene,
  Vector3,
  type Object3D,
  type Raycaster,
} from 'three';
import { BattleSim, STEP, deployCells, type Arrow, type Fighter } from '../game/battle';
import { SITE, placeById, type DefenderKind, type TroopKind } from '../game/config';
import { mulberry32 } from '../game/rng';
import { createSite, type SiteLayout, type SiteThing, type SiteUnit } from '../game/sites';
import type { BattleData, ResKey, SpoilPile, Vec3 } from '../game/types';
import { COLORS, aimArcher, box, cone, cyl, dustMaterial, gallop, ico, makeRock, makeTree, part, smokeGeometry } from './models';
import { makeCarriedLadder, makeLadder, makeRam, type RamModel } from './siegeModels';
import { TOWER_TOP, makeConquestBanner, makeDefender, makeGate, makeSiteBuilding, makeSpoil, makeTroop, makeWallPiece, type SiteAnim, type SiteFigure } from './siteModels';

/** Was unter dem Finger liegt */
export type SitePick = { kind: 'building'; thing: SiteThing } | { kind: 'unit'; unit: Exclude<DefenderKind, 'turm'>; fallen?: boolean };

/** Eine eigene Truppe beim Aufstellen */
export interface PlacedTroop {
  soldier: number;
  kind: TroopKind;
  rank: number;
  /** Nur Reiter: Stufe des Pferdes */
  horse?: number;
  x: number;
  z: number;
  /** Krieger mit Sturmleiter */
  ladder?: boolean;
}
/** Aufgestellter Rammbock (negative Nummer, damit er sich von Soldaten unterscheidet) */
export interface PlacedRam {
  id: number;
  x: number;
  z: number;
}

/** Stand des Kampfes für die Karte unten */
export interface FightStatus {
  own: number;
  ownTotal: number;
  foes: number;
  foesTotal: number;
  towers: number;
  towersTotal: number;
  seconds: number;
  done: boolean;
}

const GROUND_PX = 512;
/** Nebel bei nahem Blick; weiter weg rückt er mit (Kamera neigt sich um 56°, wie in CameraRig) */
const FOG_NEAR = 30;
const FOG_FAR = 62;
const CAMERA_SIN = Math.sin((56 * Math.PI) / 180);
/** Gehtempo der Wachen (Felder pro Sekunde) und Pause an jedem Ende */
const WALK_SPEED = 0.55;
const PAUSE_S = 1.6;
/** Unsichtbarer, etwas größerer Körper um jede Figur: So trifft man sie auch auf dem Handy */
const hitGeo = new CylinderGeometry(0.34, 0.34, 0.9, 6);
const hitMat = new MeshBasicMaterial();
/** Unsichtbarer Trefferkörper um einen Rammbock */
const ramHitGeo = new CylinderGeometry(0.5, 0.5, 0.7, 8);
/** Rammbock als Figur: body kippt, wenn er zerbricht */
function ramFigure(): SiteFigure & { ram: RamModel } {
  const ram = makeRam();
  return { root: ram.root, body: ram.body, ram };
}
/** Unsichtbarer Trefferkörper um einen Haufen Beute: groß genug für einen Finger */
const spoilHitGeo = new CylinderGeometry(0.42, 0.42, 0.7, 8);
/** Farbe der Splitter, wenn ein Haufen eingesammelt wird */
const SPOIL_FX: Record<ResKey, string> = { gold: '#E8C547', wood: '#8A5E3A', food: '#C98E46', stone: '#9A948A', iron: '#6E747C', coal: '#2E2B29', furs: '#A0703F', wine: '#8E2C4A', salt: '#E6E2D8', spice: '#C9572A' };

/* ---------- Lebensbalken ---------- */
const BAR_W = 0.44;
const BAR_H = 0.065;
const barGeo = new PlaneGeometry(1, 1);
const barBack = new MeshBasicMaterial({ color: '#1A120B', transparent: true, opacity: 0.65, depthTest: false });
// Auch die Füllung zählt als durchsichtig, damit sie nach dem Hintergrund gezeichnet wird
const barOwn = new MeshBasicMaterial({ color: '#5BC236', transparent: true, depthTest: false });
const barFoe = new MeshBasicMaterial({ color: '#D9452B', transparent: true, depthTest: false });
/** Höhe des Balkens über den Füßen */
export const BAR_Y: Partial<Record<string, number>> = { jarl: 1.02, herr: 1.06, baer: 0.95, wolf: 0.62, hauptmann: 0.86, reiter: 1.0 };

export interface Bar {
  root: Group;
  fill: Mesh;
}

export function makeBar(own: boolean): Bar {
  const root = new Group();
  const back = new Mesh(barGeo, barBack);
  back.scale.set(BAR_W + 0.035, BAR_H + 0.035, 1);
  back.renderOrder = 10;
  const fill = new Mesh(barGeo, own ? barOwn : barFoe);
  fill.scale.set(BAR_W, BAR_H, 1);
  fill.renderOrder = 11;
  root.add(back, fill);
  root.visible = false;
  return { root, fill };
}

export function setBar(b: Bar, frac: number): void {
  const w = BAR_W * Math.max(0.001, Math.min(1, frac));
  b.fill.scale.x = w;
  b.fill.position.x = -(BAR_W - w) / 2;
}

/** Fliegender Pfeil, zeigt nach +z */
export function makeArrow(): Group {
  const g = new Group();
  g.add(part(box(0.016, 0.016, 0.34), '#D9C8A6'));
  g.add(part(box(0.03, 0.03, 0.04), '#55504A', 0, 0, 0.17));
  g.add(part(box(0.005, 0.045, 0.07), '#E8E0D0', 0, 0, -0.15));
  return g;
}

/** Trümmer einer Palisade (Pfähle) oder Mauer (Steine) */
function makeDebris(stone: boolean, rnd: () => number): Group {
  const g = new Group();
  for (let i = 0; i < 4; i++) {
    const m = stone
      ? part(ico(0.1 + rnd() * 0.07), '#8A847A', (rnd() - 0.5) * 0.7, 0.05, (rnd() - 0.5) * 0.5)
      : part(cyl(0.07, 0.08, 0.5 + rnd() * 0.25, 6), '#6B4A2F', (rnd() - 0.5) * 0.7, 0.07, (rnd() - 0.5) * 0.5);
    if (stone) m.scale.y = 0.6;
    else m.rotation.set(Math.PI / 2, 0, rnd() * Math.PI);
    m.rotation.y = rnd() * Math.PI;
    g.add(m);
  }
  return g;
}

interface UnitEntry {
  u: SiteUnit;
  fig: SiteFigure;
  /** Versatz, damit nicht alle im Gleichschritt gehen */
  phase: number;
  y: number;
}

interface SiteEntry {
  layout: SiteLayout;
  group: Group;
  anim: SiteAnim;
  units: UnitEntry[];
  pickables: Object3D[];
  leader: UnitEntry | null;
  loot: Vec3 | null;
  /** Palisaden- und Mauerstücke in der Reihenfolge von layout.walls */
  walls: Object3D[];
  /** Wachtürme in der Reihenfolge, in der sie in layout.buildings stehen */
  towers: Object3D[];
  /** Torflügel (links, rechts), wenn es ein Tor gibt */
  doors: Object3D[];
  ground: CanvasTexture;
  /** Helle Fläche zum Aufstellen, erst bei Bedarf gemalt */
  overlay: Mesh | null;
  /** Besiegter Ort: niemand lebt mehr dort */
  conquered: boolean;
  /** Rauchsäulen über einem besiegten Ort (je Säule einige Wölkchen) */
  smoke: { x: number; z: number; y: number; puffs: Mesh[] }[];
}

/** Wölkchen über einem besiegten Ort: so viele je Säule und so lange steigt eines auf (Sekunden) */
const SMOKE_PUFFS = 6;
const SMOKE_RISE_S = 5.5;
const smokePuffGeo = ico(0.13);

/** Eine Figur im Kampf */
interface FighterView {
  f: Fighter;
  fig: SiteFigure;
  bar: Bar;
  /** Lage vor dem letzten Schritt (zum Überblenden) */
  px: number;
  pz: number;
  /** Blickrichtung, weich nachgeführt */
  rot: number;
  /** Getragene Sturmleiter */
  carry?: Object3D;
  /** Rammbock: Stamm und Räder */
  ram?: RamModel;
  /** Gerollter Weg (für die Räder) */
  roll: number;
}

interface Effect {
  mesh: Mesh;
  vel: Vector3;
  age: number;
  life: number;
  /** Staub wächst und steigt, Splitter fallen */
  puff: boolean;
}

interface Fight {
  data: BattleData;
  sim: BattleSim;
  group: Group;
  views: FighterView[];
  arrows: Map<Arrow, Group>;
  pool: Group[];
  /** Zeitpunkt, zu dem ein Turm gefallen ist (−1 = steht), und ob seine Trümmer schon liegen */
  towerFall: number[];
  towerDown: boolean[];
  towerBars: Bar[];
  wallBars: Map<number, Bar>;
  /** Angelehnte Sturmleitern je Mauerstück */
  ladders: Map<number, Object3D>;
  /** Mauerstück je Rasterfeld (für Kletterer auf der Mauer) */
  wallCells: Map<number, number>;
}

export class SiteView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 1, 0.5, 140);
  private readonly sites = new Map<string, SiteEntry>();
  private current: SiteEntry | null = null;
  /** Eigene Figuren beim Aufstellen */
  private readonly troopGroup = new Group();
  private readonly troopFigs = new Map<number, { fig: SiteFigure; key: string }>();
  private deploying = false;
  private fight: Fight | null = null;
  private readonly effects: Effect[] = [];
  private lastNow = 0;
  private readonly groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  private readonly rnd = mulberry32(SITE.seed + 99);
  /** Ein Verteidiger hat ins Horn geblasen (für einen Hinweis) */
  onHorn: () => void = () => {};
  /** Beute nach einem Sieg, die am gezeigten Ort liegt */
  private readonly spoilGroup = new Group();
  private readonly spoilAnim: SiteAnim = { flags: [], fires: [], glints: [] };
  private spoilKey = '';

  constructor() {
    const s = this.scene;
    s.background = new Color(COLORS.background);
    s.fog = new Fog(COLORS.background, FOG_NEAR, FOG_FAR);
    s.add(new HemisphereLight('#FFF4DC', '#55703A', 1.5));
    const sun = new DirectionalLight('#FFEACC', 2.3);
    sun.position.set(-9, 18, 7);
    sun.castShadow = true;
    const px = window.innerWidth < 900 ? 1024 : 2048;
    sun.shadow.mapSize.set(px, px);
    const half = SITE.size / 2 + 3;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 50 });
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.03;
    s.add(sun);
    const outer = new Mesh(new PlaneGeometry(160, 160), new MeshLambertMaterial({ color: COLORS.outerGrass }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.03;
    outer.receiveShadow = true;
    s.add(outer);
    s.add(this.troopGroup);
    s.add(this.spoilGroup);
  }

  /** Den Plan eines Ortes zeigen; null, wenn man ihn nicht ansehen kann. Besiegt: ohne Lebende. */
  show(id: string, conquered = false): SiteLayout | null {
    if (this.fight && this.fight.data.place !== id) this.endFight();
    let entry = this.sites.get(id);
    // Inzwischen besiegt (oder ein alter Stand): neu aufbauen, außer der Kampf läuft hier noch
    if (entry && entry.conquered !== conquered && this.fight?.data.place !== id) {
      if (this.current === entry) {
        this.scene.remove(entry.group);
        this.current = null;
      }
      this.sites.delete(id);
      entry.ground.dispose();
      entry = undefined;
    }
    if (!entry) {
      const layout = createSite(id);
      if (!layout) return null;
      entry = this.build(layout, conquered);
      this.sites.set(id, entry);
    }
    if (this.current && this.current !== entry) this.scene.remove(this.current.group);
    if (this.current !== entry) this.setSpoils([]);
    this.current = entry;
    this.scene.add(entry.group);
    return entry.layout;
  }

  get layout(): SiteLayout | null {
    return this.current?.layout ?? null;
  }

  /** Rasterfeld (Kommazahl) → Welt */
  private world(x: number, z: number): { x: number; z: number } {
    return { x: x - SITE.size / 2, z: z - SITE.size / 2 };
  }

  private build(L: SiteLayout, conquered = false): SiteEntry {
    const group = new Group();
    const anim: SiteAnim = { flags: [], fires: [], glints: [] };
    const pickables: Object3D[] = [];
    const tag = (o: Object3D, pick: SitePick): void => {
      o.traverse((c) => (c.userData.sitePick = pick));
      pickables.push(o);
    };
    const stone = L.wall === 'stein';
    const place = placeById(L.id);
    const level = (place?.difficulty ?? 1) >= 5 ? 3 : (place?.difficulty ?? 1) >= 3 ? 2 : 1;

    const rndReed = mulberry32(SITE.seed + L.water.length);
    const groundTex = this.paintGround(L);
    const ground = new Mesh(new PlaneGeometry(L.size, L.size), new MeshLambertMaterial({ map: groundTex }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    group.add(ground);

    // Schilf am Rand der Tümpel
    for (const w of L.water) {
      for (let i = 0; i < 3; i++) {
        const a = rndReed() * Math.PI * 2;
        const p = this.world(w.x + 0.5 + Math.cos(a) * 0.85, w.z + 0.5 + Math.sin(a) * 0.85);
        group.add(part(cone(0.05, 0.45 + rndReed() * 0.25, 4), '#6E8A3A', p.x, 0.22, p.z));
      }
    }

    let tents = 0;
    let loot: Vec3 | null = null;
    const towers: Object3D[] = [];
    for (const b of L.buildings) {
      // Die Beutehaufen der Räuber hat man nach dem Sieg mitgenommen
      if (conquered && b.kind === 'beute') continue;
      const m = makeSiteBuilding(b.kind, L.id, stone, level, anim, b.kind === 'zelt' ? tents++ : 0);
      const p = this.world(b.x + b.w / 2, b.z + b.h / 2);
      m.position.set(p.x, 0, p.z);
      tag(m, { kind: 'building', thing: b.kind });
      group.add(m);
      if (b.kind === 'turm') towers.push(m);
      if (!conquered && (b.kind === 'lager' || (b.kind === 'beute' && !loot))) loot = { x: p.x, y: b.kind === 'lager' ? 1.35 : 0.95, z: p.z };
    }

    // Palisade und Mauer: Jedes Stück läuft in die Richtung seiner Nachbarn
    const solid = new Set<string>();
    for (const w of L.walls) solid.add(`${w.x},${w.z}`);
    for (const b of L.buildings) if (b.kind === 'turm') solid.add(`${b.x},${b.z}`);
    if (L.gate) for (let x = L.gate.x; x < L.gate.x + L.gate.w; x++) solid.add(`${x},${L.gate.z}`);
    const walls: Object3D[] = [];
    for (const w of L.walls) {
      const alongX = solid.has(`${w.x - 1},${w.z}`) || solid.has(`${w.x + 1},${w.z}`);
      const alongZ = solid.has(`${w.x},${w.z - 1}`) || solid.has(`${w.x},${w.z + 1}`);
      const m = makeWallPiece(stone, alongX || !alongZ, alongZ);
      const p = this.world(w.x + 0.5, w.z + 0.5);
      m.position.set(p.x, 0, p.z);
      group.add(m);
      walls.push(m);
    }
    let doors: Object3D[] = [];
    if (L.gate) {
      // Städte halten ihr Tor geschlossen; nach dem Sieg steht es offen
      const m = makeGate(stone, !!L.gateClosed && !conquered);
      const p = this.world(L.gate.x + L.gate.w / 2, L.gate.z + 0.5);
      m.position.set(p.x, 0, p.z);
      group.add(m);
      doors = m.userData.doors as Object3D[];
    }

    const rnd = mulberry32(SITE.seed + L.trees.length * 31 + L.rocks.length);
    for (const t of L.trees) {
      const p = this.world(t.x, t.z);
      const m = makeTree({ x: 0, z: 0, kind: t.pine ? 'pine' : 'leaf', scale: t.s, rot: rnd() * 6 });
      m.position.set(p.x, 0, p.z);
      m.scale.setScalar(t.s);
      m.rotation.y = rnd() * 6;
      group.add(m);
    }
    for (const r of L.rocks) {
      const p = this.world(r.x, r.z);
      const m = makeRock(r.s, rnd() * 6);
      m.position.x = p.x;
      m.position.z = p.z;
      group.add(m);
    }

    const units: UnitEntry[] = [];
    let leader: UnitEntry | null = null;
    if (conquered) {
      const smoke = this.ruins(L, group, anim, tag);
      return { layout: L, group, anim, units, pickables, leader, loot: null, walls, towers, doors, ground: groundTex, overlay: null, conquered, smoke };
    }
    L.units.forEach((u, i) => {
      const fig = makeDefender(u.kind, L.id);
      const y = u.onTower ? TOWER_TOP[stone ? 'stein' : 'holz'] : 0;
      const p = this.world(u.x, u.z);
      fig.root.position.set(p.x, y, p.z);
      fig.root.rotation.y = u.rot;
      const hit = new Mesh(hitGeo, hitMat);
      hit.visible = false;
      hit.position.y = 0.45;
      fig.root.add(hit);
      tag(fig.root, { kind: 'unit', unit: u.kind });
      group.add(fig.root);
      const e = { u, fig, phase: i * 1.37, y };
      units.push(e);
      if (u.kind === 'jarl' || u.kind === 'hauptmann' || u.kind === 'herr') leader = e;
    });
    return { layout: L, group, anim, units, pickables, leader, loot, walls, towers, doors, ground: groundTex, overlay: null, conquered, smoke: [] };
  }

  /**
   * Besiegter Ort: Die Verteidiger liegen, wo sie standen (wer auf einem Turm stand, liegt davor),
   * über einigen Häusern steigt Rauch auf, und dort, wo der Anführer stand, weht die eigene Fahne.
   */
  private ruins(L: SiteLayout, group: Group, anim: SiteAnim, tag: (o: Object3D, pick: SitePick) => void): SiteEntry['smoke'] {
    const rnd = mulberry32(SITE.seed + L.units.length * 7 + L.buildings.length);
    let flagAt: { x: number; z: number } | null = null;
    for (const u of L.units) {
      const fig = makeDefender(u.kind, L.id);
      const animal = u.kind === 'wolf' || u.kind === 'baer';
      // Vom Turm gestürzt: ein Stück vor dem Turm
      const off = u.onTower ? 0.75 : 0;
      const p = this.world(u.x + off * Math.sin(u.rot), u.z + off * Math.cos(u.rot));
      fig.root.position.set(p.x, 0, p.z);
      fig.root.rotation.y = u.rot + (rnd() - 0.5) * 1.6;
      fig.body.rotation.set(animal ? 0 : -1.45, 0, animal ? 1.5 : 0);
      if (fig.bow) aimArcher(fig.bow, 0, 0, false);
      const hit = new Mesh(hitGeo, hitMat);
      hit.visible = false;
      hit.position.y = 0.2;
      fig.root.add(hit);
      tag(fig.root, { kind: 'unit', unit: u.kind, fallen: true });
      group.add(fig.root);
      if (u.kind === 'jarl' || u.kind === 'hauptmann' || u.kind === 'herr') flagAt = { x: u.x + 0.7, z: u.z + 0.5 };
    }
    // Ohne Anführer (Tiere): mitten im Ort
    if (!flagAt) flagAt = { x: (L.core.x0 + L.core.x1 + 1) / 2 + 0.6, z: (L.core.z0 + L.core.z1 + 1) / 2 + 0.6 };
    const fp = this.world(flagAt.x, flagAt.z);
    const flag = makeConquestBanner(anim);
    flag.position.set(fp.x, 0, fp.z);
    flag.rotation.y = -0.6;
    group.add(flag);
    // Rauch über bis zu drei Häusern, Zelten oder dem Langhaus
    const smoke: SiteEntry['smoke'] = [];
    const burnt = L.buildings.filter((b) => b.kind === 'haus' || b.kind === 'halle' || b.kind === 'zelt' || b.kind === 'lager' || b.kind === 'burg' || b.kind === 'hoehle');
    for (let i = 0; i < burnt.length && smoke.length < 3; i += Math.max(1, Math.floor(burnt.length / 3))) {
      const b = burnt[i];
      const c = this.world(b.x + b.w / 2, b.z + b.h / 2);
      const puffs: Mesh[] = [];
      for (let k = 0; k < SMOKE_PUFFS; k++) {
        const m = new Mesh(smokePuffGeo, new MeshLambertMaterial({ color: '#6E6862', flatShading: true, transparent: true, opacity: 0.5, depthWrite: false }));
        group.add(m);
        puffs.push(m);
      }
      smoke.push({ x: c.x, z: c.z, y: b.kind === 'hoehle' ? 0.9 : b.kind === 'halle' || b.kind === 'burg' ? 1.5 : 1.0, puffs });
    }
    return smoke;
  }

  /** Boden: Wiese, festgetretene Erde im Dorf, Wege */
  private paintGround(L: SiteLayout): CanvasTexture {
    const cv = document.createElement('canvas');
    cv.width = cv.height = GROUND_PX;
    const ctx = cv.getContext('2d');
    const k = GROUND_PX / L.size;
    if (ctx) {
      const rnd = mulberry32(SITE.seed + L.size + L.trees.length);
      ctx.fillStyle = COLORS.grass;
      ctx.fillRect(0, 0, GROUND_PX, GROUND_PX);
      for (let i = 0; i < 200; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(170,205,115,.2)' : 'rgba(70,110,45,.14)';
        ctx.beginPath();
        ctx.ellipse(rnd() * GROUND_PX, rnd() * GROUND_PX, 6 + rnd() * 30, 5 + rnd() * 20, rnd() * 3, 0, 7);
        ctx.fill();
      }
      // Innerhalb der Palisade ist der Boden festgetreten, vor einer Höhle steinig
      const xs = L.walls.map((w) => w.x);
      const zs = L.walls.map((w) => w.z);
      const earth = (x0: number, z0: number, x1: number, z1: number, color: string): void => {
        ctx.fillStyle = color;
        for (let i = 0; i < 70; i++) {
          const x = (x0 + rnd() * (x1 - x0)) * k;
          const z = (z0 + rnd() * (z1 - z0)) * k;
          ctx.beginPath();
          ctx.ellipse(x, z, k * (0.8 + rnd() * 1.6), k * (0.6 + rnd() * 1.2), rnd() * 3, 0, 7);
          ctx.fill();
        }
      };
      if (xs.length) earth(Math.min(...xs) + 1, Math.min(...zs) + 1, Math.max(...xs), Math.max(...zs), 'rgba(190,160,110,.45)');
      const cave = L.buildings.find((b) => b.kind === 'hoehle');
      if (cave) earth(cave.x - 1, cave.z + 1, cave.x + cave.w + 1, cave.z + cave.h + 4, 'rgba(150,140,120,.4)');
      ctx.fillStyle = COLORS.path;
      for (const p of L.paths) ctx.fillRect(p.x * k - 0.5, p.z * k - 0.5, k + 1, k + 1);
      // Tümpel: runde Flecken mit dunklerem Ufer
      for (const [color, r] of [['#5E7A4A', 0.95], [COLORS.water, 0.78]] as const) {
        ctx.fillStyle = color;
        for (const w of L.water) {
          ctx.beginPath();
          ctx.arc((w.x + 0.5) * k, (w.z + 0.5) * k, r * k, 0, 7);
          ctx.fill();
        }
      }
    }
    const tex = new CanvasTexture(cv);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  }

  /* ---------------- Aufstellen ---------------- */

  /** Helle Fläche, auf der Truppen stehen dürfen; rot schraffiert der Bereich um den Ort */
  private paintOverlay(L: SiteLayout): Mesh {
    const cv = document.createElement('canvas');
    cv.width = cv.height = GROUND_PX;
    const ctx = cv.getContext('2d');
    const k = GROUND_PX / L.size;
    if (ctx) {
      const cells = deployCells(L);
      ctx.fillStyle = 'rgba(255,250,225,.34)';
      for (let x = 0; x < L.size; x++) for (let z = 0; z < L.size; z++) if (cells[x * L.size + z]) ctx.fillRect(x * k, z * k, k, k);
      // Feine Linien zwischen den Feldern, damit man die Fläche besser erkennt
      ctx.strokeStyle = 'rgba(255,255,255,.22)';
      ctx.lineWidth = 1;
      for (let x = 0; x < L.size; x++) {
        for (let z = 0; z < L.size; z++) if (cells[x * L.size + z]) ctx.strokeRect(x * k + 0.5, z * k + 0.5, k - 1, k - 1);
      }
      const r = L.core;
      ctx.fillStyle = 'rgba(176,65,62,.16)';
      ctx.fillRect((r.x0 - 1) * k, (r.z0 - 1) * k, (r.x1 - r.x0 + 3) * k, (r.z1 - r.z0 + 3) * k);
      ctx.strokeStyle = 'rgba(155,44,34,.85)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 7]);
      ctx.strokeRect((r.x0 - 1) * k, (r.z0 - 1) * k, (r.x1 - r.x0 + 3) * k, (r.z1 - r.z0 + 3) * k);
    }
    const tex = new CanvasTexture(cv);
    tex.colorSpace = SRGBColorSpace;
    const m = new Mesh(new PlaneGeometry(L.size, L.size), new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.02;
    m.renderOrder = 1;
    return m;
  }

  /** Aufstellen ein- oder ausschalten */
  setDeploy(on: boolean): void {
    this.deploying = on;
    const e = this.current;
    if (on && e && !e.overlay) {
      e.overlay = this.paintOverlay(e.layout);
      e.group.add(e.overlay);
    }
    if (e?.overlay) e.overlay.visible = on;
    if (!on) this.setPlaced([]);
  }

  /** Eigene Figuren an ihre Plätze stellen (fehlende kommen dazu, entfernte verschwinden) */
  setPlaced(list: PlacedTroop[], rams: PlacedRam[] = []): void {
    const L = this.current?.layout;
    const keep = new Set<number>();
    const all = [...list, ...rams.map((r) => ({ soldier: r.id, x: r.x, z: r.z, ram: true }))] as (PlacedTroop & { ram?: boolean })[];
    for (const t of all) {
      keep.add(t.soldier);
      const key = t.ram ? 'ram' : `${t.kind}${t.rank}${t.horse ?? ''}${t.ladder ? 'L' : ''}`;
      let entry = this.troopFigs.get(t.soldier);
      if (entry && entry.key !== key) {
        this.troopGroup.remove(entry.fig.root);
        entry = undefined;
      }
      if (!entry) {
        const fig = t.ram ? ramFigure() : makeTroop(t.kind, t.rank, t.horse);
        if (t.ladder) fig.root.add(makeCarriedLadder());
        const hit = new Mesh(t.ram ? ramHitGeo : hitGeo, hitMat);
        hit.visible = false;
        hit.position.y = 0.45;
        fig.root.add(hit);
        fig.root.traverse((o) => (o.userData.troop = t.soldier));
        this.troopGroup.add(fig.root);
        entry = { fig, key };
        this.troopFigs.set(t.soldier, entry);
      }
      const p = this.world(t.x, t.z);
      entry.fig.root.position.set(p.x, 0, p.z);
      // Alle schauen zum Ort hin
      if (L) {
        const c = this.world((L.core.x0 + L.core.x1 + 1) / 2, (L.core.z0 + L.core.z1 + 1) / 2);
        entry.fig.root.rotation.y = Math.atan2(c.x - p.x, c.z - p.z);
      }
    }
    for (const [id, entry] of this.troopFigs) {
      if (keep.has(id)) continue;
      this.troopGroup.remove(entry.fig.root);
      this.troopFigs.delete(id);
    }
  }

  /** Aufgestellter Soldat unter dem Strahl, oder null */
  pickPlaced(ray: Raycaster): number | null {
    const hit = ray.intersectObjects(this.troopGroup.children, true)[0];
    const id = hit?.object.userData.troop as number | undefined;
    return id ?? null;
  }

  /** Rasterfeld (Kommazahl) unter dem Strahl, oder null außerhalb des Plans */
  groundAt(ray: Raycaster): { x: number; z: number } | null {
    const L = this.current?.layout;
    const p = new Vector3();
    if (!L || !ray.ray.intersectPlane(this.groundPlane, p)) return null;
    const x = p.x + L.size / 2;
    const z = p.z + L.size / 2;
    return x >= 0 && z >= 0 && x < L.size && z < L.size ? { x, z } : null;
  }

  /* ---------------- Kampf ---------------- */

  /** Läuft gerade ein Kampf in dieser Ansicht? */
  get fighting(): boolean {
    return !!this.fight;
  }

  /** Einen Kampf abspielen; ist er schon eine Weile im Gange, wird schnell vorgespult */
  startFight(data: BattleData, now: number): void {
    const e = this.current;
    if (!e || e.layout.id !== data.place) return;
    if (this.fight) this.endFight();
    this.setDeploy(false);
    const rams = data.rams ?? [];
    const sim = new BattleSim(e.layout, data.troops, data.seed, rams);
    const group = new Group();
    this.scene.add(group);
    const views: FighterView[] = [];
    // Erst die Truppen, dann die Rammböcke, dann die Verteidiger
    const nAttackers = data.troops.length + rams.length;
    for (const f of sim.fighters) {
      let fig: SiteFigure;
      let carry: Object3D | undefined;
      let ram: RamModel | undefined;
      if (f.kind === 'rammbock') {
        const r = ramFigure();
        fig = r;
        ram = r.ram;
        group.add(fig.root);
      } else if (f.side === 'a') {
        fig = makeTroop(f.kind as TroopKind, f.rank, f.horse);
        if (f.ladder) {
          carry = makeCarriedLadder();
          fig.root.add(carry);
        }
        group.add(fig.root);
      } else {
        fig = e.units[f.id - nAttackers].fig;
        fig.body.rotation.y = 0;
      }
      const bar = makeBar(f.side === 'a');
      group.add(bar.root);
      views.push({ f, fig, bar, px: f.x, pz: f.z, rot: f.rot, carry, ram, roll: 0 });
    }
    const wallCells = new Map<number, number>();
    sim.walls.forEach((w, i) => wallCells.set(w.x * e.layout.size + w.z, i));
    this.fight = {
      data,
      sim,
      group,
      views,
      arrows: new Map(),
      pool: [],
      towerFall: sim.towers.map(() => -1),
      towerDown: sim.towers.map(() => false),
      towerBars: sim.towers.map(() => {
        const b = makeBar(false);
        group.add(b.root);
        return b;
      }),
      wallBars: new Map(),
      ladders: new Map(),
      wallCells,
    };
    this.advance(now);
  }

  /** Kampf bis zum Ende vorspulen (zum Beispiel, wenn er übersprungen wird) */
  finishFight(): void {
    const F = this.fight;
    if (!F) return;
    let n = 0;
    while (!F.sim.done && n++ < 10000) this.stepSim(false);
    this.render(F.sim.time, 1);
  }

  /** Kampf beenden: Der verwüstete Ort wird beim nächsten Ansehen neu aufgebaut */
  endFight(): void {
    const F = this.fight;
    if (!F) return;
    this.scene.remove(F.group);
    for (const fx of this.effects) this.scene.remove(fx.mesh);
    this.effects.length = 0;
    this.fight = null;
    const e = this.sites.get(F.data.place);
    if (e) {
      this.sites.delete(F.data.place);
      e.ground.dispose();
      const overlay = e.overlay?.material;
      if (overlay instanceof MeshBasicMaterial) overlay.map?.dispose();
    }
  }

  /** Wie es im Kampf steht */
  fightStatus(): FightStatus | null {
    const F = this.fight;
    if (!F) return null;
    const s = F.sim;
    const own = F.views.filter((v) => v.f.side === 'a' && v.f.kind !== 'rammbock');
    const foes = F.views.filter((v) => v.f.side === 'd');
    return {
      own: own.filter((v) => !v.f.dead).length,
      ownTotal: own.length,
      foes: foes.filter((v) => !v.f.dead).length,
      foesTotal: foes.length,
      towers: s.towersLeft(),
      towersTotal: s.towers.length,
      seconds: s.time,
      done: s.done,
    };
  }

  /** Simulation bis zur Zeit von now weiterrechnen und zeigen */
  private advance(now: number): void {
    const F = this.fight;
    if (!F) return;
    const t = Math.max(0, (now - F.data.start) / 1000);
    let n = 0;
    while (!F.sim.done && F.sim.time + STEP <= t && n++ < 10000) this.stepSim(t - F.sim.time < 0.6);
    const alpha = F.sim.done ? 1 : Math.max(0, Math.min(1, (t - F.sim.time) / STEP));
    this.render(F.sim.done ? F.sim.time + Math.max(0, t - F.sim.time) : F.sim.time - STEP + alpha * STEP, alpha);
  }

  /** Ein Schritt; live = mit Staub und Hinweisen (beim Vorspulen ohne) */
  private stepSim(live: boolean): void {
    const F = this.fight!;
    for (const v of F.views) {
      v.px = v.f.x;
      v.pz = v.f.z;
    }
    F.sim.step();
    const e = this.current!;
    const stone = e.layout.wall === 'stein';
    for (const ev of F.sim.events) {
      if (ev.type === 'wall') {
        F.wallBars.get(ev.i)?.root.removeFromParent();
        F.wallBars.delete(ev.i);
        // Die Leiter fällt mit
        F.ladders.get(ev.i)?.removeFromParent();
        F.ladders.delete(ev.i);
        const w = F.sim.walls[ev.i];
        if (w?.gate) {
          // Ein Torflügel bricht heraus
          const door = e.doors[ev.i - e.layout.walls.length];
          if (door) door.visible = false;
          const p = this.world(w.x + 0.5, w.z + 0.5);
          const debris = makeDebris(false, this.rnd);
          debris.position.set(p.x, 0, p.z);
          e.group.add(debris);
          if (live) this.burst(p.x, p.z, '#6B4A2F', 10);
          continue;
        }
        const obj = e.walls[ev.i];
        if (!obj) continue;
        obj.visible = false;
        const debris = makeDebris(stone, this.rnd);
        debris.position.copy(obj.position);
        e.group.add(debris);
        if (live) this.burst(obj.position.x, obj.position.z, stone ? '#8A847A' : '#7A5233', 8);
      } else if (ev.type === 'ladder') {
        this.leanLadder(ev.i, stone);
      } else if (live && ev.type === 'ram') {
        const p = this.world(ev.x, ev.z);
        this.burst(p.x, p.z, stone ? '#8A847A' : '#7A5233', 5);
        this.puff(p.x, 0.15, p.z, 0.8);
      } else if (ev.type === 'tower') {
        F.towerFall[ev.i] = F.sim.time;
        if (!live) this.dropTower(ev.i);
        else {
          const obj = e.towers[ev.i];
          if (obj) this.burst(obj.position.x, obj.position.z, stone ? '#8A847A' : '#7A5233', 6);
        }
      } else if (live && ev.type === 'hit') {
        const p = this.world(ev.x, ev.z);
        this.puff(p.x, 0.3, p.z, 0.5);
      } else if (live && ev.type === 'die') {
        const f = F.sim.fighters[ev.id];
        if (f) {
          const p = this.world(f.x, f.z);
          this.puff(p.x, 0.1, p.z, 0.9);
        }
      } else if (live && ev.type === 'horn') this.onHorn();
    }
  }

  /** Eine Sturmleiter lehnt an der Mauer: unten dort, wo der Krieger stand, oben auf der Mauerkrone */
  private leanLadder(i: number, stone: boolean): void {
    const F = this.fight!;
    const w = F.sim.walls[i];
    if (!w?.ladder || F.ladders.has(i)) return;
    const top = this.world(w.x + 0.5, w.z + 0.5);
    const from = this.world(w.ladder.x, w.ladder.z);
    let dx = top.x - from.x;
    let dz = top.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    // Unten etwa einen halben Schritt vor der Mauer, oben an ihrer Krone
    const h = stone ? 0.95 : 0.9;
    const run = 0.45;
    const len = Math.hypot(h, run);
    const g = new Group();
    g.position.set(top.x - dx * (run + 0.15), 0, top.z - dz * (run + 0.15));
    g.rotation.y = Math.atan2(dx, dz);
    const ladder = makeLadder(len);
    ladder.rotation.x = Math.atan2(run, h);
    g.add(ladder);
    F.group.add(g);
    F.ladders.set(i, g);
  }

  /** Ein Turm liegt in Trümmern */
  private dropTower(i: number): void {
    const F = this.fight!;
    const e = this.current!;
    const obj = e.towers[i];
    F.towerDown[i] = true;
    F.towerBars[i].root.visible = false;
    if (!obj) return;
    obj.visible = false;
    const debris = makeDebris(e.layout.wall === 'stein', this.rnd);
    debris.scale.setScalar(1.4);
    debris.position.copy(obj.position);
    e.group.add(debris);
  }

  /** Alles an seinen Platz: t = gezeigte Kampfzeit, alpha = Überblendung zwischen zwei Schritten */
  private render(t: number, alpha: number): void {
    const F = this.fight!;
    const e = this.current!;
    const sim = F.sim;
    const stone = e.layout.wall === 'stein';
    const towerY = TOWER_TOP[stone ? 'stein' : 'holz'];
    const q = this.camera.quaternion;
    const pos = (v: FighterView) => this.world(v.px + (v.f.x - v.px) * alpha, v.pz + (v.f.z - v.pz) * alpha);

    for (const v of F.views) {
      const { f, fig, bar } = v;
      const p = pos(v);
      const onTower = f.tower >= 0;
      if (v.carry) v.carry.visible = f.ladder;
      if (v.ram) {
        this.renderRam(v, p, t, sim.done, q);
        continue;
      }
      if (f.dead) {
        bar.root.visible = false;
        const k = t - f.diedAt;
        if (k > 3.6) {
          fig.root.visible = false;
          continue;
        }
        fig.root.visible = true;
        const fall = Math.min(1, Math.max(0, k) / 0.35);
        const animal = f.kind === 'wolf' || f.kind === 'baer';
        fig.body.rotation.set(animal ? 0 : -fall * 1.45, 0, animal ? fall * 1.5 : 0);
        fig.body.position.set(0, 0, 0);
        // Wer oben auf dem Turm stand, stürzt mit ihm hinab
        const y = onTower ? towerY * Math.max(0, 1 - Math.max(0, k) / 0.4) : 0;
        fig.root.position.set(p.x, y - Math.max(0, k - 2.4) * 0.35, p.z);
        if (fig.bow) aimArcher(fig.bow, 0, 0, false);
        continue;
      }
      fig.root.visible = true;
      fig.root.position.set(p.x, onTower ? towerY : this.climbY(v, alpha, stone), p.z);
      // Weich in die neue Richtung drehen
      let d = f.rot - v.rot;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      v.rot += d * 0.25;
      fig.root.rotation.y = v.rot;
      fig.body.rotation.set(0, 0, 0);
      const since = f.struck >= 0 ? t - f.struck : 99;
      const bob = f.moving ? Math.abs(Math.sin(t * 10 + f.id)) * 0.035 : 0;
      // Nach dem Sieg jubeln die Überlebenden
      const cheer = sim.done && (sim.won ? f.side === 'a' : f.side === 'd') ? Math.abs(Math.sin(t * 6 + f.id)) * 0.09 : 0;
      fig.body.position.set(0, bob + cheer, 0);
      if (fig.horse) gallop(fig.horse, t * 1000, f.moving && !f.dead ? 1 : 0);
      if (fig.bow) {
        const ready = f.alert && !f.moving && !sim.done;
        const pull = ready ? Math.max(0, Math.min(1, 1 - f.cool / f.s.every)) : 0;
        aimArcher(fig.bow, ready ? 1 : 0, since < 0.2 ? 0 : pull, ready && since >= 0.2);
      } else if (fig.arm) {
        // Schwert: kurz vor dem Hieb ausholen, dann schnell zuschlagen
        let a = f.moving ? -0.3 + Math.sin(t * 10 + f.id) * 0.3 : -0.35;
        if (since < 0.3) a = -2.6 + 2.25 * (since / 0.3);
        else if (f.alert && !f.moving && f.cool < 0.35 && !sim.done) a = -0.35 - 2.25 * (1 - f.cool / 0.35);
        if (cheer) a = -2.8;
        fig.arm.rotation.x = a;
      } else if (since < 0.3) {
        // Räuber und Tiere: ein Satz nach vorne
        fig.body.position.z = Math.sin((since / 0.3) * Math.PI) * 0.12;
      }
      // Lebensbalken: eigene immer, Verteidiger erst, wenn sie kämpfen oder verletzt sind
      bar.root.visible = !sim.done && (f.side === 'a' || f.alert || f.hp < f.s.hp);
      if (bar.root.visible) {
        setBar(bar, f.hp / f.s.hp);
        const s = fig.root.scale.x;
        bar.root.position.set(p.x, fig.root.position.y + (BAR_Y[f.kind] ?? 0.78 * s), p.z);
        bar.root.quaternion.copy(q);
      }
    }

    // Türme: wanken und stürzen, danach liegen Trümmer
    sim.towers.forEach((tw, i) => {
      const obj = e.towers[i];
      const bar = F.towerBars[i];
      if (!obj) return;
      if (F.towerFall[i] >= 0 && !F.towerDown[i]) {
        const k = (t - F.towerFall[i]) / 0.8;
        if (k >= 1) this.dropTower(i);
        else {
          obj.rotation.z = k * k * 1.2;
          obj.position.y = -k * 0.5;
        }
      }
      bar.root.visible = !tw.dead && tw.hp < tw.max;
      if (bar.root.visible) {
        setBar(bar, tw.hp / tw.max);
        bar.root.position.set(obj.position.x, towerY + 1.25, obj.position.z);
        bar.root.quaternion.copy(q);
      }
    });

    // Mauern: Balken nur, solange jemand auf sie einschlägt
    sim.walls.forEach((w, i) => {
      if (w.dead || w.hp >= w.max) return;
      let bar = F.wallBars.get(i);
      if (!bar) {
        bar = makeBar(false);
        F.group.add(bar.root);
        F.wallBars.set(i, bar);
      }
      const at = this.world(w.x + 0.5, w.z + 0.5);
      bar.root.visible = true;
      setBar(bar, w.hp / w.max);
      bar.root.position.set(at.x, w.gate ? 1.75 : 1.25, at.z);
      bar.root.quaternion.copy(q);
    });

    this.renderArrows(t, towerY, pos);
  }

  /** Höhe eines Kriegers, der über eine Leiter auf die Mauer steigt: in der Mitte des Mauerfeldes ganz oben */
  private climbY(v: FighterView, alpha: number, stone: boolean): number {
    const F = this.fight!;
    if (v.f.side !== 'a') return 0;
    const gx = v.px + (v.f.x - v.px) * alpha;
    const gz = v.pz + (v.f.z - v.pz) * alpha;
    const cx = Math.floor(gx);
    const cz = Math.floor(gz);
    const i = F.wallCells.get(cx * F.sim.n + cz);
    if (i === undefined || F.sim.walls[i].dead) return 0;
    const edge = Math.max(Math.abs(gx - cx - 0.5), Math.abs(gz - cz - 0.5));
    return (stone ? 0.82 : 0.6) * Math.max(0, Math.min(1, (0.5 - edge) / 0.3));
  }

  /** Rammbock: rollt mit drehenden Rädern, holt aus und stößt zu; zerbrochen kippt er zur Seite */
  private renderRam(v: FighterView, p: { x: number; z: number }, t: number, done: boolean, q: Quaternion): void {
    const { f, fig, bar } = v;
    const ram = v.ram!;
    fig.root.visible = true;
    fig.root.position.set(p.x, 0, p.z);
    let d = f.rot - v.rot;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    v.rot += d * 0.15;
    fig.root.rotation.y = v.rot;
    if (f.dead) {
      bar.root.visible = false;
      const fall = Math.min(1, Math.max(0, t - f.diedAt) / 0.5);
      ram.body.rotation.z = fall * 0.5;
      ram.body.position.y = -fall * 0.12;
      return;
    }
    // Räder drehen sich mit dem gerollten Weg
    if (f.moving) v.roll += 0.06;
    for (const w of ram.wheels) w.rotation.x = v.roll * 4;
    // Stoß: schnell nach vorne, dann langsam zurück zum Ausholen
    const since = f.struck >= 0 ? t - f.struck : 99;
    ram.log.position.z = since < 0.12 ? -0.16 + (since / 0.12) * 0.3 : Math.max(-0.16, 0.14 - (since - 0.12) * 0.25);
    bar.root.visible = !done;
    if (bar.root.visible) {
      setBar(bar, f.hp / f.s.hp);
      bar.root.position.set(p.x, 0.95, p.z);
      bar.root.quaternion.copy(q);
    }
  }

  /** Pfeile im Flug: im Bogen zum Ziel, das sich unterwegs noch bewegen darf */
  private renderArrows(t: number, towerY: number, pos: (v: FighterView) => { x: number; z: number }): void {
    const F = this.fight!;
    const e = this.current!;
    const live = new Set<Arrow>();
    for (const a of F.sim.arrows) {
      live.add(a);
      let m = F.arrows.get(a);
      if (!m) {
        m = F.pool.pop() ?? makeArrow();
        F.group.add(m);
        F.arrows.set(a, m);
      }
      const s = this.world(a.x0, a.z0);
      let end = this.world(a.x1, a.z1);
      let ey = 0.32;
      if (a.tower) {
        const obj = e.towers[a.target];
        if (obj) end = { x: obj.position.x, z: obj.position.z };
        ey = towerY * 0.8;
      } else {
        const v = F.views[a.target];
        if (v && !v.f.dead) {
          end = pos(v);
          if (v.f.tower >= 0) ey = towerY + 0.32;
        }
      }
      const sy = a.high ? towerY + 0.35 : 0.36;
      const fr = Math.max(0, Math.min(1, (t - a.t0) / Math.max(0.01, a.t1 - a.t0)));
      const dist = Math.hypot(end.x - s.x, end.z - s.z);
      const h = 0.12 + dist * 0.1;
      const x = s.x + (end.x - s.x) * fr;
      const z = s.z + (end.z - s.z) * fr;
      const y = sy + (ey - sy) * fr + Math.sin(fr * Math.PI) * h;
      m.visible = true;
      m.position.set(x, y, z);
      // Flugrichtung: Ableitung der Bahn
      const dy = ey - sy + Math.cos(fr * Math.PI) * Math.PI * h;
      m.lookAt(x + (end.x - s.x), y + dy, z + (end.z - s.z));
    }
    for (const [a, m] of F.arrows) {
      if (live.has(a)) continue;
      m.visible = false;
      F.arrows.delete(a);
      F.pool.push(m);
    }
  }

  /* ---------------- Staub und Splitter ---------------- */

  private puff(x: number, y: number, z: number, size: number): void {
    const mesh = new Mesh(smokeGeometry(), dustMaterial);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(size);
    this.scene.add(mesh);
    this.effects.push({ mesh, vel: new Vector3((Math.random() - 0.5) * 0.3, 0.5, (Math.random() - 0.5) * 0.3), age: 0, life: 0.7, puff: true });
  }

  /** Eine Mauer oder ein Turm bricht: Splitter fliegen, Staub steigt auf */
  private burst(x: number, z: number, color: string, n: number): void {
    for (let i = 0; i < n; i++) {
      const mesh = part(box(0.07, 0.07, 0.07), color, x, 0.5, z);
      this.scene.add(mesh);
      const a = Math.random() * Math.PI * 2;
      this.effects.push({ mesh, vel: new Vector3(Math.cos(a) * 1.2, 1.8 + Math.random() * 1.2, Math.sin(a) * 1.2), age: 0, life: 0.8, puff: false });
    }
    for (let i = 0; i < 4; i++) this.puff(x + (Math.random() - 0.5) * 0.8, 0.3, z + (Math.random() - 0.5) * 0.8, 1.6);
  }

  private updateEffects(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      if (fx.age >= fx.life) {
        this.scene.remove(fx.mesh);
        this.effects.splice(i, 1);
        continue;
      }
      if (fx.puff) {
        fx.mesh.position.addScaledVector(fx.vel, dt);
        const k = fx.age / fx.life;
        fx.mesh.scale.multiplyScalar(1 + dt * 1.4 * (1 - k));
        if (k > 0.6) fx.mesh.scale.multiplyScalar(1 - dt * 3);
      } else {
        fx.vel.y -= 9 * dt;
        fx.mesh.position.addScaledVector(fx.vel, dt);
        if (fx.mesh.position.y < 0.035) {
          fx.mesh.position.y = 0.035;
          fx.vel.set(0, 0, 0);
        }
      }
    }
  }

  /* ---------------- Jedes Bild ---------------- */

  /** Fahnen, Feuer, Glitzern, die Wachen auf Streife oder der laufende Kampf */
  update(now: number): void {
    // Der Nebel rückt mit der Kamera weg, damit der Ort auch von weiter oben klar bleibt
    const fog = this.scene.fog;
    if (fog instanceof Fog) {
      const d = this.camera.position.y / CAMERA_SIN;
      fog.near = Math.max(FOG_NEAR, d + 4);
      fog.far = Math.max(FOG_FAR, d + 36);
    }
    const e = this.current;
    const dt = this.lastNow ? Math.min(0.1, Math.max(0, (now - this.lastNow) / 1000)) : 0;
    this.lastNow = now;
    if (!e) return;
    const t = now / 1000;
    e.anim.flags.forEach((f, i) => (f.rotation.y = Math.sin(t * 1.7 + i) * 0.3));
    e.anim.fires.forEach((f, i) => {
      f.scale.y = 1 + Math.sin(t * 13 + i * 2) * 0.22;
      f.scale.x = f.scale.z = 1 + Math.sin(t * 9 + i) * 0.1;
    });
    [...e.anim.glints, ...this.spoilAnim.glints].forEach((g, i) => {
      const s = Math.max(0, Math.sin(t * 2.2 + i * 1.7));
      g.scale.setScalar(0.4 + s * 1.2);
      g.rotation.y = t * 2;
    });
    if (this.fight) this.advance(now);
    else for (const u of e.units) this.animateUnit(u, t);
    // Über einem besiegten Ort steigt langsam Rauch auf
    e.smoke.forEach((s, j) => {
      s.puffs.forEach((m, k) => {
        const a = (t / SMOKE_RISE_S + k / SMOKE_PUFFS + j * 0.37) % 1;
        m.position.set(s.x + Math.sin(a * 3 + j + k) * 0.12 + a * 0.35, s.y + a * 1.8, s.z + Math.cos(a * 2 + k) * 0.08);
        m.scale.setScalar(0.7 + a * 2.4);
        (m.material as MeshLambertMaterial).opacity = 0.55 * Math.min(1, a * 5) * (1 - a);
      });
    });
    // Aufgestellte Truppen warten ungeduldig
    if (this.deploying) {
      for (const [id, { fig }] of this.troopFigs) fig.body.position.y = Math.abs(Math.sin(t * 2.4 + id)) * 0.012;
    }
    this.updateEffects(dt);
  }

  private animateUnit(e: UnitEntry, t: number): void {
    const { u, fig } = e;
    const a = this.world(u.x, u.z);
    if (!u.patrol) {
      // Stehen und sich umschauen; Bogenschützen auf den Türmen halten Ausschau
      fig.body.rotation.y = Math.sin(t * 0.5 + e.phase) * (u.onTower ? 0.6 : 0.2);
      fig.body.position.y = Math.abs(Math.sin(t * 1.2 + e.phase)) * 0.008;
      return;
    }
    const b = this.world(u.patrol.x, u.patrol.z);
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const walk = dist / (u.kind === 'baer' ? WALK_SPEED * 0.6 : WALK_SPEED);
    const cycle = 2 * (walk + PAUSE_S);
    const c = (t + e.phase * 3) % cycle;
    let f: number;
    let dir: number;
    let moving = false;
    if (c < walk) {
      f = c / walk;
      dir = 1;
      moving = true;
    } else if (c < walk + PAUSE_S) {
      f = 1;
      dir = -1;
    } else if (c < 2 * walk + PAUSE_S) {
      f = 1 - (c - walk - PAUSE_S) / walk;
      dir = -1;
      moving = true;
    } else {
      f = 0;
      dir = 1;
    }
    fig.root.position.set(a.x + (b.x - a.x) * f, e.y, a.z + (b.z - a.z) * f);
    fig.root.rotation.y = Math.atan2((b.x - a.x) * dir, (b.z - a.z) * dir);
    fig.body.rotation.y = 0;
    fig.body.position.y = moving ? Math.abs(Math.sin(t * 9 + e.phase)) * 0.035 : 0;
  }

  /* ---------------- Beute nach einem Sieg ---------------- */

  /** Die Haufen Beute zeigen, die am Ort liegen (baut nur neu, wenn sich etwas geändert hat) */
  setSpoils(list: SpoilPile[]): void {
    const key = `${this.current?.layout.id ?? ''}|${list.map((q) => `${q.k}${q.x},${q.z}`).join(';')}`;
    if (key === this.spoilKey) return;
    this.spoilKey = key;
    this.spoilGroup.clear();
    this.spoilAnim.glints.length = 0;
    list.forEach((q, i) => {
      const m = makeSpoil(q.k, Math.round(q.x * 7 + q.z * 13), this.spoilAnim);
      const p = this.world(q.x, q.z);
      m.position.set(p.x, 0, p.z);
      m.rotation.y = (((q.x * 3.7 + q.z * 1.3) % 1) + 1) * Math.PI;
      const hit = new Mesh(spoilHitGeo, hitMat);
      hit.visible = false;
      hit.position.y = 0.3;
      m.add(hit);
      m.traverse((o) => (o.userData.spoil = i));
      this.spoilGroup.add(m);
    });
  }

  /** Welcher Haufen Beute liegt unter dem Strahl? (Nummer in der Liste oder null) */
  pickSpoil(ray: Raycaster): number | null {
    const hit = ray.intersectObjects(this.spoilGroup.children, true)[0];
    const i = hit?.object.userData.spoil;
    return typeof i === 'number' ? i : null;
  }

  /** Über der Mitte aller Haufen (für das Schild „Einsammeln“); null ohne Beute */
  spoilAnchor(): Vec3 | null {
    const list = this.spoilGroup.children;
    if (!list.length) return null;
    let x = 0;
    let z = 0;
    for (const o of list) {
      x += o.position.x;
      z += o.position.z;
    }
    return { x: x / list.length, y: 0.95, z: z / list.length };
  }

  /** Ein Haufen wurde eingesammelt: Es glitzert und staubt; liefert den Punkt für die aufsteigende Zahl */
  spoilFx(x: number, z: number, k: ResKey): Vec3 {
    const p = this.world(x, z);
    this.burst(p.x, p.z, SPOIL_FX[k], k === 'gold' ? 14 : 8);
    return { x: p.x, y: 0.7, z: p.z };
  }

  /** Was liegt unter einem Strahl? */
  pick(ray: Raycaster): SitePick | null {
    const e = this.current;
    if (!e) return null;
    const hit = ray.intersectObjects(e.pickables, true).find((h) => isShown(h.object));
    return (hit?.object.userData.sitePick as SitePick | undefined) ?? null;
  }

  /** Über dem Kopf des Jarls oder Räuberhauptmanns (für sein Namensschild); null, wenn er gefallen ist */
  leaderAnchor(): Vec3 | null {
    const l = this.current?.leader;
    if (!l) return null;
    const F = this.fight;
    if (F) {
      const v = F.views.find((w) => w.fig === l.fig);
      if (v?.f.dead) return null;
    }
    const p = l.fig.root.position;
    return { x: p.x, y: p.y + (F ? 1.25 : 1.05), z: p.z };
  }

  /** Über dem Vorratslager oder dem Beutehaufen */
  lootAnchor(): Vec3 | null {
    return this.current?.loot ?? null;
  }
}

/** Ist ein Objekt samt aller Eltern sichtbar? (Unsichtbare Trefferkörper zählen als sichtbar) */
function isShown(o: Object3D | null): boolean {
  let first = true;
  while (o) {
    if (!o.visible && !(first && o instanceof Mesh && o.geometry === hitGeo)) return false;
    first = false;
    o = o.parent;
  }
  return true;
}
