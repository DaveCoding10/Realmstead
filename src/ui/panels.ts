/*
 * Fenster und Leisten: Baumenü, Gebäude-Fenster mit Aufwertung, Menü,
 * Level-Aufstieg und die Leiste für den Bau- oder Wegemodus.
 */
import { BUILDINGS, BUILD_ORDER, RES_NAMES, effectText, maxLevelOf } from '../game/config';
import { formatClock, formatDuration } from '../game/format';
import type { Game } from '../game/game';
import type { BuildingType, Cost, ResKey } from '../game/types';
import { byId } from './dom';
import { buildingIcon, icon } from './icons';

const costText = (c: Cost) =>
  (Object.keys(c) as ResKey[])
    .map((k) => `${c[k]} ${RES_NAMES[k]}`)
    .join(' · ');

/** Schließt ein Fenster beim Tippen auf den dunklen Hintergrund oder auf [data-close] */
function closable(sheet: HTMLElement, onClose?: () => void): void {
  sheet.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === sheet || t.closest('[data-close]')) {
      sheet.hidden = true;
      onClose?.();
    }
  });
}

export class BuildSheet {
  private readonly sheet = byId('sheet');
  private readonly list = byId('blist');
  private key = '';

  constructor(
    private readonly game: Game,
    onPick: (type: BuildingType) => void,
  ) {
    closable(this.sheet);
    this.list.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>('.item');
      if (item && !item.disabled && item.dataset.type) {
        this.close();
        onPick(item.dataset.type as BuildingType);
      }
    });
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  open(): void {
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    this.list.querySelector<HTMLButtonElement>('.item:not(:disabled)')?.focus();
  }

  close(): void {
    this.sheet.hidden = true;
  }

  /** Neu zeichnen, wenn sich Rohstoffe, Level, Gebäude oder freie Baumeister geändert haben */
  render(): void {
    const g = this.game;
    const s = g.state;
    const key = [s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds(), s.buildings.length, g.capacity('wood')].join();
    if (key === this.key) return;
    this.key = key;
    byId('slots').textContent = `Baumeister frei: ${g.slots() - g.activeBuilds()} von ${g.slots()}`;
    this.list.innerHTML = BUILD_ORDER.map((type) => {
      const d = BUILDINGS[type];
      const blocker = g.buildBlocker(type);
      const status = !blocker ? 'Bauen' : blocker.short.startsWith('ab Level') ? `${icon('lock', '#5C4632')}${blocker.short}` : blocker.short;
      const once = d.maxCount === 1 ? ' · nur einmal' : '';
      const meta = d.comingSoon ? '' : `<small>${costText(d.cost)} · ${formatDuration(d.time)}${once}</small>`;
      return `<button type="button" class="item" data-type="${type}" ${blocker ? 'disabled' : ''}><span class="ic">${buildingIcon(type)}</span><span class="tx"><b>${d.name}</b><small>${effectText(type, 1)}</small>${meta}</span><span class="st">${status}</span></button>`;
    }).join('');
  }
}

const progressBar = (p: number) => `<div class="pbar"><i style="width:${Math.round(p * 100)}%"></i></div>`;

/** Fenster zu einem Gebäude: was es kann, Baufortschritt und Aufwertung */
export class InfoPanel {
  private readonly sheet = byId('info');
  private readonly body = byId('infoBody');
  private id = 0;
  private key = '';

