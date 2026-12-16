/*
 * Die 3D-Ansicht des Spielstands. Sie liest den Zustand aus Game, hört auf
 * dessen Ereignisse und ändert selbst nie Spielregeln.
 */
import {
  Box3,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Plane,
  PlaneGeometry,
  RingGeometry,
  Vector3,
  type LineSegments,
  type Material,
  type MeshLambertMaterial,
  type Raycaster,
  type Scene,
} from 'three';
import { BUILDINGS, YIELD } from '../game/config';
import type { Game } from '../game/game';
import type { BuildingData, BuildingType, GameEvent, Villager } from '../game/types';
import { footprintCenter, tileCenter } from '../game/world';
import {
  COLORS,
  box,
  frameGeometry,
  aimArcher,
  makeArcher,
  makeBuilder,
  makeBuilding,
  makePathTile,
  makeRock,
  makeRubble,
  makeScaffold,
  makeSite,
  makeSoldier,
  makeStump,
  makeTree,
  makeJetty,
  makeVillager,
  makeWaterTile,
  ROD_TILT,
  mat,
  part,
  dustMaterial,
  smokeGeometry,
  smokeMaterial,
  showArcherRank,
  showHorseLevel,
  showRank,
  gallop,
  makeHorse,
  makeRider,
  cone,
  PADDOCK_SPOTS,
  type ArcherModel,
  type HorseModel,
  type ModelInfo,
  type RiderModel,
  type SoldierModel,
} from './models';

export type PickResult = { kind: 'tree'; index: number } | { kind: 'building'; id: number } | { kind: 'rock'; index: number };
/** Was markiert werden kann: alles Antippbare und Wegfelder */
export type MarkTarget = PickResult | { kind: 'path'; x: number; z: number } | { kind: 'fence'; x: number; z: number };

interface BuildingView {
  data: BuildingData;
  root: Group;
  model: Group;
  info: ModelInfo;
  scaffold: LineSegments | null;
  /** Schnittebene, unter der das Gebäude schon gebaut ist */
  clip: Plane | null;
  height: number;
  /** Eigene Materialien der Baustelle, werden danach freigegeben */
  ownMats: Material[];
  lastGrowth: number;
}
interface TreeView {
  tree: Group;
  stump: Mesh;
}
interface RockView {
  rock: Mesh;
  rubble: Group;
}
interface WalkerView {
  root: Group;
  body: Group;
  arm: Group | null;
  plank: Mesh | null;
  lastPhase: number;
  /** Was beim Arbeiten aufspritzt: Holzspäne, Steinsplitter oder Stroh */
  chipMat?: Material;
  /** Nur Fischer: Schnur mit Pose an der Rutenspitze */
  line?: Object3D | null;
  /** Nur Krieger: Ausrüstung je Rang */
  soldier?: SoldierModel;
  /** Nur Bogenschützen: Bogen und der Pfeil, der zur Strohpuppe fliegt */
  archer?: ArcherModel;
  arrow?: Group;
  /** Nur Reiter: Soldat und Pferd */
  rider?: RiderModel;
  /** Goldener Pfeil über dem Kopf: bereit für den Aufstieg */
  badge?: Mesh;
}
interface Chip {
  mesh: Mesh;
  vel: Vector3;
  age: number;
  /** Lebensdauer in Sekunden; ohne Angabe CHIP_LIFE */
  life?: number;
  /** Wölkchen: wachsen und steigen ohne Schwerkraft */
  puff?: boolean;
}

const CROP_GREEN = new Color(COLORS.cropGreen);
const CROP_GOLD = new Color(COLORS.cropGold);
/** Dauer eines Hammerschlags */
const HAMMER_MS = 720;
/** Dauer eines Schwerthiebs beim Üben */
const SWING_MS = 900;
/** Ab diesem Anteil des Hiebs schlägt das Schwert zu */
const STRIKE_AT = 0.62;
/** Ein Schuss beim Üben: spannen, loslassen, der Pfeil fliegt und steckt kurz in der Puppe */
const SHOOT_MS = 2300;
const RELEASE_AT = 0.58;
const ARROW_HIT = 0.7;
const ARROW_GONE = 0.86;
const CHIP_LIFE = 0.45;
/** So nah muss ein Tippen an der Mittellinie einer Figur liegen */
const FIGURE_PICK = 0.2;
/** Alle so viele Sekunden ein Rauchwölkchen, wenn jemand zu Hause ist */
const SMOKE_EVERY = 0.7;
const SMOKE_LIFE = 2.4;

