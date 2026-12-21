/*
 * 3D-Ansicht der Seekarte: Meer, Küsten und Flüsse Europas, die fernen Städte, Eichenau als
 * Heimathafen und die Flotte, wenn sie unterwegs ist. Eigene Szene und Kamera wie die Weltkarte;
 * die Ansicht liest nur den Spielstand und ändert ihn nie.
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
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  Vector3,
  type Raycaster,
} from 'three';
import { SEA_PLACES } from '../game/config';
import type { Game } from '../game/game';
import { mulberry32 } from '../game/rng';
import { COASTS, HOME_PORT, RIVERS, SEA_CHART, onLand, seaRoute } from '../game/seachart';
import type { Vec2, Vec3 } from '../game/types';
import { makePlace, type PlaceModel } from './mapModels';
import { COLORS, cone, cyl, mat } from './models';
import { makeShip, rowShip, type ShipModel } from './shipModels';

const SEA = '#5B93B8';
const DEEP = '#4A80A6';
const LAND = '#A7BF78';
const BEACH = '#E3D3A2';
const RIVER = '#6FA6C8';
const PX_PER_UNIT = 26;
/** Städte und Schiff sind größer als im Maßstab, damit man sie gut erkennt */
const CITY_SCALE = 1.5;
const SHIP_SCALE = 1.5;

/** Mitte der Seekarte; die Szene ist darum verschoben, damit die Kamera um den Ursprung kreist */
export const SEA_CENTER = { x: (SEA_CHART.x0 + SEA_CHART.x1) / 2, z: (SEA_CHART.z0 + SEA_CHART.z1) / 2 };
export const SEA_SIZE = Math.max(SEA_CHART.x1 - SEA_CHART.x0, SEA_CHART.z1 - SEA_CHART.z0);

interface CityEntry {
  id: string;
  x: number;
  z: number;
  model: PlaceModel;
}

