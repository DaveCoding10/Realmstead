/*
 * Grundgerüst der 3D-Ansicht: Renderer, Licht, Boden und Kamera.
 * Die Kamera schaut immer schräg von oben auf das Dorf.
 */
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { mulberry32 } from '../game/rng';
import { tileCenter, type World } from '../game/world';
import { COLORS } from './models';

export interface SceneParts {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  grid: GridHelper;
  ground: Mesh;
}

export function createScene(canvas: HTMLCanvasElement, world: World): SceneParts {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  // Für Baustellen: Das Gebäude wächst von unten nach oben
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(COLORS.background);
  scene.fog = new Fog(COLORS.background, 30, 62);
  const camera = new PerspectiveCamera(36, 1, 0.5, 140);

  scene.add(new HemisphereLight('#FFF4DC', '#55703A', 1.5));
  const sun = new DirectionalLight('#FFEACC', 2.3);
  sun.position.set(-9, 18, 7);
  sun.castShadow = true;
  const shadowSize = window.innerWidth < 900 ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  const half = world.size / 2 + 3;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 50 });
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  // Wiese mit leichten Grasflecken
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const ctx = cv.getContext('2d');
  if (ctx) {
    const rnd = mulberry32(world.seed + 1);
    ctx.fillStyle = COLORS.grass;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(170,205,115,.2)' : 'rgba(70,110,45,.14)';
      ctx.beginPath();
      ctx.ellipse(rnd() * 512, rnd() * 512, 8 + rnd() * 40, 6 + rnd() * 26, rnd() * 3, 0, 7);
      ctx.fill();
    }
  }
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace;

  const outer = new Mesh(new PlaneGeometry(160, 160), new MeshLambertMaterial({ color: COLORS.outerGrass }));
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.03;
  outer.receiveShadow = true;
  scene.add(outer);

  const ground = new Mesh(new PlaneGeometry(world.size, world.size), new MeshLambertMaterial({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const grid = new GridHelper(world.size, world.size, '#ffffff', '#ffffff');
  const gm = grid.material as Material;
  gm.transparent = true;
  gm.opacity = 0.22;
  grid.position.y = 0.05;
  grid.visible = false;
  scene.add(grid);

  return { renderer, scene, camera, grid, ground };
}

/** Abstand, Zoom und Grenzen einer Kamera */
export interface RigOptions {
  /** Abstand zum Blickpunkt bei Zoom 1: Hochformat und Querformat */
  dist: [number, number];
  minZoom: number;
  maxZoom: number;
  /** So weit darf der Blickpunkt von der Mitte weg (in jede Richtung) */
  panLimit: number;
  /** So viel weiter darf er nach Norden (zur Bergwand am oberen Rand) */
  panNorth?: number;
}

/** Kamera, die schräg von oben auf einen Punkt schaut; verschieben und zoomen */
export class CameraRig {
  readonly target: Vector3;
  zoom = 1;
  private readonly opts: RigOptions;
  private readonly pitch = (56 * Math.PI) / 180;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly groundPlane = new Plane(new Vector3(0, 1, 0), 0);

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly canvas: HTMLCanvasElement,
    worldSize: number,
    start: { x: number; z: number },
    opts: Partial<RigOptions> = {},
  ) {
    this.opts = { dist: [24, 14], minZoom: 0.45, maxZoom: 1.8, panLimit: worldSize / 2 - 2, ...opts };
    const c = tileCenter(start.x, start.z, worldSize);
    this.target = new Vector3(c.x, 0, c.z);
  }

  apply(): void {
    const portrait = this.canvas.clientWidth < this.canvas.clientHeight;
    const d = this.opts.dist[portrait ? 0 : 1] * this.zoom;
    this.camera.position.set(this.target.x, d * Math.sin(this.pitch), this.target.z + d * Math.cos(this.pitch));
    this.camera.lookAt(this.target);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.apply();
  }

  setZoom(z: number): void {
    this.zoom = Math.max(this.opts.minZoom, Math.min(this.opts.maxZoom, z));
    this.apply();
  }

  /** Karte um einen Abstand auf dem Boden verschieben */
  pan(dx: number, dz: number): void {
    this.lookAt(this.target.x + dx, this.target.z + dz);
  }

  /** Blickpunkt auf einen Punkt am Boden setzen (innerhalb der Grenzen) */
  lookAt(x: number, z: number): void {
    const lim = this.opts.panLimit;
    this.target.x = Math.max(-lim, Math.min(lim, x));
    this.target.z = Math.max(-lim - (this.opts.panNorth ?? 0), Math.min(lim, z));
    this.apply();
  }

  /** Strahl von der Kamera durch einen Bildschirmpunkt */
  rayAt(clientX: number, clientY: number): Raycaster {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster;
  }

  /** Punkt auf dem Boden unter einem Bildschirmpunkt */
  groundAt(clientX: number, clientY: number): Vector3 | null {
    const p = new Vector3();
    return this.rayAt(clientX, clientY).ray.intersectPlane(this.groundPlane, p) ? p : null;
  }
}