const same = (a: MarkTarget | null, b: MarkTarget | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export class GameView {
  private readonly pickables: Object3D[] = [];
  private readonly trees: TreeView[] = [];
  private readonly rocks: RockView[] = [];
  private readonly buildings = new Map<number, BuildingView>();
  private readonly paths = new Map<string, Mesh>();
  private readonly walkers = new Map<number, WalkerView>();
  private readonly dynamic = new Group();
  private ghost: Group | null = null;
  private readonly ghostMat = new MeshBasicMaterial({ color: COLORS.ghostOk, transparent: true, opacity: 0.55 });
  private readonly footprintMat = new MeshBasicMaterial({ color: COLORS.ghostOk, transparent: true, opacity: 0.35 });
  /** Markierung der Bauplätze an Wegen */
  private readonly hintMat = new MeshBasicMaterial({ color: COLORS.ghostOk, transparent: true, opacity: 0.2, depthWrite: false });
  private readonly hintGeo = new PlaneGeometry(0.9, 0.9);
  private hints: InstancedMesh | null = null;
  /** Zäune: Pfosten und Latten, bei jeder Änderung neu aufgebaut */
  private fenceMeshes: InstancedMesh[] = [];
  /** Zaunfeld, das gerade verschoben wird (x,z) und deshalb nicht gezeichnet wird */
  private hiddenFence: string | null = null;
  private readonly postGeo = box(0.08, 0.44, 0.08);
  private readonly railGeo = box(0.045, 0.055, 1);
  private readonly postMat = mat(COLORS.fencePost);
  private readonly railMat = mat(COLORS.fenceRail);

  /* Markierungen */
  private hover: MarkTarget | null = null;
  private selected: MarkTarget | null = null;
  private readonly swapped = new Map<Mesh, Material>();
  private readonly hoverMats = new WeakMap<Material, Material>();
  private readonly selMats = new WeakMap<Material, Material>();
  private readonly hoverFrame: Mesh;
  private readonly selFrame: Mesh;

  /* Holzspäne beim Hämmern */
  private readonly chips: Chip[] = [];
  private readonly chipMat = mat(COLORS.chip);
  private readonly sparkMat = mat('#E8C547');
  /** Pferde ohne Reiter auf der Koppel des Stalls */
  private paddock: HorseModel[] = [];
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  /** Angetippte Figur (0 = keine) und der goldene Ring zu ihren Füßen */
  private figure = 0;
  private readonly figureRing: Mesh;
  /** Zeit seit dem letzten Rauchwölkchen, je Wohnhaus */
  private readonly smokeTimers = new Map<number, number>();

  constructor(
    private readonly game: Game,
    private readonly scene: Scene,
  ) {
    this.buildStatic();
    scene.add(this.dynamic);
    this.buildDynamic();
    this.hoverFrame = this.makeFrameMesh(COLORS.hover, 0.85);
    this.selFrame = this.makeFrameMesh(COLORS.selected, 1);
    const ring = new RingGeometry(0.17, 0.23, 28);
    ring.rotateX(-Math.PI / 2);
    this.figureRing = new Mesh(ring, new MeshBasicMaterial({ color: COLORS.selected, transparent: true, opacity: 0.95, depthWrite: false }));
    this.figureRing.renderOrder = 2;
    this.figureRing.visible = false;
    scene.add(this.figureRing);
    game.on((e) => this.onEvent(e));
  }

  /* ---------- Aufbau ---------- */

  private place(obj: Object3D, x: number, z: number): void {
    const c = tileCenter(x, z, this.game.size);
    obj.position.set(c.x, obj.position.y, c.z);
  }

  private setPick(obj: Object3D, pick: PickResult): void {
    obj.traverse((o) => {
      if ((o as Mesh).isMesh) {
        o.userData.pick = pick;
        this.pickables.push(o);
      }
    });
  }

  private unpick(obj: Object3D): void {
    obj.traverse((o) => {
      const k = this.pickables.indexOf(o);
      if (k >= 0) this.pickables.splice(k, 1);
    });
  }

  /** Landschaft, die sich nie ändert: Wasser, Felsen, Bäume */
  private buildStatic(): void {
    const { world } = this.game;
    for (let x = 0; x < world.size; x++) {
      for (let z = 0; z < world.size; z++) {
        if (!world.tiles[x][z].water) continue;
        const w = makeWaterTile();
        this.place(w, x, z);
        this.scene.add(w);
      }
    }
    world.rocks.forEach((r, index) => {
      const rock = makeRock(r.scale, r.rot);
      this.place(rock, r.x, r.z);
      this.setPick(rock, { kind: 'rock', index });
      this.scene.add(rock);
      const rubble = makeRubble(r.rot);
      this.place(rubble, r.x, r.z);
      rubble.visible = false;
      this.setPick(rubble, { kind: 'rock', index });
      this.scene.add(rubble);
      this.rocks.push({ rock, rubble });
    });
    world.trees.forEach((t, index) => {
      const tree = makeTree(t);
      this.place(tree, t.x, t.z);
      tree.rotation.y = t.rot;
      tree.scale.setScalar(t.scale);
      this.setPick(tree, { kind: 'tree', index });
      this.scene.add(tree);
      const stump = makeStump();
      this.place(stump, t.x, t.z);
      // Ein Stumpf ist nur Deko: antippen lässt er sich nicht, bis wieder ein Baum dasteht
      stump.visible = false;
      this.scene.add(stump);
      this.trees.push({ tree, stump });
    });
  }

  /** Alles aus dem Spielstand: Wege, Gebäude, Bewohner, Baumeister, Baum- und Felszustände */
  private buildDynamic(): void {
    for (const [x, z] of this.game.state.paths) this.addPath(x, z);
    this.buildFences();
    for (const b of this.game.state.buildings) this.addBuilding(b);
    for (const v of this.allWalkers()) this.addWalker(v);
    this.trees.forEach((_, i) => this.applyTree(i));
    this.rocks.forEach((_, i) => this.applyRock(i));
  }

  private clearDynamic(): void {
    for (const b of this.buildings.values()) {
      this.unpick(b.root);
      this.disposeOwn(b);
    }
    this.buildings.clear();
    this.paths.clear();
    for (const m of this.fenceMeshes) m.dispose();
    this.fenceMeshes = [];
    this.walkers.clear();
    this.dynamic.clear();
    this.swapped.clear();
    this.hover = null;
    this.selected = null;
    this.hoverFrame.visible = false;
    this.selFrame.visible = false;
  }

  private onEvent(e: GameEvent): void {
    switch (e.type) {
      case 'buildingAdded':
        this.addBuilding(e.building);
        break;
      case 'buildingRemoved':
        this.removeBuilding(e.building);
        break;
      case 'buildingDone':
      case 'upgradeStarted':
      case 'buildingUpgraded':
        this.dress(e.building.id);
        break;
      case 'buildingMoved':
        this.moveBuilding(e.building);
        break;
      case 'treeChanged':
        this.applyTree(e.index);
        break;
      case 'rockChanged':
        this.applyRock(e.index);
        break;
      case 'pathAdded':
        this.addPath(e.x, e.z);
        break;
      case 'pathRemoved':
        this.removePath(e.x, e.z);
        break;
      case 'fenceChanged':
        this.buildFences();
        break;
      case 'horsesChanged':
        this.fillPaddock();
        break;
      case 'villagerAdded':
        this.addWalker(e.villager);
        break;
      case 'villagerRemoved':
        this.removeWalker(e.id);
        break;
      case 'soldierPromoted':
        this.promote(e.villager);
        break;
      case 'fishCaught':
        this.splash(e.x, e.z);
        break;
      case 'villagerChanged':
        // Neuer Beruf oder neue Stufe: neue Kleidung, bei einer Beförderung mit Funken
        this.removeWalker(e.villager.id);
        this.addWalker(e.villager);
        if (e.promoted) this.sparkle(e.villager);
        break;
      case 'reset':
        this.clearDynamic();
        this.buildDynamic();
        break;
    }
  }

  private applyTree(i: number): void {
    const v = this.trees[i];
    if (!v) return;
    const alive = this.game.treeAlive(i);
    const state = this.game.state.trees[i];
    v.tree.visible = alive;
    v.stump.visible = this.game.isStump(i);
    if (alive) v.tree.scale.setScalar(this.game.world.trees[i].scale * (state ? 0.7 + 0.1 * state.w : 1));
  }

  /** Felsen wird mit jedem Gang kleiner; ganz abgebaut bleibt Geröll liegen */
  private applyRock(i: number): void {
    const v = this.rocks[i];
    if (!v) return;
    const alive = this.game.rockAlive(i);
    v.rock.visible = alive;
    v.rubble.visible = this.game.isRubble(i);
    if (alive) {
      const s = this.game.world.rocks[i].scale * (0.55 + (0.45 * this.game.rockTrips(i)) / YIELD.tripsPerRock);
      v.rock.scale.set(s, s * 0.6, s);
    }
  }

  private addPath(x: number, z: number): void {
    const key = `${x},${z}`;
    if (this.paths.has(key)) return;
    const m = makePathTile();
    this.place(m, x, z);
    this.dynamic.add(m);
    this.paths.set(key, m);
  }

  private removePath(x: number, z: number): void {
    const key = `${x},${z}`;
    const m = this.paths.get(key);
    if (m) this.dynamic.remove(m);
    this.paths.delete(key);
    if (this.hover?.kind === 'path' && this.hover.x === x && this.hover.z === z) this.setHover(null);
  }

  /**
   * Zäune: ein Pfosten je Feld, dazu zwei Latten zu jedem Nachbarzaun. Über Eck verbunden wird nur,
   * wenn kein Zaun dazwischen steht (sonst gäbe es Dreiecke). Ein einzelnes Zaunfeld bekommt ein
   * kurzes Stück Zaun mit drei Pfosten, damit man es als Zaun erkennt.
   */
  private buildFences(): void {
    for (const m of this.fenceMeshes) {
      this.dynamic.remove(m);
      m.dispose();
    }
    this.fenceMeshes = [];
    const hidden = this.hiddenFence;
    const list = this.game.state.fences.filter(([x, z]) => `${x},${z}` !== hidden);
    if (!list.length) return;
    const n = this.game.size;
    const has = (x: number, z: number) => this.game.hasFence(x, z) && `${x},${z}` !== hidden;
    const linked = (x: number, z: number, dx: number, dz: number) =>
      has(x + dx, z + dz) && (dx === 0 || dz === 0 || (!has(x + dx, z) && !has(x, z + dz)));
    const posts: { x: number; z: number }[] = [];
    const rails: { x: number; z: number; len: number; yaw: number }[] = [];
    const DIRS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1], [-1, 0], [0, -1], [-1, -1], [-1, 1]];
    for (const [x, z] of list) {
      if (!has(x, z)) continue;
      const c = tileCenter(x, z, n);
      posts.push(c);
      const links = DIRS.filter(([dx, dz]) => linked(x, z, dx, dz));
      if (!links.length) {
        // Einzelnes Feld: ein kurzes Stück quer
        posts.push({ x: c.x - 0.4, z: c.z }, { x: c.x + 0.4, z: c.z });
        rails.push({ x: c.x, z: c.z, len: 0.8, yaw: Math.PI / 2 });
        continue;
      }
      // Jede Verbindung nur einmal: nach Osten, Süden und die beiden Ecken rechts
      for (const [dx, dz] of links.filter(([dx, dz]) => dx > 0 || (dx === 0 && dz > 0))) {
        const o = tileCenter(x + dx, z + dz, n);
        rails.push({ x: (c.x + o.x) / 2, z: (c.z + o.z) / 2, len: Math.hypot(o.x - c.x, o.z - c.z), yaw: Math.atan2(o.x - c.x, o.z - c.z) });
      }
    }
    const m = new Matrix4();
    const post = new InstancedMesh(this.postGeo, this.postMat, posts.length);
    posts.forEach((p, i) => post.setMatrixAt(i, m.makeTranslation(p.x, 0.22, p.z)));
    const rail = new InstancedMesh(this.railGeo, this.railMat, rails.length * 2);
    const rot = new Matrix4();
    const scale = new Matrix4();
    rails.forEach((r, i) => {
      for (const [k, y] of [0.17, 0.32].entries()) {
        m.makeTranslation(r.x, y, r.z).multiply(rot.makeRotationY(r.yaw)).multiply(scale.makeScale(1, 1, r.len));
        rail.setMatrixAt(i * 2 + k, m);
      }
    });
    for (const mesh of [post, rail]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.dynamic.add(mesh);
      this.fenceMeshes.push(mesh);
    }
  }

  private addBuilding(b: BuildingData): void {
    const root = new Group();
    const c = this.game.centerOf(b);
    root.position.set(c.x, 0, c.z);
    root.rotation.y = rotY(b.rot);
    const v: BuildingView = { data: b, root, model: new Group(), info: {}, scaffold: null, clip: null, height: 1, ownMats: [], lastGrowth: -1 };
    this.buildings.set(b.id, v);
    this.dynamic.add(root);
    this.dress(b.id);
  }

  /** Modell passend zum Zustand aufbauen: Baustelle, Aufwertung oder fertig */
  private dress(id: number): void {
    const v = this.buildings.get(id);
    if (!v) return;
    const b = v.data;
    this.unpick(v.root);
    v.root.clear();
    this.disposeOwn(v);
    const { model, info } = makeBuilding(b.type, b.level);
    v.model = model;
    v.info = info;
    v.clip = null;
    v.scaffold = null;
    v.lastGrowth = -1;
    if (!b.done) {
      // Baustelle: Das Gebäude wächst von unten nach oben aus dem Gerüst
      model.updateMatrixWorld(true);
      v.height = Math.max(0.2, new Box3().setFromObject(model).max.y);
      const clip = new Plane(new Vector3(0, -1, 0), 0);
      model.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        const own = (m.material as Material).clone();
        own.clippingPlanes = [clip];
        own.clipShadows = true;
        m.material = own;
        v.ownMats.push(own);
      });
      v.clip = clip;
      v.root.add(makeSite(b.type));
      v.scaffold = makeScaffold(b.type);
    } else if (b.up) {
      v.scaffold = makeScaffold(b.type, true);
    }
    v.root.add(model);
    if (b.type === 'fischerhuette' && b.done) {
      const jetty = this.jetty(b);
      if (jetty) v.root.add(jetty);
    }
    if (v.scaffold) v.root.add(v.scaffold);
    this.setPick(v.root, { kind: 'building', id });
    if (info.paddock) this.fillPaddock();
    if (this.marks(id)) this.applyMarks();
  }

  /** Pferde ohne Reiter auf die Koppel stellen */
  private fillPaddock(): void {
    const b = this.game.stall();
    const v = b ? this.buildings.get(b.id) : undefined;
    const pen = v?.info.paddock;
    this.paddock = [];
    if (!pen || !b?.done) return;
    pen.clear();
    const free = this.game.state.horses.filter((h) => h.rider === undefined);
    free.slice(0, PADDOCK_SPOTS.length).forEach((h, i) => {
      const m = makeHorse(h.level);
      const [x, z, rot] = PADDOCK_SPOTS[i];
      m.root.position.set(x, 0, z);
      m.root.rotation.y = rot;
      m.root.scale.setScalar(1.1);
      pen.add(m.root);
      this.paddock.push(m);
    });
    this.setPick(v!.root, { kind: 'building', id: b.id });
  }

  /** Abgerissen: Modell weg, eine Staubwolke bleibt kurz stehen */
  private removeBuilding(b: BuildingData): void {
    const v = this.buildings.get(b.id);
    if (!v) return;
    this.unpick(v.root);
    this.disposeOwn(v);
    this.dynamic.remove(v.root);
    this.buildings.delete(b.id);
    this.smokeTimers.delete(b.id);
    const c = this.game.centerOf(b);
    const { w, h } = this.game.dims(b);
    for (let i = 0; i < 6 + 4 * w * h; i++) {
      const mesh = new Mesh(smokeGeometry(), dustMaterial);
      mesh.position.set(c.x + (Math.random() - 0.5) * w * 0.8, 0.1 + Math.random() * 0.3, c.z + (Math.random() - 0.5) * h * 0.8);
      this.scene.add(mesh);
      this.chips.push({ mesh, vel: new Vector3((Math.random() - 0.5) * 0.6, 0.25 + Math.random() * 0.3, (Math.random() - 0.5) * 0.6), age: 0, life: 1.2 + Math.random() * 0.6, puff: true });
    }
    if (this.hover?.kind === 'building' && this.hover.id === b.id) this.hover = null;
    if (this.selected?.kind === 'building' && this.selected.id === b.id) this.selected = null;
    this.applyMarks();
  }

  private disposeOwn(v: BuildingView): void {
    for (const m of v.ownMats) m.dispose();
    v.ownMats = [];
  }

  /**
   * Bootssteg der Fischerhütte: von der Hütte ein Stück aufs Wasser hinaus, mit einem kleinen
   * Boot daneben. Er hängt am Gebäude, zeigt aber immer zum Wasser, egal wie es gedreht ist.
   */
  private jetty(b: BuildingData): Group | null {
    const { w, h } = this.game.dims(b);
    const tiles = this.game.world.tiles;
    const water = (x: number, z: number) => this.game.inBounds(x, z) && tiles[x][z].water;
    // Wasserfelder an der Seite der Hütte, mit der Richtung von der Hütte weg
    const sides: { fx: number; fz: number; dx: number; dz: number }[] = [];
    for (let i = 0; i < w; i++) {
      sides.push({ fx: b.x + i, fz: b.z, dx: 0, dz: -1 }, { fx: b.x + i, fz: b.z + h - 1, dx: 0, dz: 1 });
    }
    for (let j = 0; j < h; j++) {
      sides.push({ fx: b.x, fz: b.z + j, dx: -1, dz: 0 }, { fx: b.x + w - 1, fz: b.z + j, dx: 1, dz: 0 });
    }
    const side = sides.find((s) => water(s.fx + s.dx, s.fz + s.dz) && water(s.fx + 2 * s.dx, s.fz + 2 * s.dz)) ?? sides.find((s) => water(s.fx + s.dx, s.fz + s.dz));
    if (!side) return null;
    const c = this.game.centerOf(b);
    const from = tileCenter(side.fx, side.fz, this.game.size);
    const outer = new Group();
    // Gegen die Drehung des Gebäudes: Der Steg liegt in Weltrichtung
    outer.rotation.y = -rotY(b.rot);
    const g = new Group();
    g.position.set(from.x - c.x + side.dx * 0.5, 0, from.z - c.z + side.dz * 0.5);
    g.rotation.y = Math.atan2(side.dx, side.dz);
    g.add(makeJetty());
    outer.add(g);
    return outer;
  }

  private moveBuilding(b: BuildingData): void {
    const v = this.buildings.get(b.id);
    if (!v) return;
    const c = this.game.centerOf(b);
    v.root.position.set(c.x, 0, c.z);
    v.root.rotation.y = rotY(b.rot);
    // Der Steg der Fischerhütte richtet sich am Wasser aus
    if (b.type === 'fischerhuette') this.dress(b.id);
    if (this.marks(b.id)) this.applyMarks();
  }

  /** Alle Figuren, die die Spiellogik gerade bewegt */
  private allWalkers(): Villager[] {
    const g = this.game;
    return [...g.villagers, ...g.builders, ...g.leavers, ...g.soldiers, ...g.recruits];
  }

  private addWalker(v: Villager): void {
    if (this.walkers.has(v.id)) return;
    if (v.role === 'soldier' && v.troop === 'reiter') {
      const rider = makeRider(v.horse ?? 1);
      showRank(rider, v.rank ?? 0);
      this.dynamic.add(rider.root);
      this.walkers.set(v.id, { root: rider.root, body: rider.seat, arm: rider.arm, plank: null, lastPhase: 0, soldier: rider, rider });
    } else if (v.role === 'soldier' && v.troop === 'bogner') {
      const archer = makeArcher();
      showArcherRank(archer, v.rank ?? 0);
      const arrow = makeFlyingArrow();
      arrow.visible = false;
      this.dynamic.add(archer.root, arrow);
      this.walkers.set(v.id, { root: archer.root, body: archer.body, arm: archer.arm, plank: null, lastPhase: 0, archer, arrow });
    } else if (v.role === 'soldier') {
      const soldier = makeSoldier();
      showRank(soldier, v.rank ?? 0);
      this.dynamic.add(soldier.root);
      this.walkers.set(v.id, { root: soldier.root, body: soldier.body, arm: soldier.arm, plank: null, lastPhase: 0, soldier });
    } else if (v.role === 'builder') {
      const { root, body, arm, plank } = makeBuilder();
      this.dynamic.add(root);
      this.walkers.set(v.id, { root, body, arm, plank, lastPhase: 0 });
    } else {
      const { root, body, arm } = makeVillager(v.id, { job: v.job, rank: v.jobRank, f: this.game.personOf(v)?.f });
      this.dynamic.add(root);
      const chipMat = v.job === 'steinhauer' ? mat(COLORS.rock) : v.job === 'bauer' ? mat(COLORS.cropGold) : undefined;
      this.walkers.set(v.id, { root, body, arm, plank: null, lastPhase: 0, chipMat, line: arm?.getObjectByName('line') ?? null });
      // Gleich an die richtige Stelle, damit die neue Kleidung nicht kurz in der Mitte erscheint
      root.position.set(v.pos.x, 0, v.pos.z);
      root.rotation.y = v.heading;
      root.visible = !v.inside;
    }
  }

  /** Soldat befördert, bereit dafür oder auf einem anderen Pferd: neue Ausrüstung und ein paar goldene Funken */
  private promote(v: Villager): void {
    const view = this.walkers.get(v.id);
    if (!view?.soldier && !view?.archer) return;
    // Ohne Pferd kämpft ein Reiter zu Fuß: neue Figur
    if (!!view.rider !== (v.troop === 'reiter')) {
      this.removeWalker(v.id);
      this.addWalker(v);
      return;
    }
    if (view.soldier) showRank(view.soldier, v.rank ?? 0);
    if (view.archer) showArcherRank(view.archer, v.rank ?? 0);
    if (view.rider) showHorseLevel(view.rider.horse, v.horse ?? 1);
    if (!v.ready) this.sparkle(v);
  }

  /** Ein paar goldene Funken über einer Figur */
  private sparkle(v: Villager): void {
    for (let i = 0; i < 10; i++) {
      const mesh = new Mesh(box(0.03, 0.03, 0.03), this.sparkMat);
      mesh.position.set(v.pos.x, 0.45, v.pos.z);
      this.scene.add(mesh);
      const a = (i / 10) * Math.PI * 2;
      this.chips.push({ mesh, vel: new Vector3(Math.cos(a) * 0.7, 1.6 + Math.random() * 0.6, Math.sin(a) * 0.7), age: 0, life: 0.8 });
    }
  }

  /** Bewohner hat das Dorf verlassen */
  private removeWalker(id: number): void {
    const view = this.walkers.get(id);
    if (!view) return;
    this.dynamic.remove(view.root);
    if (view.arrow) this.dynamic.remove(view.arrow);
    this.walkers.delete(id);
  }

  /* ---------- Jedes Bild ---------- */

  update(now: number, dt: number): void {
    for (const v of this.buildings.values()) {
      const b = v.data;
      if (!b.done) {
        if (v.clip) v.clip.constant = 0.02 + v.height * this.game.buildProgress(b, now);
        continue;
      }
      if (v.info.spin) v.info.spin.rotation.z -= dt * (v.info.spinSpeed ?? 1);
      if (v.info.flag) v.info.flag.rotation.y = Math.sin(now / 420 + b.id) * 0.35;
      if (v.info.dummies) this.wobbleDummies(b, v.info.dummies, now);
      if (v.info.bread) {
        // Bäckerei: Glut beim Backen, Brot auf der Ablage, wenn es fertig ist
        const ready = this.game.breadReady(b, now);
        v.info.bread.visible = ready;
        if (v.info.glow) v.info.glow.visible = b.baking !== undefined && !ready;
      }
      if (v.info.glow?.visible) v.info.glow.scale.y = 0.8 + 0.25 * Math.sin(now / 110 + b.id);
      if (v.info.chimney && v.root.visible) this.smoke(b.id, v.info.chimney, dt);
      if (v.info.crops && v.info.cropMaterial) {
        const p = this.game.fieldProgress(b, now);
        if (Math.abs(p - v.lastGrowth) > 0.01 || (p === 1 && v.lastGrowth !== 1)) {
          v.lastGrowth = p;
          const k = Math.max(0, Math.min(1, (p - 0.55) / 0.45));
          v.info.cropMaterial.color.copy(CROP_GREEN).lerp(CROP_GOLD, k);
          for (const c of v.info.crops) c.scale.set(0.6 + 0.4 * p, 0.15 + 0.85 * p, 0.6 + 0.4 * p);
          this.refreshMarkColor(v.info.cropMaterial);
        }
      }
    }
    for (const v of this.allWalkers()) this.updateWalker(v, now);
    // Pferde auf der Koppel grasen
    this.paddock.forEach((h, i) => (h.neck.rotation.x = 0.35 + Math.sin(now / 900 + i * 1.7) * 0.35));
    this.updateFigureRing(now);
    this.updateChips(dt);
    if (this.selFrame.visible) (this.selFrame.material as MeshBasicMaterial).opacity = 0.75 + 0.25 * Math.sin(now / 160);
  }

  private updateWalker(v: Villager, now: number): void {
    const view = this.walkers.get(v.id);
    if (!view) return;
    view.root.visible = !v.inside;
    view.root.position.set(v.pos.x, 0, v.pos.z);
    view.root.rotation.y = v.heading;
    view.body.position.y = v.walking ? Math.abs(Math.sin(now / 90)) * 0.05 : 0;
    this.updateBadge(v, view, now);
    const working = this.game.isWorking(v);
    if (view.rider) gallop(view.rider.horse, now, v.walking ? 1 : 0);
    if (view.soldier) {
      this.animateSoldier(v, view, working, now);
      return;
    }
    if (view.archer) {
      this.animateArcher(v, view, working, now);
      return;
    }
    if (!view.arm) {
      view.body.rotation.x = working ? Math.sin(now / 70) * 0.25 : 0;
      return;
    }
    if (view.line) {
      this.animateFisher(v, view, working, now);
      return;
    }
    // Baumeister: hämmern an der Baustelle, sonst Hammer locker in der Hand
    if (view.plank) view.plank.visible = v.walking && v.task?.type === 'build';
    if (working) {
      const p = ((now + v.id * 137) % HAMMER_MS) / HAMMER_MS;
      // Langsam ausholen, schnell zuschlagen
      view.arm.rotation.x = p < 0.72 ? -1.1 - 2.2 * Math.sin((p / 0.72) * (Math.PI / 2)) : -3.3 + 2.2 * ((p - 0.72) / 0.28);
      view.body.rotation.x = 0.12;
      if (p < view.lastPhase) this.spawnChips(view.arm, view.chipMat);
      view.lastPhase = p;
    } else {
      view.arm.rotation.x = v.walking ? -0.3 + Math.sin(now / 90) * 0.35 : -0.35;
      view.body.rotation.x = 0;
      view.lastPhase = 0;
    }
  }

  /** Goldener Pfeil über Bewohnern und Soldaten, die aufsteigen können */
  private updateBadge(v: Villager, view: WalkerView, now: number): void {
    if (!v.ready && !view.badge) return;
    if (!view.badge) {
      const badge = new Mesh(cone(0.06, 0.1, 4), this.sparkMat);
      badge.castShadow = false;
      view.root.add(badge);
      view.badge = badge;
    }
    view.badge.visible = !!v.ready;
    if (!v.ready) return;
    view.badge.position.y = (view.rider ? 0.98 : 0.66) + Math.sin(now / 260 + v.id) * 0.03;
    view.badge.rotation.y = now / 500;
  }

  /** Fischer: Rute ruhig übers Wasser halten, die Pose wippt; unterwegs trägt er die Rute vor sich */
  private animateFisher(v: Villager, view: WalkerView, working: boolean, now: number): void {
    const arm = view.arm!;
    const line = view.line!;
    const fishing = working && v.task?.type === 'fish';
    line.visible = fishing;
    view.body.rotation.x = fishing ? 0.06 : 0;
    if (!fishing) {
      arm.rotation.x = v.walking ? -0.3 + Math.sin(now / 90) * 0.2 : -0.35;
      return;
    }
    arm.rotation.x = -0.75 + Math.sin(now / 650 + v.id) * 0.04;
    // Die Schnur hängt senkrecht von der Spitze bis kurz über das Wasser
    line.rotation.x = -(arm.rotation.x + ROD_TILT + view.body.rotation.x);
    view.root.updateMatrixWorld(true);
    const tip = line.getWorldPosition(this.tmp);
    const len = Math.max(0.05, tip.y - 0.04);
    const [cord, float] = line.children;
    cord.scale.y = len / 0.5;
    cord.position.y = -len / 2;
    float.position.y = -len + Math.max(0, Math.sin(now / 260 + v.id)) * 0.02;
  }

  /** Ein Fisch hat angebissen: Wasser spritzt an der Pose des nächsten Fischers */
  private splash(x: number, z: number): void {
    const c = tileCenter(x, z, this.game.size);
    let at: Vector3 | null = null;
    let best = Infinity;
    for (const v of this.game.villagers) {
      const view = this.walkers.get(v.id);
      if (!view?.line) continue;
      const d = Math.hypot(v.pos.x - c.x, v.pos.z - c.z);
      if (d < best && d < 1.6) {
        best = d;
        const float = view.line.children[1];
        at = float ? float.getWorldPosition(new Vector3()) : null;
      }
    }
    at ??= new Vector3(c.x, 0.05, c.z);
    const material = mat(COLORS.water);
    for (let i = 0; i < 5; i++) {
      const mesh = new Mesh(box(0.03, 0.03, 0.03), material);
      mesh.position.copy(at);
      this.scene.add(mesh);
      this.chips.push({ mesh, vel: new Vector3((Math.random() - 0.5) * 0.9, 0.9 + Math.random() * 0.6, (Math.random() - 0.5) * 0.9), age: 0 });
    }
  }

  /** Soldat: beim Üben ausholen und zuschlagen, sonst das Schwert locker halten */
  private animateSoldier(v: Villager, view: WalkerView, working: boolean, now: number): void {
    const arm = view.arm!;
    if (working && v.task?.type === 'drill') {
      const p = swingPhase(v, now);
      // Langsam ausholen, schnell zuschlagen
      arm.rotation.x = p < STRIKE_AT ? -0.8 - 1.9 * Math.sin((p / STRIKE_AT) * (Math.PI / 2)) : -2.7 + 2.1 * ((p - STRIKE_AT) / (1 - STRIKE_AT));
      view.body.rotation.x = p < STRIKE_AT ? -0.05 : 0.14;
      view.lastPhase = p;
    } else {
      arm.rotation.x = v.walking ? -0.3 + Math.sin(now / 90) * 0.3 : -0.35;
      view.body.rotation.x = 0;
      view.lastPhase = 0;
    }
  }

  /**
   * Bogenschütze beim Üben: Pfeil auflegen, Sehne spannen, loslassen. Der Pfeil fliegt im
   * Bogen zur Strohpuppe und steckt kurz darin. Sonst trägt er den Bogen locker in der Hand.
   */
  private animateArcher(v: Villager, view: WalkerView, working: boolean, now: number): void {
    const m = view.archer!;
    const arrow = view.arrow!;
    view.body.rotation.x = 0;
    const b = working && v.task?.type === 'drill' ? this.game.getBuilding(v.task.building) : undefined;
    if (!b || v.task?.type !== 'drill') {
      aimArcher(m, 0, 0, false);
      arrow.visible = false;
      return;
    }
    const p = shootPhase(v, now);
    const pull = p < 0.12 ? 0 : p < 0.5 ? Math.sin(((p - 0.12) / 0.38) * (Math.PI / 2)) : p < RELEASE_AT ? 1 : 0;
    aimArcher(m, 1, pull, p < RELEASE_AT || p > ARROW_GONE);
    view.body.rotation.x = p < RELEASE_AT ? -0.04 * pull : 0;
    arrow.visible = p >= RELEASE_AT && p < ARROW_GONE;
    if (!arrow.visible) return;
    // Von der Bogenhand zur Puppe, leicht im Bogen
    const to = this.game.drillSpot(b, v.task.spot, true).face;
    const dx = to.x - v.pos.x;
    const dz = to.z - v.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const x0 = v.pos.x + (dx / len) * 0.2;
    const z0 = v.pos.z + (dz / len) * 0.2;
    const x1 = to.x - (dx / len) * 0.07;
    const z1 = to.z - (dz / len) * 0.07;
    const f = Math.min(1, (p - RELEASE_AT) / (ARROW_HIT - RELEASE_AT));
    arrow.position.set(x0 + (x1 - x0) * f, 0.3 + Math.sin(f * Math.PI) * 0.1, z0 + (z1 - z0) * f);
    arrow.rotation.set(0, Math.atan2(dx, dz), 0);
    arrow.rotateX(f < 1 ? -0.5 * Math.cos(f * Math.PI) : 0);
  }

  /** Strohpuppen wackeln, wenn ein Krieger sie trifft oder ein Pfeil einschlägt */
  private wobbleDummies(b: BuildingData, dummies: Object3D[], now: number): void {
    dummies.forEach((d, dummy) => {
      let tilt = 0;
      for (const s of this.game.soldiers) {
        if (s.task?.type !== 'drill' || s.task.building !== b.id || !this.game.isWorking(s)) continue;
        if (s.task.bow && s.task.spot % 2 === dummy) {
          const p = shootPhase(s, now);
          const q = (p - ARROW_HIT) / 0.2;
          if (q >= 0 && q <= 1) tilt = Math.min(tilt, -0.22 * Math.sin(q * Math.PI));
        } else if (!s.task.bow && s.task.spot === dummy) {
          const p = swingPhase(s, now);
          if (p >= STRIKE_AT) tilt = Math.min(tilt, -0.3 * Math.sin(((p - STRIKE_AT) / (1 - STRIKE_AT)) * Math.PI));
        }
      }
      d.rotation.x = tilt;
    });
  }

  /** Rauch aus dem Schornstein, solange jemand zu Hause ist */
  private smoke(id: number, chimney: Object3D, dt: number): void {
    if (!this.game.insideCount(id)) {
      this.smokeTimers.delete(id);
      return;
    }
    const t = (this.smokeTimers.get(id) ?? SMOKE_EVERY) + dt;
    if (t < SMOKE_EVERY) {
      this.smokeTimers.set(id, t);
      return;
    }
    this.smokeTimers.set(id, 0);
    const mesh = new Mesh(smokeGeometry(), smokeMaterial);
    chimney.getWorldPosition(mesh.position);
    this.scene.add(mesh);
    this.chips.push({ mesh, vel: new Vector3(0.06 + Math.random() * 0.05, 0.32, -0.03 + Math.random() * 0.06), age: 0, life: SMOKE_LIFE, puff: true });
  }

  /** Ein paar Späne fliegen, wenn der Hammer auftrifft */
  private spawnChips(arm: Group, material: Material = this.chipMat): void {
    const at = arm.localToWorld(this.tmp.set(0, -0.3, 0));
    for (let i = 0; i < 3; i++) {
      const mesh = new Mesh(box(0.035, 0.035, 0.035), material);
      mesh.position.copy(at);
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      this.scene.add(mesh);
      this.chips.push({ mesh, vel: new Vector3((Math.random() - 0.5) * 1.2, 1 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2), age: 0 });
    }
  }

  private updateChips(dt: number): void {
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      const life = c.life ?? CHIP_LIFE;
      c.age += dt;
      if (c.puff) {
        // Wölkchen werden größer und verschwinden zum Schluss
        const k = c.age / life;
        c.mesh.scale.setScalar(Math.max(0.01, (0.7 + 1.3 * k) * (k > 0.7 ? (1 - k) / 0.3 : 1)));
      } else {
        c.vel.y -= 6 * dt;
        c.mesh.scale.setScalar(Math.max(0.01, 1 - c.age / life));
      }
      c.mesh.position.addScaledVector(c.vel, dt);
      if (c.age >= life) {
        this.scene.remove(c.mesh);
        this.chips.splice(i, 1);
      }
    }
  }

  /* ---------- Antippen ---------- */

  pick(ray: Raycaster): PickResult | null {
    const hit = ray.intersectObjects(this.pickables, false).find((h) => isShown(h.object));
    return hit ? (hit.object.userData.pick as PickResult) : null;
  }

  /**
   * Bewohner, Baumeister oder Soldat unter dem Finger: Id der Figur, sonst 0.
   * Die Figuren sind klein, deshalb zählt der Abstand des Strahls zu ihrer Mittellinie.
   */
  pickFigure(ray: Raycaster): number {
    const g = this.game;
    let best = 0;
    let bestDist = FIGURE_PICK * FIGURE_PICK;
    for (const v of [...g.villagers, ...g.builders, ...g.soldiers]) {
      if (v.inside || !this.walkers.has(v.id)) continue;
      const d = ray.ray.distanceSqToSegment(this.tmp.set(v.pos.x, 0.05, v.pos.z), this.tmp2.set(v.pos.x, 0.48, v.pos.z));
      if (d < bestDist) {
        bestDist = d;
        best = v.id;
      }
    }
    return best;
  }

  /** Angetippte Figur mit einem goldenen Ring markieren (0 = keine) */
  selectFigure(id: number): void {
    this.figure = id;
    this.updateFigureRing(0);
  }

  private updateFigureRing(now: number): void {
    const v = this.figure ? this.game.figure(this.figure) : undefined;
    this.figureRing.visible = !!v && !v.inside;
    if (!v) return;
    this.figureRing.position.set(v.pos.x, 0.04, v.pos.z);
    this.figureRing.scale.setScalar(1 + 0.06 * Math.sin(now / 200));
  }

  /* ---------- Markierungen: Überfahren mit der Maus und Antippen ---------- */

  setHover(t: MarkTarget | null): void {
    if (same(t, this.hover)) return;
    this.hover = t;
    this.applyMarks();
  }

  setSelected(t: MarkTarget | null): void {
    if (same(t, this.selected)) return;
    this.selected = t;
    this.applyMarks();
  }

  private makeFrameMesh(color: string, opacity: number): Mesh {
    const m = new Mesh(frameGeometry(1, 1), new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    m.position.y = 0.05;
    m.renderOrder = 2;
    m.visible = false;
    this.scene.add(m);
    return m;
  }

  /** Betrifft eine Markierung dieses Gebäude? */
  private marks(id: number): boolean {
    return (this.hover?.kind === 'building' && this.hover.id === id) || (this.selected?.kind === 'building' && this.selected.id === id);
  }

  private objectsOf(t: MarkTarget): Object3D[] {
    if (t.kind === 'tree') {
      const v = this.trees[t.index];
      return v ? [v.tree, v.stump] : [];
    }
    if (t.kind === 'rock') {
      const v = this.rocks[t.index];
      return v ? [v.rock, v.rubble] : [];
    }
    if (t.kind === 'path') {
      const m = this.paths.get(`${t.x},${t.z}`);
      return m ? [m] : [];
    }
    // Zäune sind ein gemeinsames Netz: Sie bekommen nur den Rahmen
    if (t.kind === 'fence') return [];
    const b = this.buildings.get(t.id);
    return b ? [b.root] : [];
  }

  /** Mitte und Größe des Bodenrahmens */
  private frameOf(t: MarkTarget): { x: number; z: number; w: number; h: number } | null {
    const n = this.game.size;
    if (t.kind === 'building') {
      const b = this.game.getBuilding(t.id);
      if (!b) return null;
      return { ...this.game.centerOf(b), ...this.game.dims(b) };
    }
    const cell = t.kind === 'tree' ? this.game.world.trees[t.index] : t.kind === 'rock' ? this.game.world.rocks[t.index] : t;
    return cell ? { ...tileCenter(cell.x, cell.z, n), w: 1, h: 1 } : null;
  }

  private applyMarks(): void {
    for (const [mesh, orig] of this.swapped) mesh.material = orig;
    this.swapped.clear();
    const both = this.hover && this.selected && same(this.hover, this.selected);
    this.placeFrame(this.hoverFrame, both ? null : this.hover);
    this.placeFrame(this.selFrame, this.selected);
    if (this.hover && !both) this.tint(this.hover, this.hoverMats, 0.22);
    if (this.selected) this.tint(this.selected, this.selMats, 0.4);
  }

  private placeFrame(frame: Mesh, t: MarkTarget | null): void {
    const f = t ? this.frameOf(t) : null;
    frame.visible = !!f;
    if (!f) return;
    frame.geometry = frameGeometry(f.w, f.h);
    frame.position.set(f.x, 0.05, f.z);
  }

  /** Teile aufhellen: Materialien werden gegen helle Kopien getauscht */
  private tint(t: MarkTarget, cache: WeakMap<Material, Material>, strength: number): void {
    for (const obj of this.objectsOf(t)) {
      obj.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh || this.swapped.has(m)) return;
        const orig = m.material as Material;
        let lit = cache.get(orig);
        if (!lit) {
          lit = orig.clone();
          const e = lit as MeshLambertMaterial;
          if (e.emissive) {
            e.emissive.set(COLORS.hover);
            e.emissiveIntensity = strength;
          }
          lit.clippingPlanes = orig.clippingPlanes;
          cache.set(orig, lit);
        }
        const c = (orig as MeshLambertMaterial).color;
        if (c) (lit as MeshLambertMaterial).color.copy(c);
        this.swapped.set(m, orig);
        m.material = lit;
      });
    }
  }

  /** Feldfarbe ändert sich beim Wachsen: auch die helle Kopie nachziehen */
  private refreshMarkColor(orig: MeshLambertMaterial): void {
    for (const cache of [this.hoverMats, this.selMats]) {
      const lit = cache.get(orig) as MeshLambertMaterial | undefined;
      lit?.color.copy(orig.color);
    }
  }

  /* ---------- Bauvorschau und Verschieben ---------- */

  showGhost(type: BuildingType, level = 1, rot = 0): void {
    this.hideGhost();
    const def = BUILDINGS[type];
    const ghost = new Group();
    ghost.rotation.y = rotY(rot);
    const { model } = makeBuilding(type, level);
    this.ghostify(model);
    ghost.add(model);
    const fp = new Mesh(new PlaneGeometry(def.w, def.h), this.footprintMat);
    fp.rotation.x = -Math.PI / 2;
    fp.position.y = 0.06;
    fp.userData.disposable = true;
    ghost.add(fp);
    this.scene.add(ghost);
    this.ghost = ghost;
  }

  /** Vorschau eines Zaunfelds beim Verschieben: ein kurzes Stück Zaun */
  showFenceGhost(): void {
    this.hideGhost();
    const ghost = new Group();
    for (const x of [-0.4, 0, 0.4]) {
      const p = new Mesh(this.postGeo, this.postMat);
      p.position.set(x, 0.22, 0);
      ghost.add(p);
    }
    for (const y of [0.17, 0.32]) {
      const r = new Mesh(this.railGeo, this.railMat);
      r.position.set(0, y, 0);
      r.rotation.y = Math.PI / 2;
      r.scale.z = 0.8;
      ghost.add(r);
    }
    this.ghostify(ghost);
    this.scene.add(ghost);
    this.ghost = ghost;
  }

  /** Vorschau eines Wegfelds beim Verschieben */
  showPathGhost(): void {
    this.hideGhost();
    const ghost = new Group();
    const tile = makePathTile();
    this.ghostify(tile);
    tile.position.y = 0.04;
    ghost.add(tile);
    this.scene.add(ghost);
    this.ghost = ghost;
  }

  private ghostify(obj: Object3D): void {
    obj.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.material = this.ghostMat;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
  }

  /** Vorschau drehen (Grundfläche dreht mit) */
  turnGhost(rot: number): void {
    if (this.ghost) this.ghost.rotation.y = rotY(rot);
  }

  /** Vorschau verschieben; w und h sind die Maße mit Drehung */
  moveGhost(w: number, h: number, x: number, z: number, valid: boolean): void {
    if (!this.ghost) return;
    const c = footprintCenter(x, z, w, h, this.game.size);
    this.ghost.position.set(c.x, 0, c.z);
    const col = valid ? COLORS.ghostOk : COLORS.ghostBad;
    this.ghostMat.color.set(col);
    this.footprintMat.color.set(col);
  }

  /** Trifft ein Strahl die Vorschau (auch Dach oder Mühlenflügel, nicht nur die Grundfläche)? */
  ghostHit(ray: Raycaster): boolean {
    return !!this.ghost && ray.intersectObject(this.ghost, true).length > 0;
  }

  /** Felder direkt an einem Weg leicht grün einfärben, solange gebaut oder verschoben wird (leer = ausblenden) */
  showBuildHints(cells: { x: number; z: number }[]): void {
    if (this.hints) {
      this.scene.remove(this.hints);
      this.hints.dispose();
      this.hints = null;
    }
    if (!cells.length) return;
    const mesh = new InstancedMesh(this.hintGeo, this.hintMat, cells.length);
    const m = new Matrix4();
    cells.forEach((cell, i) => {
      const c = tileCenter(cell.x, cell.z, this.game.size);
      mesh.setMatrixAt(i, m.makeRotationX(-Math.PI / 2).setPosition(c.x, 0.045, c.z));
    });
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    this.hints = mesh;
  }

  hideGhost(): void {
    if (!this.ghost) return;
    this.scene.remove(this.ghost);
    this.ghost.traverse((o) => {
      if (o.userData.disposable) (o as Mesh).geometry.dispose();
    });
    this.ghost = null;
  }

  /** Gebäude ausblenden, solange es verschoben wird */
  setBuildingHidden(id: number, hidden: boolean): void {
    const v = this.buildings.get(id);
    if (v) v.root.visible = !hidden;
  }

  setPathHidden(x: number, z: number, hidden: boolean): void {
    const m = this.paths.get(`${x},${z}`);
    if (m) m.visible = !hidden;
  }

  /** Zaunfeld ausblenden, solange es verschoben wird */
  setFenceHidden(x: number, z: number, hidden: boolean): void {
    const key = hidden ? `${x},${z}` : null;
    if (key === this.hiddenFence) return;
    this.hiddenFence = key;
    this.buildFences();
  }
}