export class SeaView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 1, 0.5, 300);
  /** Alles in Koordinaten der Seekarte; um die Mitte verschoben */
  private readonly root = new Group();
  private readonly cities = new Map<string, CityEntry>();
  private readonly home: PlaceModel;
  private ship: ShipModel | null = null;
  private shipKind = '';
  private readonly dots: InstancedMesh;
  private readonly hoverRing: Mesh;
  private readonly selectRing: Mesh;
  private hover = '';
  private selected = '';
  private routeKey = '';
  private readonly tmp = new Matrix4();

  constructor(private readonly game: Game) {
    const scene = this.scene;
    scene.background = new Color(DEEP);
    scene.fog = new Fog(DEEP, 80, 190);
    scene.add(new HemisphereLight('#FFF4DC', '#3E6A8A', 1.6));
    const sun = new DirectionalLight('#FFEACC', 2.2);
    sun.position.set(-14, 26, 10);
    sun.castShadow = true;
    const shadowSize = window.innerWidth < 900 ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    const half = SEA_SIZE / 2 + 3;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 90 });
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);

    this.root.position.set(-SEA_CENTER.x, 0, -SEA_CENTER.z);
    scene.add(this.root);

    // Offenes Meer weit über den Kartenrand hinaus, darauf die gemalte Karte
    const outer = new Mesh(new PlaneGeometry(500, 500), new MeshBasicMaterial({ color: DEEP }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.03;
    scene.add(outer);
    const w = SEA_CHART.x1 - SEA_CHART.x0;
    const h = SEA_CHART.z1 - SEA_CHART.z0;
    const tex = new CanvasTexture(this.paint(w, h));
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    const chart = new Mesh(new PlaneGeometry(w, h), new MeshLambertMaterial({ map: tex }));
    chart.rotation.x = -Math.PI / 2;
    chart.position.set(SEA_CENTER.x, 0, SEA_CENTER.z);
    chart.receiveShadow = true;
    this.root.add(chart);

    this.addNature();

    for (const p of SEA_PLACES) {
      const model = makePlace(p.id);
      model.root.position.set(p.x, 0, p.z);
      model.root.scale.setScalar(CITY_SCALE);
      this.root.add(model.root);
      this.cities.set(p.id, { id: p.id, x: p.x, z: p.z, model });
    }
    this.home = makePlace('eichenau');
    this.home.root.position.set(HOME_PORT.x, 0, HOME_PORT.z);
    this.home.root.scale.setScalar(CITY_SCALE);
    this.root.add(this.home.root);

    // Punkte entlang des Seewegs zur gewählten Stadt
    this.dots = new InstancedMesh(cyl(0.12, 0.12, 0.02, 8), new MeshBasicMaterial({ color: '#F4EEDD' }), 400);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 2;
    this.root.add(this.dots);

    const ring = (color: string, opacity: number): Mesh => {
      const m = new Mesh(new RingGeometry(2.0, 2.3, 40), new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.05;
      m.visible = false;
      this.root.add(m);
      return m;
    };
    this.hoverRing = ring(COLORS.hover, 0.75);
    this.selectRing = ring(COLORS.selected, 0.95);
  }

  /* ---------- Aufbau ---------- */

  /** Seekarte als Bild: Meer mit Wellen, Land mit Strand, Flüsse */
  private paint(w: number, h: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(w * PX_PER_UNIT);
    c.height = Math.round(h * PX_PER_UNIT);
    const ctx = c.getContext('2d')!;
    const px = (p: Vec2): [number, number] => [(p.x - SEA_CHART.x0) * PX_PER_UNIT, (p.z - SEA_CHART.z0) * PX_PER_UNIT];
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, c.width, c.height);
    // Kleine Wellen auf dem Wasser
    const rnd = mulberry32(912);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 520; i++) {
      const x = rnd() * c.width;
      const y = rnd() * c.height;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 7, y - 5, x + 14, y);
      ctx.quadraticCurveTo(x + 21, y + 5, x + 28, y);
      ctx.stroke();
    }
    const shape = (pts: Vec2[]) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
      ctx.closePath();
    };
    // Flaches Wasser an der Küste, dann Strand und Land
    ctx.lineJoin = 'round';
    for (const coast of COASTS) {
      shape(coast.points);
      ctx.strokeStyle = 'rgba(150,200,220,0.55)';
      ctx.lineWidth = 22;
      ctx.stroke();
    }
    for (const coast of COASTS) {
      shape(coast.points);
      ctx.strokeStyle = BEACH;
      ctx.lineWidth = 7;
      ctx.stroke();
    }
    for (const coast of COASTS) {
      shape(coast.points);
      ctx.fillStyle = LAND;
      ctx.fill();
    }
    // Flecken auf dem Land: Wiesen und Wälder
    for (let i = 0; i < 900; i++) {
      const x = SEA_CHART.x0 + rnd() * w;
      const z = SEA_CHART.z0 + rnd() * h;
      if (!onLand(x, z)) continue;
      const [cx, cy] = px({ x, z });
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(120,160,80,0.35)' : 'rgba(200,190,120,0.25)';
      ctx.beginPath();
      ctx.arc(cx, cy, 8 + rnd() * 18, 0, Math.PI * 2);
      ctx.fill();
    }
    // Flüsse
    ctx.strokeStyle = RIVER;
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    for (const r of RIVERS) {
      ctx.beginPath();
      r.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
      ctx.stroke();
    }
    // Ein Rahmen wie bei einer alten Karte
    ctx.strokeStyle = 'rgba(60,40,20,0.5)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, c.width - 6, c.height - 6);
    return c;
  }

  /** Wälder und Berge auf dem Land, damit es nicht leer aussieht */
  private addNature(): void {
    const rnd = mulberry32(4711);
    const near = (x: number, z: number, d: number) => [...SEA_PLACES, HOME_PORT].some((p) => Math.hypot(p.x - x, p.z - z) < d);
    const trees: Vec2[] = [];
    for (let i = 0; i < 2600 && trees.length < 260; i++) {
      const x = SEA_CHART.x0 + rnd() * (SEA_CHART.x1 - SEA_CHART.x0);
      const z = SEA_CHART.z0 + rnd() * (SEA_CHART.z1 - SEA_CHART.z0);
      // Nicht direkt an der Küste und nicht in den Städten
      if (!onLand(x, z) || !onLand(x + 0.6, z) || !onLand(x - 0.6, z) || !onLand(x, z + 0.6) || !onLand(x, z - 0.6) || near(x, z, 2.4)) continue;
      trees.push({ x, z });
    }
    const crown = new InstancedMesh(cone(0.3, 0.7, 6), mat('#4C7F3F'), trees.length);
    const trunk = new InstancedMesh(cyl(0.05, 0.06, 0.2, 5), mat('#7A5233'), trees.length);
    const q = new Quaternion();
    trees.forEach((t, i) => {
      const s = 0.7 + rnd() * 0.6;
      crown.setMatrixAt(i, new Matrix4().compose(new Vector3(t.x, 0.5 * s, t.z), q, new Vector3(s, s, s)));
      trunk.setMatrixAt(i, new Matrix4().compose(new Vector3(t.x, 0.1 * s, t.z), q, new Vector3(s, s, s)));
    });
    crown.castShadow = true;
    this.root.add(crown, trunk);
    // Gebirge: Alpen, Pyrenäen und die Berge Skandinaviens (Länge, Breite)
    const ranges: [number, number, number][] = [
      [6.8, 46.0, 3], [8.0, 46.5, 4], [9.5, 46.6, 4], [11.0, 47.0, 4], [12.5, 46.8, 3], [13.8, 46.6, 3],
      [-1.0, 42.8, 3], [0.5, 42.7, 3], [1.8, 42.6, 3], [-4.5, 43.1, 2],
      [7.2, 61.0, 3], [8.5, 60.2, 3], [7.0, 59.2, 2],
      [-4.8, 57.0, 2], [-3.8, 56.8, 2],
    ];
    const peak = (p: Vec2, s: number) => {
      const m = new Mesh(cone(0.9 * s, 1.3 * s, 6), mat('#9A948A'));
      m.position.set(p.x, 0.65 * s, p.z);
      m.castShadow = true;
      this.root.add(m);
      const snow = new Mesh(cone(0.38 * s, 0.55 * s, 6), mat('#F4F1EA'));
      snow.position.set(p.x, 1.03 * s, p.z);
      this.root.add(snow);
    };
    for (const [lon, lat, n] of ranges) {
      const base = { x: lon * 1.35, z: (55 - lat) * 2 };
      for (let i = 0; i < n; i++) {
        const p = { x: base.x + (rnd() - 0.5) * 1.6, z: base.z + (rnd() - 0.5) * 1.0 };
        if (onLand(p.x, p.z)) peak(p, 0.6 + rnd() * 0.5);
      }
    }
  }

  /* ---------- Öffentliche Abfragen ---------- */

  /** Bodenpunkt der Szene in Koordinaten der Seekarte */
  toChart(p: { x: number; z: number }): Vec2 {
    return { x: p.x + SEA_CENTER.x, z: p.z + SEA_CENTER.z };
  }

  /** Stadt unter einem Strahl oder nahe einem Bodenpunkt (Szenen-Koordinaten) */
  pick(ray: Raycaster, ground: { x: number; z: number } | null): string | null {
    const hit = ray.intersectObjects([...this.cities.values()].map((c) => c.model.root), true)[0];
    const id = hit?.object.userData.placeId as string | undefined;
    if (id && this.cities.has(id)) return id;
    if (!ground) return null;
    const g = this.toChart(ground);
    let best: string | null = null;
    let bestD = 2.6;
    for (const c of this.cities.values()) {
      const d = Math.hypot(c.x - g.x, c.z - g.z);
      if (d < bestD) {
        bestD = d;
        best = c.id;
      }
    }
    return best;
  }

  /** Liegt der Bodenpunkt (Szene) bei Eichenau? */
  isHome(ground: { x: number; z: number } | null): boolean {
    if (!ground) return false;
    const g = this.toChart(ground);
    return Math.hypot(g.x - HOME_PORT.x, g.z - HOME_PORT.z) < 2;
  }

  /** Punkt über einer Stadt (Szene) für ihre Beschriftung */
  labelAnchor(id: string): Vec3 {
    const c = this.cities.get(id);
    const p = c ?? HOME_PORT;
    return { x: p.x - SEA_CENTER.x, y: 2.5, z: p.z - SEA_CENTER.z };
  }

  /** Punkt über dem Schiff der Flotte (Szene), oder null */
  fleetAnchor(): Vec3 | null {
    if (!this.ship?.root.visible) return null;
    const p = this.ship.root.position;
    return { x: p.x - SEA_CENTER.x, y: 2.1, z: p.z - SEA_CENTER.z };
  }

  /** Mitte der Ansicht für den Blick der Kamera (Szene) */
  focus(id: string | 'home' | 'fleet'): { x: number; z: number } {
    if (id === 'fleet') {
      const f = this.game.fleetInfo();
      if (f) return { x: f.x - SEA_CENTER.x, z: f.z - SEA_CENTER.z };
    }
    const c = this.cities.get(id);
    const p = c ?? HOME_PORT;
    return { x: p.x - SEA_CENTER.x, z: p.z - SEA_CENTER.z };
  }

  setHover(id: string | null): void {
    this.hover = id ?? '';
  }

  setSelected(id: string | null): void {
    this.selected = id ?? '';
  }

  /* ---------- Jedes Bild ---------- */

  update(now: number): void {
    const s = performance.now() / 1000;
    for (const c of [...this.cities.values()]) c.model.flags.forEach((f, i) => (f.rotation.y = Math.sin(s * 2.2 + i + c.x) * 0.35));
    this.home.flags.forEach((f, i) => (f.rotation.y = Math.sin(s * 2.2 + i) * 0.35));
    this.updateFleet(now);
    this.updateRoute();
    const mark = (ring: Mesh, id: string) => {
      const c = this.cities.get(id);
      ring.visible = !!c;
      if (c) ring.position.set(c.x, 0.05, c.z);
    };
    mark(this.hoverRing, this.hover && this.hover !== this.selected ? this.hover : '');
    mark(this.selectRing, this.selected);
  }

  /** Schiff der Flotte: segelt den Seeweg entlang, liegt an der Stadt vor Anker oder kehrt heim */
  private updateFleet(now: number): void {
    const f = this.game.state.fleet;
    const info = this.game.fleetInfo(now);
    if (!f || !info || info.phase === 'home') {
      if (this.ship) this.ship.root.visible = false;
      return;
    }
    // Das größte Schiff der Flotte steht für alle
    const kinds = f.ships.map((id) => this.game.state.ships.find((sh) => sh.id === id)?.kind).filter((k) => !!k);
    const kind = kinds.includes('langschiff') ? 'langschiff' : 'knarr';
    if (!this.ship || this.shipKind !== kind) {
      if (this.ship) this.root.remove(this.ship.root);
      this.ship = makeShip(kind, true);
      this.ship.root.scale.setScalar(SHIP_SCALE);
      this.shipKind = kind;
      this.root.add(this.ship.root);
    }
    const m = this.ship;
    m.root.visible = true;
    rowShip(m, performance.now());
    m.root.position.x = info.x;
    m.root.position.z = info.z;
    m.root.rotation.y = info.dir;
    // Vor der Stadt: Segel gerefft
    m.sail.visible = info.phase !== 'there';
    m.furled.visible = info.phase === 'there';
  }

  /** Gepunkteter Seeweg: zur gewählten Stadt, sonst der Weg der Flotte */
  private updateRoute(): void {
    const id = this.selected || this.game.state.fleet?.place || '';
    if (id === this.routeKey) return;
    this.routeKey = id;
    const line = id ? seaRoute(id) : [];
    let n = 0;
    const step = 0.7;
    for (let i = 1; i < line.length && n < 400; i++) {
      const a = line[i - 1];
      const b = line[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      for (let d = 0; d < len && n < 400; d += step) {
        const k = d / len;
        this.tmp.makeTranslation(a.x + (b.x - a.x) * k, 0.03, a.z + (b.z - a.z) * k);
        this.dots.setMatrixAt(n++, this.tmp);
      }
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
  }
}
