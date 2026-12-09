/*
 * Die 3D-Ansicht des Spielstands. Sie liest den Zustand aus Game, hört auf
 * dessen Ereignisse und ändert selbst nie Spielregeln.
 */
import { Color, Group, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, type LineSegments, type Raycaster, type Scene } from 'three';
import { BUILDINGS } from '../game/config';
import type { Game } from '../game/game';
import type { BuildingData, BuildingType, GameEvent } from '../game/types';
import { footprintCenter, tileCenter } from '../game/world';
import { COLORS, makeBuilding, makePathTile, makeRock, makeScaffold, makeStump, makeTree, makeVillager, makeWaterTile, type ModelInfo } from './models';

export type PickResult = { kind: 'tree'; index: number } | { kind: 'building'; id: number } | { kind: 'rock'; index: number };

interface BuildingView {
  data: BuildingData;
  root: Group;
  model: Group;
  info: ModelInfo;
  scaffold: LineSegments | null;
  lastGrowth: number;
}
interface TreeView {
  tree: Group;
  stump: Mesh;
}
interface VillagerView {
  root: Group;
  body: Group;
}

const CROP_GREEN = new Color(COLORS.cropGreen);
const CROP_GOLD = new Color(COLORS.cropGold);

export class GameView {
  private readonly pickables: Object3D[] = [];
  private readonly trees: TreeView[] = [];
  private readonly buildings = new Map<number, BuildingView>();
  private readonly paths = new Map<string, Mesh>();
  private readonly villagers = new Map<number, VillagerView>();
  private readonly dynamic = new Group();
  private ghost: Group | null = null;
  private readonly ghostMat = new MeshBasicMaterial({ color: COLORS.ghostOk, transparent: true, opacity: 0.55 });
  private readonly footprintMat = new MeshBasicMaterial({ color: COLORS.ghostOk, transparent: true, opacity: 0.35 });

