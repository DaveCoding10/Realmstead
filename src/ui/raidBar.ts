/*
 * Leiste oben, solange Räuber kommen oder im Dorf sind: Countdown, wie viele Räuber noch da sind,
 * und ein Knopf, der die Kamera zum Geschehen bringt. Danach steht kurz das Ergebnis da.
 */
import { RES_NAMES } from '../game/config';
import type { Game } from '../game/game';
import type { RaidData, RaidResult, ResKey } from '../game/types';
import { byId } from './dom';
import { icon } from './icons';

/** So lange bleibt das Ergebnis eines Überfalls stehen */
const RESULT_MS = 9000;

export class RaidBar {
  private key = '';
  private result: { r: RaidResult; until: number } | null = null;
  private readonly el = byId('raidBar');

  constructor(
    private readonly game: Game,
    onShow: () => void,
    /** Die Leiste ist erschienen oder verschwunden */
    private readonly onToggle: () => void = () => {},
  ) {
    byId('raidShow').addEventListener('click', onShow);
    byId('raidClose').addEventListener('click', () => {
      this.result = null;
    });
    game.on((e) => {
      if (e.type === 'raidChanged' && e.phase === 'end' && e.result) this.result = { r: e.result, until: performance.now() + RESULT_MS };
      if (e.type === 'raidChanged' && e.phase !== 'end') this.result = null;
      if (e.type === 'reset') this.result = null;
    });
  }

  /** Jedes Bild; schreibt nur bei Änderungen ins HTML */
  render(now: number): void {
    const r = this.game.raid();
    if (this.result && performance.now() > this.result.until) this.result = null;
    let key = '';
    if (r?.phase === 'warn') key = `w${Math.max(0, Math.ceil((r.at - now) / 1000))},${r.band.length}`;
    else if (r?.phase === 'fight') key = `f${this.game.raidersLeft()},${r.band.length}`;
    else if (this.result) key = 'r';
    if (key === this.key) return;
    const toggled = !key !== !this.key;
    this.key = key;
    this.el.hidden = !key;
    if (key) this.fill(r, now);
    // Erst nach dem Füllen: Dann stimmt die Höhe der Leiste
    if (toggled) this.onToggle();
  }

  private fill(r: RaidData | null, now: number): void {
    this.el.classList.toggle('fight', r?.phase === 'fight');
    this.el.classList.toggle('won', !r && !!this.result && !this.result.r.escaped);
    this.el.classList.toggle('lost', !r && !!this.result && !!this.result.r.escaped);
    byId('raidShow').hidden = !r;
    byId('raidClose').hidden = !!r;
    const txt = byId('raidTxt');
    if (r?.phase === 'warn') {
      const s = Math.max(0, Math.ceil((r.at - now) / 1000));
      txt.innerHTML = `<b>Räuber im Anmarsch!</b><span>${r.band.length} Räuber · noch ${s} s</span>`;
    } else if (r) {
      const left = this.game.raidersLeft();
      txt.innerHTML = `<b>Überfall!</b><span>Noch ${left} von ${r.band.length} Räubern</span>`;
    } else if (this.result) {
      const x = this.result.r;
      if (x.escaped) {
        const keys = Object.keys(x.stolen) as ResKey[];
        const lost = keys.length ? keys.map((k) => `${icon(k, undefined, undefined, 14)}−${x.stolen[k]}`).join(' ') : 'nichts gefunden';
        txt.innerHTML = `<b>Die Räuber sind entkommen</b><span>${lost}</span>`;
        txt.title = keys.map((k) => `${x.stolen[k]} ${RES_NAMES[k]}`).join(', ');
      } else {
        txt.innerHTML = `<b>Überfall abgewehrt!</b><span>${x.slain} von ${x.total} besiegt · ${icon('gold', undefined, undefined, 14)}+${x.bounty} · +${x.xp} EP</span>`;
        txt.title = '';
      }
    }
  }
}
