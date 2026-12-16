/*
 * Ein Überfall im eigenen Dorf: Räuber, Soldaten, Pfeile und Steine aus der Simulation des Spiels.
 * Die Grafik liest nur aus game.raidSim; was die Türme und Katapulte selbst tun, zeigt GameView.
 */
import { Group, Mesh, Vector3, type Camera, type Scene } from 'three';
import type { RaiderKind, TroopKind } from '../game/config';
import type { Game } from '../game/game';
import { RAID_STEP, RaidSim, type RaidFighter, type RaidShot } from '../game/raid';
import type { Vec2 } from '../game/types';
import { aimArcher, box, dustMaterial, gallop, ico, mat, part, smokeGeometry } from './models';
import { makeRaider, makeTroop, type SiteFigure } from './siteModels';
import { BAR_Y, makeArrow, makeBar, setBar, type Bar } from './siteView';

interface FigView {
  f: RaidFighter;
  fig: SiteFigure;
  bar: Bar;
  rot: number;
  /** Räuber: Beutesack auf dem Rücken, sobald er geplündert hat */
  sack: Mesh | null;
}

interface Effect {
  mesh: Mesh;
  vel: Vector3;
  age: number;
  life: number;
  puff: boolean;
}

/** Höhe, aus der die Pfeile eines Turms und die Steine eines Katapults kommen */
const TOWER_Y = 1.3;
const CATAPULT_Y = 1.05;
/** Nur was so kurz zurückliegt, bekommt noch Staub und Funken (nicht beim Nachrechnen nach dem Laden) */
const LIVE_S = 0.8;

const stoneMat = mat('#8E8A80');
const dirtMat = mat('#7A6448');
const coinMat = mat('#E8C547');

export class RaidView {
  private readonly group = new Group();
  private sim: RaidSim | null = null;
  private views: FigView[] = [];
  private cursor = 0;
  private readonly arrows = new Map<RaidShot, Group>();
  private readonly stones = new Map<RaidShot, Mesh>();
  private readonly arrowPool: Group[] = [];
  private readonly stonePool: Mesh[] = [];
  private readonly effects: Effect[] = [];
  private lastNow = 0;

  constructor(
    private readonly game: Game,
    private readonly scene: Scene,
    private readonly camera: Camera,
  ) {
    scene.add(this.group);
  }

  /** Jedes Bild: Figuren an ihren Platz, Pfeile und Steine im Flug, Staub und Funken */
  update(now: number): void {
    const dt = this.lastNow ? Math.max(0, Math.min(0.1, (now - this.lastNow) / 1000)) : 0;
    this.lastNow = now;
    this.updateEffects(dt);
    const sim = this.game.raidSim;
    const raid = this.game.state.raid;
    if (sim !== this.sim) this.rebuild(sim);
    if (!sim || !raid) return;
    const t = (now - raid.at) / 1000;
    // Die Figuren stehen zwischen dem vorletzten und dem letzten Schritt (weich, einen Schritt hinterher)
    const alpha = Math.max(0, Math.min(1, (t - sim.time) / RAID_STEP));
    const shown = sim.time - RAID_STEP + alpha * RAID_STEP;
    this.readLog(sim, t);
    this.render(sim, shown, alpha);
  }

  /** Mitte des Geschehens (Weltkoordinaten): die Räuber im Dorf, sonst ihr Eingang */
  center(): Vec2 | null {
    const raid = this.game.state.raid;
    if (!raid) return null;
    const half = this.game.size / 2;
    const live = this.sim?.fighters.filter((f) => f.side === 'r' && RaidSim.active(f)) ?? [];
    if (!live.length) return { x: raid.entry.x + 0.5 - half, z: raid.entry.z + 0.5 - half };
    const x = live.reduce((s, f) => s + f.x, 0) / live.length;
    const z = live.reduce((s, f) => s + f.z, 0) / live.length;
    return { x: x - half, z: z - half };
  }

  /** Neuer Überfall oder keiner mehr: Figuren neu anlegen oder abräumen */
  private rebuild(sim: RaidSim | null): void {
    this.group.clear();
    this.arrows.clear();
    this.stones.clear();
    this.arrowPool.length = 0;
    this.stonePool.length = 0;
    this.views = [];
    this.sim = sim;
    // Was vor dem ersten Bild passiert ist (nach dem Laden nachgerechnet), zeigen wir nicht mehr
    this.cursor = sim?.log.length ?? 0;
    if (!sim) return;
    for (const f of sim.fighters) {
      const fig = f.side === 'r' ? makeRaider(f.kind as RaiderKind) : makeTroop(f.kind as TroopKind, f.rank, f.horse);
      let sack: Mesh | null = null;
      if (f.side === 'r') {
        sack = part(ico(0.12), '#C8A06A', 0, 0.27, -0.14);
        sack.scale.set(1, 1.15, 0.8);
        sack.visible = false;
        fig.body.add(sack);
      }
      fig.root.visible = false;
      const bar = makeBar(f.side === 's');
      this.group.add(fig.root, bar.root);
      this.views.push({ f, fig, bar, rot: f.rot, sack });
    }
  }

