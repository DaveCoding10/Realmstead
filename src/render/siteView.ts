/*
 * Ein fremder Ort aus der Nähe: Dorf, Räuberlager oder Tierhöhle mit allen Verteidigern.
 * Eigene Szene und Kamera, der Renderer ist derselbe wie im Dorf. Jeder Ort wird beim ersten
 * Ansehen aufgebaut und danach wiederverwendet. Die Ansicht ändert den Spielstand nie.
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
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  type Object3D,
  type Raycaster,
} from 'three';
import { SITE, placeById, type DefenderKind } from '../game/config';
import { mulberry32 } from '../game/rng';
import { createSite, type SiteLayout, type SiteThing, type SiteUnit } from '../game/sites';
import type { Vec3 } from '../game/types';
import { COLORS, cone, makeRock, makeTree, part } from './models';
import { TOWER_TOP, makeDefender, makeGate, makeSiteBuilding, makeWallPiece, type SiteAnim, type SiteFigure } from './siteModels';

/** Was unter dem Finger liegt */
export type SitePick = { kind: 'building'; thing: SiteThing } | { kind: 'unit'; unit: Exclude<DefenderKind, 'turm'> };

const GROUND_PX = 512;
/** Gehtempo der Wachen (Felder pro Sekunde) und Pause an jedem Ende */
const WALK_SPEED = 0.55;
const PAUSE_S = 1.6;
/** Unsichtbarer, etwas größerer Körper um jede Figur: So trifft man sie auch auf dem Handy */
const hitGeo = new CylinderGeometry(0.34, 0.34, 0.9, 6);
const hitMat = new MeshBasicMaterial();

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
}

export class SiteView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 1, 0.5, 140);
  private readonly sites = new Map<string, SiteEntry>();
  private current: SiteEntry | null = null;

  constructor() {
    const s = this.scene;
    s.background = new Color(COLORS.background);
    s.fog = new Fog(COLORS.background, 30, 62);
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
  }

  /** Den Plan eines Ortes zeigen; null, wenn man ihn nicht ansehen kann */
  show(id: string): SiteLayout | null {
    let entry = this.sites.get(id);
    if (!entry) {
      const layout = createSite(id);
      if (!layout) return null;
      entry = this.build(layout);
      this.sites.set(id, entry);
    }
    if (this.current) this.scene.remove(this.current.group);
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

  private build(L: SiteLayout): SiteEntry {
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
    const ground = new Mesh(new PlaneGeometry(L.size, L.size), new MeshLambertMaterial({ map: this.paintGround(L) }));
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
    for (const b of L.buildings) {
      const m = makeSiteBuilding(b.kind, L.id, stone, level, anim, b.kind === 'zelt' ? tents++ : 0);
      const p = this.world(b.x + b.w / 2, b.z + b.h / 2);
      m.position.set(p.x, 0, p.z);
      tag(m, { kind: 'building', thing: b.kind });
      group.add(m);
      if (b.kind === 'lager' || (b.kind === 'beute' && !loot)) loot = { x: p.x, y: b.kind === 'lager' ? 1.35 : 0.95, z: p.z };
    }

    // Palisade und Mauer: Jedes Stück läuft in die Richtung seiner Nachbarn
    const solid = new Set<string>();
    for (const w of L.walls) solid.add(`${w.x},${w.z}`);
    for (const b of L.buildings) if (b.kind === 'turm') solid.add(`${b.x},${b.z}`);
    if (L.gate) for (let x = L.gate.x; x < L.gate.x + L.gate.w; x++) solid.add(`${x},${L.gate.z}`);
    for (const w of L.walls) {
      const alongX = solid.has(`${w.x - 1},${w.z}`) || solid.has(`${w.x + 1},${w.z}`);
      const alongZ = solid.has(`${w.x},${w.z - 1}`) || solid.has(`${w.x},${w.z + 1}`);
      const m = makeWallPiece(stone, alongX || !alongZ, alongZ);
      const p = this.world(w.x + 0.5, w.z + 0.5);
      m.position.set(p.x, 0, p.z);
      group.add(m);
    }
    if (L.gate) {
      const m = makeGate(stone);
      const p = this.world(L.gate.x + L.gate.w / 2, L.gate.z + 0.5);
      m.position.set(p.x, 0, p.z);
      group.add(m);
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
      if (u.kind === 'jarl' || u.kind === 'hauptmann') leader = e;
    });
    return { layout: L, group, anim, units, pickables, leader, loot };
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

  /** Fahnen, Feuer, Glitzern und die Wachen, die auf und ab gehen */
  update(now: number): void {
    const e = this.current;
    if (!e) return;
    const t = now / 1000;
    e.anim.flags.forEach((f, i) => (f.rotation.y = Math.sin(t * 1.7 + i) * 0.3));
    e.anim.fires.forEach((f, i) => {
      f.scale.y = 1 + Math.sin(t * 13 + i * 2) * 0.22;
      f.scale.x = f.scale.z = 1 + Math.sin(t * 9 + i) * 0.1;
    });
    e.anim.glints.forEach((g, i) => {
      const s = Math.max(0, Math.sin(t * 2.2 + i * 1.7));
      g.scale.setScalar(0.4 + s * 1.2);
      g.rotation.y = t * 2;
    });
    for (const u of e.units) this.animateUnit(u, t);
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

  /** Was liegt unter einem Strahl? */
  pick(ray: Raycaster): SitePick | null {
    const e = this.current;
    if (!e) return null;
    const hit = ray.intersectObjects(e.pickables, true)[0];
    return (hit?.object.userData.sitePick as SitePick | undefined) ?? null;
  }

  /** Über dem Kopf des Jarls oder Räuberhauptmanns (für sein Namensschild) */
  leaderAnchor(): Vec3 | null {
    const l = this.current?.leader;
    if (!l) return null;
    const p = l.fig.root.position;
    return { x: p.x, y: p.y + 1.05, z: p.z };
  }

  /** Über dem Vorratslager oder dem Beutehaufen */
  lootAnchor(): Vec3 | null {
    return this.current?.loot ?? null;
  }
}