/** Vierteldrehungen im Uhrzeigersinn (von oben gesehen) als Winkel um die Hochachse */
const rotY = (rot: number): number => (-rot * Math.PI) / 2;

/** 0…1 innerhalb eines Schwerthiebs; zwei Soldaten im Kampfkreis schlagen abwechselnd */
function swingPhase(v: Villager, now: number): number {
  const offset = v.task?.type === 'drill' ? v.task.spot * (SWING_MS / 2) : 0;
  return ((now + offset) % SWING_MS) / SWING_MS;
}

/** 0…1 innerhalb eines Schusses; Bogenschützen auf verschiedenen Plätzen schießen versetzt */
function shootPhase(v: Villager, now: number): number {
  const offset = v.task?.type === 'drill' ? v.task.spot * (SHOOT_MS * 0.37) : 0;
  return ((now + offset) % SHOOT_MS) / SHOOT_MS;
}

/** Fliegender Pfeil: Schaft mit Spitze und Federn, zeigt nach +z */
function makeFlyingArrow(): Group {
  const g = new Group();
  g.add(part(box(0.014, 0.014, 0.3), '#D9C8A6'));
  g.add(part(box(0.026, 0.026, 0.035), '#55504A', 0, 0, 0.15));
  g.add(part(box(0.004, 0.04, 0.06), '#E8E0D0', 0, 0, -0.13));
  return g;
}

function isShown(o: Object3D | null): boolean {
  while (o) {
    if (!o.visible) return false;
    o = o.parent;
  }
  return true;
}
