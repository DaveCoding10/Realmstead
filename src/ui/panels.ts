/*
 * Fenster und Leisten: Baumenü, Gebäude-Fenster mit Aufwertung, Menü,
 * Level-Aufstieg und die Leiste für den Bau- oder Wegemodus.
 */
import {
  BAKERY,
  BUILDINGS,
  BUILD_ORDER,
  FENCE,
  FOOD,
  GUILD,
  WAGES,
  WAGE_MINUTES,
  JOBS,
  JOB_ORDER,
  JOB_RANKS,
  RANKS,
  RES_NAMES,
  TRADE_GOODS,
  TROOPS,
  TROOP_ORDER,
  effectText,
  limitFor,
  maxLevelOf,
  placeById,
  rankName,
  titleFor,
  type JobKind,
  type TroopKind,
} from '../game/config';
import { formatClock, formatDuration } from '../game/format';
import type { Game } from '../game/game';
import type { BuildingType, Cost, PersonData, ResKey, TradeKey } from '../game/types';
import { byId, morph } from './dom';
import { buildingIcon, fenceIcon, icon } from './icons';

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
    onFence: () => void,
  ) {
    closable(this.sheet);
    this.list.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>('.item');
      if (!item || item.disabled) return;
      if (item.dataset.type) {
        this.close();
        onPick(item.dataset.type as BuildingType);
      } else if (item.dataset.fence !== undefined) {
        this.close();
        onFence();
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
    const done = s.buildings.filter((b) => b.done).length;
    const key = [s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds(), s.buildings.length, done, g.capacity('wood'), g.toolFactor()].join();
    if (key === this.key) return;
    this.key = key;
    byId('slots').textContent = `Baumeister frei: ${g.slots() - g.activeBuilds()} von ${g.slots()}`;
    const items = BUILD_ORDER.map((type) => {
      const d = BUILDINGS[type];
      const blocker = g.buildBlocker(type);
      const status = !blocker ? 'Bauen' : blocker.short.startsWith('ab Level') ? `${icon('lock', '#5C4632')}${blocker.short}` : blocker.short;
      const limit = limitFor(type, s.level);
      const max = d.maxCount ?? limit;
      const once = d.maxCount === 1 ? ' · nur einmal' : max !== undefined ? ` · ${g.countOf(type)} von ${max}` : '';
      const meta = d.comingSoon ? '' : `<small>${costText(d.cost)} · ${formatDuration(g.buildSeconds(d.time))}${once}</small>`;
      return `<button type="button" class="item" data-type="${type}" ${blocker ? 'disabled' : ''}><span class="ic">${buildingIcon(type)}</span><span class="tx"><b>${d.name}</b><small>${effectText(type, 1)}</small>${meta}</span><span class="st">${status}</span></button>`;
    });
    // Zäune stehen bei den Gebäuden ihres Levels
    const fb = g.fenceBlocker();
    const fence =
      `<button type="button" class="item" data-fence ${fb ? 'disabled' : ''}><span class="ic">${fenceIcon()}</span>` +
      `<span class="tx"><b>Zaun</b><small>Schmuck für dein Dorf. Zäune nebeneinander verbinden sich.</small><small>${FENCE.cost} Holz je Feld · sofort fertig</small></span>` +
      `<span class="st">${fb ? `${icon('lock', '#5C4632')}${fb.short}` : 'Bauen'}</span></button>`;
    const at = BUILD_ORDER.filter((type) => BUILDINGS[type].level <= FENCE.level).length;
    items.splice(at, 0, fence);
    this.list.innerHTML = items.join('');
  }
}

const progressBar = (p: number) => `<div class="pbar"><i style="width:${Math.round(p * 100)}%"></i></div>`;

type TradeSide = 'sell' | 'buy';
/** So lange nach dem Öffnen reagieren die Knöpfe im Gebäude-Fenster noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;
/** So lange einen Pfeil gedrückt halten, bis die Menge von selbst weiterzählt */
const HOLD_DELAY_MS = 400;
/** Abstand der ersten Wiederholung; danach wird es schneller */
const HOLD_REPEAT_MS = 160;
const GOLD_COLOR = '#B8861C';
/** Gründe, die für alle Berufe gleich sind: Sie stehen einmal oben, nicht in jeder Karte */
const SHARED_BLOCKERS = new Set(['Alle Plätze besetzt', 'Zu wenig Helfer', 'Kein Gold für Lohn']);