  constructor(
    private readonly game: Game,
    private readonly scene: Scene,
  ) {
    this.buildStatic();
    scene.add(this.dynamic);
    this.buildDynamic();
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
      const m = makeRock(r.scale, r.rot);
      this.place(m, r.x, r.z);
      this.setPick(m, { kind: 'rock', index });
      this.scene.add(m);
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
      stump.visible = false;
      this.setPick(stump, { kind: 'tree', index });
      this.scene.add(stump);
      this.trees.push({ tree, stump });
    });
  }

  /** Alles aus dem Spielstand: Wege, Gebäude, Bewohner, Baumzustände */
  private buildDynamic(): void {
    for (const [x, z] of this.game.state.paths) this.addPath(x, z);
    for (const b of this.game.state.buildings) this.addBuilding(b);
    for (const v of this.game.villagers) this.addVillager(v.id);
    this.trees.forEach((_, i) => this.applyTree(i));
  }

  private clearDynamic(): void {
    for (const b of this.buildings.values()) this.unpick(b.root);
    this.buildings.clear();
    this.paths.clear();
    this.villagers.clear();
    this.dynamic.clear();
  }

  private onEvent(e: GameEvent): void {
    switch (e.type) {
      case 'buildingAdded':
        this.addBuilding(e.building);
        break;
      case 'buildingDone':
        this.finishBuilding(e.building.id);
        break;
      case 'upgradeStarted':
        this.startUpgrade(e.building.id);
        break;
      case 'buildingUpgraded':
        this.finishUpgrade(e.building.id);
        break;
      case 'treeChanged':
        this.applyTree(e.index);
        break;
      case 'pathAdded':
        this.addPath(e.x, e.z);
        break;
      case 'pathRemoved':
        this.removePath(e.x, e.z);
        break;
      case 'villagerAdded':
        this.addVillager(e.villager.id);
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
  }

  private addBuilding(b: BuildingData): void {
    const def = BUILDINGS[b.type];
    const root = new Group();
    const c = footprintCenter(b.x, b.z, def.w, def.h, this.game.size);
    root.position.set(c.x, 0, c.z);
    const { model, info } = makeBuilding(b.type, b.level);
    root.add(model);
    let scaffold: LineSegments | null = null;
    if (!b.done) {
      scaffold = makeScaffold(b.type);
      root.add(scaffold);
      model.scale.y = 0.08;
    } else if (b.up) {
      scaffold = makeScaffold(b.type, true);
      root.add(scaffold);
    }
    this.setPick(root, { kind: 'building', id: b.id });
    this.dynamic.add(root);
    this.buildings.set(b.id, { data: b, root, model, info, scaffold, lastGrowth: -1 });
  }

  private finishBuilding(id: number): void {
    const v = this.buildings.get(id);
    if (!v) return;
    if (v.scaffold) v.root.remove(v.scaffold);
    v.scaffold = null;
    v.model.scale.y = 1;
    v.lastGrowth = -1;
  }

  /** Gerüst um ein Gebäude, das aufgewertet wird; es arbeitet derweil weiter */
  private startUpgrade(id: number): void {
    const v = this.buildings.get(id);
    if (!v || v.scaffold) return;
    v.scaffold = makeScaffold(v.data.type, true);
    v.root.add(v.scaffold);
  }

  /** Modell gegen das der neuen Stufe tauschen */
  private finishUpgrade(id: number): void {
    const v = this.buildings.get(id);
    if (!v) return;
    this.unpick(v.root);
    v.root.clear();
    const { model, info } = makeBuilding(v.data.type, v.data.level);
    v.root.add(model);
    v.model = model;
    v.info = info;
    v.scaffold = null;
    v.lastGrowth = -1;
    this.setPick(v.root, { kind: 'building', id });
  }

  private addVillager(id: number): void {
    if (this.villagers.has(id)) return;
    const { root, body } = makeVillager(id);
    this.dynamic.add(root);
    this.villagers.set(id, { root, body });
  }

  /* ---------- Jedes Bild ---------- */

  update(now: number, dt: number): void {
    for (const v of this.buildings.values()) {
      const b = v.data;
      if (!b.done) {
        v.model.scale.y = 0.08 + 0.92 * this.game.buildProgress(b, now);
        continue;
      }
      if (v.info.spin) v.info.spin.rotation.z -= dt * (v.info.spinSpeed ?? 1);
      if (v.info.crops && v.info.cropMaterial) {
        const p = this.game.fieldProgress(b, now);
        if (Math.abs(p - v.lastGrowth) > 0.01 || (p === 1 && v.lastGrowth !== 1)) {
          v.lastGrowth = p;
          const k = Math.max(0, Math.min(1, (p - 0.55) / 0.45));
          v.info.cropMaterial.color.copy(CROP_GREEN).lerp(CROP_GOLD, k);
          for (const c of v.info.crops) c.scale.set(0.6 + 0.4 * p, 0.15 + 0.85 * p, 0.6 + 0.4 * p);
        }
      }
    }
    for (const v of this.game.villagers) {
      const view = this.villagers.get(v.id);
      if (!view) continue;
      view.root.position.set(v.pos.x, 0, v.pos.z);
      view.root.rotation.y = v.heading;
      view.body.position.y = v.walking ? Math.abs(Math.sin(now / 90)) * 0.05 : 0;
      view.body.rotation.x = this.game.isWorking(v) ? Math.sin(now / 70) * 0.25 : 0;
    }
  }

  /* ---------- Antippen ---------- */

  pick(ray: Raycaster): PickResult | null {
    const hit = ray.intersectObjects(this.pickables, false).find((h) => isShown(h.object));
    return hit ? (hit.object.userData.pick as PickResult) : null;
  }

  /* ---------- Bauvorschau ---------- */

  showGhost(type: BuildingType): void {
    this.hideGhost();
    const def = BUILDINGS[type];
    const ghost = new Group();
    const { model } = makeBuilding(type);
    model.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.material = this.ghostMat;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    ghost.add(model);
    const fp = new Mesh(new PlaneGeometry(def.w, def.h), this.footprintMat);
    fp.rotation.x = -Math.PI / 2;
    fp.position.y = 0.06;
    fp.userData.disposable = true;
    ghost.add(fp);
    this.scene.add(ghost);
    this.ghost = ghost;
  }

  moveGhost(type: BuildingType, x: number, z: number, valid: boolean): void {
    if (!this.ghost) return;
    const def = BUILDINGS[type];
    const c = footprintCenter(x, z, def.w, def.h, this.game.size);
    this.ghost.position.set(c.x, 0, c.z);
    const col = valid ? COLORS.ghostOk : COLORS.ghostBad;
    this.ghostMat.color.set(col);
    this.footprintMat.color.set(col);
  }

  hideGhost(): void {
    if (!this.ghost) return;
    this.scene.remove(this.ghost);
    this.ghost.traverse((o) => {
      if (o.userData.disposable) (o as Mesh).geometry.dispose();
    });
    this.ghost = null;
  }
}

function isShown(o: Object3D | null): boolean {
  while (o) {
    if (!o.visible) return false;
    o = o.parent;
  }
  return true;
}