  constructor(
    private readonly game: Game,
    onMove: (id: number) => void,
    private readonly onClose: () => void = () => {},
  ) {
    closable(this.sheet, onClose);
    this.body.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('#upBtn')) {
        this.game.upgradeBuilding(this.id);
        this.render();
      } else if (target.closest('#moveBtn')) {
        const id = this.id;
        this.close();
        onMove(id);
      } else if (target.closest('#rotBtn')) {
        this.game.rotateBuilding(this.id);
      }
    });
  }

  /** Welches Gebäude gerade angezeigt wird (0 = keines) */
  get buildingId(): number {
    return this.isOpen ? this.id : 0;
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  open(id: number): void {
    this.id = id;
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    byId('infoClose').focus();
  }

  close(): void {
    if (this.sheet.hidden) return;
    this.sheet.hidden = true;
    this.onClose();
  }

  render(): void {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return this.close();
    const now = g.now();
    const d = BUILDINGS[b.type];
    const s = g.state;
    const sec = (ms: number) => Math.ceil(ms / 1000);
    const key = [b.id, b.level, b.done, b.up?.start, sec(g.buildRemainingMs(b, now)), sec(g.upgradeRemainingMs(b, now)), sec(g.fieldRemainingMs(b, now)), g.isFieldBusy(b.id), s.res.wood, s.res.food, s.res.stone, s.level, g.activeBuilds()].join();
    if (key === this.key) return;
    this.key = key;

    byId('infoT').textContent = d.name;
    byId('infoLvl').textContent = `Stufe ${b.level} von ${maxLevelOf(b.type)}`;
    const parts: string[] = [];
    parts.push(`<div class="eff"><span class="ic">${buildingIcon(b.type)}</span><div><small>Jetzt</small><b>${effectText(b.type, b.level)}</b></div></div>`);

    if (!b.done) {
      parts.push(`<div class="stat">Wird gebaut · noch ${formatClock(g.buildRemainingMs(b, now))}</div>${progressBar(g.buildProgress(b, now))}`);
    } else if (b.up) {
      parts.push(`<div class="stat">Wird auf Stufe ${b.level + 1} ausgebaut · noch ${formatClock(g.upgradeRemainingMs(b, now))}</div>${progressBar(g.upgradeProgress(b, now))}`);
    }
    if (b.done && b.type === 'feld') {
      const p = g.fieldProgress(b, now);
      const text = p < 1 ? `Reif in ${formatClock(g.fieldRemainingMs(b, now))}` : g.isFieldBusy(b.id) ? 'Wird gerade geerntet.' : 'Reif! Tippe auf das Feld, um zu ernten.';
      parts.push(`<div class="stat">${text}</div>${progressBar(p)}`);
    }
    if (b.type === 'lager') {
      const stock = (['wood', 'food', 'stone'] as ResKey[]).map((k) => `${RES_NAMES[k]} ${s.res[k]}/${g.capacity(k)}`).join(' · ');
      parts.push(`<div class="stock">Im Lager: ${stock}</div>`);
    }

    const next = g.nextUpgrade(b);
    if (next) {
      const blocker = g.upgradeBlocker(b);
      const showButton = b.done && !b.up;
      parts.push(
        `<div class="next"><small>Stufe ${b.level + 1}</small><b>${effectText(b.type, b.level + 1)}</b><span class="meta">${costText(next.cost)} · ${formatDuration(next.time)}${s.level < next.level ? ` · ab Level ${next.level}` : ''}</span></div>` +
          (showButton ? `<button type="button" class="btn gold" id="upBtn" ${blocker ? 'disabled' : ''}>${blocker ? blocker.short : 'Aufwerten'}</button>` : ''),
      );
    } else {
      parts.push(`<p class="muted">${d.upgrades.length ? 'Höchste Stufe erreicht.' : 'Dieses Gebäude lässt sich nicht aufwerten.'}</p>`);
    }
    parts.push(
      `<div class="row2"><button type="button" class="btn" id="moveBtn">${icon('move', '#2B1D12')}Verschieben</button>` +
        `<button type="button" class="btn" id="rotBtn">${icon('rotate', '#2B1D12')}Drehen</button></div>`,
    );
    this.body.innerHTML = parts.join('');
  }
}

export class Menu {
  private readonly sheet = byId('menu');
  private readonly resetBtn = byId<HTMLButtonElement>('reset');
  private armed = false;

  constructor(onReset: () => void) {
    closable(this.sheet, () => this.disarm());
    this.resetBtn.addEventListener('click', () => {
      if (!this.armed) {
        this.armed = true;
        this.resetBtn.textContent = 'Wirklich neu starten? Nochmal tippen';
        return;
      }
      this.disarm();
      this.close();
      onReset();
    });
  }

  private disarm(): void {
    this.armed = false;
    this.resetBtn.textContent = 'Spiel neu starten';
  }

  open(): void {
    this.sheet.hidden = false;
  }

  close(): void {
    this.sheet.hidden = true;
    this.disarm();
  }
}

/** Zeigt Level-Aufstiege nacheinander an */
export class LevelUpDialog {
  private readonly sheet = byId('lvlup');
  private readonly queue: { level: number; unlocks: string[] }[] = [];

  constructor() {
    byId('lvOk').addEventListener('click', () => {
      this.sheet.hidden = true;
      this.next();
    });
  }

  push(level: number, unlocks: string[]): void {
    this.queue.push({ level, unlocks });
    if (this.sheet.hidden) this.next();
  }

  private next(): void {
    const item = this.queue.shift();
    if (!item) return;
    byId('lvN').textContent = String(item.level);
    byId('lvList').innerHTML = item.unlocks.map((t) => `<li>${icon('check', '#4F7A26')}${t}</li>`).join('');
    this.sheet.hidden = false;
    byId('lvOk').focus();
  }
}

/** Leiste unten für den Bau- und Wegemodus */
export class ModeBar {
  private readonly bar = byId('mode');
  private readonly ok = byId<HTMLButtonElement>('modeOk');
  private readonly cancel = byId<HTMLButtonElement>('modeCancel');
  private readonly rotate = byId<HTMLButtonElement>('modeRot');

  constructor(onOk: () => void, onCancel: () => void, onRotate: () => void) {
    this.ok.addEventListener('click', onOk);
    this.cancel.addEventListener('click', onCancel);
    this.rotate.addEventListener('click', onRotate);
  }

  show(text: string, okLabel: string, withCancel: boolean, withRotate = false): void {
    byId('modeTxt').textContent = text;
    this.ok.textContent = okLabel;
    this.ok.disabled = false;
    this.cancel.hidden = !withCancel;
    this.rotate.hidden = !withRotate;
    this.bar.hidden = false;
    document.body.classList.add('moding');
  }

  /** Knopf „Drehen“ ein- oder ausblenden */
  showRotate(visible: boolean): void {
    this.rotate.hidden = !visible;
  }

  setOkEnabled(enabled: boolean): void {
    this.ok.disabled = !enabled;
  }

  hide(): void {
    this.bar.hidden = true;
    this.ok.disabled = false;
    document.body.classList.remove('moding');
  }
}
