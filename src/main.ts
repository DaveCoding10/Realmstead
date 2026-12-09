/*
 * Einstiegspunkt: verbindet Spiellogik, 3D-Ansicht, Steuerung und Oberfläche.
 */
import '@fontsource/cinzel/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import './styles.css';

import { BUILDINGS, VILLAGE_NAME, footprint } from './game/config';
import { Game } from './game/game';
import type { BuildingType } from './game/types';
import { createWorld, footprintCenter, worldToTile } from './game/world';
import { Controls } from './input/controls';
import { LabelLayer } from './render/labels';
import { CameraRig, createScene } from './render/scene';
import { GameView, type MarkTarget } from './render/view';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { BuildSheet, InfoPanel, LevelUpDialog, Menu, ModeBar } from './ui/panels';
import { Toast } from './ui/toast';
import { updateWorldLabels } from './ui/worldLabels';

/** Wo die Kamera beim Start hinschaut (Rasterfeld) */
const CAMERA_START = { x: 13, z: 14 };

/** Was beim Verschieben gerade in der Hand liegt */
type Lift =
  | { kind: 'building'; id: number; w: number; h: number; ox: number; oz: number; x: number; z: number; rot: number; rot0: number; valid: boolean }
  | { kind: 'path'; fx: number; fz: number; x: number; z: number; valid: boolean };
type Movable = { kind: 'building'; id: number } | { kind: 'path'; x: number; z: number };

type Mode =
  | { kind: 'place'; type: BuildingType; x: number; z: number; rot: number; valid: boolean }
  | { kind: 'path'; add: boolean; last: string }
  /** quick = durch Gedrückthalten gestartet: endet nach dem Loslassen */
  | { kind: 'move'; sel: Movable | null; lift: Lift | null; quick: boolean }
  | null;

