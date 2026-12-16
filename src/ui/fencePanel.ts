/*
 * Kleines Fenster zu einem Zaunfeld: verschieben, abbauen und ein Tor einbauen oder wieder schließen.
 * Es öffnet sich beim Antippen eines Zauns, so wie das Fenster eines Gebäudes.
 */
import { FENCE } from '../game/config';
import type { Game } from '../game/game';
import { byId, morph } from './dom';
import { fenceIcon, gateIcon, icon } from './icons';
import { InfoTips } from './info';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;
const INK = '#2B1D12';

export class FencePanel {
  private readonly sheet = byId('fence');
  private readonly body = byId('fenceBody');
  private at: { x: number; z: number } | null = null;
  private key = '';
  private openedAt = 0;
  private readonly tips = new InfoTips();

  constructor(
    private readonly game: Game,
    onMove: (x: number, z: number) => void,
    private readonly onClose: () => void = () => {},
  ) {
    this.sheet.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === this.sheet || t.closest('[data-close]')) this.close();
    });
    this.body.addEventListener('click', (e) => {
      if (performance.now() - this.openedAt < OPEN_GUARD_MS || !this.at) return;
      const t = e.target as HTMLElement;
      const { x, z } = this.at;
      if (this.tips.handle(t)) {
        this.render();
      } else if (t.closest('#fenceGate')) {
        this.game.toggleGate(x, z);
        this.render();
      } else if (t.closest('#fenceMove')) {
        this.close();
        onMove(x, z);
      } else if (t.closest('#fenceRemove')) {
        this.game.removeFence(x, z);
        this.close();
      }
    });
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  /** Welches Zaunfeld gerade angezeigt wird */
  get cell(): { x: number; z: number } | null {
    return this.isOpen ? this.at : null;
  }

  open(x: number, z: number): void {
    if (this.at?.x !== x || this.at?.z !== z) this.tips.reset();
    this.at = { x, z };
    this.openedAt = performance.now();
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    byId('fenceClose').focus();
  }

  close(): void {
    if (this.sheet.hidden) return;
    this.sheet.hidden = true;
    this.onClose();
  }

  render(): void {
    const g = this.game;
    const at = this.at;
    // Der Zaun ist weg (abgebaut oder verschoben): Fenster zu
    if (!at || !g.hasFence(at.x, at.z)) return this.close();
    const gate = g.hasGate(at.x, at.z);
    const key = [at.x, at.z, gate, this.tips.key].join();
    if (key === this.key) return;
    this.key = key;

    byId('fenceT').textContent = gate ? 'Zauntor' : 'Zaun';
    byId('fenceSub').textContent = gate ? 'Zaunfeld mit Tor' : 'Zaunfeld';
    const now = gate ? 'Die Bewohner gehen hier hindurch.' : 'Die Bewohner gehen außen herum.';
    const info =
      `Zäune lenken die Wege der Bewohner: Sie gehen außen herum und steigen nur darüber, wenn es nicht anders geht. ` +
      `Ein Tor lässt sie hindurch, als stünde dort kein Zaun. Ein Tor einbauen oder wieder schließen kostet nichts. ` +
      `Beim Abbauen bekommst du die ${FENCE.cost} Holz nicht zurück.`;
    const parts = [
      `<div class="eff"><span class="ic">${gate ? gateIcon() : fenceIcon()}</span><div><small>Jetzt</small><b>${now}</b></div>${this.tips.button('f', 'Infos: Zaun')}</div>` +
        this.tips.text('f', info),
      `<button type="button" class="btn gold" id="fenceGate">${icon(gate ? 'lock' : 'gate', INK)}${gate ? 'Tor schließen' : 'Tor einbauen'}</button>`,
      `<div class="row2"><button type="button" class="btn" id="fenceMove">${icon('move', INK)}Verschieben</button>` +
        `<button type="button" class="btn quiet" id="fenceRemove">${icon('close', INK)}Abbauen</button></div>`,
    ];
    morph(this.body, parts.join(''));
  }
}
