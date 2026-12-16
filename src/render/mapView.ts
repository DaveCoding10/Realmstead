/*
 * 3D-Ansicht der Weltkarte: Landschaft, Orte, Nebel über dem Unerkundeten und der Kundschafter.
 * Die Weltkarte hat eine eigene Szene und Kamera; der Renderer ist derselbe wie im Dorf.
 * Sie liest nur den Spielstand und ändert ihn nie.
 */
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  type BufferGeometry,
  type Raycaster,
  type Vector3,
} from 'three';
import { HOME_PLACE, PLACES, WORLD_MAP } from '../game/config';
import type { Game } from '../game/game';
import { mulberry32 } from '../game/rng';
import type { Strip, Vec2, Vec3 } from '../game/types';
import { createWorldMap, inStrips, pointAlong, routeLength, type WorldMapData } from '../game/worldmap';
import { makePlace, makeScout, makeTargetPin, makeWrangler, type PlaceModel } from './mapModels';
import { COLORS, box, cone, cyl, gallop, ico, mat, part, showHorseLevel } from './models';

/** Höhe der Nebeldecke über dem Boden */
const FOG_Y = 0.42;
/** Breite der Nebeldecke: reicht weit über den Kartenrand hinaus */
const FOG_SPAN = 100;
const FOG_PX = 1024;
const GROUND_PX = 1024;
/** So breit ist der weiche Rand des Nebels (Karten-Einheiten) */
const FOG_SOFT = 1.3;
const CLOUD = '#E9E1CE';
/** Dauer, in der ein neu entdecktes Ding aus dem Nebel auftaucht */
const POP_MS = 450;
/** Bäume auf der Weltkarte sind kleiner als im Dorf */
const TREE_SCALE = 0.75;
/** Orte etwas größer, damit man sie auch weit herausgezoomt gut erkennt */
const PLACE_SCALE = 1.2;
/** Höchstens so oft wird der Nebel neu gezeichnet, solange der Kundschafter unterwegs ist */
const FOG_REDRAW_MS = 150;

const easeOutBack = (t: number): number => {
  const c = 1.7;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};

interface TreePart {
  geo: BufferGeometry;
  color: string;
  x: number;
  y: number;
  z: number;
}
const PINE: TreePart[] = [
  { geo: cyl(0.06, 0.08, 0.3, 6), color: '#7A5233', x: 0, y: 0.15, z: 0 },
  { geo: cone(0.36, 0.55, 7), color: '#3F6E35', x: 0, y: 0.52, z: 0 },
  { geo: cone(0.27, 0.45, 7), color: '#4C7F3F', x: 0, y: 0.82, z: 0 },
];
const BROAD: TreePart[] = [
  { geo: cyl(0.06, 0.08, 0.3, 6), color: '#7A5233', x: 0, y: 0.15, z: 0 },
  { geo: ico(0.36), color: '#5A8F45', x: 0, y: 0.62, z: 0 },
  { geo: ico(0.22), color: '#6CA052', x: 0.12, y: 0.84, z: 0.06 },
];

/** Etwas, das aus dem Nebel auftaucht, sobald seine Stelle erkundet ist */
interface Reveal {
  x: number;
  z: number;
  shown: boolean;
  /** Zeitpunkt des Auftauchens (performance.now) */
  appear: number;
}

interface PlaceEntry extends Reveal {
  id: string;
  model: PlaceModel;
}

