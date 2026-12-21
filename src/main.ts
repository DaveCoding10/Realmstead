/*
 * Einstiegspunkt: verbindet Spiellogik, 3D-Ansicht, Steuerung und Oberfläche.
 */
import '@fontsource/cinzel/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import './styles.css';

import { BUILDINGS, FENCE, HOME_PLACE, RES_NAMES, SCOUT, SITE, TROOP_ORDER, VILLAGE_NAME, WORLD_MAP, footprint, isSeaPlace, placeById } from './game/config';
import { formatClock, formatDuration } from './game/format';
import { Game, PATH_RULE, cliffTurn } from './game/game';
import type { BattleData, BuildingType, Cost, MapNews } from './game/types';
import { createWorld, footprintCenter, worldToTile } from './game/world';
import { Controls } from './input/controls';
import { LabelLayer } from './render/labels';
import { MapView } from './render/mapView';
import { RaidView } from './render/raidView';
import { SEA_SIZE, SeaView } from './render/seaView';
import { CameraRig, createScene } from './render/scene';
import { SiteView } from './render/siteView';
import { GameView, type MarkTarget } from './render/view';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { icon } from './ui/icons';
import { updateMapLabels } from './ui/mapLabels';
import { BuildSheet, InfoPanel, LevelUpDialog, Menu, ModeBar } from './ui/panels';
import { FencePanel } from './ui/fencePanel';
import { Overview } from './ui/overview';
import { PlacePanel } from './ui/placePanel';
import { RaidBar } from './ui/raidBar';
import { Deployment } from './ui/deploy';
import { SiteCard, updateSiteLabels } from './ui/siteCard';
import { siteTapText } from './ui/targets';
import { Toast } from './ui/toast';
import { updateWorldLabels } from './ui/worldLabels';
import { updateSeaLabels } from './ui/seaLabels';

/** Wo die Kamera beim Start hinschaut (Rasterfeld) */
const CAMERA_START = { x: 13, z: 14 };

/** Gebäude, das beim Verschieben angehoben ist, bis es abgestellt wird */
interface Held {
  id: number;
  /** Maße mit Drehung */
  w: number;
  h: number;
  /** Gewählter Platz (linke obere Ecke) und Drehung */
  x: number;
  z: number;
  rot: number;
  valid: boolean;
  /** Angefasstes Feld innerhalb der Grundfläche, solange es gezogen wird */
  grab: { ox: number; oz: number } | null;
  /** Gerade erst angehoben: Das Loslassen dieser Geste stellt es noch nicht ab */
  fresh: boolean;
}
/** Weg- oder Zaunfeld, das gerade gezogen wird */
interface PathLift {
  fx: number;
  fz: number;
  x: number;
  z: number;
  valid: boolean;
  /** Ein Zaun statt eines Wegs */
  fence: boolean;
}
/** Ausgewähltes Weg- oder Zaunfeld im Verschiebemodus */
interface TileSel {
  x: number;
  z: number;
  fence: boolean;
}

type Mode =
  | { kind: 'place'; type: BuildingType; x: number; z: number; rot: number; valid: boolean }
  /** Wege oder Zäune: Tippen und Ziehen setzt sie, Tippen auf einen vorhandenen entfernt ihn */
  | { kind: 'path'; add: boolean; last: string; fence: boolean }
  | { kind: 'move'; held: Held | null; path: PathLift | null; sel: TileSel | null }
  | null;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** So lange bleibt ein angetippter Baum, Felsen oder ein Feld markiert */
const SELECT_MS = 1200;

/** Kamera der Weltkarte: weiter weg als im Dorf, damit man mehr vom Land sieht */
const MAP_RIG = { dist: [44, 24] as [number, number], minZoom: 0.45, maxZoom: 1.7, panLimit: WORLD_MAP.size / 2 - 2 };
/** Kamera für fremde Orte aus der Nähe: Zu Beginn sieht man den ganzen Ort */
const SITE_RIG = { dist: [32, 19] as [number, number], minZoom: 0.4, maxZoom: 1.4, panLimit: SITE.size / 2 - 3 };
/** Kamera der Seekarte: ganz Westeuropa, zum Heranzoomen an die Städte */
const SEA_RIG = { dist: [62, 34] as [number, number], minZoom: 0.3, maxZoom: 1.3, panLimit: SEA_SIZE / 2 - 2 };
/** Zoom beim Aufstellen: der ganze Ort mit dem Rand ringsum */
const DEPLOY_ZOOM = 1.3;

