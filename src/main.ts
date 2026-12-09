/*
 * Einstiegspunkt: verbindet Spiellogik, 3D-Ansicht, Steuerung und Oberfläche.
 */
import '@fontsource/cinzel/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import './styles.css';

import { BUILDINGS, VILLAGE_NAME } from './game/config';
import { Game } from './game/game';
import type { BuildingType } from './game/types';
import { createWorld, footprintCenter, worldToTile } from './game/world';
import { Controls } from './input/controls';
import { LabelLayer } from './render/labels';
import { CameraRig, createScene } from './render/scene';
import { GameView } from './render/view';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { BuildSheet, InfoPanel, LevelUpDialog, Menu, ModeBar } from './ui/panels';
import { Toast } from './ui/toast';
import { updateWorldLabels } from './ui/worldLabels';

/** Wo die Kamera beim Start hinschaut (Rasterfeld) */
const CAMERA_START = { x: 13, z: 14 };

type Mode = { kind: 'place'; type: BuildingType; x: number; z: number; valid: boolean } | { kind: 'path'; add: boolean; last: string } | null;

function start(): void {
  const world = createWorld();
  const game = new Game(world);
  const canvas = byId<HTMLCanvasElement>('c');
  const { renderer, scene, camera, grid } = createScene(canvas, world);
  const rig = new CameraRig(camera, canvas, world.size, CAMERA_START);
  const view = new GameView(game, scene);
  const labels = new LabelLayer(byId('labels'), camera);
  const toast = new Toast(byId('toast'));
  const hud = new Hud(game);
  const levelUp = new LevelUpDialog();
  const info = new InfoPanel(game);
  const header = byId('hud');
  const pathBtn = byId('pathBtn');
  byId('villageName').textContent = VILLAGE_NAME;

  game.on((e) => {
    if (e.type === 'toast') toast.show(e.text);
    else if (e.type === 'float') labels.float(e.text, e.at, e.delay);
    else if (e.type === 'levelUp') levelUp.push(e.level, e.unlocks);
    else if (e.type === 'inspect') info.open(e.building.id);
  });

  /* ---------- Bau- und Wegemodus ---------- */
  let mode: Mode = null;

  const endMode = (): void => {
    if (mode?.kind === 'place') view.hideGhost();
    mode = null;
    modeBar.hide();
    grid.visible = false;
    pathBtn.classList.remove('on');
  };

  const movePlace = (x: number, z: number): void => {
    if (mode?.kind !== 'place') return;
    const d = BUILDINGS[mode.type];
    mode.x = Math.max(0, Math.min(world.size - d.w, x));
    mode.z = Math.max(0, Math.min(world.size - d.h, z));
    mode.valid = game.canPlace(mode.type, mode.x, mode.z);
    view.moveGhost(mode.type, mode.x, mode.z, mode.valid);
    modeBar.setOkEnabled(mode.valid);
  };

  const startPlace = (type: BuildingType): void => {
    endMode();
    const d = BUILDINGS[type];
    // Freien Platz suchen, der der Bildmitte am nächsten liegt
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let x = 0; x <= world.size - d.w; x++) {
      for (let z = 0; z <= world.size - d.h; z++) {
        if (!game.canPlace(type, x, z)) continue;
        const c = footprintCenter(x, z, d.w, d.h, world.size);
        const dist = (c.x - rig.target.x) ** 2 + (c.z - rig.target.z) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          best = [x, z];
        }
      }
    }
    mode = { kind: 'place', type, x: 0, z: 0, valid: false };
    view.showGhost(type);
    modeBar.show(`${d.name} platzieren: Tippe auf einen freien Platz.`, 'Hier bauen', true);
    grid.visible = true;
    movePlace(best ? best[0] : world.size / 2, best ? best[1] : world.size / 2);
  };

  const confirmPlace = (): void => {
    if (mode?.kind === 'place' && game.placeBuilding(mode.type, mode.x, mode.z)) endMode();
  };

  const placeAt = (clientX: number, clientY: number, tap: boolean): void => {
    if (mode?.kind !== 'place') return;
    const p = rig.groundAt(clientX, clientY);
    if (!p) return;
    const d = BUILDINGS[mode.type];
    const x = Math.round(p.x + world.size / 2 - d.w / 2);
    const z = Math.round(p.z + world.size / 2 - d.h / 2);
    if (tap && x === mode.x && z === mode.z && mode.valid) confirmPlace();
    else movePlace(x, z);
  };

  const startPath = (): void => {
    endMode();
    mode = { kind: 'path', add: true, last: '' };
    pathBtn.classList.add('on');
    grid.visible = true;
    modeBar.show('Wege bauen: Tippe oder ziehe über freie Felder, 1 Holz pro Feld. Tippe auf einen Weg, um ihn zu entfernen.', 'Fertig', false);
  };

  const paintAt = (clientX: number, clientY: number, first: boolean): void => {
    if (mode?.kind !== 'path') return;
    const p = rig.groundAt(clientX, clientY);
    if (!p) return;
    const { x, z } = worldToTile(p, world.size);
    if (!game.inBounds(x, z)) return;
    const key = `${x},${z}`;
    if (!first && mode.last === key) return;
    mode.last = key;
    if (first) mode.add = !game.hasPath(x, z);
    if (!mode.add) {
      game.removePath(x, z);
      return;
    }
    const result = game.addPath(x, z);
    if (result === 'blocked' && first) toast.show('Hier kann kein Weg hin.');
    else if (result === 'nowood') toast.show('Zu wenig Holz für Wege.');
  };

  const modeBar = new ModeBar(() => (mode?.kind === 'place' ? confirmPlace() : endMode()), endMode);
  const buildSheet = new BuildSheet(game, startPlace);
  const menu = new Menu(() => {
    endMode();
    info.close();
    labels.clear();
    game.reset();
    hud.invalidate();
  });

  /* ---------- Antippen und Gesten ---------- */
  new Controls(canvas, rig, {
    tap(cx, cy) {
      if (mode?.kind === 'place') return placeAt(cx, cy, true);
      if (mode) return;
      const hit = view.pick(rig.rayAt(cx, cy));
      if (hit?.kind === 'tree') game.tapTree(hit.index);
      else if (hit?.kind === 'building') game.tapBuilding(hit.id);
      else if (hit?.kind === 'rock') game.tapRock(hit.index);
      else {
        // Ein Baumstumpf ist klein: Ein Tippen auf sein Feld zählt auch
        const p = rig.groundAt(cx, cy);
        if (!p) return;
        const { x, z } = worldToTile(p, world.size);
        const tree = game.inBounds(x, z) ? world.tiles[x][z].tree : -1;
        if (tree >= 0) game.tapTree(tree);
      }
    },
    paintStart(cx, cy) {
      if (mode?.kind !== 'path') return false;
      paintAt(cx, cy, true);
      return true;
    },
    paintMove(cx, cy) {
      paintAt(cx, cy, false);
    },
    hover(cx, cy) {
      placeAt(cx, cy, false);
    },
  });

  /* ---------- Knöpfe ---------- */
  byId('buildBtn').addEventListener('click', () => {
    endMode();
    info.close();
    buildSheet.open();
  });
  pathBtn.addEventListener('click', () => (mode?.kind === 'path' ? endMode() : startPath()));
  byId('menuBtn').addEventListener('click', () => menu.open());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    buildSheet.close();
    menu.close();
    info.close();
    if (mode) endMode();
  });

  /* ---------- Größe, Speichern, Spielschleife ---------- */
  const resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    rig.resize(w, h);
    toast.placeBelow(header);
  };
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) game.save();
  });
  window.addEventListener('pagehide', () => game.save());
  resize();

  let last = performance.now();
  const tick = (): void => {
    requestAnimationFrame(tick);
    const pnow = performance.now();
    const dt = Math.min(0.05, (pnow - last) / 1000);
    last = pnow;
    const now = game.now();
    game.update(dt);
    view.update(now, dt);
    labels.begin();
    updateWorldLabels(game, labels, now);
    renderer.render(scene, camera);
    labels.end();
    hud.render();
    if (buildSheet.isOpen) buildSheet.render();
    if (info.isOpen) info.render();
  };
  tick();

  // Zugriff für Tests und zum Ausprobieren in der Browser-Konsole
  window.realmstead = { game, rig, camera };
}

declare global {
  interface Window {
    realmstead?: { game: Game; rig: CameraRig; camera: import('three').PerspectiveCamera };
  }
}

const loading = byId('load');
try {
  start();
  loading.hidden = true;
} catch (err) {
  console.error(err);
  loading.hidden = false;
  loading.textContent = 'Dein Browser kann die 3D-Grafik leider nicht anzeigen.';
}