/** Fenster zu einem Gebäude: was es kann, Baufortschritt und Aufwertung */
export class InfoPanel {
  private readonly sheet = byId('info');
  private readonly body = byId('infoBody');
  private id = 0;
  private key = '';
  /** Erstes Tippen auf „Abreißen“: Ein zweites Tippen bestätigt */
  private armed = false;
  /** Erstes Tippen auf „Soldat entlassen“ */
  private armedDismiss = false;
  private armTimer = 0;
  /** Zeitpunkt des Öffnens */
  private openedAt = 0;
  /** Markt: gewählter Handel, die Menge in Losen (je 1 Gold); erst „Verkaufen“/„Kaufen“ handelt */
  private deal: { side: TradeSide; k: TradeKey; lots: number } | null = null;
  /** Gerade gedrückter Pfeil (−1 weniger, +1 mehr) */
  private hold: { step: number; pointerId: number; timer: number; repeated: boolean } | null = null;

  constructor(
    private readonly game: Game,
    onMove: (id: number) => void,
    private readonly onClose: () => void = () => {},
  ) {
    closable(this.sheet, () => {
      this.endHold(undefined, false);
      onClose();
    });
    // Pfeile am Markt: Der Knopf wird beim Neuzeichnen ersetzt, deshalb zählt das Loslassen überall
    this.body.addEventListener('pointerdown', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-step]');
      if (!btn || btn.disabled || e.button > 0 || this.justOpened()) return;
      this.startHold(Number(btn.dataset.step), e.pointerId);
    });
    window.addEventListener('pointerup', (e) => this.endHold(e.pointerId, true));
    window.addEventListener('pointercancel', (e) => this.endHold(e.pointerId, false));
    window.addEventListener('blur', () => this.endHold(undefined, false));
    this.body.addEventListener('click', (e) => {
      if (this.justOpened()) return;
      const target = e.target as HTMLElement;
      const stepBtn = target.closest<HTMLButtonElement>('[data-step]');
      const dealBtn = target.closest<HTMLButtonElement>('[data-deal]');
      if (stepBtn) {
        // Mit der Tastatur (Enter, Leertaste) gibt es kein Drücken und Loslassen
        if (e.detail === 0) this.step(Number(stepBtn.dataset.step));
      } else if (dealBtn) {
        this.deal = { side: dealBtn.dataset.deal as TradeSide, k: dealBtn.dataset.k as TradeKey, lots: 1 };
        this.render();
        // Fokus auf die Menge, nicht auf „Verkaufen“: Zweimal Enter soll nicht gleich handeln
        this.focusStepper();
      } else if (target.closest('#dealOk')) {
        this.confirmDeal();
      } else if (target.closest('#dealBack')) {
        this.deal = null;
        this.render();
      } else if (target.closest('#upBtn')) {
        this.game.upgradeBuilding(this.id);
        this.render();
      } else if (target.closest('#infoMove')) {
        const id = this.id;
        this.close();
        onMove(id);
      } else if (target.closest('#rotBtn')) {
        this.game.rotateBuilding(this.id);
      } else if (target.closest('#demoBtn')) {
        this.demolish();
      } else if (target.closest('[data-train]')) {
        const kind = target.closest<HTMLElement>('[data-train]')?.dataset.train as TroopKind;
        this.game.trainSoldier(this.id, kind);
        this.render();
      } else if (target.closest('#dismissBtn')) {
        this.dismiss();
      } else if (target.closest('[data-job]')) {
        this.game.assignJob(target.closest<HTMLElement>('[data-job]')?.dataset.job as JobKind);
        this.render();
      } else if (target.closest('[data-unjob]')) {
        this.game.unassignJob(target.closest<HTMLElement>('[data-unjob]')?.dataset.unjob as JobKind);
        this.render();
      }
    });
  }

  /** Gerade erst geöffnet: Ein Klick stammt dann noch vom Tippen auf das Gebäude */
  private justOpened(): boolean {
    return performance.now() - this.openedAt < OPEN_GUARD_MS;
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
    this.openedAt = performance.now();
    this.deal = null;
    this.disarm();
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    byId('infoClose').focus();
  }

  close(): void {
    if (this.sheet.hidden) return;
    this.disarm();
    this.endHold(undefined, false);
    this.deal = null;
    this.sheet.hidden = true;
    this.onClose();
  }

  /** Abreißen: Das erste Tippen fragt nach, das zweite reißt ab */
  private demolish(): void {
    if (!this.armed) {
      this.disarm();
      this.armed = true;
      // Nach ein paar Sekunden ohne zweites Tippen wieder entschärfen
      this.armTimer = window.setTimeout(() => {
        this.disarm();
        this.render();
      }, 4000);
      this.key = '';
      this.render();
      return;
    }
    this.disarm();
    if (this.game.demolish(this.id)) this.close();
    else this.render();
  }

  /** Soldat entlassen: Das erste Tippen fragt nach, das zweite entlässt */
  private dismiss(): void {
    if (!this.armedDismiss) {
      this.disarm();
      this.armedDismiss = true;
      this.armTimer = window.setTimeout(() => {
        this.disarm();
        this.render();
      }, 4000);
      this.render();
      return;
    }
    this.disarm();
    this.game.dismissSoldier(this.id);
    this.render();
  }

  private disarm(): void {
    window.clearTimeout(this.armTimer);
    this.armed = false;
    this.armedDismiss = false;
    this.key = '';
  }

  /** Tastatur-Fokus auf einen Pfeil, der noch geht (sonst auf „Zurück“) */
  private focusStepper(): void {
    const q = (sel: string) => this.body.querySelector<HTMLButtonElement>(sel);
    const ok = (b: HTMLButtonElement | null) => (b && !b.disabled ? b : null);
    (ok(q('#dealMore')) ?? ok(q('#dealLess')) ?? q('#dealBack'))?.focus();
  }

  /** Höchste Menge (in Losen) für den gewählten Handel */
  private dealMax(): number {
    const d = this.deal;
    if (!d) return 0;
    return d.side === 'sell' ? this.game.maxSell(d.k) : this.game.maxBuy(d.k);
  }

  /** Menge des Handels, passend zu dem, was gerade im Lager ist (mindestens 1) */
  private dealLots(): number {
    return this.deal ? Math.max(1, Math.min(this.deal.lots, this.dealMax())) : 0;
  }

  /** Pfeil: Menge um ein Los ändern; false, wenn es nicht weitergeht */
  private step(dir: number): boolean {
    const d = this.deal;
    if (!d) return false;
    const lots = Math.max(1, Math.min(this.dealLots() + dir, this.dealMax()));
    if (lots === this.dealLots()) return false;
    d.lots = lots;
    this.render();
    return true;
  }

  /** „Verkaufen“ oder „Kaufen“: Erst jetzt wird gehandelt */
  private confirmDeal(): void {
    const d = this.deal;
    if (!d) return;
    const lots = this.dealLots();
    const ok = d.side === 'sell' ? this.game.sell(d.k, lots) : this.game.buy(d.k, lots);
    if (ok) this.deal = null;
    this.render();
  }

  private startHold(step: number, pointerId: number): void {
    this.endHold(undefined, false);
    const h = { step, pointerId, timer: 0, repeated: false };
    let delay = HOLD_REPEAT_MS;
    const tick = () => {
      if (this.hold !== h) return;
      if (!this.step(step)) return this.endHold(undefined, false);
      h.repeated = true;
      delay = Math.max(40, delay * 0.85);
      h.timer = window.setTimeout(tick, delay);
    };
    h.timer = window.setTimeout(tick, HOLD_DELAY_MS);
    this.hold = h;
    this.markHeld();
  }

  /** Loslassen: Ein kurzes Tippen zählt einmal, nach dem Gedrückthalten nicht noch einmal */
  private endHold(pointerId: number | undefined, release: boolean): void {
    const h = this.hold;
    if (!h || (pointerId !== undefined && pointerId !== h.pointerId)) return;
    window.clearTimeout(h.timer);
    this.hold = null;
    if (release && !h.repeated) this.step(h.step);
    this.markHeld();
  }

  private markHeld(): void {
    for (const btn of this.body.querySelectorAll<HTMLButtonElement>('[data-step]')) {
      btn.classList.toggle('held', !!this.hold && Number(btn.dataset.step) === this.hold.step);
    }
  }

  /** Markt: links verkaufen, rechts kaufen. Ein Tippen wählt den Handel, die Menge folgt danach */
  private tradeHtml(): string {
    if (this.deal) return this.dealHtml();
    const g = this.game;
    const s = g.state;
    const coin = icon('gold', GOLD_COLOR, undefined, 16);
    const rows = TRADE_GOODS.map((k) => {
      const ware = icon(k, 'currentColor', undefined, 16);
      const sell = g.rate(k, 'sell');
      const buy = g.rate(k, 'buy');
      const name = RES_NAMES[k];
      return (
        `<span class="tname">${ware}<span><b>${name}</b><small>${s.res[k]} / ${g.capacity(k)}</small></span></span>` +
        `<button type="button" class="btn tbtn" data-deal="sell" data-k="${k}" ${g.canSell(k) ? '' : 'disabled'} aria-label="${name} verkaufen: ${sell} ${name} für 1 Gold">${sell}${ware}→ 1${coin}</button>` +
        `<button type="button" class="btn tbtn" data-deal="buy" data-k="${k}" ${g.canBuy(k) ? '' : 'disabled'} aria-label="${name} kaufen: 1 Gold für ${buy} ${name}">1${coin}→ ${buy}${ware}</button>`
      );
    }).join('');
    return (
      `<div class="trade"><small>Ware</small><small>Verkaufen</small><small>Kaufen</small>${rows}</div>` +
      `<p class="muted">Du hast ${s.res.gold} Gold. Tippe auf einen Preis, dann wählst du die Menge und bestätigst. Ist das Lager voll, verkauft der Markt den Überschuss von selbst.</p>`
    );
  }

  /** Gewählter Handel: Pfeile für die Menge, dann bestätigen */
  private dealHtml(): string {
    const d = this.deal;
    if (!d) return '';
    const g = this.game;
    const s = g.state;
    const sell = d.side === 'sell';
    const name = RES_NAMES[d.k];
    const max = this.dealMax();
    const lots = this.dealLots();
    const goods = lots * g.rate(d.k, d.side);
    const ware = `<span class="amt"><b>${goods}</b>${icon(d.k, 'currentColor', undefined, 20)}<small>${name}</small></span>`;
    const gold = `<span class="amt"><b>${lots}</b>${icon('gold', GOLD_COLOR, undefined, 20)}<small>Gold</small></span>`;
    const have = sell ? `Du hast ${s.res[d.k]} ${name}.` : `Du hast ${s.res.gold} Gold, im Lager ${s.res[d.k]} / ${g.capacity(d.k)} ${name}.`;
    const note = max
      ? `${have} Höchstens ${sell ? `${max} Gold` : `${max * g.rate(d.k, 'buy')} ${name}`}. Gedrückt halten zählt schneller.`
      : sell
        ? `Dafür hast du nicht mehr genug ${name}.`
        : s.res.gold < 1
          ? 'Dafür hast du nicht mehr genug Gold.'
          : `Dafür ist im Lager kein Platz mehr (${name}).`;
    const verb = sell ? 'Verkaufen' : 'Kaufen';
    return (
      `<div class="deal" role="group" aria-label="${name} ${verb.toLowerCase()}">` +
      `<div class="deal-h"><b>${name} ${verb.toLowerCase()}</b><small>Preis: ${sell ? `${g.rate(d.k, 'sell')} ${name} → 1 Gold` : `1 Gold → ${g.rate(d.k, 'buy')} ${name}`}</small></div>` +
      `<div class="stepper">` +
      `<button type="button" class="btn step" id="dealLess" data-step="-1" aria-label="Weniger" ${lots <= 1 ? 'disabled' : ''}>${icon('left', 'currentColor', undefined, 22)}</button>` +
      `<div class="give" aria-live="polite">${sell ? ware : gold}<span class="to">→</span>${sell ? gold : ware}</div>` +
      `<button type="button" class="btn step" id="dealMore" data-step="1" aria-label="Mehr" ${lots >= max ? 'disabled' : ''}>${icon('right', 'currentColor', undefined, 22)}</button>` +
      `</div>` +
      `<p class="muted">${note}</p>` +
      `<div class="two"><button type="button" class="btn" id="dealBack">Zurück</button>` +
      `<button type="button" class="btn gold" id="dealOk" ${max ? '' : 'disabled'}>${icon('check', '#2B1D12')}${verb}</button></div>` +
      `</div>`
    );
  }

  /** Kaserne: Soldaten je Truppenart, Kampfkraft, Ausbildung und Entlassen */
  private barracksHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const s = g.state;
    const now = g.now();
    const out: string[] = [];
    const n = s.army.length;
    const kinds = TROOP_ORDER.map((kind) => {
      const counts = g.rankCounts(kind);
      const total = counts.reduce((a, c) => a + c, 0);
      if (!total) return '';
      const ranks = counts
        .map((c, i) => (c ? `${c} ${c === 1 ? rankName(kind, i).name : rankName(kind, i).plural}` : ''))
        .filter(Boolean)
        .join(', ');
      return `<b>${total === 1 ? TROOPS[kind].name : TROOPS[kind].plural}:</b> ${ranks}`;
    }).filter(Boolean);
    out.push(
      `<div class="stat">${icon('sword', '#5C4632')} Soldaten: ${n} von ${g.armyCapacity()} · Kampfkraft ${g.armyPower()}</div>` +
        (kinds.length ? `<p class="muted">${kinds.join('<br>')}</p>` : ''),
    );
    const battle = s.battle;
    if (battle) {
      const away = battle.troops.length;
      out.push(`<div class="stat">${icon('map', '#5C4632')} ${away === 1 ? '1 Soldat kämpft' : `${away} Soldaten kämpfen`} gerade um ${placeById(battle.place)?.name ?? 'einen Ort'}.</div>`);
    }
    if (b.training) {
      const what = b.training.kind === 'bogner' ? 'Bogenschützen' : 'Krieger';
      out.push(`<div class="stat">Ein Bewohner wird zum ${what} ausgebildet · noch ${formatClock(g.trainRemainingMs(b, now))}</div>${progressBar(g.trainProgress(b, now))}`);
    }
    // Für beide Truppenarten gleich (Kaserne voll, Ausbildung läuft …) oder nur eine Frage des Geldes
    const blockers = TROOP_ORDER.map((kind) => g.trainBlocker(b, kind));
    const shared = blockers[0] && blockers[1] && blockers[0].short === blockers[1].short ? blockers[0] : null;
    const cards = TROOP_ORDER.map((kind, i) => {
      const t = TROOPS[kind];
      const bl = blockers[i];
      const sym = kind === 'bogner' ? 'bow' : 'sword';
      return (
        `<div class="troop">` +
        `<div class="tr-h">${icon(sym, '#5C4632', undefined, 17)}<b>${t.name}</b></div>` +
        `<p>${t.text}</p>` +
        `<span class="meta">${costText(t.cost)}</span>` +
        `<button type="button" class="btn gold" data-train="${kind}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${t.name} ausbilden">${bl ? bl.short : `${icon(sym, '#2B1D12', undefined, 16)}Ausbilden`}</button>` +
        `</div>`
      );
    }).join('');
    out.push(`<div class="next"><small>Neuer Soldat · ${formatDuration(g.trainMs(b) / 1000)}</small><b>Ein freier Bewohner wird ausgebildet</b></div><div class="troops">${cards}</div>`);
    if (shared && !b.training && shared.short !== 'Wird gebaut') out.push(`<p class="muted">${shared.long}</p>`);
    if (g.readyTroops().length) {
      out.push(
        this.armedDismiss
          ? `<button type="button" class="btn danger" id="dismissBtn">Wirklich entlassen? Nochmal tippen</button><p class="muted">Der Soldat mit den wenigsten Übungen wird wieder Bewohner und arbeitet für dich.</p>`
          : `<button type="button" class="btn quiet" id="dismissBtn">Soldat entlassen</button>`,
      );
    }
    const ground = s.buildings.some((o) => o.type === 'uebungsplatz' && o.done);
    out.push(
      `<p class="muted">${ground ? `Soldaten üben von selbst auf dem Übungsplatz und steigen nach ${RANKS[1].drills} und ${RANKS[2].drills} Übungen im Rang auf.` : 'Baue einen Übungsplatz, dort lernen deine Soldaten zu kämpfen.'} Soldaten essen mit, arbeiten aber nicht. Auf der Weltkarte greifst du mit ihnen fremde Orte an. Wer im Kampf fällt, kommt nicht zurück.</p>`,
    );
    return out.join('');
  }

  /** Name mit Stufe im Beruf, z. B. „Grete · Gesellin“ */
  private personText(p: PersonData, k: JobKind): string {
    const g = this.game;
    const r = g.jobRank(p, k);
    const left = g.worksToNextRank(p, k);
    const next = JOB_RANKS[r + 1];
    const hint = next && left !== null ? `<small>noch ${left} ${left === 1 ? 'Arbeit' : 'Arbeiten'} bis ${titleFor(next.name, p.f)}</small>` : '<small>hat ausgelernt</small>';
    const wage = g.wageOf(p, k);
    const pay = g.isPaid(p) ? `<small class="wage">Lohn ${wage} Gold</small>` : `<small class="wage unpaid">Wartet auf Lohn (${wage} Gold)</small>`;
    return `<li><b>${p.name}</b> · ${titleFor(JOB_RANKS[r].name, p.f)}${hint}${pay}</li>`;
  }

  /** Zunfthaus: Für jeden Beruf die Plätze, wer ihn hat, und Knöpfe zum Vergeben */
  private guildHtml(): string {
    const g = this.game;
    const helpers = g.helpers().length;
    const working = g.state.people.filter((p) => p.job && !p.away).length;
    const cards = JOB_ORDER.map((k) => {
      const def = JOBS[k];
      const slots = g.jobSlots(k);
      const holders = g.jobHolders(k);
      const blocker = g.jobBlocker(k);
      const list = holders.length ? holders.map((p) => this.personText(p, k)).join('') : '<li class="none">Noch niemand</li>';
      const why = blocker && !SHARED_BLOCKERS.has(blocker.short) ? `<small class="why">${blocker.long}</small>` : '';
      return (
        `<div class="job">` +
        `<div class="job-h"><i class="jd ${k}"></i><b>${def.name}</b></div>` +
        `<p>${def.text}</p>` +
        `<ul class="who">${list}</ul>${why}` +
        `<div class="jobctl">` +
        `<button type="button" class="btn jbtn" data-unjob="${k}" aria-label="Einen ${def.name} wieder zum Helfer machen" ${holders.length ? '' : 'disabled'}>−</button>` +
        `<span class="slots" title="Plätze für ${def.plural}"><b>${holders.length} / ${slots}</b><small>Plätze</small></span>` +
        `<button type="button" class="btn jbtn gold" data-job="${k}" aria-label="Einem Helfer den Beruf ${def.name} geben" ${blocker ? `disabled title="${blocker.long}"` : ''}>+</button>` +
        `</div></div>`
      );
    }).join('');
    const few = helpers <= GUILD.minHelpers;
    const unpaid = g.unpaidWorkers();
    const total = g.wageTotal();
    const noGold = JOB_ORDER.some((k) => g.jobBlocker(k)?.short === 'Kein Gold für Lohn');
    const wageLine = working
      ? `<div class="stat wages${unpaid.length ? ' warn' : ''}">${icon('gold', GOLD_COLOR)} Lohn für alle: ${total} Gold alle ${WAGE_MINUTES} Minuten${unpaid.length ? ` · ${unpaid.length === working ? 'Niemand arbeitet' : `${unpaid.length} ${unpaid.length === 1 ? 'arbeitet' : 'arbeiten'} nicht`}: Es fehlt Gold. ${g.goldHint()}` : ''}</div>`
      : '';
    return (
      `<div class="stat">${icon('people', '#5C4632')} ${helpers} Helfer · ${working} mit Beruf${few ? ` · ${GUILD.minHelpers} Helfer bleiben immer` : ''}</div>` +
      wageLine +
      (noGold && !unpaid.length ? `<p class="muted">Für einen neuen Beruf brauchst du Gold für den ersten Lohn. ${g.goldHint()}</p>` : '') +
      `<div class="jobs">${cards}</div>` +
      (few && working < g.state.people.length ? `<p class="muted">Mindestens ${GUILD.minHelpers} Bewohner bleiben Helfer, die machen, was du antippst. Für mehr Berufe brauchst du mehr Wohnhäuser.</p>` : '') +
      `<p class="muted">Wer einen Beruf hat, arbeitet von selbst und macht nach jeder Arbeit eine Pause. Mit der Zeit wird aus dem Lehrling ein Geselle und dann ein Meister: Die Arbeit geht etwas schneller, die Pausen werden kürzer. Tippe auf einen Bewohner, um seinen Namen und Beruf zu sehen.</p>` +
      `<p class="muted">Lohn: Alle ${WAGE_MINUTES} Minuten bekommt ein Lehrling ${WAGES.gold[0]} Gold, ein Geselle ${WAGES.gold[1]} und ein Meister ${WAGES.gold[2]} Gold. Das Dorf zahlt von selbst aus deinem Vorrat. Fehlt das Gold, wird nicht mehr gearbeitet, bis wieder genug da ist.</p>`
    );
  }

  /** Arbeitsstätte (Sägewerk, Mühle …): Wer hier seinen Beruf hat */
  private workplaceHtml(k: JobKind): string {
    const g = this.game;
    const def = JOBS[k];
    const holders = g.jobHolders(k);
    if (!g.guildHall()) return `<div class="stat">Baue ein Zunfthaus, dann können hier ${def.plural} von selbst arbeiten.</div>`;
    if (!holders.length) return `<div class="stat">Hier arbeitet noch niemand. Im Zunfthaus gibst du einem Helfer den Beruf ${def.name}.</div>`;
    const unpaid = holders.filter((p) => !g.isPaid(p)).length;
    const note = unpaid ? `<p class="muted">${unpaid === holders.length ? 'Niemand arbeitet hier' : `${unpaid} ${unpaid === 1 ? 'arbeitet' : 'arbeiten'} nicht`}: Es fehlt Gold für den Lohn. ${g.goldHint()}</p>` : '';
    return `<div class="stat">${holders.length === 1 ? 'Hier arbeitet' : 'Hier arbeiten'} (${holders.length} von ${g.jobSlots(k)}):</div><ul class="who">${holders.map((p) => this.personText(p, k)).join('')}</ul>${note}`;
  }

  /** Übungsplatz: wer gerade übt */
  private yardHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const drilling = g.drillersAt(b.id);
    const spots = g.drillSpots(b);
    const army = g.state.army.length;
    let text = drilling ? `Hier ${drilling === 1 ? 'übt gerade 1 Soldat' : `üben gerade ${drilling} Soldaten`} (Platz für ${spots}).` : `Gerade übt hier niemand (Platz für ${spots}).`;
    if (!army) text += ' Bilde in der Kaserne Soldaten aus, dann kommen sie von selbst hierher.';
    else if (g.isHungry()) text += ' Deine Soldaten hungern und üben nicht.';
    else if (g.rankCounts()[RANKS.length - 1] === army) text += ' Deine Soldaten haben alle ausgelernt.';
    return `<div class="stat">${text}</div>`;
  }

  /** Knopf zum Abreißen; beim ersten Tippen mit Rückfrage und dem, was man zurückbekommt */
  private demolishHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const blocker = g.demolishBlocker(b);
    const verb = b.done ? 'Abreißen' : 'Bau abbrechen';
    if (blocker) return `<button type="button" class="btn quiet" id="demoBtn" disabled title="${blocker.long}">${blocker.short}</button>`;
    if (!this.armed) return `<button type="button" class="btn quiet" id="demoBtn">${icon('close', '#2B1D12')}${verb}</button>`;
    const refund = g.refundOf(b);
    const back = Object.keys(refund).length ? `Du bekommst ${costText(refund)} zurück` : 'Du bekommst nichts zurück';
    const people = b.type === 'haus' && b.done ? g.residentsOf(b) : 0;
    const extra = people === 1 ? ' Der Bewohner zieht fort.' : people ? ` Die ${people} Bewohner ziehen fort.` : '';
    return (
      `<button type="button" class="btn danger" id="demoBtn">${b.done ? 'Wirklich abreißen?' : 'Wirklich abbrechen?'} Nochmal tippen</button>` +
      `<p class="muted">${back}${b.done ? ' (die Hälfte der Kosten)' : ''}.${extra}</p>`
    );
  }

  render(): void {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return this.close();
    const now = g.now();
    const d = BUILDINGS[b.type];
    const s = g.state;
    const sec = (ms: number) => Math.ceil(ms / 1000);
    const key = [b.id, b.level, b.done, b.up?.start, sec(g.buildRemainingMs(b, now)), sec(g.upgradeRemainingMs(b, now)), sec(g.fieldRemainingMs(b, now)), g.isFieldBusy(b.id), b.baking, g.breadReady(b, now), sec(g.bakeRemainingMs(b, now)), b.away, g.toolFactor(), g.insideCount(b.id), this.armed, this.armedDismiss, b.training?.start, sec(g.trainRemainingMs(b, now)), s.army.length, g.armyPower(), g.rankCounts('bogner').join('-'), s.battle?.start, g.drillersAt(b.id), g.villagers.filter((v) => !v.task).length, g.isHungry(), s.buildings.length, s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds(), g.capacity('wood'), g.marketLevel(), this.deal ? `${this.deal.side}${this.deal.k}${this.dealLots()}` : '', JSON.stringify(s.people), g.learnFactor(), g.unpaidWorkers(now).length].join();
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
    if (b.done && b.type === 'baeckerei') {
      const ready = g.breadReady(b, now);
      const text = ready
        ? g.isFieldBusy(b.id)
          ? 'Das Brot wird gerade abgeholt.'
          : 'Das Brot ist fertig! Tippe auf die Bäckerei, um es abzuholen.'
        : b.baking !== undefined
          ? `Brot fertig in ${formatClock(g.bakeRemainingMs(b, now))}`
          : `Wartet auf Getreide: Gebacken wird, sobald ${BAKERY.grain + BAKERY.reserve} Nahrung im Lager sind.`;
      parts.push(`<div class="stat">${text}</div>${progressBar(ready ? 1 : g.bakeProgress(b, now))}`);
    }
    if (b.done && b.type === 'haus') {
      const away = b.away ?? 0;
      const people = g.residentsOf(b);
      const home = g.insideCount(b.id);
      let text = `Hier ${people === 1 ? 'wohnt 1 Bewohner' : `wohnen ${people} Bewohner`}.`;
      const drafted = g.draftedFrom(b.id);
      if (drafted) text += drafted === 1 ? ' Einer davon ist Soldat.' : ` ${drafted} davon sind Soldaten.`;
      if (home) text += home === people ? (people === 1 ? ' Er ist gerade zu Hause.' : ' Alle sind gerade zu Hause.') : ` ${home} ${home === 1 ? 'ist' : 'sind'} gerade zu Hause.`;
      if (away) text += ` ${away === 1 ? 'Einer ist' : `${away} sind`} vor Hunger fortgezogen und ${away === 1 ? 'kommt' : 'kommen'} zurück, sobald ${FOOD.returnFood} Nahrung im Lager sind.`;
      parts.push(`<div class="stat">${text}</div>`);
    }
    if (b.type === 'markt' && b.done) parts.push(this.tradeHtml());
    if (b.type === 'zunfthaus' && b.done) parts.push(this.guildHtml());
    const job = JOB_ORDER.find((k) => JOBS[k].work === b.type);
    if (job && b.done) parts.push(this.workplaceHtml(job));
    if (b.type === 'kaserne' && b.done) parts.push(this.barracksHtml());
    if (b.type === 'uebungsplatz' && b.done) parts.push(this.yardHtml());
    if (b.type === 'lager') {
      const stock = (['wood', 'food', 'stone'] as ResKey[]).map((k) => `${RES_NAMES[k]} ${s.res[k]}/${g.capacity(k)}`).join(' · ');
      parts.push(`<div class="stock">Im Lager: ${stock}</div>`);
    }

    const next = g.nextUpgrade(b);
    if (next) {
      const blocker = g.upgradeBlocker(b);
      const showButton = b.done && !b.up;
      parts.push(
        `<div class="next"><small>Stufe ${b.level + 1}</small><b>${effectText(b.type, b.level + 1)}</b><span class="meta">${costText(next.cost)} · ${formatDuration(g.buildSeconds(next.time))}${s.level < next.level ? ` · ab Level ${next.level}` : ''}</span></div>` +
          (showButton ? `<button type="button" class="btn gold" id="upBtn" ${blocker ? 'disabled' : ''}>${blocker ? blocker.short : 'Aufwerten'}</button>` : ''),
      );
    } else {
      parts.push(`<p class="muted">${d.upgrades.length ? 'Höchste Stufe erreicht.' : 'Dieses Gebäude lässt sich nicht aufwerten.'}</p>`);
    }
    parts.push(
      `<div class="row2"><button type="button" class="btn" id="infoMove">${icon('move', '#2B1D12')}Verschieben</button>` +
        `<button type="button" class="btn" id="rotBtn">${icon('rotate', '#2B1D12')}Drehen</button></div>`,
    );
    parts.push(this.demolishHtml());
    // Gleiche Knöpfe bleiben stehen: So geht kein Tippen verloren, und der Tastatur-Fokus bleibt
    const focused = this.body.contains(document.activeElement) ? document.activeElement?.id : '';
    morph(this.body, parts.join(''));
    // Ist der Knopf mit dem Fokus weg oder gesperrt (Pfeil am Ende), springt er auf „Verkaufen“
    const active = document.activeElement;
    if (focused && (!this.body.contains(active) || (active instanceof HTMLButtonElement && active.disabled))) this.focusStepper();
    this.markHeld();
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

  /** Nur den Hinweistext austauschen */
  setText(text: string): void {
    byId('modeTxt').textContent = text;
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