  /** Was seit dem letzten Bild passiert ist: Treffer, Einschläge, Plündern */
  private readLog(sim: RaidSim, t: number): void {
    const half = this.game.size / 2;
    for (; this.cursor < sim.log.length; this.cursor++) {
      const { t: at, e } = sim.log[this.cursor];
      if (t - at > LIVE_S) continue;
      if (e.type === 'hit') this.puff(e.x - half, 0.3, e.z - half, 0.5);
      else if (e.type === 'boom') this.boom(e.x - half, e.z - half);
      else if (e.type === 'die' || e.type === 'down' || e.type === 'enter' || e.type === 'steal') {
        const f = sim.fighters[e.id];
        if (!f) continue;
        if (e.type === 'steal') this.coins(f.x - half, f.z - half);
        else this.puff(f.x - half, 0.1, f.z - half, e.type === 'enter' ? 1.2 : 0.9);
      }
    }
  }

  private render(sim: RaidSim, t: number, alpha: number): void {
    const q = this.camera.quaternion;
    const half = this.game.size / 2;
    const pos = (f: RaidFighter) => ({ x: f.px + (f.x - f.px) * alpha - half, z: f.pz + (f.z - f.pz) * alpha - half });
    for (const v of this.views) {
      const { f, fig, bar } = v;
      if (f.mode === 'wait' || f.mode === 'gone') {
        fig.root.visible = false;
        bar.root.visible = false;
        continue;
      }
      const p = pos(f);
      fig.root.visible = true;
      fig.root.position.set(p.x, 0, p.z);
      if (f.mode === 'dead' || f.mode === 'down') {
        // Besiegte Räuber fallen um und verschwinden; verwundete Soldaten bleiben liegen
        bar.root.visible = false;
        const k = Math.max(0, t - f.since);
        fig.body.rotation.set(-Math.min(1, k / 0.35) * 1.45, 0, 0);
        fig.body.position.set(0, 0, 0);
        if (f.mode === 'dead') {
          fig.root.position.y = -Math.max(0, k - 2) * 0.35;
          if (k > 3) fig.root.visible = false;
        }
        if (fig.bow) aimArcher(fig.bow, 0, 0, false);
        if (fig.horse) gallop(fig.horse, t * 1000, 0);
        if (v.sack) v.sack.visible = false;
        continue;
      }
      // Weich in die neue Richtung drehen
      const d = Math.atan2(Math.sin(f.rot - v.rot), Math.cos(f.rot - v.rot));
      v.rot += d * 0.25;
      fig.root.rotation.y = v.rot;
      fig.body.rotation.set(0, 0, 0);
      const since = f.struck >= 0 ? t - f.struck : 99;
      const bob = f.moving ? Math.abs(Math.sin(t * 10 + f.id)) * 0.035 : 0;
      fig.body.position.set(0, bob, 0);
      if (v.sack) v.sack.visible = f.carry;
      // Plündern: tief gebückt, wühlt im Lager
      if (f.mode === 'plunder') fig.body.rotation.x = 0.35 + Math.sin(t * 9 + f.id) * 0.15;
      if (fig.horse) gallop(fig.horse, t * 1000, f.moving ? 1 : 0);
      const fighting = !f.moving && since < f.s.every + 0.6;
      if (fig.bow) {
        const pull = fighting ? Math.max(0, Math.min(1, 1 - f.cool / f.s.every)) : 0;
        aimArcher(fig.bow, fighting ? 1 : 0, since < 0.2 ? 0 : pull, fighting && since >= 0.2);
      } else if (fig.arm) {
        // Schwert: kurz vor dem Hieb ausholen, dann schnell zuschlagen
        let a = f.moving ? -0.3 + Math.sin(t * 10 + f.id) * 0.3 : -0.35;
        if (since < 0.3) a = -2.6 + 2.25 * (since / 0.3);
        else if (fighting && f.cool < 0.35) a = -0.35 - 2.25 * (1 - f.cool / 0.35);
        fig.arm.rotation.x = a;
      } else if (since < 0.3) {
        // Räuber mit Knüppel: ein Satz nach vorne
        fig.body.position.z = Math.sin((since / 0.3) * Math.PI) * 0.12;
      }
      // Lebensbalken: eigene Soldaten immer, Räuber erst, wenn sie verletzt sind
      bar.root.visible = f.side === 's' || f.hp < f.s.hp;
      if (bar.root.visible) {
        setBar(bar, f.hp / f.s.hp);
        bar.root.position.set(p.x, BAR_Y[f.kind] ?? 0.78 * fig.root.scale.x, p.z);
        bar.root.quaternion.copy(q);
      }
    }
    this.renderShots(sim, t, pos);
  }