function start(): void {
  const world = createWorld();
  const game = new Game(world);
  const canvas = byId<HTMLCanvasElement>('c');
  const { renderer, scene, camera, grid } = createScene(canvas, world);
  // Nach oben darf man etwas weiter schauen: Dort stehen die Bergwand und die Mine
  const rig = new CameraRig(camera, canvas, world.size, CAMERA_START, { panNorth: 2.5 });
  const view = new GameView(game, scene);
  const raidView = new RaidView(game, scene, camera);
  const labels = new LabelLayer(byId('labels'), camera);
  const toast = new Toast(byId('toast'), [byId('raidBar')]);
  const hud = new Hud(game);
  const levelUp = new LevelUpDialog();
  const header = byId('hud');
  const pathBtn = byId('pathBtn');
  const moveBtn = byId('moveBtn');
  const mapBtn = byId('mapBtn');
  const seaBtn = byId('seaBtn');
  byId('villageName').textContent = VILLAGE_NAME;

  /* ---------- Weltkarte: eigene Szene, Kamera und Beschriftungen ---------- */
  type WorldMapParts = { view: MapView; rig: CameraRig; labels: LabelLayer };
  /** Erst beim ersten Öffnen aufgebaut, damit das Dorf schneller lädt */
  let wm: WorldMapParts | null = null;
  const worldMap = (): WorldMapParts => {
    if (!wm) {
      const view = new MapView(game);
      const mapRig = new CameraRig(view.camera, canvas, WORLD_MAP.size, CAMERA_START, MAP_RIG);
      mapRig.lookAt(HOME_PLACE.x, HOME_PLACE.z);
      wm = { view, rig: mapRig, labels: new LabelLayer(byId('labels'), view.camera) };
    }
    return wm;
  };
  /* ---------- Seekarte: eigene Szene, erst beim ersten Öffnen aufgebaut ---------- */
  type SeaParts = { view: SeaView; rig: CameraRig; labels: LabelLayer };
  let sc: SeaParts | null = null;
  const seaChart = (): SeaParts => {
    if (!sc) {
      const view = new SeaView(game);
      const seaRig = new CameraRig(view.camera, canvas, SEA_SIZE, { x: SEA_SIZE / 2, z: SEA_SIZE / 2 }, SEA_RIG);
      sc = { view, rig: seaRig, labels: new LabelLayer(byId('labels'), view.camera) };
    }
    return sc;
  };
  /* ---------- Fremde Orte aus der Nähe: ebenfalls erst beim ersten Mal aufgebaut ---------- */
  type SiteParts = { view: SiteView; rig: CameraRig; labels: LabelLayer };
  let sp: SiteParts | null = null;
  const sitePart = (): SiteParts => {
    if (!sp) {
      const view = new SiteView();
      view.onHorn = () => toast.show('Alarm! Ein Verteidiger bläst ins Horn, jetzt kommen alle.');
      sp = { view, rig: new CameraRig(view.camera, canvas, SITE.size, { x: SITE.size / 2, z: SITE.size / 2 }, SITE_RIG), labels: new LabelLayer(byId('labels'), view.camera) };
    }
    return sp;
  };
  const siteCard = new SiteCard(game, {
    back: () => closeSite(),
    home: () => closeMap(),
    deploy: () => startDeploy(),
    cancel: () => endDeploy(),
    placeAll: () => {
      const d = siteCard.deployment;
      if (!d) return;
      if (!d.placeAll()) toast.show(d.bySea && TROOP_ORDER.some((k) => d.left(k) > 0) ? 'Auf den Schiffen ist kein Platz mehr.' : 'Alle Soldaten stehen schon bereit.');
      sitePart().view.setPlaced(d.placed, d.rams);
    },
    launch: () => launchAttack(),
    skip: () => {
      sp?.view.finishFight();
      game.finishBattle();
    },
    pick: (kind) => {
      if (siteCard.deployment) siteCard.deployment.kind = kind;
    },
  });
  /** Welcher Ort gerade aus der Nähe zu sehen ist */
  let siteId = '';
  /** Von welcher Karte aus der Ort geöffnet wurde: Dorthin geht es zurück */
  let siteFrom: 'map' | 'sea' = 'map';

  /** Was gerade zu sehen ist: das Dorf, die Weltkarte, die Seekarte oder ein fremder Ort aus der Nähe */
  let screen: 'village' | 'map' | 'sea' | 'site' = 'village';
  /** Gewähltes Ziel für den Kundschafter, solange es noch nicht bestätigt ist */
  let scoutPlan: { x: number; z: number } | null = null;
  const placePanel = new PlacePanel(
    game,
    () => closeMap(),
    (id) => openSite(id),
    (id) => openSite(id, true),
    () => {
      wm?.view.setSelected(null);
      sc?.view.setSelected(null);
    },
  );

  /* ---------- Markierung beim Antippen ---------- */
  /** Zeitpunkt, an dem die Markierung verschwindet; 0 = bleibt (Gebäude-Fenster, Verschieben) */
  let selectUntil = 0;
  const select = (t: MarkTarget | null, ms = 0): void => {
    view.setSelected(t);
    selectUntil = t && ms ? performance.now() + ms : 0;
  };
  /** Angetippte Figur mit Namensschild (0 = keine); bleibt, bis woanders hingetippt wird */
  let figure = 0;
  const showFigure = (id: number): void => {
    figure = id;
    view.selectFigure(id);
  };

  const info = new InfoPanel(
    game,
    (id) => startMove(id),
    () => {
      if (mode?.kind !== 'move') select(null);
    },
    () => openSea(),
  );

  // Zaun-Fenster: „Verschieben“ wählt das Zaunfeld im Verschiebemodus aus
  const fencePanel = new FencePanel(
    game,
    (x, z) => {
      startMove();
      selPath({ x, z, fence: true });
    },
    () => {
      if (mode?.kind !== 'move') select(null);
    },
  );

  game.on((e) => {
    if (e.type === 'toast') toast.show(e.text);
    // Aufsteigende Zahlen gehören ins Dorf; auf der Weltkarte wären sie fehl am Platz
    else if (e.type === 'float' && screen === 'village') labels.float(e.text, e.at, e.delay);
    else if (e.type === 'levelUp') levelUp.push(e.level, e.unlocks);
    else if (e.type === 'inspect') info.open(e.building.id);
    else if (e.type === 'battleEnded') showResult(e.battle, e.loot, e.xp);
    else if (e.type === 'spoilCollected' && screen === 'site' && siteId === e.place && sp) {
      // Der Haufen staubt, die Menge steigt auf (und das Gold für das, was nicht ins Lager passte)
      const at = sp.view.spoilFx(e.x, e.z, e.k);
      if (e.n) sp.labels.float(`+${e.n} ${RES_NAMES[e.k]}`, at);
      if (e.gold) sp.labels.float(`+${e.gold} Gold`, at, e.n ? 300 : 0);
    }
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
    if (mode?.kind === 'place') {
      view.hideGhost();
      view.showBuildHints([]);
    }
    if (mode?.kind === 'move') {
      releaseHeld();
      dropPath(false);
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
    const why = game.placeBlocker(mode.type, mode.x, mode.z, mode.rot);
    mode.valid = !why;
    view.moveGhost(d.w, d.h, mode.x, mode.z, mode.valid);
    modeBar.setOkEnabled(mode.valid);
    modeBar.setText(ruleText(BUILDINGS[mode.type].name, why) ?? placeText(mode.type));
  };

  /** Hinweis, wenn eine Regel (Weg, Ufer) den Platz verbietet; null bei „kein Platz“ oder wenn es passt */
  const ruleText = (name: string, why: string | null): string | null =>
    !why || why === 'Hier ist kein Platz.' ? null : why === PATH_RULE ? `${name}: ${PATH_RULE}` : why;
  /** Wo das Gebäude stehen darf: an der Bergwand (Mine) oder irgendwo an einem Weg */
  const whereText = (type: BuildingType): string =>
    BUILDINGS[type].cliff ? 'in der obersten Reihe an der Bergwand, direkt an einem Weg' : 'direkt an einem Weg';
  const moveText = (type: BuildingType): string =>
    `${BUILDINGS[type].name} verschieben: Tippe auf einen freien Platz ${whereText(type)} oder ziehe es dorthin. Tippe dann auf das Gebäude, um es abzustellen.`;
  const placeText = (type: BuildingType): string =>
    `${BUILDINGS[type].name} platzieren: Tippe auf einen freien Platz ${whereText(type)} oder ziehe die Vorschau. Tippe noch einmal darauf, um zu bauen.`;
  /** Bauhilfe: Felder, auf denen das Gebäude stehen kann (own = Felder des angehobenen Gebäudes zählen mit) */
  const hintCells = (type: BuildingType, own = 0): { x: number; z: number }[] =>
    BUILDINGS[type].cliff ? game.cliffCells(own) : game.pathSideCells(own);

  const startPlace = (type: BuildingType): void => {
    endMode();
    info.close();
    fencePanel.close();
    showFigure(0);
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
    // Die Mine gehört an die Bergwand: Gibt es dort noch keinen Platz, steht die Vorschau trotzdem oben
    // (am liebsten dort, wo nur noch ein Weg fehlt; die Leiste sagt dann, was zu tun ist)
    if (!best && d.cliff) {
      const tx = rig.target.x + world.size / 2;
      const xs = [...Array(world.size - d.w + 1).keys()].sort((a, c) => Math.abs(a - tx) - Math.abs(c - tx));
      const x = xs.find((i) => game.placeBlocker(type, i, 0) === PATH_RULE) ?? game.cliffCells()[0]?.x ?? world.size / 2;
      best = [Math.min(world.size - d.w, x), 0];
    }
    mode = { kind: 'place', type, x: 0, z: 0, rot: 0, valid: false };
    view.showGhost(type);
    view.showBuildHints(hintCells(type));
    modeBar.show(placeText(type), 'Hier bauen', true, !d.cliff);
    grid.visible = true;
    movePlace(best ? best[0] : world.size / 2, best ? best[1] : world.size / 2);
    // Die oberste Reihe liegt oft außerhalb des Bildes: Blick zur Vorschau
    if (d.cliff && best) {
      const c = footprintCenter(best[0], best[1], d.w, d.h, world.size);
      rig.lookAt(c.x, c.z + 1.5);
    }
  };

  const confirmPlace = (): void => {
    if (mode?.kind === 'place' && game.placeBuilding(mode.type, mode.x, mode.z, mode.rot)) endMode();
  };

  /** Bauvorschau drehen (Knopf „Drehen“ oder Taste R) */
  const rotatePlace = (): void => {
    if (mode?.kind !== 'place') return;
    if (BUILDINGS[mode.type].cliff) {
      toast.show(cliffTurn(mode.type));
      return;
    }
    mode.rot = (mode.rot + 1) % 4;
    view.turnGhost(mode.rot);
    movePlace(mode.x, mode.z);
  };

  /** Liegt ein Bildschirmpunkt auf der Bauvorschau (Grundfläche oder das Modell selbst)? */
  const insideGhost = (clientX: number, clientY: number, margin = 0): boolean => {
    if (mode?.kind !== 'place') return false;
    if (view.ghostHit(rig.rayAt(clientX, clientY))) return true;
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

  const startPath = (fence = false): void => {
    endMode();
    info.close();
    fencePanel.close();
    showFigure(0);
    mode = { kind: 'path', add: true, last: '', fence };
    if (!fence) pathBtn.classList.add('on');
    grid.visible = true;
    modeBar.show(
      fence
        ? `Zäune bauen: Tippe oder ziehe über freie Felder, ${FENCE.cost} Holz pro Feld. Zäune nebeneinander verbinden sich. Tippe auf einen Zaun, um ihn zu entfernen.`
        : 'Wege bauen: Tippe oder ziehe über freie Felder, 1 Holz pro Feld. Tippe auf einen Weg, um ihn zu entfernen.',
      'Fertig',
      false,
    );
  };

  const paintAt = (clientX: number, clientY: number, first: boolean): void => {
    if (mode?.kind !== 'path') return;
    const t = tileAt(clientX, clientY);
    if (!t) return;
    const { x, z } = t;
    const key = `${x},${z}`;
    if (!first && mode.last === key) return;
    mode.last = key;
    const fence = mode.fence;
    if (first) mode.add = fence ? !game.hasFence(x, z) : !game.hasPath(x, z);
    if (!mode.add) {
      if (fence) game.removeFence(x, z);
      else game.removePath(x, z);
      return;
    }
    const result = fence ? game.addFence(x, z) : game.addPath(x, z);
    if (result === 'blocked' && first) toast.show(fence ? 'Hier kann kein Zaun hin.' : 'Hier kann kein Weg hin.');
    else if (result === 'nowood') toast.show(fence ? 'Zu wenig Holz für Zäune.' : 'Zu wenig Holz für Wege.');
    else if (result === 'locked') toast.show(game.fenceBlocker()?.long ?? 'Zäune gehen gerade nicht.');
  };

  /* ---------- Verschieben ---------- */
  /*
   * Ein Gebäude wird angehoben und hängt als Vorschau über der Karte. Tippen oder Ziehen
   * wählt den neuen Platz, Tippen auf das Gebäude selbst stellt es dort ab.
   * Wegfelder werden einfach gezogen und beim Loslassen verlegt.
   */
  const startMove = (id = 0): void => {
    endMode();
    info.close();
    fencePanel.close();
    mode = { kind: 'move', held: null, path: null, sel: null };
    moveBtn.classList.add('on');
    grid.visible = true;
    modeBar.show('Verschieben: Tippe auf ein Gebäude, um es anzuheben, oder ziehe einen Weg oder Zaun an eine neue Stelle.', 'Fertig', false);
    if (id) pickUp(id);
  };

  /**
   * Gebäude anheben. press = mit dem Finger angefasst (Ziehen oder langes Drücken):
   * Das Loslassen dieser Geste stellt es noch nicht ab. at = angefasstes Feld.
   */
  const pickUp = (id: number, press = false, at: { x: number; z: number } | null = null): boolean => {
    if (mode?.kind !== 'move') return false;
    const b = game.getBuilding(id);
    if (!b) return false;
    const d = game.dims(b);
    const grab = press ? { ox: at ? clamp(at.x - b.x, 0, d.w - 1) : 0, oz: at ? clamp(at.z - b.z, 0, d.h - 1) : 0 } : null;
    const h: Held = { id, w: d.w, h: d.h, x: b.x, z: b.z, rot: b.rot, valid: true, grab, fresh: press };
    mode.held = h;
    selPath(null);
    view.setHover(null);
    view.showGhost(b.type, b.level, b.rot);
    view.showBuildHints(hintCells(b.type, id));
    view.setBuildingHidden(id, true);
    modeBar.show(moveText(b.type), 'Hier abstellen', true, !BUILDINGS[b.type].cliff);
    moveHeld(b.x, b.z);
    return true;
  };

  /** Angehobenes Gebäude an eine Stelle setzen (linke obere Ecke) */
  const moveHeld = (x: number, z: number): void => {
    if (mode?.kind !== 'move' || !mode.held) return;
    const h = mode.held;
    h.x = clamp(x, 0, world.size - h.w);
    h.z = clamp(z, 0, world.size - h.h);
    const why = game.moveBlocker(h.id, h.x, h.z, h.rot);
    h.valid = !why;
    view.moveGhost(h.w, h.h, h.x, h.z, h.valid);
    modeBar.setOkEnabled(h.valid);
    const type = game.getBuilding(h.id)?.type ?? 'haus';
    modeBar.setText(ruleText(BUILDINGS[type].name, why) ?? moveText(type));
  };

  /** Liegt ein Bildschirmpunkt auf dem angehobenen Gebäude? margin = Felder Spielraum rundherum */
  const onHeld = (cx: number, cy: number, margin = 0): boolean => {
    if (mode?.kind !== 'move' || !mode.held) return false;
    if (view.ghostHit(rig.rayAt(cx, cy))) return true;
    const h = mode.held;
    const t = tileAt(cx, cy);
    return !!t && t.x >= h.x - margin && t.x < h.x + h.w + margin && t.z >= h.z - margin && t.z < h.z + h.h + margin;
  };

  /** Angehobenes Gebäude mittig unter den Finger oder die Maus setzen */
  const heldTo = (cx: number, cy: number): void => {
    if (mode?.kind !== 'move' || !mode.held) return;
    const c = cornerAt(cx, cy, mode.held.w, mode.held.h);
    if (c) moveHeld(c.x, c.z);
  };

  /** Ziehen: Das angefasste Feld bleibt unter dem Finger */
  const dragHeld = (cx: number, cy: number): void => {
    const g = mode?.kind === 'move' ? mode.held?.grab : null;
    const t = tileAt(cx, cy);
    if (g && t) moveHeld(t.x - g.ox, t.z - g.oz);
  };

  /** Tippen auf das angehobene Gebäude stellt es ab, Tippen daneben setzt es dorthin */
  const tapHeld = (cx: number, cy: number): void => {
    if (onHeld(cx, cy)) setDown();
    else heldTo(cx, cy);
  };

  /** Angehobenes Gebäude am gewählten Platz abstellen */
  const setDown = (): void => {
    if (mode?.kind !== 'move' || !mode.held) return;
    const h = mode.held;
    if (!h.valid) {
      toast.show('Hier ist kein Platz. Ziehe das Gebäude auf einen freien Platz.');
      return;
    }
    if (!game.moveBuilding(h.id, h.x, h.z, h.rot)) return;
    endMode();
    navigator.vibrate?.(10);
    select({ kind: 'building', id: h.id }, SELECT_MS);
  };

  /** Ohne Abstellen loslassen: Das Gebäude bleibt, wo es war */
  const releaseHeld = (): void => {
    if (mode?.kind !== 'move' || !mode.held) return;
    view.hideGhost();
    view.showBuildHints([]);
    view.setBuildingHidden(mode.held.id, false);
    mode.held = null;
  };

  /** Angehobenes Gebäude drehen (Knopf „Drehen“ oder Taste R) */
  const rotateHeld = (): void => {
    if (mode?.kind !== 'move' || !mode.held) return;
    const h = mode.held;
    const b = game.getBuilding(h.id);
    if (!b) return;
    if (BUILDINGS[b.type].cliff) {
      toast.show(cliffTurn(b.type));
      return;
    }
    h.rot = (h.rot + 1) % 4;
    const d = footprint(b.type, h.rot);
    [h.w, h.h] = [d.w, d.h];
    if (h.grab) {
      h.grab.ox = Math.min(h.grab.ox, d.w - 1);
      h.grab.oz = Math.min(h.grab.oz, d.h - 1);
    }
    view.turnGhost(h.rot);
    moveHeld(h.x, h.z);
  };

  /** Ausgewähltes Weg- oder Zaunfeld; das nächste Tippen auf einen freien Platz verlegt es */
  const selPath = (p: TileSel | null): void => {
    if (mode?.kind !== 'move') return;
    mode.sel = p;
    select(p ? { kind: p.fence ? 'fence' : 'path', x: p.x, z: p.z } : null);
  };
  /** Weg oder Zaun auf diesem Feld (Wege zuerst); null = keiner */
  const tileThing = (t: { x: number; z: number } | null): TileSel | null =>
    !t ? null : game.hasPath(t.x, t.z) ? { ...t, fence: false } : game.hasFence(t.x, t.z) ? { ...t, fence: true } : null;
  /** Ein Weg- oder Zaunfeld verlegen */
  const moveTile = (from: TileSel, x: number, z: number): boolean => (from.fence ? game.moveFence(from.x, from.z, x, z) : game.movePath(from.x, from.z, x, z));
  const hideTile = (t: TileSel, hidden: boolean): void => (t.fence ? view.setFenceHidden(t.x, t.z, hidden) : view.setPathHidden(t.x, t.z, hidden));

  const liftPath = (cx: number, cy: number): boolean => {
    if (mode?.kind !== 'move') return false;
    const t = tileThing(tileAt(cx, cy));
    if (!t) return false;
    mode.path = { fx: t.x, fz: t.z, x: t.x, z: t.z, valid: true, fence: t.fence };
    if (t.fence) view.showFenceGhost(game.hasGate(t.x, t.z));
    else view.showPathGhost();
    view.moveGhost(1, 1, t.x, t.z, true);
    hideTile(t, true);
    view.setHover(null);
    return true;
  };

  const dragPath = (cx: number, cy: number): void => {
    const l = mode?.kind === 'move' ? mode.path : null;
    const t = tileAt(cx, cy);
    if (!l || !t) return;
    l.x = t.x;
    l.z = t.z;
    l.valid = (t.x === l.fx && t.z === l.fz) || game.tileFree(t.x, t.z);
    view.moveGhost(1, 1, l.x, l.z, l.valid);
  };

  /** Weg- oder Zaunfeld loslassen: nach dem Ziehen verlegen, nur angetippt = auswählen */
  const dropPath = (moved: boolean): void => {
    if (mode?.kind !== 'move' || !mode.path) return;
    const l = mode.path;
    mode.path = null;
    view.hideGhost();
    const from: TileSel = { x: l.fx, z: l.fz, fence: l.fence };
    hideTile(from, false);
    if (moved && !l.valid) toast.show(l.fence ? 'Hier kann kein Zaun hin.' : 'Hier kann kein Weg hin.');
    const done = moved && l.valid && moveTile(from, l.x, l.z);
    selPath(done ? { x: l.x, z: l.z, fence: l.fence } : from);
  };

  /** Tippen im Verschiebemodus */
  const tapMove = (cx: number, cy: number): void => {
    if (mode?.kind !== 'move') return;
    if (mode.held) return tapHeld(cx, cy);
    const hit = view.pick(rig.rayAt(cx, cy));
    if (hit?.kind === 'building') {
      pickUp(hit.id);
      return;
    }
    const t = tileAt(cx, cy);
    const thing = tileThing(t);
    if (thing) return selPath(thing);
    if (mode.sel && t) {
      if (moveTile(mode.sel, t.x, t.z)) selPath({ ...t, fence: mode.sel.fence });
      else toast.show(mode.sel.fence ? 'Hier kann kein Zaun hin.' : 'Hier kann kein Weg hin.');
      return;
    }
    toast.show('Tippe auf ein Gebäude, einen Weg oder einen Zaun.');
  };

  /** Gedrückt halten auf einem Gebäude oder Zaun: anheben und gleich ziehen */
  const quickMove = (cx: number, cy: number): boolean => {
    if (mode) return false;
    const hit = view.pick(rig.rayAt(cx, cy));
    const t = hit ? null : tileAt(cx, cy);
    if (t && game.hasFence(t.x, t.z)) {
      startMove();
      if (!liftPath(cx, cy)) {
        endMode();
        return false;
      }
      navigator.vibrate?.(15);
      return true;
    }
    if (hit?.kind !== 'building') return false;
    startMove();
    if (!pickUp(hit.id, true, tileAt(cx, cy))) {
      endMode();
      return false;
    }
    navigator.vibrate?.(15);
    return true;
  };

  const rotateAny = (): void => {
    if (mode?.kind === 'place') rotatePlace();
    else if (mode?.kind === 'move') rotateHeld();
    else if (info.buildingId) game.rotateBuilding(info.buildingId);
  };
  const modeBar = new ModeBar(
    () => {
      if (screen === 'map') confirmPlan();
      else if (mode?.kind === 'place') confirmPlace();
      else if (mode?.kind === 'move' && mode.held) setDown();
      else endMode();
    },
    () => (screen === 'map' ? endPlan() : endMode()),
    rotateAny,
  );
  /** Ein vorhandenes Gebäude aus dem Baumenü heraus zeigen: Blick dorthin und sein Fenster öffnen */
  const showBuilding = (id: number): void => {
    const b = game.getBuilding(id);
    if (!b) return;
    endMode();
    showFigure(0);
    const c = game.centerOf(b);
    rig.lookAt(c.x, c.z);
    info.open(id);
    select({ kind: 'building', id }, 0);
  };
  const buildSheet = new BuildSheet(game, startPlace, () => startPath(true), showBuilding);
  // Dorf-Übersicht: „Zeigen“ führt zur Figur (oder zu ihrem Haus, wenn sie drinnen ist)
  const overview = new Overview(game, (t) => {
    closeMap();
    if ('building' in t) return showBuilding(t.building);
    const v = game.figure(t.figure);
    if (!v) return;
    endMode();
    info.close();
    fencePanel.close();
    select(null);
    rig.lookAt(v.pos.x, v.pos.z);
    showFigure(t.figure);
  });
  byId('p-people').addEventListener('click', () => overview.open());
  const menu = new Menu(() => {
    closeMap();
    endMode();
    info.close();
    fencePanel.close();
    labels.clear();
    game.reset();
    hud.invalidate();
  });

  /* ---------- Antippen, Gesten und Maus ---------- */
  /** Stehender Baum auf dem Feld unter einem Bildschirmpunkt (ein Stumpf zählt nicht), sonst -1 */
  const treeAt = (clientX: number, clientY: number): number => {
    const t = tileAt(clientX, clientY);
    const tree = t ? world.tiles[t.x][t.z].tree : -1;
    return tree >= 0 && game.treeAlive(tree) ? tree : -1;
  };
  /** Geröll eines abgebauten Felsens unter einem Bildschirmpunkt, sonst -1 */
  const rubbleAt = (clientX: number, clientY: number): number => {
    const t = tileAt(clientX, clientY);
    const rock = t ? world.tiles[t.x][t.z].rock : -1;
    return rock >= 0 && game.isRubble(rock) ? rock : -1;
  };

  /* ---------- Weltkarte ---------- */
  const openMap = (): void => {
    if (screen === 'map' || !game.openMap()) return;
    if (screen === 'sea') leaveSea();
    endMode();
    info.close();
    fencePanel.close();
    buildSheet.close();
    select(null);
    showFigure(0);
    labels.clear();
    screen = 'map';
    const m = worldMap();
    controls.rig = m.rig;
    document.body.classList.add('onmap');
    canvas.setAttribute('aria-label', mapLabel);
    m.rig.resize(window.innerWidth, window.innerHeight);
    if (!game.state.map.known.length && game.scoutPhase() === 'home') toast.show('Tippe in den Nebel, dorthin schickst du deinen Kundschafter.');
  };

  const closeMap = (): void => {
    if (screen === 'site') closeSite(false);
    if (screen === 'sea') {
      leaveSea();
      screen = 'map';
    }
    if (screen !== 'map') return;
    endPlan();
    placePanel.close();
    // Was während des Blicks auf die Karte zurückkam, hat man gesehen
    game.seenMapNews();
    wm?.view.setHover(null);
    wm?.labels.clear();
    screen = 'village';
    controls.rig = rig;
    document.body.classList.remove('onmap');
    canvas.setAttribute('aria-label', canvasLabel);
    rig.resize(window.innerWidth, window.innerHeight);
  };
  const canvasLabel = canvas.getAttribute('aria-label') ?? '';

  /* ---------- Seekarte ---------- */
  const seaLabel = 'Seekarte mit den fernen Städten. Tippe auf eine Stadt, um mehr zu erfahren und sie mit deinen Schiffen anzugreifen.';
  /** Seekarte öffnen, aus dem Dorf oder von der Weltkarte; focus = Stadt oder die Flotte in die Mitte */
  const openSea = (focus?: string): void => {
    if (screen === 'sea') return;
    if (!game.seaUnlocked()) {
      toast.show('Baue zuerst einen Hafen am Fluss. Dann erzählen dir Händler von fernen Städten.');
      return;
    }
    if (screen === 'site') closeSite(false);
    if (screen === 'map') {
      endPlan();
      placePanel.close();
      game.seenMapNews();
      wm?.view.setHover(null);
      wm?.labels.clear();
    } else {
      endMode();
      info.close();
      fencePanel.close();
      buildSheet.close();
      select(null);
      showFigure(0);
      labels.clear();
    }
    screen = 'sea';
    const s = seaChart();
    controls.rig = s.rig;
    document.body.classList.add('onmap', 'onsea');
    canvas.setAttribute('aria-label', seaLabel);
    s.rig.resize(window.innerWidth, window.innerHeight);
    const f = focus ?? (game.state.fleet ? 'fleet' : '');
    if (f) {
      const c = s.view.focus(f);
      s.rig.lookAt(c.x, c.z);
    }
  };
  /** Seekarte verlassen (ohne zu sagen, wohin): Fenster zu, Beschriftungen weg */
  const leaveSea = (): void => {
    placePanel.close();
    sc?.view.setHover(null);
    sc?.labels.clear();
    document.body.classList.remove('onsea');
  };
  /** Von der Seekarte zurück ins Dorf */
  const closeSea = (): void => {
    if (screen !== 'sea') return;
    leaveSea();
    screen = 'village';
    controls.rig = rig;
    document.body.classList.remove('onmap');
    canvas.setAttribute('aria-label', canvasLabel);
    rig.resize(window.innerWidth, window.innerHeight);
  };
  /** Tippen auf der Seekarte: Stadt ansehen */
  const seaTap = (cx: number, cy: number): void => {
    const { view: seaView, rig: seaRig } = seaChart();
    const ground = seaRig.groundAt(cx, cy);
    const id = seaView.pick(seaRig.rayAt(cx, cy), ground);
    if (id) {
      seaView.setSelected(id);
      placePanel.open(id);
      return;
    }
    if (seaView.isHome(ground)) toast.show(`${VILLAGE_NAME}, dein Heimathafen. Von hier aus segeln deine Schiffe den Fluss hinab ins Meer.`);
  };
  /** Stadt unter der Maus markieren */
  const updateSeaHover = (): void => {
    const { view: seaView, rig: seaRig } = seaChart();
    const id = mouse ? seaView.pick(seaRig.rayAt(mouse.x, mouse.y), seaRig.groundAt(mouse.x, mouse.y)) : null;
    seaView.setHover(id);
    canvas.style.cursor = id ? 'pointer' : '';
  };
  const mapLabel = 'Weltkarte rund um dein Dorf. Tippe in den Nebel, um einen Kundschafter loszuschicken, oder auf einen Ort, um mehr zu erfahren.';

  /**
   * Einen entdeckten fremden Ort aus der Nähe ansehen (aus dem Ortsfenster der Weltkarte).
   * Kämpfen dort gerade die eigenen Truppen, sieht man den Kampf; mit deploy geht es gleich
   * ans Aufstellen.
   */
  const openSite = (id: string, deploy = false): void => {
    if (screen !== 'map' && screen !== 'sea') return;
    const first = !game.state.map.viewed.includes(id);
    if (!game.viewSite(id)) return;
    const s = sitePart();
    const layout = s.view.show(id, game.isConquered(id) && game.state.battle?.place !== id);
    if (!layout) return;
    endPlan();
    placePanel.close();
    wm?.view.setHover(null);
    wm?.labels.clear();
    siteFrom = screen === 'sea' ? 'sea' : 'map';
    if (siteFrom === 'sea') leaveSea();
    screen = 'site';
    siteId = id;
    controls.rig = s.rig;
    // Größere Orte etwas weiter weg zeigen, damit sie ganz ins Bild passen
    const xs = layout.walls.map((w) => w.x);
    const half = xs.length ? (Math.max(...xs) - Math.min(...xs) + 1) / 2 : 4;
    s.rig.setZoom(0.5 + half * 0.1);
    // Im Hochformat liegt unten die Karte des Ortes: Blick etwas weiter nach vorne
    s.rig.lookAt(0, window.innerWidth < window.innerHeight ? 2 : 0.5);
    s.rig.resize(window.innerWidth, window.innerHeight);
    document.body.classList.remove('onmap');
    document.body.classList.add('onsite');
    const p = placeById(id);
    canvas.setAttribute('aria-label', `${p?.name ?? 'Fremder Ort'} aus der Nähe. Tippe auf Gebäude und Verteidiger, um mehr zu erfahren.`);
    const battle = game.state.battle;
    // Die Flotte ist noch auf See: Der Kampf beginnt erst bei der Ankunft
    if (battle?.place === id && game.now() < battle.start) {
      siteCard.show(id);
      toast.show(`Deine Flotte ist noch unterwegs. In ${formatClock(battle.start - game.now())} legt sie hier an.`);
      return;
    }
    if (battle?.place === id) {
      s.rig.setZoom(DEPLOY_ZOOM);
      s.rig.lookAt(0, window.innerWidth < window.innerHeight ? 3.5 : 1.5);
      s.view.startFight(battle, game.now());
      siteCard.show(id, 'battle');
      canvas.setAttribute('aria-label', `Kampf um ${p?.name ?? 'einen fremden Ort'}. Deine Truppen kämpfen von selbst.`);
      return;
    }
    siteCard.show(id);
    if (deploy) startDeploy();
    else if (first) toast.show('Tippe auf Gebäude und Verteidiger, um mehr über sie zu erfahren.');
  };

  /** Truppen rund um den Ort aufstellen */
  const startDeploy = (): void => {
    if (screen !== 'site') return;
    const blocker = game.attackBlocker(siteId);
    if (blocker) {
      toast.show(blocker.long);
      return;
    }
    const s = sitePart();
    const layout = s.view.layout;
    if (!layout) return;
    siteCard.deployment = new Deployment(game, layout);
    s.view.setDeploy(true);
    // Etwas weiter weg, damit die helle Fläche auf allen Seiten zu sehen ist
    s.rig.setZoom(DEPLOY_ZOOM);
    s.rig.lookAt(0, window.innerWidth < window.innerHeight ? 3.5 : 1.5);
    siteCard.setMode('deploy');
    canvas.setAttribute('aria-label', `Truppen aufstellen vor ${placeById(siteId)?.name ?? 'dem Ort'}. Tippe auf die helle Fläche, um einen Soldaten hinzustellen, und auf eine Figur, um ihn zurückzunehmen.`);
  };

  const endDeploy = (): void => {
    sp?.view.setDeploy(false);
    siteCard.deployment = null;
    if (screen === 'site') siteCard.setMode('view');
  };

  /** Angreifen mit den aufgestellten Truppen: Das Spiel rechnet, die Ansicht spielt ab */
  const launchAttack = (): void => {
    const d = siteCard.deployment;
    if (!d || !game.attack(siteId, d.orders(), d.ramOrders())) return;
    siteCard.deployment = null;
    const s = sitePart();
    s.view.setDeploy(false);
    // Übers Meer: Erst segelt die Flotte, auf der Seekarte sieht man sie fahren
    if (isSeaPlace(placeById(siteId))) {
      closeSite(false);
      sc?.view.setSelected(null);
      const c = seaChart().view.focus('fleet');
      seaChart().rig.lookAt(c.x, c.z);
      return;
    }
    const battle = game.state.battle;
    if (battle) s.view.startFight(battle, game.now());
    siteCard.setMode('battle');
    canvas.setAttribute('aria-label', `Kampf um ${placeById(siteId)?.name ?? 'einen fremden Ort'}. Deine Truppen kämpfen von selbst.`);
  };

  /** Der Kampf ist vorbei: Wer zuschaut, sieht das Ergebnis */
  const showResult = (battle: BattleData, loot: Cost, xp: number): void => {
    if (screen !== 'site' || siteId !== battle.place || !sp) return;
    sp.view.finishFight();
    siteCard.result = { battle, loot, xp };
    siteCard.setMode('result');
  };

  /** Zurück zur Weltkarte; reopen = das Fenster des Ortes wieder öffnen */
  const closeSite = (reopen = true): void => {
    if (screen !== 'site') return;
    sp?.view.setDeploy(false);
    sp?.view.endFight();
    sp?.labels.clear();
    siteCard.hide();
    document.body.classList.remove('onsite');
    document.body.classList.add('onmap');
    canvas.style.cursor = '';
    if (siteFrom === 'sea') {
      screen = 'sea';
      const s = seaChart();
      controls.rig = s.rig;
      document.body.classList.add('onsea');
      canvas.setAttribute('aria-label', seaLabel);
      s.rig.resize(window.innerWidth, window.innerHeight);
      if (reopen) {
        s.view.setSelected(siteId);
        placePanel.open(siteId);
      }
      return;
    }
    screen = 'map';
    const m = worldMap();
    controls.rig = m.rig;
    canvas.setAttribute('aria-label', mapLabel);
    m.rig.resize(window.innerWidth, window.innerHeight);
    if (reopen) {
      m.view.setSelected(siteId);
      placePanel.open(siteId);
    }
  };

  /** Tippen auf einen fremden Ort aus der Nähe: Truppen aufstellen oder erzählen, was dort steht */
  const siteTap = (cx: number, cy: number): void => {
    const { view: siteView, rig: siteRig } = sitePart();
    const ray = siteRig.rayAt(cx, cy);
    const d = siteCard.deployment;
    if (siteCard.mode === 'deploy' && d) {
      const own = siteView.pickPlaced(ray);
      if (own !== null) d.remove(own);
      else {
        const at = siteView.groundAt(ray);
        const r = at ? d.place(at.x, at.z) : 'bad';
        if (r === 'bad') toast.show('Hier können deine Truppen nicht stehen. Tippe auf die helle Fläche rund um den Ort.');
        else if (r === 'none') toast.show(d.kind === 'rammbock' ? 'Alle Rammböcke stehen schon bereit.' : 'Alle Soldaten stehen schon bereit. Tippe auf „Angreifen!“.');
        else if (r === 'full') toast.show('Auf den Schiffen ist kein Platz mehr. Tippe auf „Angreifen!“ oder nimm jemanden zurück.');
      }
      siteView.setPlaced(d.placed, d.rams);
      siteCard.render();
      return;
    }
    // Beute nach einem Sieg: antippen sammelt sie ein
    const spoil = siteView.pickSpoil(ray);
    if (spoil !== null) {
      game.collectSpoil(siteId, spoil);
      return;
    }
    const pick = siteView.pick(ray);
    const p = placeById(siteId);
    if (pick && p) toast.show(siteTapText(p, pick, game.isConquered(siteId)));
  };

  /** Ziel für den Kundschafter wählen: Fähnchen setzen und in der Leiste nachfragen */
  let planKey = '';
  const planAt = (x: number, z: number): void => {
    const lim = WORLD_MAP.size / 2 - SCOUT.margin;
    scoutPlan = { x: Math.max(-lim, Math.min(lim, x)), z: Math.max(-lim, Math.min(lim, z)) };
    worldMap().view.setPlan(scoutPlan);
    planKey = '';
    updatePlan();
  };
  const updatePlan = (): void => {
    if (!scoutPlan) return;
    const { x, z } = scoutPlan;
    const blocker = game.scoutBlocker(x, z);
    const horse = game.scoutHorse();
    const who = game.scoutName() ?? 'Kundschafter';
    const text = blocker
      ? blocker.long
      : `${who} hierher schicken?${horse ? ` Zu Pferd auf ${horse.name}:` : ''} Hin und zurück ${formatDuration(game.scoutTripMs(x, z) / 1000)} · Proviant: ${SCOUT.cost.food} Nahrung`;
    if (text === planKey) return;
    planKey = text;
    modeBar.show(text, 'Losschicken', true);
    modeBar.setOkEnabled(!blocker);
  };
  const confirmPlan = (): void => {
    if (scoutPlan && game.sendScout(scoutPlan.x, scoutPlan.z)) endPlan();
  };
  const endPlan = (): void => {
    if (!scoutPlan) return;
    scoutPlan = null;
    wm?.view.setPlan(null);
    modeBar.hide();
  };

  /** Tippen auf der Weltkarte: Ort ansehen oder ein Ziel im Nebel wählen */
  const mapTap = (cx: number, cy: number): void => {
    const { view: mapView, rig: mapRig } = worldMap();
    const ground = mapRig.groundAt(cx, cy);
    if (scoutPlan) {
      if (ground) planAt(ground.x, ground.z);
      return;
    }
    const id = mapView.pick(mapRig.rayAt(cx, cy), ground);
    if (id) {
      mapView.setSelected(id);
      placePanel.open(id);
      return;
    }
    if (!ground) return;
    if (game.isRevealed(ground.x, ground.z)) {
      if (game.scoutPhase() === 'home') toast.show('Diese Gegend kennst du schon. Tippe in den Nebel, dorthin schickst du deinen Kundschafter.');
      return;
    }
    if (game.state.map.scout) {
      toast.show(game.scoutBlocker()?.long ?? '');
      return;
    }
    planAt(ground.x, ground.z);
  };

  /** Knopf unten rechts: Weltkarte öffnen, zurück ins Dorf, Restzeit des Kundschafters */
  let mapBtnKey = '';
  const renderMapBtn = (): void => {
    const unlocked = game.mapUnlocked();
    const away = game.scoutPhase() !== 'home';
    const remain = away ? formatClock(game.scoutRemainingMs()) : '';
    // Punkt am Knopf: Wer ist zurück, welche Herde lässt sich wieder fangen?
    const news = screen === 'village' ? game.mapNews().map(newsText) : [];
    // Flotte auf See: Restzeit am Knopf
    const fleetAway = game.fleetPhase() !== 'home';
    const fleetLeft = fleetAway ? formatClock(game.fleetRemainingMs()) : '';
    const sea = game.seaUnlocked();
    const key = `${screen}|${unlocked}|${remain}|${news.join('/')}|${sea}|${fleetLeft}|${siteFrom}`;
    if (key === mapBtnKey) return;
    mapBtnKey = key;
    document.body.classList.toggle('mapready', unlocked);
    document.body.classList.toggle('seaready', sea);
    mapBtn.classList.toggle('locked', !unlocked);
    mapBtn.classList.toggle('gold', screen !== 'village');
    seaBtn.hidden = !sea;
    seaBtn.innerHTML = screen === 'sea' ? `${icon('map', '#2B1D12')}Weltkarte` : `${icon('ship', '#2B1D12')}Seekarte${fleetAway ? ` <small>${fleetLeft}</small>` : ''}`;
    if (screen === 'site') mapBtn.innerHTML = `${icon(siteFrom === 'sea' ? 'ship' : 'map', '#2B1D12')}Zur Karte`;
    else if (screen === 'map' || screen === 'sea') mapBtn.innerHTML = `${icon('home', '#2B1D12')}Ins Dorf`;
    else if (!unlocked) mapBtn.innerHTML = `${icon('lock', '#D9C8A6', undefined, 16)}Weltkarte <small>ab Level ${WORLD_MAP.level}</small>`;
    else
      mapBtn.innerHTML =
        `${icon('map', '#2B1D12')}Weltkarte` +
        (away ? ` <small title="Kundschafter unterwegs">${icon('eye', '#5C4632', 'Kundschafter unterwegs', 14)}${remain}</small>` : '') +
        (fleetAway ? ` <small title="Flotte auf See">${icon('ship', '#5C4632', 'Flotte auf See', 14)}${fleetLeft}</small>` : '');
    if (news.length && screen === 'village' && unlocked) mapBtn.insertAdjacentHTML('beforeend', `<i class="newsdot" role="img" aria-label="Neu: ${news.join('. ')}"></i>`);
    mapBtn.title = news.length ? news.join(' · ') : '';
  };
  const newsText = (n: MapNews): string =>
    n.kind === 'herd'
      ? `${placeById(n.place)?.name ?? 'Wildpferde'}: Die Pferde lassen sich wieder fangen`
      : n.kind === 'scout'
        ? 'Dein Kundschafter ist zurück'
        : n.kind === 'spoils'
          ? 'Nach deinem Sieg wartet Beute auf dich'
          : 'Deine Pferdeknechte sind zurück';

  let mouse: { x: number; y: number } | null = null;

  const controls = new Controls(canvas, rig, {
    tap(cx, cy) {
      if (screen === 'site') return siteTap(cx, cy);
      if (screen === 'map') return mapTap(cx, cy);
      if (screen === 'sea') return seaTap(cx, cy);
      if (mode?.kind === 'place') return placeAt(cx, cy, true);
      if (mode?.kind === 'move') return tapMove(cx, cy);
      if (mode) return;
      // Bewohner, Baumeister und Soldaten zuerst: Sie stehen vor allem anderen
      const ray = rig.rayAt(cx, cy);
      const fig = view.pickFigure(ray);
      if (fig) {
        info.close();
        select(null);
        showFigure(fig === figure ? 0 : fig);
        return;
      }
      showFigure(0);
      const hit = view.pick(ray);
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
        // Zaun: kleines Fenster wie bei einem Gebäude
        const t = tileAt(cx, cy);
        if (t && game.hasFence(t.x, t.z)) {
          info.close();
          fencePanel.open(t.x, t.z);
          select({ kind: 'fence', x: t.x, z: t.z });
          return;
        }
        // Ein Tippen auf das Feld eines Baumes zählt auch; Geröll ist klein, dort ebenso
        const tree = treeAt(cx, cy);
        const rubble = rubbleAt(cx, cy);
        if (tree >= 0) {
          game.tapTree(tree);
          select({ kind: 'tree', index: tree }, SELECT_MS);
        } else if (rubble >= 0) {
          game.tapRock(rubble);
          select({ kind: 'rock', index: rubble }, SELECT_MS);
        } else select(null);
      }
    },
    paintStart(cx, cy) {
      // Auf der Weltkarte und bei fremden Orten verschiebt Ziehen immer die Ansicht
      if (screen !== 'village') return false;
      if (mode?.kind === 'path') {
        paintAt(cx, cy, true);
        return true;
      }
      if (mode?.kind === 'move') {
        const h = mode.held;
        if (h) {
          // Angehobenes Gebäude anfassen; ein kurzes Tippen darauf stellt es ab (siehe paintEnd)
          if (!onHeld(cx, cy, 1)) return false;
          const t = tileAt(cx, cy);
          h.grab = { ox: t ? clamp(t.x - h.x, 0, h.w - 1) : 0, oz: t ? clamp(t.z - h.z, 0, h.h - 1) : 0 };
          return true;
        }
        const hit = view.pick(rig.rayAt(cx, cy));
        if (hit?.kind === 'building') return pickUp(hit.id, true, tileAt(cx, cy));
        return liftPath(cx, cy);
      }
      // Die Bauvorschau lässt sich ziehen; ein kurzes Tippen darauf baut (siehe paintEnd)
      return insideGhost(cx, cy, 1);
    },
    paintMove(cx, cy) {
      if (mode?.kind === 'move') {
        if (mode.held) dragHeld(cx, cy);
        else dragPath(cx, cy);
      } else if (mode?.kind === 'place') placeAt(cx, cy, false);
      else paintAt(cx, cy, false);
    },
    paintEnd(cx, cy, moved, tap) {
      if (mode?.kind === 'place' && tap) placeAt(cx, cy, true);
      if (mode?.kind !== 'move') return;
      if (mode.path) return dropPath(moved);
      const h = mode.held;
      if (!h) return;
      const fresh = h.fresh;
      h.grab = null;
      h.fresh = false;
      // Kurzes Tippen auf das schon angehobene Gebäude stellt es ab
      if (tap && !fresh) tapHeld(cx, cy);
    },
    longPress(cx, cy) {
      return screen === 'village' && quickMove(cx, cy);
    },
    hover(cx, cy) {
      mouse = { x: cx, y: cy };
      if (screen !== 'village') return;
      // Vorschau und angehobenes Gebäude folgen der Maus
      placeAt(cx, cy, false);
      heldTo(cx, cy);
    },
    leave() {
      mouse = null;
    },
  });

  /** Auf der Weltkarte: Ort unter der Maus markieren */
  const updateMapHover = (): void => {
    const { view: mapView, rig: mapRig } = worldMap();
    const id = mouse && !scoutPlan ? mapView.pick(mapRig.rayAt(mouse.x, mouse.y), mapRig.groundAt(mouse.x, mouse.y)) : null;
    mapView.setHover(id);
    canvas.style.cursor = id ? 'pointer' : '';
  };

  /** Bei fremden Orten: Hand über allem, was man antippen kann */
  const updateSiteHover = (): void => {
    const { view: siteView, rig: siteRig } = sitePart();
    const d = siteCard.deployment;
    if (mouse && d && siteCard.mode === 'deploy') {
      const ray = siteRig.rayAt(mouse.x, mouse.y);
      const at = siteView.groundAt(ray);
      canvas.style.cursor = siteView.pickPlaced(ray) !== null || (at && d.canPlace(at.x, at.z)) ? 'pointer' : '';
      return;
    }
    const ray = mouse && siteRig.rayAt(mouse.x, mouse.y);
    canvas.style.cursor = ray && (siteView.pickSpoil(ray) !== null || siteView.pick(ray)) ? 'pointer' : '';
  };

  /** Was unter der Maus liegt, wird hell markiert */
  const updateHover = (): void => {
    let target: MarkTarget | null = null;
    const free = !mode || (mode.kind === 'move' && !mode.held && !mode.path);
    let person = false;
    if (mouse && free) {
      const ray = rig.rayAt(mouse.x, mouse.y);
      person = !mode && !!view.pickFigure(ray);
      target = person ? null : view.pick(ray);
      if (!target && !person) {
        const t = tileAt(mouse.x, mouse.y);
        // Ohne Modus lassen sich Zäune antippen (Fenster), im Verschiebemodus auch Wege
        const thing = mode?.kind === 'move' ? tileThing(t) : !mode && t && game.hasFence(t.x, t.z) ? { ...t, fence: true } : null;
        if (thing) target = { kind: thing.fence ? 'fence' : 'path', x: thing.x, z: thing.z };
        else if (t && !mode && treeAt(mouse.x, mouse.y) >= 0) target = { kind: 'tree', index: world.tiles[t.x][t.z].tree };
        else if (t && !mode && game.isRubble(world.tiles[t.x][t.z].rock)) target = { kind: 'rock', index: world.tiles[t.x][t.z].rock };
      }
      // Im Verschiebemodus lassen sich nur Gebäude, Wege und Zäune anfassen
      if (mode?.kind === 'move' && target && target.kind !== 'building' && target.kind !== 'path' && target.kind !== 'fence') target = null;
    }
    view.setHover(target);
    canvas.style.cursor = mode?.kind === 'move' ? (mode.held || mode.path ? 'grabbing' : target ? 'grab' : '') : target || person ? 'pointer' : '';
  };

  /* ---------- Knöpfe ---------- */
  byId('buildBtn').addEventListener('click', () => {
    endMode();
    info.close();
    fencePanel.close();
    buildSheet.open();
  });
  pathBtn.addEventListener('click', () => (mode?.kind === 'path' && !mode.fence ? endMode() : startPath()));
  moveBtn.addEventListener('click', () => (mode?.kind === 'move' ? endMode() : startMove()));
  byId('menuBtn').addEventListener('click', () => menu.open());
  byId('overviewBtn').addEventListener('click', () => {
    menu.close();
    overview.open();
  });
  mapBtn.addEventListener('click', () => (screen === 'site' ? closeSite() : screen === 'map' ? closeMap() : screen === 'sea' ? closeSea() : openMap()));
  seaBtn.addEventListener('click', () => (screen === 'sea' ? openMap() : openSea()));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') {
      if (!e.ctrlKey && !e.metaKey && !e.altKey && screen === 'village') rotateAny();
      return;
    }
    if (e.key !== 'Escape') return;
    if (screen === 'site' && siteCard.mode === 'deploy') return endDeploy();
    if (screen === 'site') return closeSite();
    if (screen === 'sea' && !placePanel.isOpen) return closeSea();
    showFigure(0);
    buildSheet.close();
    menu.close();
    info.close();
    fencePanel.close();
    placePanel.close();
    overview.close();
    if (mode) endMode();
    endPlan();
  });

  /* ---------- Überfälle: Leiste oben, „Zeigen“ bringt die Kamera ins Geschehen ---------- */
  const raidBar = new RaidBar(game, () => {
    if (screen === 'site') closeSite(false);
    if (screen === 'map' || screen === 'sea') closeMap();
    const c = raidView.center();
    if (c) rig.lookAt(c.x, c.z);
  }, () => toast.place());

  /* ---------- Größe, Speichern, Spielschleife ---------- */
  const resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    rig.resize(w, h);
    wm?.rig.resize(w, h);
    sp?.rig.resize(w, h);
    sc?.rig.resize(w, h);
    toast.placeBelow(header);
    byId('raidBar').style.top = `${header.offsetHeight + 10}px`;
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
    if (screen === 'site') {
      updateSiteHover();
      const s = sitePart();
      s.view.setSpoils(game.spoilsAt(siteId));
      s.view.update(now);
      if (siteCard.mode === 'battle') siteCard.status = s.view.fightStatus();
      s.labels.begin();
      updateSiteLabels(s.view, s.labels, siteId, game.isConquered(siteId));
      renderer.render(s.view.scene, s.view.camera);
      s.labels.end();
      siteCard.render();
    } else if (screen === 'sea') {
      updateSeaHover();
      const s = seaChart();
      s.view.update(now);
      s.labels.begin();
      updateSeaLabels(game, s.view, s.labels, now);
      renderer.render(s.view.scene, s.view.camera);
      s.labels.end();
      if (placePanel.isOpen) placePanel.render();
    } else if (screen === 'map') {
      updateMapHover();
      const m = worldMap();
      m.view.update(now);
      m.labels.begin();
      updateMapLabels(game, m.view, m.labels, now);
      renderer.render(m.view.scene, m.view.camera);
      m.labels.end();
      if (placePanel.isOpen) placePanel.render();
      updatePlan();
    } else {
      if (selectUntil && performance.now() > selectUntil) select(null);
      // Die Figur ist fortgezogen, in der Kaserne verschwunden oder gefallen
      if (figure && !game.figure(figure)) showFigure(0);
      updateHover();
      view.update(now, dt);
      raidView.update(now);
      labels.begin();
      updateWorldLabels(game, labels, now, figure);
      renderer.render(scene, camera);
      labels.end();
      if (buildSheet.isOpen) buildSheet.render();
      if (info.isOpen) info.render();
      if (fencePanel.isOpen) fencePanel.render();
    }
    hud.render();
    raidBar.render(now);
    renderMapBtn();
    if (overview.isOpen) overview.render();
  };
  tick();

  // Zugriff für Tests und zum Ausprobieren in der Browser-Konsole
  window.realmstead = {
    game,
    rig,
    camera,
    get mapRig() {
      return worldMap().rig;
    },
    get mapCamera() {
      return worldMap().view.camera;
    },
    get siteRig() {
      return sitePart().rig;
    },
    get siteCamera() {
      return sitePart().view.camera;
    },
    get siteView() {
      return sitePart().view;
    },
    get deployment() {
      return siteCard.deployment;
    },
    get seaRig() {
      return seaChart().rig;
    },
    get seaCamera() {
      return seaChart().view.camera;
    },
    get seaView() {
      return seaChart().view;
    },
    openMap,
    closeMap,
    openSea,
    closeSea,
    openSite,
    closeSite,
    openPlace: (id: string) => placePanel.open(id),
    buildSheet,
  };
}

declare global {
  interface Window {
    realmstead?: {
      game: Game;
      rig: CameraRig;
      camera: import('three').PerspectiveCamera;
      buildSheet: BuildSheet;
      mapRig: CameraRig;
      mapCamera: import('three').PerspectiveCamera;
      siteRig: CameraRig;
      siteCamera: import('three').PerspectiveCamera;
      siteView: SiteView;
      deployment: Deployment | null;
      openMap: () => void;
      closeMap: () => void;
      seaRig: CameraRig;
      seaCamera: import('three').PerspectiveCamera;
      seaView: SeaView;
      openSea: (focus?: string) => void;
      closeSea: () => void;
      openSite: (id: string, deploy?: boolean) => void;
      closeSite: () => void;
      openPlace: (id: string) => void;
    };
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