export class MapView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 1, 0.5, 260);
  readonly data: WorldMapData;
  private readonly places = new Map<string, PlaceEntry>();
  private readonly mountains: (Reveal & { mesh: Group })[] = [];
  private readonly treeReveal: (Reveal & { scale: number; pine: boolean; index: number })[] = [];
  private readonly treeMeshes: { pine: InstancedMesh[]; broad: InstancedMesh[] } = { pine: [], broad: [] };
  private readonly popping = new Set<Reveal>();
  private readonly tmp = new Matrix4();

  private readonly cloud: HTMLCanvasElement;
  private readonly base: HTMLCanvasElement;
  private readonly fog: HTMLCanvasElement;
  private readonly fogTex: CanvasTexture;
  private baseKey = '';
  private liveKey = '';
  private lastFogDraw = 0;
  private revealKey = '';

  private readonly scout = makeScout();
  /** Pferdeknecht auf dem Weg zu einer Herde */
  private readonly wrangler = makeWrangler();
  private readonly pin = makeTargetPin();
  private readonly dots: InstancedMesh;
  private readonly hoverRing: Mesh;
  private readonly selectRing: Mesh;
  private plan: Vec2 | null = null;
  /** Weg zum geplanten Ziel, nur neu berechnet, wenn sich das Ziel ändert */
  private planRoute: { x: number; z: number; line: Vec2[] } | null = null;
  private hover = '';
  private selected = '';

  constructor(private readonly game: Game) {
    this.data = createWorldMap();
    const scene = this.scene;
    scene.background = new Color(CLOUD);
    scene.fog = new Fog(CLOUD, 70, 170);

    scene.add(new HemisphereLight('#FFF4DC', '#55703A', 1.5));
    const sun = new DirectionalLight('#FFEACC', 2.3);
    sun.position.set(-14, 26, 10);
    sun.castShadow = true;
    const shadowSize = window.innerWidth < 900 ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    const half = WORLD_MAP.size / 2 + 3;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 80 });
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);

    // Boden: gemalte Landschaft
    // Jenseits des Kartenrands und des Nebels: nur Wolken
    const outer = new Mesh(new PlaneGeometry(400, 400), new MeshBasicMaterial({ color: CLOUD }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.03;
    scene.add(outer);
    const groundTex = new CanvasTexture(this.paintGround());
    groundTex.colorSpace = SRGBColorSpace;
    groundTex.anisotropy = 4;
    const ground = new Mesh(new PlaneGeometry(WORLD_MAP.size, WORLD_MAP.size), new MeshLambertMaterial({ map: groundTex }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    this.addMountains();
    this.addTrees();
    this.addBridges();
    for (const p of PLACES) {
      const model = makePlace(p.id);
      model.root.position.set(p.x, 0, p.z);
      model.root.visible = false;
      scene.add(model.root);
      this.places.set(p.id, { id: p.id, model, x: p.x, z: p.z, shown: false, appear: 0 });
    }

    // Nebel: eine Decke aus Wolken, in die erkundete Gebiete Löcher schneiden
    this.cloud = this.paintClouds();
    this.base = document.createElement('canvas');
    this.fog = document.createElement('canvas');
    this.base.width = this.base.height = this.fog.width = this.fog.height = FOG_PX;
    this.fogTex = new CanvasTexture(this.fog);
    this.fogTex.colorSpace = SRGBColorSpace;
    const fogMesh = new Mesh(new PlaneGeometry(FOG_SPAN, FOG_SPAN), new MeshBasicMaterial({ map: this.fogTex, transparent: true, depthWrite: false }));
    fogMesh.rotation.x = -Math.PI / 2;
    fogMesh.position.y = FOG_Y;
    fogMesh.renderOrder = 1;
    scene.add(fogMesh);

    // Kundschafter, Zielfähnchen und die geplante Route
    this.scout.root.visible = false;
    scene.add(this.scout.root);
    this.wrangler.root.visible = false;
    scene.add(this.wrangler.root);
    this.pin.visible = false;
    scene.add(this.pin);
    this.dots = new InstancedMesh(cyl(0.08, 0.08, 0.02, 8), new MeshBasicMaterial({ color: '#B0413E' }), 160);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 2;
    scene.add(this.dots);

    const ring = (color: string, opacity: number): Mesh => {
      const m = new Mesh(new RingGeometry(1.3, 1.5, 40), new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.04;
      m.visible = false;
      scene.add(m);
      return m;
    };
    this.hoverRing = ring(COLORS.hover, 0.75);
    this.selectRing = ring(COLORS.selected, 0.95);

    game.on((e) => {
      if (e.type === 'reset') this.resetReveal();
    });
  }

  /* ---------- Öffentliche Abfragen ---------- */

  /** Ort unter einem Strahl oder nahe einem Bodenpunkt; nur entdeckte Orte */
  pick(ray: Raycaster, ground: Vector3 | null): string | null {
    const roots = [...this.places.values()].filter((p) => p.shown).map((p) => p.model.root);
    const hit = ray.intersectObjects(roots, true)[0];
    const id = hit?.object.userData.placeId as string | undefined;
    if (id) return id;
    if (!ground) return null;
    let best: string | null = null;
    let bestD = 1.5;
    for (const p of this.places.values()) {
      if (!p.shown) continue;
      const d = Math.hypot(p.x - ground.x, p.z - ground.z);
      if (d < bestD) {
        bestD = d;
        best = p.id;
      }
    }
    return best;
  }

  /** Punkt über einem Ort für seine Beschriftung */
  labelAnchor(id: string): Vec3 {
    const p = PLACES.find((q) => q.id === id) ?? HOME_PLACE;
    const tall = id === 'felsenheim' || id === 'raeuberburg' ? 1.9 : 1.45;
    return { x: p.x, y: tall, z: p.z };
  }

  /** Geplantes Ziel des Kundschafters (Fähnchen und gestrichelte Route); null = keins */
  setPlan(p: Vec2 | null): void {
    this.plan = p;
  }

  setHover(id: string | null): void {
    this.hover = id ?? '';
  }

  setSelected(id: string | null): void {
    this.selected = id ?? '';
  }

  /* ---------- Jedes Bild ---------- */

  update(now: number): void {
    const t = performance.now();
    const strips = this.game.revealStrips(now);
    this.updateFog(strips, t);
    this.updateReveal(strips, t);
    this.animatePops(t);
    this.updateScout(now, t);
    this.updateCatch(now, t);
    this.updateMarks();
    // Fahnen wehen, Feuer flackern, Schätze glitzern
    const s = t / 1000;
    for (const p of this.places.values()) {
      if (!p.shown) continue;
      const m = p.model;
      m.flags.forEach((f, i) => (f.rotation.y = Math.sin(s * 2.2 + i + p.x) * 0.35));
      for (const f of m.fires) f.scale.set(1, 0.8 + Math.abs(Math.sin(s * 9 + p.z)) * 0.5, 1);
      if (m.horses) {
        // Nach dem Fangen ist die Herde scheu: Nur ein Pferd ist noch zu sehen
        const shy = !!this.game.shyUntil(p.id, now);
        m.horses.forEach((h, i) => {
          h.root.visible = !shy || i === 0;
          h.neck.rotation.x = 0.35 + Math.sin(s * 1.1 + i * 1.9 + p.x) * 0.35;
        });
      }
      if (m.treasure) {
        m.treasure.visible = !this.game.isLooted(p.id) && !this.game.isCarried(p.id);
        const glint = m.treasure.getObjectByName('glint');
        if (glint) glint.scale.setScalar(0.6 + Math.abs(Math.sin(s * 3)) * 0.8);
      }
    }
  }

  /* ---------- Nebel ---------- */

  private toFog(v: number): number {
    return ((v + FOG_SPAN / 2) / FOG_SPAN) * FOG_PX;
  }

  /** Weiche Löcher in den Nebel schneiden: entlang des Streifens viele Kreise mit weichem Rand */
  private cut(ctx: CanvasRenderingContext2D, s: Strip): void {
    const [x1, z1, x2, z2, r] = s;
    const len = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(1, Math.ceil(len / Math.max(0.4, r * 0.35)));
    const k = FOG_PX / FOG_SPAN;
    const outer = r * k;
    const inner = Math.max(0, r - FOG_SOFT) * k;
    for (let i = 0; i <= n; i++) {
      const cx = this.toFog(x1 + ((x2 - x1) * i) / n);
      const cy = this.toFog(z1 + ((z2 - z1) * i) / n);
      const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, outer, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private updateFog(strips: Strip[], t: number): void {
    const seen = this.game.state.map.seen;
    const baseKey = `${seen.length}:${seen.at(-1)?.join() ?? ''}`;
    let dirty = false;
    if (baseKey !== this.baseKey) {
      this.baseKey = baseKey;
      const ctx = this.base.getContext('2d');
      if (ctx) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, FOG_PX, FOG_PX);
        ctx.drawImage(this.cloud, 0, 0);
        ctx.globalCompositeOperation = 'destination-out';
        for (const s of strips.slice(0, 1 + seen.length)) this.cut(ctx, s);
      }
      dirty = true;
    }
    const live = strips.slice(1 + seen.length);
    const liveKey = live.map((s) => s.map((v) => v.toFixed(1)).join()).join('|');
    if (liveKey !== this.liveKey && (dirty || t - this.lastFogDraw > FOG_REDRAW_MS || !live.length)) {
      this.liveKey = liveKey;
      dirty = true;
    }
    if (!dirty) return;
    this.lastFogDraw = t;
    const ctx = this.fog.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, FOG_PX, FOG_PX);
    ctx.drawImage(this.base, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    for (const s of live) this.cut(ctx, s);
    this.fogTex.needsUpdate = true;
  }

  /** Wolkenmuster für den Nebel, einmal gemalt */
  private paintClouds(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = FOG_PX;
    const ctx = c.getContext('2d');
    if (!ctx) return c;
    const rnd = mulberry32(WORLD_MAP.seed + 7);
    ctx.fillStyle = CLOUD;
    ctx.fillRect(0, 0, FOG_PX, FOG_PX);
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = rnd() < 0.55 ? 'rgba(255,255,255,.28)' : 'rgba(170,155,130,.09)';
      ctx.beginPath();
      ctx.ellipse(rnd() * FOG_PX, rnd() * FOG_PX, 10 + rnd() * 46, 6 + rnd() * 22, rnd() * 3, 0, 7);
      ctx.fill();
    }
    return c;
  }

  /* ---------- Was aus dem Nebel auftaucht ---------- */

  private resetReveal(): void {
    for (const p of this.places.values()) {
      p.shown = false;
      p.model.root.visible = false;
    }
    for (const m of this.mountains) {
      m.shown = false;
      m.mesh.visible = false;
    }
    for (const tr of this.treeReveal) {
      tr.shown = false;
      this.setTree(tr, 0);
    }
    this.popping.clear();
    this.revealKey = '';
    this.baseKey = '';
    this.liveKey = '';
  }

  private updateReveal(strips: Strip[], t: number): void {
    const key = strips.map((s) => s.map((v) => v.toFixed(1)).join()).join('|') + this.game.state.map.known.length;
    if (key === this.revealKey) return;
    this.revealKey = key;
    const show = (r: Reveal): void => {
      r.shown = true;
      r.appear = t;
      this.popping.add(r);
    };
    for (const p of this.places.values()) {
      if (p.shown || !this.game.isKnown(p.id)) continue;
      show(p);
      p.model.root.visible = true;
      p.model.root.scale.setScalar(0.001);
    }
    for (const m of this.mountains) {
      if (m.shown || !inStrips(m.x, m.z, strips)) continue;
      show(m);
      m.mesh.visible = true;
      m.mesh.scale.setScalar(0.001);
    }
    for (const tr of this.treeReveal) {
      if (tr.shown || !inStrips(tr.x, tr.z, strips)) continue;
      show(tr);
    }
  }

  private animatePops(t: number): void {
    if (!this.popping.size) return;
    let trees = false;
    for (const r of this.popping) {
      const a = Math.min(1, (t - r.appear) / POP_MS);
      const k = a >= 1 ? 1 : Math.max(0.001, easeOutBack(a));
      if ('model' in r) (r as PlaceEntry).model.root.scale.setScalar(k * PLACE_SCALE);
      else if ('mesh' in r) (r as Reveal & { mesh: Group }).mesh.scale.setScalar(k);
      else {
        this.setTree(r as (typeof this.treeReveal)[number], k);
        trees = true;
      }
      if (a >= 1) this.popping.delete(r);
    }
    if (trees) for (const m of [...this.treeMeshes.pine, ...this.treeMeshes.broad]) m.instanceMatrix.needsUpdate = true;
  }

  /* ---------- Landschaft ---------- */

  private addMountains(): void {
    for (const m of this.data.mountains) {
      const g = new Group();
      g.position.set(m.x, 0, m.z);
      g.rotation.y = m.rot;
      const seg = m.r > 1.6 ? 7 : 6;
      g.add(part(cone(m.r, m.h, seg), m.h > 2 ? '#8E8A80' : '#9A948A', 0, m.h / 2, 0));
      if (m.snow) {
        const k = 0.36;
        const cap = part(cone(m.r * k * 1.06, m.h * k, seg), '#F4F1EA', 0, m.h - (m.h * k) / 2 + 0.01, 0);
        g.add(cap);
      }
      // Kleiner Vorberg für eine unruhigere Silhouette
      const foot = part(ico(m.r * 0.45), '#A39C8A', m.r * 0.55, m.r * 0.12, m.r * 0.3);
      foot.scale.y = 0.6;
      g.add(foot);
      g.visible = false;
      this.scene.add(g);
      this.mountains.push({ x: m.x, z: m.z, shown: false, appear: 0, mesh: g });
    }
  }

  private addTrees(): void {
    const pines = this.data.trees.filter((t) => t.pine);
    const broads = this.data.trees.filter((t) => !t.pine);
    const build = (parts: TreePart[], count: number): InstancedMesh[] =>
      parts.map((p) => {
        const m = new InstancedMesh(p.geo, mat(p.color), Math.max(1, count));
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        this.scene.add(m);
        return m;
      });
    this.treeMeshes.pine = build(PINE, pines.length);
    this.treeMeshes.broad = build(BROAD, broads.length);
    pines.forEach((t, index) => this.treeReveal.push({ x: t.x, z: t.z, scale: t.scale * TREE_SCALE, pine: true, index, shown: false, appear: 0 }));
    broads.forEach((t, index) => this.treeReveal.push({ x: t.x, z: t.z, scale: t.scale * TREE_SCALE, pine: false, index, shown: false, appear: 0 }));
    for (const tr of this.treeReveal) this.setTree(tr, 0);
  }

  /** Größe eines Baumes setzen (0 = unsichtbar unter dem Nebel) */
  private setTree(tr: (typeof this.treeReveal)[number], k: number): void {
    const parts = tr.pine ? PINE : BROAD;
    const meshes = tr.pine ? this.treeMeshes.pine : this.treeMeshes.broad;
    const s = Math.max(0.0001, tr.scale * k);
    parts.forEach((p, i) => {
      this.tmp.makeScale(s, s, s);
      this.tmp.setPosition(tr.x + p.x * s, p.y * s, tr.z + p.z * s);
      meshes[i].setMatrixAt(tr.index, this.tmp);
      meshes[i].instanceMatrix.needsUpdate = true;
    });
  }

  /** Holzbrücken, wo ein Weg den Fluss kreuzt */
  private addBridges(): void {
    const river = this.data.river;
    const riverX = (z: number): number => {
      for (let i = 1; i < river.length; i++) {
        const a = river[i - 1];
        const b = river[i];
        if (z >= a.z && z <= b.z) return a.x + ((b.x - a.x) * (z - a.z)) / Math.max(1e-6, b.z - a.z);
      }
      return river[river.length - 1].x;
    };
    for (const road of this.data.roads) {
      // Höchstens eine Brücke je Weg: dort, wo er den Fluss am geradesten quert
      let best: { x: number; z: number; rot: number; cross: number } | null = null;
      for (let i = 1; i < road.length; i++) {
        const a = road[i - 1];
        const b = road[i];
        const fa = a.x - riverX(a.z);
        const fb = b.x - riverX(b.z);
        if (fa === 0 || Math.sign(fa) === Math.sign(fb)) continue;
        const k = fa / (fa - fb);
        const z = a.z + (b.z - a.z) * k;
        // Flussrichtung an dieser Stelle und wie quer der Weg dazu liegt
        const rdx = riverX(z + 0.5) - riverX(z - 0.5);
        const len = Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(rdx, 1);
        const cross = Math.abs((b.x - a.x) * 1 - (b.z - a.z) * rdx) / Math.max(1e-6, len);
        if (!best || cross > best.cross) best = { x: a.x + (b.x - a.x) * k, z, rot: -Math.atan2(b.z - a.z, b.x - a.x), cross };
      }
      if (best) {
        const { x, z, rot } = best;
        const g = new Group();
        g.position.set(x, 0, z);
        g.rotation.y = rot;
        g.add(part(box(1.9, 0.08, 0.46), '#A87B4F', 0, 0.06, 0));
        for (const side of [-0.22, 0.22]) {
          g.add(part(box(1.9, 0.04, 0.04), '#7A5233', 0, 0.24, side));
          for (const px of [-0.85, 0, 0.85]) g.add(part(box(0.05, 0.2, 0.05), '#7A5233', px, 0.14, side));
        }
        this.scene.add(g);
      }
    }
  }

  /** Malt Wiesen, Wälder, Fels, Sumpf, Fluss, Seen, Wege und Lichtungen in eine Textur */
  private paintGround(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = GROUND_PX;
    const ctx = c.getContext('2d');
    if (!ctx) return c;
    const d = this.data;
    const k = GROUND_PX / d.size;
    const px = (v: number): number => (v + d.size / 2) * k;
    const rnd = mulberry32(WORLD_MAP.seed + 3);
    const blob = (x: number, z: number, r: number, color: string, alpha = 1): void => {
      const g = ctx.createRadialGradient(px(x), px(z), r * k * 0.4, px(x), px(z), r * k);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px(x), px(z), r * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    const line = (pts: Vec2[], width: number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * k;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(px(p.x), px(p.z)) : ctx.moveTo(px(p.x), px(p.z))));
      ctx.stroke();
    };

    ctx.fillStyle = COLORS.grass;
    ctx.fillRect(0, 0, GROUND_PX, GROUND_PX);
    for (let i = 0; i < 520; i++) {
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(170,205,115,.2)' : 'rgba(70,110,45,.14)';
      ctx.beginPath();
      ctx.ellipse(rnd() * GROUND_PX, rnd() * GROUND_PX, 8 + rnd() * 40, 6 + rnd() * 24, rnd() * 3, 0, 7);
      ctx.fill();
    }
    for (const r of d.rocky) blob(r.x, r.z, r.r, '#A39C8A', 0.9);
    for (const f of d.forests) blob(f.x, f.z, f.r + 0.8, '#5F8A45', 0.5);
    blob(d.swamp.x, d.swamp.z, d.swamp.r + 1.5, '#76824F', 0.95);
    // Fluss mit Sandufer
    line(d.river, 1.5, '#CDBB8A');
    line(d.river, 1.0, COLORS.water);
    line(d.river, 0.4, '#7DB3D3');
    for (const l of d.lakes) {
      ctx.save();
      ctx.translate(px(l.x), px(l.z));
      ctx.rotate(l.rot);
      ctx.fillStyle = l.swamp ? '#5E7F6A' : '#CDBB8A';
      ctx.beginPath();
      ctx.ellipse(0, 0, (l.rx + 0.25) * k, (l.rz + 0.25) * k, 0, 0, 7);
      ctx.fill();
      ctx.fillStyle = l.swamp ? '#4F7A70' : COLORS.water;
      ctx.beginPath();
      ctx.ellipse(0, 0, l.rx * k, l.rz * k, 0, 0, 7);
      ctx.fill();
      ctx.restore();
    }
    // Feldwege
    for (const r of d.roads) {
      line(r, 0.42, '#A88A56');
      line(r, 0.3, COLORS.path);
    }
    // Lichtungen unter den Orten, Felder rund um die Dörfer
    for (const p of PLACES) {
      const settle = p.kind === 'heimat' || p.kind === 'volk';
      blob(p.x, p.z, settle ? 1.9 : 1.4, p.kind === 'tiere' ? '#9A9078' : p.kind === 'herde' ? '#A6C46A' : '#C9B07A', 0.95);
      if (!settle) continue;
      for (let i = 0; i < 4; i++) {
        const a = rnd() * Math.PI * 2;
        const dist = 2 + rnd() * 0.8;
        ctx.save();
        ctx.translate(px(p.x + Math.cos(a) * dist), px(p.z + Math.sin(a) * dist));
        ctx.rotate(rnd() * 3);
        ctx.fillStyle = rnd() < 0.5 ? '#D9B85C' : '#93B85A';
        ctx.fillRect(-0.45 * k, -0.3 * k, 0.9 * k, 0.6 * k);
        ctx.restore();
      }
    }
    return c;
  }

  /* ---------- Kundschafter und Markierungen ---------- */

  private updateScout(now: number, t: number): void {
    const m = this.game.state.map;
    const trip = m.scout;
    const pos = this.game.scoutPos(now);
    const phase = this.game.scoutPhase(now);
    const s = this.scout;
    s.root.visible = !!pos;
    if (trip && pos) {
      s.root.position.set(pos.x, 0, pos.z);
      const walking = phase === 'out' || phase === 'back';
      // Blickrichtung: dorthin, wo er gleich sein wird (der Weg kann um Orte herum führen)
      const ahead = this.game.scoutPos(now + 250) ?? pos;
      if (walking && Math.hypot(ahead.x - pos.x, ahead.z - pos.z) > 1e-4) s.root.rotation.y = Math.atan2(ahead.x - pos.x, ahead.z - pos.z);
      else s.root.rotation.y += 0.02;
      // Zu Pferd: im Sattel, das Pferd galoppiert
      const mount = this.game.scoutMount();
      s.horse.root.visible = !!mount;
      s.staff.visible = !mount;
      if (mount) {
        showHorseLevel(s.horse, mount.level);
        gallop(s.horse, t, walking ? 1 : 0);
        s.body.position.set(0, 0.25 + (walking ? Math.abs(Math.sin(t / 85)) * 0.03 : 0), -0.03);
        s.body.scale.setScalar(0.9);
      } else {
        s.body.position.set(0, walking ? Math.abs(Math.sin(t / 140)) * 0.05 : 0, 0);
        s.body.scale.setScalar(1);
      }
    }
    // Fähnchen: am geplanten Ziel oder am Ziel des Kundschafters, bis er umkehrt
    const flag = this.plan ?? (trip && (phase === 'out' || phase === 'look') ? { x: trip.x, z: trip.z } : null);
    this.pin.visible = !!flag;
    if (flag) this.pin.position.set(flag.x, 0, flag.z);
    // Gepunktete Route zum geplanten Ziel
    let n = 0;
    if (this.plan) {
      if (!this.planRoute || this.planRoute.x !== this.plan.x || this.planRoute.z !== this.plan.z) {
        this.planRoute = { x: this.plan.x, z: this.plan.z, line: this.game.scoutRoute(this.plan.x, this.plan.z) };
      }
      const line = this.planRoute.line;
      const len = routeLength(line);
      const steps = Math.min(this.dots.instanceMatrix.count, Math.floor(len / 0.6));
      for (let i = 1; i < steps; i++) {
        const p = pointAlong(line, i / steps);
        this.tmp.makeTranslation(p.x, FOG_Y + 0.03, p.z);
        this.dots.setMatrixAt(n++, this.tmp);
      }
    }
    if (n !== this.dots.count || n) {
      this.dots.count = n;
      this.dots.instanceMatrix.needsUpdate = true;
    }
  }

  /** Pferdeknecht: geht zur Herde, fängt dort Pferde und führt auf dem Heimweg eines am Strick */
  private updateCatch(now: number, t: number): void {
    const w = this.wrangler;
    const pos = this.game.catchPos(now);
    w.root.visible = !!pos;
    if (!pos) return;
    const phase = this.game.catchPhase(now);
    const walking = phase === 'out' || phase === 'back';
    w.root.position.set(pos.x, 0, pos.z);
    const ahead = this.game.catchPos(now + 250) ?? pos;
    if (walking && Math.hypot(ahead.x - pos.x, ahead.z - pos.z) > 1e-4) w.root.rotation.y = Math.atan2(ahead.x - pos.x, ahead.z - pos.z);
    w.body.position.y = walking ? Math.abs(Math.sin(t / 140)) * 0.05 : 0;
    w.horse.root.visible = phase === 'back';
    gallop(w.horse, t * 0.6, walking ? 0.6 : 0);
  }

  private updateMarks(): void {
    const place = (ring: Mesh, id: string): void => {
      const p = id ? this.places.get(id) : undefined;
      ring.visible = !!p?.shown;
      if (p) ring.position.set(p.x, 0.04, p.z);
    };
    place(this.selectRing, this.selected);
    place(this.hoverRing, this.hover !== this.selected ? this.hover : '');
  }
}