  /** Pfeile im flachen Bogen, Steine im hohen Bogen; das Ziel eines Pfeils darf sich noch bewegen */
  private renderShots(sim: RaidSim, t: number, pos: (f: RaidFighter) => Vec2): void {
    const half = this.game.size / 2;
    const live = new Set<RaidShot>();
    for (const s of sim.shots) {
      live.add(s);
      const stone = s.from === 'catapult';
      const start = { x: s.x0 - half, z: s.z0 - half };
      let end = { x: s.x1 - half, z: s.z1 - half };
      const target = s.target >= 0 ? sim.fighters[s.target] : undefined;
      if (target && target.mode !== 'dead' && target.mode !== 'down') end = pos(target);
      const sy = stone ? CATAPULT_Y : s.from === 'tower' ? TOWER_Y : 0.36;
      const ey = stone ? 0.08 : 0.32;
      const fr = Math.max(0, Math.min(1, (t - s.t0) / Math.max(0.01, s.t1 - s.t0)));
      const dist = Math.hypot(end.x - start.x, end.z - start.z);
      const h = stone ? 0.9 + dist * 0.22 : 0.12 + dist * 0.1;
      const x = start.x + (end.x - start.x) * fr;
      const z = start.z + (end.z - start.z) * fr;
      const y = sy + (ey - sy) * fr + Math.sin(fr * Math.PI) * h;
      if (stone) {
        let m = this.stones.get(s);
        if (!m) {
          m = this.stonePool.pop() ?? new Mesh(ico(0.11), stoneMat);
          m.castShadow = true;
          this.group.add(m);
          this.stones.set(s, m);
        }
        // Erst sichtbar, wenn der Arm ihn loslässt
        m.visible = t >= s.t0;
        m.position.set(x, y, z);
        m.rotation.set(t * 7, t * 5, 0);
        continue;
      }
      let m = this.arrows.get(s);
      if (!m) {
        m = this.arrowPool.pop() ?? makeArrow();
        this.group.add(m);
        this.arrows.set(s, m);
      }
      m.visible = true;
      m.position.set(x, y, z);
      // Flugrichtung: Ableitung der Bahn
      const dy = ey - sy + Math.cos(fr * Math.PI) * Math.PI * h;
      m.lookAt(x + (end.x - start.x), y + dy, z + (end.z - start.z));
    }
    for (const [s, m] of this.arrows) {
      if (live.has(s)) continue;
      m.visible = false;
      this.arrows.delete(s);
      this.arrowPool.push(m);
    }
    for (const [s, m] of this.stones) {
      if (live.has(s)) continue;
      m.visible = false;
      this.stones.delete(s);
      this.stonePool.push(m);
    }
  }

  /* ---------------- Staub, Erde und Münzen ---------------- */

  private puff(x: number, y: number, z: number, size: number): void {
    const mesh = new Mesh(smokeGeometry(), dustMaterial);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(size);
    this.scene.add(mesh);
    this.effects.push({ mesh, vel: new Vector3((Math.random() - 0.5) * 0.3, 0.5, (Math.random() - 0.5) * 0.3), age: 0, life: 0.7, puff: true });
  }

  /** Ein Stein schlägt ein: Erde spritzt, Staub steigt auf */
  private boom(x: number, z: number): void {
    for (let i = 0; i < 9; i++) {
      const mesh = new Mesh(box(0.07, 0.07, 0.07), i % 3 ? dirtMat : stoneMat);
      mesh.position.set(x, 0.12, z);
      this.scene.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 0.8;
      this.effects.push({ mesh, vel: new Vector3(Math.cos(a) * r, 2 + Math.random() * 1.4, Math.sin(a) * r), age: 0, life: 0.9, puff: false });
    }
    for (let i = 0; i < 4; i++) this.puff(x + (Math.random() - 0.5) * 0.7, 0.2, z + (Math.random() - 0.5) * 0.7, 1.7);
  }

  /** Ein Räuber hat geplündert: Münzen blitzen auf */
  private coins(x: number, z: number): void {
    for (let i = 0; i < 6; i++) {
      const mesh = new Mesh(box(0.05, 0.015, 0.05), coinMat);
      mesh.position.set(x, 0.4, z);
      this.scene.add(mesh);
      const a = (i / 6) * Math.PI * 2;
      this.effects.push({ mesh, vel: new Vector3(Math.cos(a) * 0.6, 1.8, Math.sin(a) * 0.6), age: 0, life: 0.7, puff: false });
    }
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
        fx.mesh.rotation.x += dt * 6;
        if (fx.mesh.position.y < 0.035) {
          fx.mesh.position.y = 0.035;
          fx.vel.set(0, 0, 0);
        }
      }
    }
  }
}
