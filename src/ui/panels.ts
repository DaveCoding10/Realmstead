/*
 * Fenster und Leisten: Baumenü, Menü, Level-Aufstieg und die Leiste
 * für den Bau- oder Wegemodus.
 */
import { BUILDINGS, BUILD_ORDER, RES_NAMES } from '../game/config';
import { formatDuration } from '../game/format';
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

  /** Neu zeichnen, wenn sich Rohstoffe, Level oder freie Baumeister geändert haben */
  render(): void {
    const g = this.game;
    const s = g.state;
    const busy = g.activeBuilds() >= g.slots();
    const key = [s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds()].join();
    if (key === this.key) return;
    this.key = key;
    byId('slots').textContent = `Baumeister frei: ${g.slots() - g.activeBuilds()} von ${g.slots()}`;
    this.list.innerHTML = BUILD_ORDER.map((type) => {
      const d = BUILDINGS[type];
      let status: string;
      let disabled = true;
      if (s.level < d.level) status = `${icon('lock', '#5C4632')}ab Level ${d.level}`;
      else if (d.comingSoon) status = 'Kommt bald';
      else if (busy) status = 'Baumeister beschäftigt';
      else if (!g.canAfford(d.cost)) status = `Fehlt: ${g.missing(d.cost)}`;
      else {
        status = 'Bauen';
        disabled = false;
      }
      const meta = d.comingSoon ? '' : `<small>${costText(d.cost)} · ${formatDuration(d.time)}</small>`;
      return `<button type="button" class="item" data-type="${type}" ${disabled ? 'disabled' : ''}><span class="ic">${buildingIcon(type)}</span><span class="tx"><b>${d.name}</b><small>${d.desc}</small>${meta}</span><span class="st">${status}</span></button>`;
    }).join('');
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

  constructor(onOk: () => void, onCancel: () => void) {
    this.ok.addEventListener('click', onOk);
    this.cancel.addEventListener('click', onCancel);
  }

  show(text: string, okLabel: string, withCancel: boolean): void {
    byId('modeTxt').textContent = text;
    this.ok.textContent = okLabel;
    this.ok.disabled = false;
    this.cancel.hidden = !withCancel;
    this.bar.hidden = false;
    document.body.classList.add('moding');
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
