/*
 * Kopfleiste (Level, Erfahrung, Rohstoffe) und Aufgabenkarte unten links.
 * Wird jedes Bild aufgerufen, schreibt aber nur bei Änderungen ins HTML.
 */
import { FEASTS, LUXURY_KEYS, ORE_KEYS, RES_NAMES, WAGE_MINUTES } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { ResKey } from '../game/types';
import { byId } from './dom';
import { icon } from './icons';

const RES_ORDER: ResKey[] = ['wood', 'food', 'stone', 'gold'];
/** Weitere Waren in einer eigenen Gruppe: Eisen und Kohle aus der Mine, Felle vom Jäger, Waren aus fernen Städten */
const EXTRA_RES: ResKey[] = [...ORE_KEYS, 'furs', ...LUXURY_KEYS];
/** Alle Rohstoffe mit Anzeige */
const ALL_RES: ResKey[] = [...RES_ORDER, ...EXTRA_RES];

const pill = (k: ResKey) =>
  `<div class="pill" id="p-${k}" title="${RES_NAMES[k]}">${icon(k, undefined, RES_NAMES[k])}<span id="v-${k}">0</span><small class="cap" id="c-${k}"></small><small class="nm">${RES_NAMES[k]}</small></div>`;

export class Hud {
  private key = '';
  private questKey = '';
  private readonly shown: Partial<Record<ResKey, number>> = {};
  private readonly reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private readonly game: Game) {
    // Eisen und Kohle erst, wenn es eine Mine gibt, Felle erst mit einer Jägerhütte
    byId('ore').innerHTML =
      EXTRA_RES.map(pill).join('') +
      // Ein Fest im Markt: wie lange alle noch schneller arbeiten
      `<div class="pill feast" id="p-feast" hidden>${icon('wine', undefined, 'Fest')}<span id="v-feast"></span><small class="nm">Fest</small></div>`;
    byId('res').innerHTML =
      RES_ORDER.map(pill).join('') +
      // Tippen öffnet die Dorf-Übersicht; der goldene Punkt zeigt, dass jemand aufsteigen kann
      `<button type="button" class="pill" id="p-people" title="Freie Helfer">${icon('people', undefined, 'Freie Helfer')}<span id="v-people">0</span><small class="nm">frei</small><i class="rdot" hidden></i></button>`;
  }

  /** Erzwingt beim nächsten render() ein vollständiges Neuzeichnen */
  invalidate(): void {
    this.key = '';
    this.questKey = '';
  }

  render(): void {
    const s = this.game.state;
    // Helfer machen, was du antippst; wer einen Beruf hat, arbeitet von selbst
    const free = this.game.freeVillagers();
    const total = this.game.helperCount();
    const jobs = this.game.villagers.length - total;
    const hungry = this.game.isHungry();
    const unpaid = this.game.unpaidWorkers().length;
    const wages = this.game.wageTotal();
    const ready = this.game.readyWorkers().length + this.game.readySoldiers().length;
    const ore = !!this.game.mine() || s.res.iron > 0 || s.res.coal > 0;
    const furs = s.buildings.some((b) => b.type === 'jaegerhuette') || s.res.furs > 0;
    // Wein, Salz und Gewürze nur, wenn welche im Lager sind
    const lux = LUXURY_KEYS.filter((k) => s.res[k] > 0);
    const feast = this.game.feast();
    const feastLeft = feast ? Math.ceil(this.game.feastRemainingMs() / 1000) : 0;
    const key = [s.res.wood, s.res.food, s.res.stone, s.res.gold, s.res.iron, s.res.coal, s.res.furs, s.res.wine, s.res.salt, s.res.spice, feastLeft, ore, furs, free, total, jobs, s.xp, s.level, this.game.capacity('wood'), hungry, unpaid, wages, ready].join();
    if (key !== this.key) {
      this.key = key;
      const extra = ore || furs || lux.length > 0 || !!feast;
      byId('ore').hidden = !extra;
      for (const k of ORE_KEYS) byId(`p-${k}`).hidden = !ore;
      byId('p-furs').hidden = !furs;
      for (const k of LUXURY_KEYS) byId(`p-${k}`).hidden = !lux.includes(k);
      byId('hud').classList.toggle('ore-on', extra);
      const fp = byId('p-feast');
      fp.hidden = !feast;
      if (feast) {
        byId('v-feast').textContent = formatClock(feastLeft * 1000);
        fp.title = `${FEASTS[feast.kind].name}: Alle arbeiten ${Math.round((1 / FEASTS[feast.kind].factor - 1) * 100)} % schneller, noch ${formatClock(feastLeft * 1000)}`;
      }
      for (const k of ALL_RES) {
        const el = byId(`v-${k}`);
        const prev = this.shown[k];
        if (prev !== undefined && s.res[k] > prev && !this.reduceMotion) {
          el.parentElement?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }], 320);
        }
        el.textContent = String(s.res[k]);
        this.shown[k] = s.res[k];
        const cap = this.game.capacity(k);
        const pill = byId(`p-${k}`);
        byId(`c-${k}`).textContent = Number.isFinite(cap) ? `/${cap}` : '';
        pill.classList.toggle('full', s.res[k] >= cap);
        pill.title = Number.isFinite(cap) ? `${RES_NAMES[k]}: ${s.res[k]} von ${cap} (Lager)` : RES_NAMES[k];
      }
      const food = byId('p-food');
      food.classList.toggle('warn', hungry);
      food.title = `Nahrung: ${s.res.food} von ${this.game.capacity('food')} · Deine Bewohner essen ${this.game.foodPerMinute()} pro Minute${hungry ? ' · Sie hungern!' : ''}`;
      // Gold: Lohn der Bewohner mit Beruf; fehlt er, arbeiten sie nicht
      const gold = byId('p-gold');
      gold.classList.toggle('warn', unpaid > 0);
      gold.title = `Gold: ${s.res.gold}${wages ? ` · Lohn: ${wages} Gold alle ${WAGE_MINUTES} Minuten` : ''}${unpaid ? ` · ${unpaid} ${unpaid === 1 ? 'Bewohner wartet' : 'Bewohner warten'} auf Lohn!` : ''}`;
      byId('v-people').textContent = `${free}/${total}`;
      const people = byId('p-people');
      const up = ready ? ` · ${ready} ${ready === 1 ? 'kann' : 'können'} aufsteigen` : '';
      people.title = `Freie Helfer: ${free} von ${total}${jobs ? ` · ${jobs} ${jobs === 1 ? 'Bewohner arbeitet' : 'Bewohner arbeiten'} im Beruf von selbst` : ''}${up} · Tippen: Dorf-Übersicht`;
      people.setAttribute('aria-label', `Dorf-Übersicht. Freie Helfer: ${free} von ${total}${up}`);
      (people.querySelector('.rdot') as HTMLElement).hidden = !ready;
      byId('lvl').textContent = String(s.level);
      const { lo, hi } = this.game.xpRange();
      if (hi === null) {
        byId('xptxt').textContent = `${s.xp} EP`;
        byId('xpbar').style.width = '100%';
      } else {
        byId('xptxt').textContent = `${s.xp} / ${hi} EP`;
        byId('xpbar').style.width = `${Math.round(((s.xp - lo) / (hi - lo)) * 100)}%`;
      }
    }
    this.renderQuest();
  }

  private renderQuest(): void {
    const q = this.game.currentQuest();
    const value = q ? Math.min(q.progress(this.game.state), q.goal) : -1;
    const key = `${this.game.state.quest},${value}`;
    if (key === this.questKey) return;
    this.questKey = key;
    if (!q) {
      byId('qt').textContent = 'Alle Aufgaben erfüllt!';
      byId('qn').textContent = '';
      byId('qbar').style.width = '100%';
      byId('qtip').textContent = 'Neue Aufgaben kommen mit dem nächsten Update. Du kannst weiterbauen.';
      return;
    }
    byId('qt').textContent = q.title;
    byId('qn').textContent = `${value} / ${q.goal}${q.xp ? ` · +${q.xp} EP` : ''}`;
    byId('qbar').style.width = `${Math.round((value / q.goal) * 100)}%`;
    byId('qtip').textContent = q.tip;
  }
}