/** So lange bleibt ein angetippter Baum, Felsen oder ein Feld markiert */
const SELECT_MS = 1200;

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
  const header = byId('hud');
  const pathBtn = byId('pathBtn');
  const moveBtn = byId('moveBtn');
  byId('villageName').textContent = VILLAGE_NAME;

  /* ---------- Markierung beim Antippen ---------- */
  /** Zeitpunkt, an dem die Markierung verschwindet; 0 = bleibt (Gebäude-Fenster, Verschieben) */
  let selectUntil = 0;
  const select = (t: MarkTarget | null, ms = 0): void => {
    view.setSelected(t);
    selectUntil = t && ms ? performance.now() + ms : 0;
  };

  const info = new InfoPanel(
    game,
    (id) => startMove(id),
    () => {
      if (mode?.kind !== 'move') select(null);
    },
  );

  game.on((e) => {
    if (e.type === 'toast') toast.show(e.text);
    else if (e.type === 'float') labels.float(e.text, e.at, e.delay);
    else if (e.type === 'levelUp') levelUp.push(e.level, e.unlocks);
    else if (e.type === 'inspect') info.open(e.building.id);
  });

  const tileAt = (cx: number, cy: number): { x: number; z: number } | null => {
    const p = rig.groundAt(cx, cy);
    if (!p) return null;
    const t = worldToTile(p, world.size);
    return game.inBounds(t.x, t.z) ? t : null;
  };
  /** Linke obere Ecke, wenn ein w × h großes Gebäude mittig unter dem Finger liegen soll */
  const cornerAt = (cx: number, cy: number, w: number, h: number): { x: number; z: number } | null => {
    const p = rig.groundAt(cx, cy);
    if (!p) return null;
    return {
      x: Math.max(0, Math.min(world.size - w, Math.round(p.x + world.size / 2 - w / 2))),
      z: Math.max(0, Math.min(world.size - h, Math.round(p.z + world.size / 2 - h / 2))),
    };
  };

  /* ---------- Bau-, Wege- und Verschiebemodus ---------- */
  let mode: Mode = null;

  const endMode = (): void => {
    if (mode?.kind === 'place') view.hideGhost();
    if (mode?.kind === 'move') {
      dropLift(false);
      select(null);
    }
    mode = null;
    modeBar.hide();
    grid.visible = false;
    pathBtn.classList.remove('on');
    moveBtn.classList.remove('on');
  };

  const movePlace = (x: number, z: number): void => {
    if (mode?.kind !== 'place') return;
    const d = footprint(mode.type, mode.rot);
    mode.x = Math.max(0, Math.min(world.size - d.w, x));
    mode.z = Math.max(0, Math.min(world.size - d.h, z));
    mode.valid = game.canPlace(mode.type, mode.x, mode.z, mode.rot);
    view.moveGhost(d.w, d.h, mode.x, mode.z, mode.valid);
    modeBar.setOkEnabled(mode.valid);
  };

  const startPlace = (type: BuildingType): void => {
    endMode();
    info.close();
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
    mode = { kind: 'place', type, x: 0, z: 0, rot: 0, valid: false };
    view.showGhost(type);
    modeBar.show(`${d.name} platzieren: Tippe auf einen freien Platz oder ziehe die Vorschau. Tippe noch einmal darauf, um zu bauen.`, 'Hier bauen', true, true);
    grid.visible = true;
    movePlace(best ? best[0] : world.size / 2, best ? best[1] : world.size / 2);
  };

  const confirmPlace = (): void => {
    if (mode?.kind === 'place' && game.placeBuilding(mode.type, mode.x, mode.z, mode.rot)) endMode();
  };

  /** Bauvorschau drehen (Knopf „Drehen“ oder Taste R) */
  const rotatePlace = (): void => {
    if (mode?.kind !== 'place') return;
    mode.rot = (mode.rot + 1) % 4;
    view.turnGhost(mode.rot);
    movePlace(mode.x, mode.z);
  };

  /** Liegt ein Bildschirmpunkt auf der Bauvorschau? */
  const insideGhost = (clientX: number, clientY: number, margin = 0): boolean => {
    if (mode?.kind !== 'place') return false;
    const t = tileAt(clientX, clientY);
    const d = footprint(mode.type, mode.rot);
    return !!t && t.x >= mode.x - margin && t.x < mode.x + d.w + margin && t.z >= mode.z - margin && t.z < mode.z + d.h + margin;
  };

  /** Tippen auf die Vorschau baut, Tippen daneben setzt die Vorschau dorthin */
  const placeAt = (clientX: number, clientY: number, tap: boolean): void => {
    if (mode?.kind !== 'place') return;
    if (tap && insideGhost(clientX, clientY)) {
      if (mode.valid) confirmPlace();
      else toast.show('Hier ist kein Platz. Ziehe die Vorschau auf einen freien Platz.');
      return;
    }
    const d = footprint(mode.type, mode.rot);
    const c = cornerAt(clientX, clientY, d.w, d.h);
    if (c) movePlace(c.x, c.z);
  };

  const startPath = (): void => {
    endMode();
    info.close();
    mode = { kind: 'path', add: true, last: '' };
    pathBtn.classList.add('on');
    grid.visible = true;
    modeBar.show('Wege bauen: Tippe oder ziehe über freie Felder, 1 Holz pro Feld. Tippe auf einen Weg, um ihn zu entfernen.', 'Fertig', false);
  };

  const paintAt = (clientX: number, clientY: number, first: boolean): void => {
    if (mode?.kind !== 'path') return;
    const t = tileAt(clientX, clientY);
    if (!t) return;
    const { x, z } = t;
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

  /* Verschieben: Gebäude oder Weg anfassen, ziehen und loslassen */
  const startMove = (id = 0): void => {
    endMode();
    info.close();
    mode = { kind: 'move', sel: null, lift: null, quick: false };
    moveBtn.classList.add('on');
    grid.visible = true;
    modeBar.show('Verschieben: Ziehe ein Gebäude oder einen Weg an eine neue Stelle. Oder tippe es an und dann auf den neuen Platz.', 'Fertig', false);
    if (id) setMoveSel({ kind: 'building', id });
  };

  /** Gedrückt halten auf einem Gebäude: sofort anheben und ziehen, ohne Verschiebemodus */
  const quickMove = (clientX: number, clientY: number): boolean => {
    if (mode) return false;
    const hit = view.pick(rig.rayAt(clientX, clientY));
    if (hit?.kind !== 'building') return false;
    info.close();
    mode = { kind: 'move', sel: null, lift: null, quick: true };
    grid.visible = true;
    if (!lift(clientX, clientY)) {
      endMode();
      return false;
    }
    navigator.vibrate?.(15);
    return true;
  };

  const setMoveSel = (sel: Movable | null): void => {
    if (mode?.kind !== 'move') return;
    mode.sel = sel;
    select(sel);
    modeBar.showRotate(sel?.kind === 'building');
  };

  /** Drehen im Verschiebemodus: angehobenes Gebäude oder das ausgewählte */
  const rotateMove = (): void => {
    if (mode?.kind !== 'move') return;
    const l = mode.lift;
    if (l?.kind === 'building') {
      const b = game.getBuilding(l.id);
      if (!b) return;
      l.rot = (l.rot + 1) % 4;
      const d = footprint(b.type, l.rot);
      [l.w, l.h] = [d.w, d.h];
      l.ox = Math.min(l.ox, d.w - 1);
      l.oz = Math.min(l.oz, d.h - 1);
      l.x = Math.max(0, Math.min(world.size - d.w, l.x));
      l.z = Math.max(0, Math.min(world.size - d.h, l.z));
      l.valid = game.canMove(l.id, l.x, l.z, l.rot);
      view.turnGhost(l.rot);
      view.moveGhost(l.w, l.h, l.x, l.z, l.valid);
    } else if (mode.sel?.kind === 'building') {
      game.rotateBuilding(mode.sel.id);
      select(mode.sel);
    }
  };

  const lift = (clientX: number, clientY: number): boolean => {
    if (mode?.kind !== 'move') return false;
    const hit = view.pick(rig.rayAt(clientX, clientY));
    const t = tileAt(clientX, clientY);
    if (hit?.kind === 'building') {
      const b = game.getBuilding(hit.id);
      if (!b) return false;
      const d = game.dims(b);
      const ox = t ? Math.max(0, Math.min(d.w - 1, t.x - b.x)) : 0;
      const oz = t ? Math.max(0, Math.min(d.h - 1, t.z - b.z)) : 0;
      mode.lift = { kind: 'building', id: b.id, w: d.w, h: d.h, ox, oz, x: b.x, z: b.z, rot: b.rot, rot0: b.rot, valid: true };
      view.showGhost(b.type, b.level, b.rot);
      view.moveGhost(d.w, d.h, b.x, b.z, true);
      view.setBuildingHidden(b.id, true);
    } else if (t && game.hasPath(t.x, t.z)) {
      mode.lift = { kind: 'path', fx: t.x, fz: t.z, x: t.x, z: t.z, valid: true };
      view.showPathGhost();
      view.moveGhost(1, 1, t.x, t.z, true);
      view.setPathHidden(t.x, t.z, true);
    } else {
      return false;
    }
    view.setHover(null);
    return true;
  };

  const dragLift = (clientX: number, clientY: number): void => {
    if (mode?.kind !== 'move' || !mode.lift) return;
    const l = mode.lift;
    const t = tileAt(clientX, clientY);
    if (!t) return;
    if (l.kind === 'building') {
      l.x = Math.max(0, Math.min(world.size - l.w, t.x - l.ox));
      l.z = Math.max(0, Math.min(world.size - l.h, t.z - l.oz));
      l.valid = game.canMove(l.id, l.x, l.z, l.rot);
      view.moveGhost(l.w, l.h, l.x, l.z, l.valid);
    } else {
      l.x = t.x;
      l.z = t.z;
      l.valid = (t.x === l.fx && t.z === l.fz) || game.tileFree(t.x, t.z);
      view.moveGhost(1, 1, l.x, l.z, l.valid);
    }
  };

  /** Loslassen: nach dem Ziehen absetzen; nur angetippt = auswählen */
  const dropLift = (moved: boolean): void => {
    if (mode?.kind !== 'move' || !mode.lift) return;
    const l = mode.lift;
    mode.lift = null;
    view.hideGhost();
    if (l.kind === 'building') {
      view.setBuildingHidden(l.id, false);
      const changed = moved || l.rot !== l.rot0;
      if (changed && !l.valid) toast.show('Hier ist kein Platz.');
      else if (changed) game.moveBuilding(l.id, l.x, l.z, l.rot);
      setMoveSel({ kind: 'building', id: l.id });
    } else {
      view.setPathHidden(l.fx, l.fz, false);
      if (moved && !l.valid) toast.show('Hier kann kein Weg hin.');
      const done = moved && l.valid && game.movePath(l.fx, l.fz, l.x, l.z);
      setMoveSel(done ? { kind: 'path', x: l.x, z: l.z } : { kind: 'path', x: l.fx, z: l.fz });
    }
  };

  /** Ausgewähltes an die angetippte Stelle setzen */
  const moveSelTo = (clientX: number, clientY: number): void => {
    if (mode?.kind !== 'move') return;
    const sel = mode.sel;
    if (!sel) {
      toast.show('Tippe zuerst auf ein Gebäude oder einen Weg.');
      return;
    }
    if (sel.kind === 'building') {
      const b = game.getBuilding(sel.id);
      if (!b) return;
      const d = game.dims(b);
      const c = cornerAt(clientX, clientY, d.w, d.h);
      if (c) game.moveBuilding(b.id, c.x, c.z);
      select(sel);
    } else {
      const t = tileAt(clientX, clientY);
      if (!t) return;
      if (game.movePath(sel.x, sel.z, t.x, t.z)) setMoveSel({ kind: 'path', x: t.x, z: t.z });
      else toast.show('Hier kann kein Weg hin.');
    }
  };

  const rotateAny = (): void => {
    if (mode?.kind === 'place') rotatePlace();
    else if (mode?.kind === 'move') rotateMove();
    else if (info.buildingId) game.rotateBuilding(info.buildingId);
  };
  const modeBar = new ModeBar(() => (mode?.kind === 'place' ? confirmPlace() : endMode()), endMode, rotateAny);
  const buildSheet = new BuildSheet(game, startPlace);
  const menu = new Menu(() => {
    endMode();
    info.close();
    labels.clear();
    game.reset();
    hud.invalidate();
  });

  /* ---------- Antippen, Gesten und Maus ---------- */
  /** Baum unter einem Bildschirmpunkt, auch wenn nur der kleine Stumpf dort steht */
  const treeAt = (clientX: number, clientY: number): number => {
    const t = tileAt(clientX, clientY);
    return t ? world.tiles[t.x][t.z].tree : -1;
  };

  let mouse: { x: number; y: number } | null = null;

  new Controls(canvas, rig, {
    tap(cx, cy) {
      if (mode?.kind === 'place') return placeAt(cx, cy, true);
      if (mode?.kind === 'move') return moveSelTo(cx, cy);
      if (mode) return;
      const hit = view.pick(rig.rayAt(cx, cy));
      if (hit?.kind === 'tree') {
        game.tapTree(hit.index);
        select(hit, SELECT_MS);
      } else if (hit?.kind === 'rock') {
        game.tapRock(hit.index);
        select(hit, SELECT_MS);
      } else if (hit?.kind === 'building') {
        game.tapBuilding(hit.id);
        // Gebäude-Fenster offen: markiert, bis es geschlossen wird
        select(hit, info.buildingId === hit.id ? 0 : SELECT_MS);
      } else {
        // Ein Baumstumpf ist klein: Ein Tippen auf sein Feld zählt auch
        const tree = treeAt(cx, cy);
        if (tree >= 0) {
          game.tapTree(tree);
          select({ kind: 'tree', index: tree }, SELECT_MS);
        } else select(null);
      }
    },
    paintStart(cx, cy) {
      if (mode?.kind === 'path') {
        paintAt(cx, cy, true);
        return true;
      }
      if (mode?.kind === 'move') return lift(cx, cy);
      // Die Bauvorschau lässt sich ziehen; ein kurzes Tippen darauf baut (siehe paintEnd)
      return insideGhost(cx, cy, 1);
    },
    paintMove(cx, cy) {
      if (mode?.kind === 'move') dragLift(cx, cy);
      else if (mode?.kind === 'place') placeAt(cx, cy, false);
      else paintAt(cx, cy, false);
    },
    paintEnd(cx, cy, moved) {
      if (mode?.kind === 'place' && !moved) placeAt(cx, cy, true);
      if (mode?.kind !== 'move') return;
      const quick = mode.quick;
      const l = mode.lift;
      dropLift(moved);
      if (quick) {
        // Nach dem Loslassen kurz markiert lassen, dann wie gewohnt weiterspielen
        endMode();
        if (l?.kind === 'building') select({ kind: 'building', id: l.id }, SELECT_MS);
      }
    },
    longPress(cx, cy) {
      return quickMove(cx, cy);
    },
    hover(cx, cy) {
      mouse = { x: cx, y: cy };
      placeAt(cx, cy, false);
    },
    leave() {
      mouse = null;
    },
  });

  /** Was unter der Maus liegt, wird hell markiert */
  const updateHover = (): void => {
    let target: MarkTarget | null = null;
    const free = !mode || (mode.kind === 'move' && !mode.lift);
    if (mouse && free) {
      target = view.pick(rig.rayAt(mouse.x, mouse.y));
      if (!target) {
        const t = tileAt(mouse.x, mouse.y);
        if (t && mode?.kind === 'move' && game.hasPath(t.x, t.z)) target = { kind: 'path', x: t.x, z: t.z };
        else if (t && !mode && game.isStump(world.tiles[t.x][t.z].tree)) target = { kind: 'tree', index: world.tiles[t.x][t.z].tree };
      }
      // Im Verschiebemodus lassen sich nur Gebäude und Wege anfassen
      if (mode?.kind === 'move' && target && target.kind !== 'building' && target.kind !== 'path') target = null;
    }
    view.setHover(target);
    canvas.style.cursor = mode?.kind === 'move' ? (mode.lift ? 'grabbing' : target ? 'grab' : '') : target ? 'pointer' : '';
  };

  /* ---------- Knöpfe ---------- */
  byId('buildBtn').addEventListener('click', () => {
    endMode();
    info.close();
    buildSheet.open();
  });
  pathBtn.addEventListener('click', () => (mode?.kind === 'path' ? endMode() : startPath()));
  moveBtn.addEventListener('click', () => (mode?.kind === 'move' ? endMode() : startMove()));
  byId('menuBtn').addEventListener('click', () => menu.open());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) rotateAny();
      return;
    }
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
    if (selectUntil && performance.now() > selectUntil) select(null);
    updateHover();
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
