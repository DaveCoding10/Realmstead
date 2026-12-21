/*
 * Fenster und Leisten: Baumenü, Gebäude-Fenster mit Aufwertung, Menü,
 * Level-Aufstieg und die Leiste für den Bau- oder Wegemodus.
 */
import {
  workUnit,
  BAKERY,
  BUILDINGS,
  BUILD_CATEGORIES,
  FENCE,
  FOOD,
  FORGE,
  GUILD,
  HORSES,
  HORSE_LEVELS,
  WAGE_MINUTES,
  JOBS,
  categoryOf,
  JOB_ORDER,
  JOB_RANKS,
  ORE_KEYS,
  RES_NAMES,
  SHIP_ORDER,
  SHIPS,
  FEASTS,
  FEAST_ORDER,
  LUXURY,
  LUXURY_KEYS,
  SIEGE,
  SIEGE_ORDER,
  TRADE_GOODS,
  yardDef,
  resName,
  TROOPS,
  TROOP_ORDER,
  WEAPONS,
  effectText,
  limitFor,
  maxLevelOf,
  placeById,
  promoteGold,
  rankName,
  titleFor,
  weaponCount,
  type BuildCategoryId,
  type BuildEntry,
  type JobKind,
  type ShipKind,
  type SiegeKind,
  type FeastKind,
  type TroopKind,
} from '../game/config';
import { formatClock, formatDuration } from '../game/format';
import type { Game } from '../game/game';
import type { BuildingType, Cost, HorseData, LuxuryKey, PersonData, ResKey, SoldierData, TradeKey } from '../game/types';
import { byId, morph } from './dom';
import { buildingIcon, fenceIcon, icon, type IconName } from './icons';
import { InfoTips, buildingInfo } from './info';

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

/** Farben im Baumenü */
const INK = '#5C4632';
const SHORT = '#9B2C22';
const CATEGORY_ICONS: Record<BuildCategoryId, IconName> = { wohnen: 'home', nahrung: 'food', rohstoffe: 'wood', handwerk: 'build', militaer: 'sword' };

/** Wie ein Eintrag im Baumenü steht: baubar, gerade nicht, schon gebaut oder erst später */
type EntryState = 'ready' | 'wait' | 'built' | 'later';
interface EntryView {
  entry: BuildEntry;
  state: EntryState;
  html: string;
}

/** Baumenü mit Reitern für die Kategorien */
export class BuildSheet {
  private readonly sheet = byId('sheet');
  private readonly tabs = byId('btabs');
  private readonly list = byId('blist');
  private key = '';
  /** Gewählter Reiter; bleibt bis zum nächsten Öffnen, auch wenn das Menü zwischendurch zu ist */
  private cat: BuildCategoryId | null = null;

  constructor(
    private readonly game: Game,
    onPick: (type: BuildingType) => void,
    onFence: () => void,
    onShow: (id: number) => void,
  ) {
    closable(this.sheet);
    this.list.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>('.item');
      if (!item || item.disabled) return;
      if (item.dataset.show) {
        this.close();
        onShow(Number(item.dataset.show));
      } else if (item.dataset.type) {
        this.close();
        onPick(item.dataset.type as BuildingType);
      } else if (item.dataset.fence !== undefined) {
        this.close();
        onFence();
      }
    });
    this.tabs.addEventListener('click', (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLButtonElement>('.tab');
      if (tab?.dataset.cat) this.select(tab.dataset.cat as BuildCategoryId);
    });
    // Mit den Pfeiltasten von Reiter zu Reiter
    this.tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = BUILD_CATEGORIES.findIndex((c) => c.id === this.cat);
      const n = BUILD_CATEGORIES.length;
      const next = BUILD_CATEGORIES[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n];
      this.select(next.id);
      this.tabs.querySelector<HTMLButtonElement>(`[data-cat="${next.id}"]`)?.focus();
      e.preventDefault();
    });
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  /** Der Reiter, der gerade offen ist (für Tests im Browser) */
  get category(): BuildCategoryId | null {
    return this.cat;
  }

  /**
   * Öffnen. Verlangt die aktuelle Aufgabe einen Neubau, geht der passende Reiter auf;
   * sonst der zuletzt gewählte, beim ersten Mal der erste mit etwas zum Bauen.
   */
  open(): void {
    const goal = this.questEntry();
    this.cat = (goal && categoryOf(goal)?.id) || this.cat || this.firstReady();
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    this.list.scrollTop = 0;
    const focus = this.list.querySelector<HTMLButtonElement>('.item.quest:not(:disabled)') ?? this.list.querySelector<HTMLButtonElement>('.item:not(:disabled)');
    focus?.scrollIntoView({ block: 'nearest' });
    (focus ?? this.tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]'))?.focus();
  }

  close(): void {
    this.sheet.hidden = true;
  }

  /** Reiter wechseln */
  select(cat: BuildCategoryId): void {
    if (cat === this.cat) return;
    this.cat = cat;
    this.render();
    this.list.scrollTop = 0;
  }

  /** Neu zeichnen, wenn sich Rohstoffe, Level, Gebäude, Aufgabe oder der Reiter geändert haben */
  render(): void {
    const g = this.game;
    const s = g.state;
    const cat = this.cat ?? this.firstReady();
    const levels = s.buildings.map((b) => `${b.level}${b.done ? '' : 'b'}${b.up ? 'u' : ''}`).join('.');
    const key = [cat, s.quest, s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds(), levels, g.capacity('wood'), g.toolFactor()].join();
    if (key === this.key) return;
    this.key = key;
    const free = g.slots() - g.activeBuilds();
    const slots = byId('slots');
    slots.textContent = `Baumeister frei: ${free} von ${g.slots()}`;
    slots.classList.toggle('warn', free <= 0);

    const goal = this.questEntry();
    const views = new Map(BUILD_CATEGORIES.map((c) => [c.id, c.entries.map((e) => this.entryView(e, e === goal))]));
    morph(
      this.tabs,
      BUILD_CATEGORIES.map((c) => {
        const v = views.get(c.id) ?? [];
        const ready = v.filter((e) => e.state === 'ready').length;
        const locked = v.every((e) => e.state === 'later');
        const marks =
          (c.entries.includes(goal as BuildEntry) ? '<i class="qdot" title="Aufgabe"></i>' : '') +
          (ready ? `<i class="badge" title="${ready} jetzt baubar">${ready}</i>` : locked ? `<i class="lk">${icon('lock', INK, undefined, 12)}</i>` : '');
        return `<button type="button" class="tab${locked ? ' locked' : ''}" role="tab" id="tab-${c.id}" aria-controls="blist" aria-selected="${c.id === cat}" tabindex="${c.id === cat ? 0 : -1}" data-cat="${c.id}">${icon(CATEGORY_ICONS[c.id], INK, undefined, 20)}<span>${c.name}</span>${marks}</button>`;
      }).join(''),
    );

    const c = BUILD_CATEGORIES.find((x) => x.id === cat) ?? BUILD_CATEGORIES[0];
    const v = views.get(c.id) ?? [];
    const main = v.filter((e) => e.state === 'ready' || e.state === 'wait');
    const built = v.filter((e) => e.state === 'built');
    const later = v.filter((e) => e.state === 'later');
    const group = (title: string, items: EntryView[]) => (items.length ? `<h3 class="grp">${title}</h3>${items.map((e) => e.html).join('')}` : '');
    this.list.setAttribute('aria-labelledby', `tab-${c.id}`);
    morph(
      this.list,
      `<p class="cat-text">${c.text}</p>` +
        (main.length ? main.map((e) => e.html).join('') : built.length ? '' : '<p class="cat-empty">Hier gibt es noch nichts zu bauen.</p>') +
        group('Schon gebaut', built) +
        group('Später', later),
    );
  }

  /** Gebäude, das die aktuelle Aufgabe verlangt, oder null */
  private questEntry(): BuildEntry | null {
    return this.game.currentQuest()?.build ?? null;
  }

  /** Erster Reiter mit etwas, das sich jetzt bauen lässt */
  private firstReady(): BuildCategoryId {
    const c = BUILD_CATEGORIES.find((x) => x.entries.some((e) => this.entryView(e, false).state === 'ready'));
    return (c ?? BUILD_CATEGORIES[0]).id;
  }

  private entryView(entry: BuildEntry, quest: boolean): EntryView {
    return entry === 'zaun' ? this.fenceView(quest) : this.buildingView(entry, quest);
  }

  /** Kosten als kleine Symbole; was fehlt, ist rot */
  private chips(cost: Cost, extra: string[]): string {
    const res = this.game.state.res;
    const parts = (Object.keys(cost) as ResKey[]).map((k) => {
      const short = res[k] < (cost[k] ?? 0);
      return `<span class="c${short ? ' short' : ''}" title="${cost[k]} ${RES_NAMES[k]}${short ? ' (fehlt)' : ''}">${icon(k, short ? SHORT : INK, RES_NAMES[k], 14)}${cost[k]}</span>`;
    });
    return `<span class="cost">${[...parts, ...extra].join('')}</span>`;
  }

  private buildingView(type: BuildingType, quest: boolean): EntryView {
    const g = this.game;
    const s = g.state;
    const d = BUILDINGS[type];
    const blocker = g.buildBlocker(type);
    const tag = quest ? '<em class="qtag">Aufgabe</em>' : '';
    if (d.comingSoon || s.level < d.level) {
      const html =
        `<button type="button" class="item mini" data-type="${type}" disabled><span class="ic">${buildingIcon(type)}</span>` +
        `<span class="tx"><span class="nm"><b>${d.name}</b></span><small>${effectText(type, 1)}</small></span>` +
        `<span class="st">${icon('lock', INK)}${blocker?.short ?? `ab Level ${d.level}`}</span></button>`;
      return { entry: type, state: 'later', html };
    }
    const count = g.countOf(type);
    const own = s.buildings.filter((b) => b.type === type);
    if (d.maxCount !== undefined && count >= d.maxCount) {
      // Schon gebaut: Antippen zeigt das Gebäude im Dorf
      const best = own.reduce((a, b) => (b.level > a.level ? b : a), own[0]);
      const max = maxLevelOf(type);
      const stage = !best.done ? 'Wird gebaut' : best.up ? 'Wird ausgebaut' : `Stufe ${best.level} von ${max}`;
      const canUp = own.some((b) => !g.upgradeBlocker(b));
      const what = d.maxCount === 1 ? stage : `${count} von ${d.maxCount} · ${stage}`;
      const html =
        `<button type="button" class="item mini built" data-show="${best.id}"><span class="ic">${buildingIcon(type)}</span>` +
        `<span class="tx"><span class="nm"><b>${d.name}</b></span><small>${what}</small>${canUp ? '<small class="up">Kann aufgewertet werden</small>' : ''}</span>` +
        `<span class="st">Zeigen</span></button>`;
      return { entry: type, state: 'built', html };
    }
    const limit = limitFor(type, s.level);
    const max = d.maxCount ?? limit;
    const extra = [`<span class="c t">${icon('clock', INK, 'Bauzeit', 14)}${formatDuration(g.buildSeconds(d.time))}</span>`];
    if (d.maxCount === 1) extra.push('<span class="c n">nur einmal</span>');
    else if (max !== undefined) extra.push(`<span class="c n">${count} von ${max}</span>`);
    const html =
      `<button type="button" class="item${quest ? ' quest' : ''}" data-type="${type}" ${blocker ? 'disabled' : ''}><span class="ic">${buildingIcon(type)}</span>` +
      `<span class="tx"><span class="nm"><b>${d.name}</b>${tag}</span><small>${effectText(type, 1)}</small>${this.chips(d.cost, extra)}` +
      // Warum es gerade nicht geht, steht unter den Kosten; so bleibt dem Text die ganze Breite
      (blocker ? `<small class="why">${blocker.short}</small></span>` : '</span><span class="st">Bauen</span>') +
      '</button>';
    return { entry: type, state: blocker ? 'wait' : 'ready', html };
  }

  private fenceView(quest: boolean): EntryView {
    const fb = this.game.fenceBlocker();
    const text = 'Schmuck für dein Dorf. Zäune nebeneinander verbinden sich.';
    const wood = this.game.state.res.wood >= FENCE.cost;
    if (fb) {
      const html =
        `<button type="button" class="item mini" data-fence disabled><span class="ic">${fenceIcon()}</span>` +
        `<span class="tx"><span class="nm"><b>Zaun</b></span><small>${text}</small></span><span class="st">${icon('lock', INK)}${fb.short}</span></button>`;
      return { entry: 'zaun', state: 'later', html };
    }
    const html =
      `<button type="button" class="item${quest ? ' quest' : ''}" data-fence ${wood ? '' : 'disabled'}><span class="ic">${fenceIcon()}</span>` +
      `<span class="tx"><span class="nm"><b>Zaun</b></span><small>${text}</small>${this.chips({ wood: FENCE.cost }, ['<span class="c n">je Feld · sofort fertig</span>'])}` +
      (wood ? '</span><span class="st">Bauen</span>' : `<small class="why">Fehlt: ${FENCE.cost} Holz</small></span>`) +
      '</button>';
    return { entry: 'zaun', state: wood ? 'ready' : 'wait', html };
  }
}

const progressBar = (p: number) => `<div class="pbar"><i style="width:${Math.round(p * 100)}%"></i></div>`;
/** Schmaler Balken in einer Liste: wie weit bis zur nächsten Stufe */
/** Symbole für Rammbock und Sturmleiter */
export const SIEGE_ICONS: Record<SiegeKind, IconName> = { rammbock: 'ram', leiter: 'ladder' };
const miniBar = (p: number) => `<i class="mbar"><i style="width:${Math.round(p * 100)}%"></i></i>`;
/** Kosten als kleine Symbole; was fehlt, ist rot */
const costIcons = (res: Record<ResKey, number>, c: Cost) =>
  (Object.keys(c) as ResKey[])
    .map((k) => {
      const short = res[k] < (c[k] ?? 0);
      return `<span class="c${short ? ' short' : ''}">${icon(k, short ? SHORT : 'currentColor', RES_NAMES[k], 13)}${c[k]}</span>`;
    })
    .join('');
/** Zahl mit Symbol und kurzem Wort für die Zeile oben in einem Fenster */
const kv = (name: IconName, value: string | number, label: string, tone: '' | 'warn' | 'gold' = '') =>
  `<span class="kv${tone ? ` ${tone}` : ''}">${icon(name, tone === 'warn' ? SHORT : INK, undefined, 16)}<b>${value}</b><small>${label}</small></span>`;
const TROOP_ICONS: Record<TroopKind, IconName> = { krieger: 'sword', bogner: 'bow', reiter: 'horse' };
/** Lange Namen dürfen auf schmalen Knöpfen umbrechen */
const softName = (name: string) => name.replace('Bogenschütze', 'Bogen&shy;schütze');

type TradeSide = 'sell' | 'buy';
/** So lange nach dem Öffnen reagieren die Knöpfe im Gebäude-Fenster noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;
/** So lange einen Pfeil gedrückt halten, bis die Menge von selbst weiterzählt */
const HOLD_DELAY_MS = 400;
/** Abstand der ersten Wiederholung; danach wird es schneller */
const HOLD_REPEAT_MS = 160;
const GOLD_COLOR = '#B8861C';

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
  /** Erstes Tippen auf „Pferd freilassen“: welches Pferd */
  private armedRelease: number | null = null;
  /** Aufgeklappte Info-Texte */
  private readonly tips = new InfoTips();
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
    onSea: () => void = () => {},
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
      if (this.tips.handle(target)) return this.render();
      const num = (sel: string, key: string) => Number(target.closest<HTMLElement>(sel)?.dataset[key]);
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
      } else if (target.closest('[data-order]')) {
        this.game.orderWeapon(target.closest<HTMLElement>('[data-order]')?.dataset.order as TroopKind);
        this.render();
      } else if (target.closest('#cancelOrder')) {
        this.game.cancelWeapon();
        this.render();
      } else if (target.closest('[data-lux]')) {
        this.game.sellLuxury(target.closest<HTMLElement>('[data-lux]')?.dataset.lux as LuxuryKey, 1);
        this.render();
      } else if (target.closest('[data-feast]')) {
        this.game.holdFeast(target.closest<HTMLElement>('[data-feast]')?.dataset.feast as FeastKind);
        this.render();
      } else if (target.closest('[data-ship]')) {
        this.game.orderShip(target.closest<HTMLElement>('[data-ship]')?.dataset.ship as ShipKind | SiegeKind);
        this.render();
      } else if (target.closest('#cancelShip')) {
        this.game.cancelShip();
        this.render();
      } else if (target.closest('#seaOpen')) {
        this.close();
        onSea();
      } else if (target.closest('[data-job]')) {
        this.game.assignJob(target.closest<HTMLElement>('[data-job]')?.dataset.job as JobKind);
        this.render();
      } else if (target.closest('[data-unjob]')) {
        this.game.unassignJob(target.closest<HTMLElement>('[data-unjob]')?.dataset.unjob as JobKind);
        this.render();
      } else if (target.closest('[data-promote]')) {
        this.game.promoteWorker(num('[data-promote]', 'promote'));
        this.render();
      } else if (target.closest('[data-promote-sol]')) {
        this.game.promoteSoldier(num('[data-promote-sol]', 'promoteSol'));
        this.render();
      } else if (target.closest('[data-steed]')) {
        const el = target.closest<HTMLElement>('[data-steed]')!;
        this.game.setScoutSteed(Number(el.dataset.steed), !el.classList.contains('on'));
        this.render();
      } else if (target.closest('[data-horse-up]')) {
        this.game.upgradeHorse(num('[data-horse-up]', 'horseUp'));
        this.render();
      } else if (target.closest('[data-release]')) {
        this.release(num('[data-release]', 'release'));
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
    if (id !== this.id) this.tips.reset();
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

  /** Pferd freilassen: Das erste Tippen fragt nach, das zweite lässt es laufen */
  private release(id: number): void {
    if (this.armedRelease !== id) {
      this.disarm();
      this.armedRelease = id;
      this.armTimer = window.setTimeout(() => {
        this.disarm();
        this.render();
      }, 4000);
      this.render();
      return;
    }
    this.disarm();
    this.game.releaseHorse(id);
    this.render();
  }

  private disarm(): void {
    window.clearTimeout(this.armTimer);
    this.armed = false;
    this.armedDismiss = false;
    this.armedRelease = null;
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
        // Felle kauft man nicht, die bringt nur der Jäger
        (g.buyable(k)
          ? `<button type="button" class="btn tbtn" data-deal="buy" data-k="${k}" ${g.canBuy(k) ? '' : 'disabled'} aria-label="${name} kaufen: 1 Gold für ${buy} ${name}">1${coin}→ ${buy}${ware}</button>`
          : `<span class="tnone" title="${name} bringt nur der Jäger">nur vom Jäger</span>`)
      );
    }).join('');
    // Wein, Salz und Gewürze aus fernen Städten: Der Markt kauft sie teuer, aber nur Stück für Stück
    const lux = LUXURY_KEYS.filter((k) => s.res[k] > 0)
      .map((k) => {
        const ware = icon(k, 'currentColor', undefined, 16);
        const name = RES_NAMES[k];
        return (
          `<span class="tname">${ware}<span><b>${name}</b><small>${s.res[k]} / ${g.capacity(k)}</small></span></span>` +
          `<button type="button" class="btn tbtn" data-lux="${k}" aria-label="${name} verkaufen: 1 für ${LUXURY.price[k]} Gold">1${ware}→ ${LUXURY.price[k]}${coin}</button>` +
          `<span class="tnone" title="${name} bringen deine Handelsschiffe">nur per Schiff</span>`
        );
      })
      .join('');
    return (
      `<div class="trade"><small>Ware</small><small>Verkaufen</small><small>Kaufen</small>${rows}${lux}</div>` +
      `<p class="note">Tippe auf einen Preis. Du hast ${s.res.gold} Gold.</p>` +
      this.feastHtml()
    );
  }

  /** Fest im Markt: Wein, Salz und Gewürze, dafür arbeiten alle eine Weile schneller */
  private feastHtml(): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const out: string[] = [`<div class="sh"><b>Fest feiern</b><small>alle arbeiten schneller</small></div>`];
    const f = g.feast(now);
    if (f) {
      const def = FEASTS[f.kind];
      const left = g.feastRemainingMs(now);
      const total = f.until - f.start;
      out.push(`<div class="stat">${icon('wine', INK)} ${def.name}! Alle arbeiten ${Math.round((1 / def.factor - 1) * 100)} % schneller · noch ${formatClock(left)}</div>${progressBar(total ? 1 - left / total : 1)}`);
    }
    const buttons = FEAST_ORDER.map((k) => {
      const def = FEASTS[k];
      const bl = g.feastBlocker(k);
      const sub = bl && !bl.short.startsWith('Fehlt') ? `<small class="why">${bl.short}</small>` : `<span class="cost">${costIcons(s.res, def.cost)}</span>`;
      const faster = Math.round((1 / def.factor - 1) * 100);
      return (
        `<button type="button" class="tb" data-feast="${k}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${def.name} feiern: ${def.minutes} Minuten ${faster} % schneller, ${def.xp} EP">` +
        `${icon('wine', 'currentColor', undefined, 22)}<b>${def.name}</b><small class="for">${def.minutes} Min · ${faster} % schneller · +${def.xp} EP</small>${sub}</button>`
      );
    }).join('');
    out.push(`<div class="tbs two">${buttons}</div>`);
    if (!f && LUXURY_KEYS.every((k) => s.res[k] < 1)) out.push('<p class="note">Wein, Salz und Gewürze bringen deine Handelsschiffe aus fernen Städten.</p>');
    return out.join('');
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
    const ware = `<span class="amt"><b>${goods}</b>${icon(d.k, 'currentColor', undefined, 20)}<small>${resName(d.k, goods)}</small></span>`;
    const gold = `<span class="amt"><b>${lots}</b>${icon('gold', GOLD_COLOR, undefined, 20)}<small>Gold</small></span>`;
    const have = sell ? `Du hast ${s.res[d.k]} ${resName(d.k, s.res[d.k])}.` : `Du hast ${s.res.gold} Gold, im Lager ${s.res[d.k]} / ${g.capacity(d.k)} ${name}.`;
    const note = max
      ? `${have} Höchstens ${sell ? `${max} Gold` : `${max * g.rate(d.k, 'buy')} ${name}`}.`
      : sell
        ? `Dafür hast du nicht mehr genug ${name}.`
        : s.res.gold < 1
          ? 'Dafür hast du nicht mehr genug Gold.'
          : `Dafür ist im Lager kein Platz mehr (${name}).`;
    const verb = sell ? 'Verkaufen' : 'Kaufen';
    return (
      `<div class="deal" role="group" aria-label="${name} ${verb.toLowerCase()}">` +
      `<div class="deal-h"><b>${name} ${verb.toLowerCase()}</b><small>Preis: ${sell ? `${g.rate(d.k, 'sell')} ${resName(d.k, g.rate(d.k, 'sell'))} → 1 Gold` : `1 Gold → ${g.rate(d.k, 'buy')} ${name}`}</small></div>` +
      `<div class="stepper">` +
      `<button type="button" class="btn step" id="dealLess" data-step="-1" aria-label="Weniger" ${lots <= 1 ? 'disabled' : ''}>${icon('left', 'currentColor', undefined, 22)}</button>` +
      `<div class="give" aria-live="polite">${sell ? ware : gold}<span class="to">→</span>${sell ? gold : ware}</div>` +
      `<button type="button" class="btn step" id="dealMore" data-step="1" aria-label="Mehr" ${lots >= max ? 'disabled' : ''}>${icon('right', 'currentColor', undefined, 22)}</button>` +
      `</div>` +
      `<p class="note">${note}</p>` +
      `<div class="two"><button type="button" class="btn" id="dealBack">Zurück</button>` +
      `<button type="button" class="btn gold" id="dealOk" ${max ? '' : 'disabled'}>${icon('check', '#2B1D12')}${verb}</button></div>` +
      `</div>`
    );
  }

  /** Kaserne: Überblick, Ausbildung und die Soldaten mit Beförderung */
  private barracksHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const s = g.state;
    const now = g.now();
    const out: string[] = [];
    const ready = g.readySoldiers().length;
    out.push(
      `<div class="sum">${kv('people', `${s.army.length}/${g.armyCapacity()}`, 'Soldaten')}${kv('sword', g.armyPower(), 'Kampfkraft')}` +
        (ready ? kv('up', ready, ready === 1 ? 'kann aufsteigen' : 'können aufsteigen', 'gold') : '') +
        `</div>`,
    );
    const battle = s.battle;
    if (battle) {
      const where = placeById(battle.place)?.name ?? 'einen Ort';
      const sailing = battle.sea && g.now() < battle.start;
      out.push(`<div class="stat">${icon(sailing ? 'ship' : 'map', INK)} ${battle.troops.length} ${sailing ? `auf See nach ${where}` : `im Kampf um ${where}`}</div>`);
    } else if (s.fleet) {
      out.push(`<div class="stat">${icon('ship', INK)} ${s.fleet.soldiers.length} auf der Heimfahrt</div>`);
    }
    const t = b.training;
    if (t) {
      const horse = t.horse === undefined ? undefined : s.horses.find((h) => h.id === t.horse);
      const who = t.who?.name ?? 'Ein Bewohner';
      out.push(
        `<div class="stat">${icon(TROOP_ICONS[t.kind], INK)} ${who} wird ${titleFor(TROOPS[t.kind].name, t.who?.f)}${horse ? ` auf ${horse.name}` : ''} · noch ${formatClock(g.trainRemainingMs(b, now))}</div>` +
          progressBar(g.trainProgress(b, now)),
      );
    }
    // Gleicher Grund für alle Truppenarten (Kaserne voll …): Er steht einmal darunter
    const blockers = TROOP_ORDER.map((kind) => g.trainBlocker(b, kind));
    const first = blockers[0];
    const shared = first && blockers.every((x) => x?.short === first.short) ? first : null;
    const buttons = TROOP_ORDER.map((kind, i) => {
      const def = TROOPS[kind];
      const bl = blockers[i];
      const sub = bl && !shared && !bl.short.startsWith('Fehlt') ? `<small class="why">${bl.short}</small>` : `<span class="cost">${costIcons(s.res, def.cost)}</span>`;
      return (
        `<button type="button" class="tb" data-train="${kind}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${def.name} ausbilden">` +
        `${icon(TROOP_ICONS[kind], 'currentColor', undefined, 22)}<b>${softName(def.name)}</b>${sub}</button>`
      );
    }).join('');
    out.push(`<div class="sh"><b>Ausbilden</b><small>${icon('clock', INK, 'Dauer', 14)}${formatDuration(g.trainMs(b) / 1000)}</small></div><div class="tbs">${buttons}</div>`);
    if (shared && !t && shared.short !== 'Wird gebaut' && !shared.short.startsWith('Fehlt')) out.push(`<p class="note">${shared.long}</p>`);
    if (s.army.length) {
      const list = [...s.army].sort((a, c) => Number(g.soldierReady(c)) - Number(g.soldierReady(a)) || c.rank - a.rank || c.drills - a.drills || a.id - c.id);
      out.push(`<ul class="roster">${list.map((sol) => this.soldierRow(sol)).join('')}</ul>`);
      if (!s.buildings.some((o) => o.type === 'uebungsplatz' && o.done)) out.push('<p class="note">Baue einen Übungsplatz, dort lernen deine Soldaten dazu.</p>');
    }
    if (g.readyTroops().length) {
      out.push(
        this.armedDismiss
          ? `<button type="button" class="btn danger" id="dismissBtn">Wirklich entlassen? Nochmal tippen</button><p class="note">Der schwächste Soldat wird wieder Bewohner.</p>`
          : `<button type="button" class="btn quiet" id="dismissBtn">Soldat entlassen</button>`,
      );
    }
    return out.join('');
  }

  /** Ein Soldat in der Liste: Rang, Fortschritt der Übungen und, wenn er so weit ist, Befördern */
  private soldierRow(sol: SoldierData): string {
    const g = this.game;
    const rank = titleFor(rankName(sol.kind, sol.rank).name, sol.f);
    const name = sol.name ?? rank;
    const horse = g.horseOf(sol.id);
    const weapon = sol.weapon ? `mit ${WEAPONS[sol.kind].single}` : '';
    const sub = [sol.name ? rank : TROOPS[sol.kind].name, weapon, horse ? `auf ${horse.name}` : ''].filter(Boolean).join(' · ');
    const ready = g.soldierReady(sol);
    let end = '';
    if (g.inBattle(sol.id)) end = `<em class="tag">${g.awayWord(sol.id)}</em>`;
    else if (g.inRaid(sol.id)) end = '<em class="tag">verteidigt</em>';
    else if (ready) {
      const bl = g.promoteSoldierBlocker(sol);
      const gold = promoteGold('troop', sol.rank + 1);
      const to = titleFor(rankName(sol.kind, sol.rank + 1).name, sol.f);
      end =
        `<button type="button" class="btn upb" data-promote-sol="${sol.id}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${name} befördern: ${to} für ${gold} Gold">` +
        `${icon('up', 'currentColor', undefined, 16)}${gold}${icon('gold', 'currentColor', undefined, 14)}</button>`;
    }
    const bar = !ready && g.drillsToNextRank(sol) !== null ? miniBar(g.drillProgress(sol)) : '';
    return `<li${ready ? ' class="ready"' : ''}>${icon(TROOP_ICONS[sol.kind], INK, TROOPS[sol.kind].name, 20)}<span class="rn"><b>${name}</b><small>${sub}</small>${bar}</span>${end}</li>`;
  }

  /** Bewohner als kleines Schild; kann er aufsteigen, wird daraus ein goldener Knopf */
  private personChip(p: PersonData, k: JobKind): string {
    const g = this.game;
    const r = g.jobRank(p, k);
    const title = titleFor(JOB_RANKS[r].name, p.f);
    const unpaid = !g.isPaid(p);
    const pay = unpaid ? `<i class="nopay">${icon('gold', SHORT, 'Wartet auf Lohn', 12)}</i>` : '';
    const next = JOB_RANKS[r + 1];
    if (g.onTrip(p.id)) {
      return `<span class="pc away"><b>${p.name}</b><small>${title} · unterwegs</small>${next ? miniBar(g.jobProgress(p, k)) : ''}</span>`;
    }
    if (next && g.jobReady(p, k)) {
      const bl = g.promoteWorkerBlocker(p);
      const gold = promoteGold('job', r + 1);
      return (
        `<button type="button" class="pc ready" data-promote="${p.id}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${p.name} wird ${titleFor(next.name, p.f)} für ${gold} Gold">` +
        `<b>${p.name}${pay}</b><small>${title}</small><em>${icon('up', 'currentColor', undefined, 14)}${gold}${icon('gold', 'currentColor', undefined, 12)}</em></button>`
      );
    }
    return `<span class="pc${unpaid ? ' unpaid' : ''}"><b>${p.name}${pay}</b><small>${title}</small>${next ? miniBar(g.jobProgress(p, k)) : ''}</span>`;
  }

  /** Hinter dem Info-Knopf eines Berufs: was er tut und wie weit jeder ist */
  private jobInfo(k: JobKind, holders: PersonData[]): string {
    const g = this.game;
    const lines = holders.map((p) => {
      const next = JOB_RANKS[g.jobRank(p, k) + 1];
      const left = g.worksToNextRank(p, k);
      const step = !next ? 'hat ausgelernt' : left ? `noch ${left} ${workUnit(k, left)} bis ${titleFor(next.name, p.f)}` : `kann ${titleFor(next.name, p.f)} werden`;
      const wage = g.wageOf(p, k);
      return `<b>${p.name}:</b> ${step} · ${g.isPaid(p) ? `Lohn ${wage} Gold` : `wartet auf Lohn (${wage} Gold)`}`;
    });
    const bl = g.jobBlocker(k);
    return `<p>${JOBS[k].text}</p>` + (lines.length ? `<p>${lines.join('<br>')}</p>` : '') + (bl && bl.short !== 'Zu wenig Helfer' && bl.short !== 'Kein Gold für Lohn' ? `<p>${bl.long}</p>` : '');
  }

  /** Zunfthaus: je Beruf eine Zeile mit Plätzen, darunter die Bewohner */
  private guildHtml(): string {
    const g = this.game;
    const s = g.state;
    const helpers = g.helpers().length;
    const working = s.people.filter((p) => p.job && !p.away).length;
    const unpaid = g.unpaidWorkers().length;
    const ready = g.readyWorkers().length;
    const out: string[] = [
      `<div class="sum">${kv('people', helpers, 'Helfer')}${kv('build', working, 'mit Beruf')}` +
        (working ? kv('gold', g.wageTotal(), `Lohn / ${WAGE_MINUTES} Min.`, unpaid ? 'warn' : '') : '') +
        (ready ? kv('up', ready, ready === 1 ? 'kann aufsteigen' : 'können aufsteigen', 'gold') : '') +
        `</div>`,
    ];
    if (unpaid) out.push(`<p class="note warn">${unpaid === working ? 'Niemand arbeitet' : `${unpaid} ${unpaid === 1 ? 'arbeitet' : 'arbeiten'} nicht`}: Es fehlt Gold für den Lohn.</p>`);
    else {
      const shared = JOB_ORDER.map((k) => g.jobBlocker(k)?.short).find((x) => x === 'Zu wenig Helfer' || x === 'Kein Gold für Lohn');
      if (shared === 'Zu wenig Helfer') out.push(`<p class="note">${GUILD.minHelpers} Helfer bleiben immer. Mehr Berufe gibt es mit mehr Wohnhäusern.</p>`);
      else if (shared) out.push('<p class="note">Für einen neuen Beruf fehlt Gold für den ersten Lohn.</p>');
    }
    const rows = JOB_ORDER.map((k) => {
      const def = JOBS[k];
      const slots = g.jobSlots(k);
      const holders = g.jobHolders(k);
      const bl = g.jobBlocker(k);
      const tip = `job-${k}`;
      const locked = !g.workplaceOf(k) || (def.level ?? 0) > s.level;
      const need = locked ? `<small class="why">${bl?.short ?? ''}</small>` : '';
      return (
        `<div class="jrow">` +
        `<div class="jr-h"><i class="jd ${k}"></i><span class="jn"><b>${def.name}</b>${need}</span>` +
        `<button type="button" class="btn jbtn" data-unjob="${k}" aria-label="Einen ${def.name} wieder zum Helfer machen" ${holders.length ? '' : 'disabled'}>−</button>` +
        `<span class="slots" aria-label="${holders.length} von ${slots} Plätzen">${holders.length}/${slots}</span>` +
        `<button type="button" class="btn jbtn gold" data-job="${k}" aria-label="Einem Helfer den Beruf ${def.name} geben" ${bl ? `disabled title="${bl.long}"` : ''}>+</button>` +
        this.tips.button(tip, `Infos: ${def.name}`) +
        `</div>` +
        (holders.length ? `<div class="ppl">${holders.map((p) => this.personChip(p, k)).join('')}</div>` : '') +
        this.tips.text(tip, this.jobInfo(k, holders)) +
        `</div>`
      );
    }).join('');
    out.push(`<div class="jrows">${rows}</div>`);
    return out.join('');
  }

  /** Arbeitsstätte (Sägewerk, Mühle …): Wer hier seinen Beruf hat */
  private workplaceHtml(k: JobKind): string {
    const g = this.game;
    const def = JOBS[k];
    const holders = g.jobHolders(k);
    if (!g.guildHall()) return `<p class="note">Baue ein Zunfthaus, dann arbeiten hier ${def.plural} von selbst.</p>`;
    if (!holders.length) return `<p class="note">Noch kein ${def.name}. Den Beruf vergibst du im Zunfthaus.</p>`;
    const unpaid = holders.some((p) => !g.isPaid(p));
    return (
      `<div class="sh"><b>${def.plural}</b><small>${holders.length} von ${g.jobSlots(k)}</small></div>` +
      `<div class="ppl">${holders.map((p) => this.personChip(p, k)).join('')}</div>` +
      (unpaid ? '<p class="note warn">Es fehlt Gold für den Lohn.</p>' : '')
    );
  }

  /** Schmiede: Waffen aus Eisen und Kohle bestellen; ein Schmied schmiedet sie der Reihe nach */
  private forgeHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const s = g.state;
    const lvl = BUILDINGS.mine.level;
    if (s.level < lvl) return `<p class="note">Ab Level ${lvl} schmiedet hier ein Schmied Waffen aus Eisen und Kohle.</p>`;
    const now = g.now();
    const armed = s.army.filter((a) => a.weapon).length;
    const out: string[] = [
      `<div class="sum">${kv('iron', s.res.iron, 'Eisen')}${kv('coal', s.res.coal, 'Kohle')}${s.army.length ? kv('sword', `${armed}/${s.army.length}`, 'mit Eisenwaffe') : ''}</div>`,
    ];
    // Wer am Amboss steht; der am weitesten ist, schmiedet die erste Bestellung
    const active = g.forging(now).sort((a, c) => c.progress - a.progress);
    active.forEach(({ v, progress }, i) => {
      const k = s.forge[i];
      const p = g.personOf(v);
      if (!k || !v.task) return;
      const left = g.workDurationMs(v.task, v) * (1 - progress);
      out.push(`<div class="stat">${icon('anvil', INK)} ${p?.name ?? 'Der Schmied'} schmiedet ${WEAPONS[k].a} · noch ${formatClock(left)}</div>${progressBar(progress)}`);
    });
    if (s.forge.length) {
      const counts = TROOP_ORDER.map((k) => [k, s.forge.filter((f) => f === k).length] as const).filter(([, n]) => n > 0);
      const list = counts.map(([k, n]) => weaponCount(k, n)).join(', ');
      out.push(
        `<div class="sh"><b>Bestellt</b><small>${s.forge.length} von ${FORGE.queue}</small></div>` +
          `<div class="orders"><span>${list}</span>` +
          (g.openOrders() ? `<button type="button" class="btn quiet" id="cancelOrder">${icon('close', '#2B1D12', undefined, 16)}Abbestellen</button>` : '') +
          `</div>`,
      );
    }
    const buttons = TROOP_ORDER.map((k) => {
      const w = WEAPONS[k];
      const bl = g.orderBlocker(k);
      const sub = bl && !bl.short.startsWith('Fehlt') ? `<small class="why">${bl.short}</small>` : `<span class="cost">${costIcons(s.res, w.cost)}</span>`;
      return (
        `<button type="button" class="tb" data-order="${k}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${w.name} ${w.text} bestellen">` +
        `${icon(TROOP_ICONS[k], 'currentColor', undefined, 22)}<b>${w.name}</b><small class="for">${w.text}</small>${sub}</button>`
      );
    }).join('');
    const ms = g.workDurationMs({ type: 'forge', building: b.id });
    out.push(`<div class="sh"><b>Waffen bestellen</b><small>${icon('clock', INK, 'Dauer', 14)}${formatDuration(ms / 1000)}</small></div><div class="tbs">${buttons}</div>`);
    // Wer noch eine bekommt und was schon im Waffenlager liegt
    const need = TROOP_ORDER.map((k) => [k, g.unarmed(k).length] as const)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n} ${n === 1 ? TROOPS[k].name : TROOPS[k].plural}`);
    const stored = TROOP_ORDER.filter((k) => g.armoryCount(k) > 0).map((k) => weaponCount(k, g.armoryCount(k)));
    const notes: string[] = [];
    if (need.length) notes.push(`Noch ohne Eisenwaffe: ${need.join(', ')}.`);
    else if (s.army.length) notes.push('Alle Soldaten haben eine Eisenwaffe.');
    if (stored.length) notes.push(`Im Waffenlager: ${stored.join(', ')}. Neue Soldaten nehmen sie mit.`);
    else if (!s.army.length) notes.push('Fertige Waffen kommen ins Waffenlager, bis du Soldaten ausbildest.');
    if (notes.length) out.push(`<p class="note">${notes.join(' ')}</p>`);
    return out.join('');
  }

  /** Hafen: Schiffe im Hafen und auf See, das Schiff auf der Helling, neue bestellen und die Seekarte */
  private harborHtml(): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const fleet = s.fleet;
    const out: string[] = [
      `<div class="sum">${kv('anchor', `${s.ships.length + g.shipOrders()}/${g.berths()}`, 'Liegeplätze')}${kv('people', g.seatsHome(), 'Plätze an Bord')}${fleet ? kv('ship', fleet.ships.length, 'auf See') : ''}</div>`,
    ];
    // Die Flotte auf See
    if (fleet) {
      const name = placeById(fleet.place)?.name ?? 'eine ferne Stadt';
      const phase = g.fleetPhase(now);
      const left = g.fleetRemainingMs(now);
      const done = fleet.sail > 0 ? 1 - left / fleet.sail : 1;
      const who = fleet.trade ? 'Die Handelsschiffe segeln' : 'Die Flotte segelt';
      if (phase === 'out') out.push(`<div class="stat">${icon('ship', INK)} ${who} nach ${name} · noch ${formatClock(left)}</div>${progressBar(done)}`);
      else if (phase === 'there' && fleet.trade) out.push(`<div class="stat">${icon('gold', INK)} Deine Händler handeln in ${name}.</div>`);
      else if (phase === 'there') out.push(`<div class="stat">${icon('sword', INK)} Die Flotte liegt vor ${name}, deine Soldaten kämpfen.</div>`);
      else if (phase === 'back') out.push(`<div class="stat">${icon('ship', INK)} ${who} heim · noch ${formatClock(left)}</div>${progressBar(done)}`);
    }
    // Das Schiff auf der Helling: wer daran baut und wie weit es ist
    const order = s.shipyard[0];
    const prog = g.shipProgress(now);
    if (order && prog) {
      const def = yardDef(order.kind);
      const who = g.villagers
        .filter((v) => v.task?.type === 'shipwork' && !v.route.length)
        .map((v) => g.personOf(v)?.name)
        .filter((n): n is string => !!n);
      const text = who.length ? `${who.join(' und ')} ${who.length > 1 ? 'bauen' : 'baut'} ${def.a}` : `Auf der Helling: ${def.name}`;
      out.push(`<div class="stat">${icon('build', INK)} ${text} · ${Math.round(prog.value * 100)} %</div>${progressBar(prog.value)}`);
    }
    if (s.shipyard.length > 1 || (order && g.canCancelShip())) {
      const next = s.shipyard.slice(1).map((o) => yardDef(o.kind).name);
      out.push(
        `<div class="orders"><span>${next.length ? `Danach: ${next.join(', ')}` : 'Noch hat niemand angefangen.'}</span>` +
          (g.canCancelShip() ? `<button type="button" class="btn quiet" id="cancelShip">${icon('close', '#2B1D12', undefined, 16)}Abbestellen</button>` : '') +
          `</div>`,
      );
    }
    // Die fertigen Schiffe
    if (s.ships.length) {
      const rows = s.ships.map((sh) => {
        const def = SHIPS[sh.kind];
        const away = fleet?.ships.includes(sh.id) ? '<em class="tag">auf See</em>' : '';
        return `<li>${icon('ship', INK, def.name, 20)}<span class="rn"><b>${sh.name}</b><small>${def.name} · ${def.seats} Plätze</small></span>${away}</li>`;
      });
      out.push(`<div class="sh"><b>Schiffe</b><small>${s.ships.length}</small></div><ul class="roster">${rows.join('')}</ul>`);
    }
    // Neue Schiffe bestellen
    const buttons = SHIP_ORDER.map((k) => {
      const def = SHIPS[k];
      const bl = g.shipOrderBlocker(k);
      const sub = bl && !bl.short.startsWith('Fehlt') ? `<small class="why">${bl.short}</small>` : `<span class="cost">${costIcons(s.res, def.cost)}</span>`;
      return (
        `<button type="button" class="tb" data-ship="${k}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${def.name} bestellen, ${def.seats} Plätze">` +
        `${icon('ship', 'currentColor', undefined, 22)}<b>${def.name}</b><small class="for">${def.seats} Plätze</small>${sub}</button>`
      );
    }).join('');
    out.push(`<div class="sh"><b>Schiff bestellen</b></div><div class="tbs two">${buttons}</div>`);
    const full = g.shipOrderBlocker('knarr');
    if (full?.short === 'Kein Liegeplatz') out.push(`<p class="note">${full.long}</p>`);
    // Belagerungsgerät: baut auch der Schiffsbauer, braucht aber keinen Liegeplatz
    const gear = SIEGE_ORDER.map((k) => {
      const def = SIEGE[k];
      const bl = g.shipOrderBlocker(k);
      const sub = bl && !bl.short.startsWith('Fehlt') ? `<small class="why">${bl.short}</small>` : `<span class="cost">${costIcons(s.res, def.cost)}</span>`;
      const have = g.siegeCount(k);
      return (
        `<button type="button" class="tb" data-ship="${k}" ${bl ? `disabled title="${bl.long}"` : `title="${def.text}"`} aria-label="${def.name} bestellen, ${def.seats} ${def.seats === 1 ? 'Platz' : 'Plätze'} an Bord">` +
        `${icon(SIEGE_ICONS[k], 'currentColor', undefined, 22)}<b>${def.name}</b><small class="for">${have ? `${have} fertig · ` : ''}${def.seats} ${def.seats === 1 ? 'Platz' : 'Plätze'}</small>${sub}</button>`
      );
    }).join('');
    out.push(`<div class="sh"><b>Belagerungsgerät</b><small>gegen Mauern</small></div><div class="tbs two">${gear}</div>`);
    out.push(`<button type="button" class="btn" id="seaOpen">${icon('map', '#2B1D12')}Zur Seekarte</button>`);
    return out.join('');
  }

  /** Mine: Eisen und Kohle im Lager, wer im Stollen ist und was als Nächstes kommt */
  private mineHtml(): string {
    const g = this.game;
    const s = g.state;
    const out = [
      `<div class="sum">${ORE_KEYS.map((k) => kv(k, `${s.res[k]}/${g.capacity(k)}`, RES_NAMES[k], g.isFull(k) ? 'warn' : '')).join('')}${kv('pick', g.diggers().length, 'im Stollen')}</div>`,
    ];
    const next = g.nextOre();
    if (!next) out.push('<p class="note warn">Das Lager ist voll: Die Bergleute warten. Lass in der Schmiede Waffen schmieden oder werte das Lager auf.</p>');
    else if (g.jobHolders('bergmann').length) out.push(`<p class="note">Als Nächstes holen die Bergleute ${RES_NAMES[next]}.</p>`);
    return out.join('');
  }

  /** Übungsplatz: wer gerade übt */
  private yardHtml(): string {
    const g = this.game;
    const b = g.getBuilding(this.id);
    if (!b) return '';
    const army = g.state.army;
    const ready = g.readySoldiers().length;
    const out = [`<div class="sum">${kv('sword', `${g.drillersAt(b.id)}/${g.drillSpots(b)}`, 'üben gerade')}${ready ? kv('up', ready, ready === 1 ? 'kann aufsteigen' : 'können aufsteigen', 'gold') : ''}</div>`];
    const note = !army.length
      ? 'Bilde in der Kaserne Soldaten aus, dann üben sie hier.'
      : g.isHungry()
        ? 'Deine Soldaten hungern und üben nicht.'
        : army.every((sol) => g.drillsToNextRank(sol) === null)
          ? 'Alle Soldaten haben ausgelernt.'
          : ready
            ? 'Befördern kannst du sie in der Kaserne.'
            : '';
    if (note) out.push(`<p class="note">${note}</p>`);
    return out.join('');
  }

  /** Späherturm: Ist der Kundschafter unterwegs, wie weit sieht er, reitet er? */
  private towerHtml(): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const trip = s.map.scout;
    if (trip) {
      const phase = g.scoutPhase(now);
      const name = g.scoutName() ?? 'Dein Kundschafter';
      const what = phase === 'out' ? 'ist unterwegs' : phase === 'look' ? 'schaut sich um' : 'kehrt heim';
      const horse = g.scoutMount();
      const total = g.scoutTotalMs();
      const left = g.scoutRemainingMs(now);
      return `<div class="stat">${icon(horse ? 'horse' : 'map', INK)} ${name} ${what}${horse ? ` auf ${horse.name}` : ''} · noch ${formatClock(left)}</div>${progressBar(total ? 1 - left / total : 0)}`;
    }
    const p = g.scoutReady();
    if (!p) return '';
    const horse = g.scoutHorse();
    const { sight } = g.scoutSight(p);
    const faster = Math.round((1 / g.scoutFactor(p, horse) - 1) * 100);
    return (
      `<div class="sum">${kv('eye', sight, 'Felder Sicht am Ziel')}${faster > 0 ? kv('clock', `+${faster} %`, 'schneller', 'gold') : ''}</div>` +
      `<p class="note">${horse ? `Reitet auf ${horse.scout ? 'seinem Späherpferd ' : ''}${horse.name} (${HORSE_LEVELS[horse.level - 1].name}).` : g.stall()?.done ? 'Kein freies Pferd im Stall: Er geht zu Fuß.' : 'Mit einem Stall und einem freien Pferd wäre er schneller.'} Schicke ihn auf der Weltkarte los.</p>` +
      (g.stall()?.done && s.horses.length && !g.scoutSteed() ? '<p class="note">Tipp: Im Stall machst du ein Pferd mit dem Auge zum Späherpferd. Dann nehmen es die Reiter nicht weg.</p>' : '')
    );
  }

  /** Stall: Pferde mit Stufe und Reiter, Verbessern und Freilassen */
  private stallHtml(): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const out = [
      `<div class="sum">${kv('horse', `${s.horses.length}/${g.stallCapacity()}`, 'Pferde')}${s.horses.length ? kv('food', g.homeHorses().length * HORSES.food, 'Nahrung / Min.') : ''}</div>`,
    ];
    const trip = s.map.catch;
    if (trip) {
      const where = placeById(trip.place)?.name ?? 'den Wildpferden';
      const phase = g.catchPhase(now);
      const what = phase === 'out' ? `unterwegs zu ${where}` : phase === 'look' ? `fangen bei ${where}` : `kommen von ${where} zurück`;
      const total = g.catchTotalMs();
      const left = g.catchRemainingMs(now);
      out.push(`<div class="stat">${icon('map', INK)} Pferdeknechte ${what} · noch ${formatClock(left)}</div>${progressBar(total ? 1 - left / total : 0)}`);
    }
    if (!s.horses.length) out.push('<p class="note">Noch keine Pferde. Fange Wildpferde auf der Weltkarte.</p>');
    else {
      const list = [...s.horses].sort((a, c) => c.level - a.level || a.id - c.id);
      out.push(`<ul class="roster">${list.map((h) => this.horseRow(h)).join('')}</ul>`);
    }
    if (this.armedRelease !== null) out.push('<p class="note">Nochmal tippen: Das Pferd läuft zurück in die Wildnis.</p>');
    return out.join('');
  }

  /** Ein Pferd in der Liste */
  private horseRow(h: HorseData): string {
    const g = this.game;
    const lvl = HORSE_LEVELS[h.level - 1] ?? HORSE_LEVELS[0];
    const rider = h.rider === undefined ? undefined : g.state.army.find((a) => a.id === h.rider);
    const promised = g.barracks()?.training?.horse === h.id;
    const out = g.horseOut(h.id);
    const who = rider
      ? `${titleFor('Reiter', rider.f)}: ${rider.name ?? '?'}`
      : promised
        ? 'für die Ausbildung'
        : out
          ? 'mit dem Kundschafter unterwegs'
          : h.scout
            ? 'Späherpferd'
            : 'frei';
    const next = HORSE_LEVELS[h.level];
    let end = '';
    if (next) {
      const bl = g.horseUpgradeBlocker(h);
      end +=
        bl && !bl.short.startsWith('Fehlt')
          ? `<em class="tag" title="${bl.long}">${bl.short}</em>`
          : `<button type="button" class="btn upb" data-horse-up="${h.id}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${h.name} zum ${next.name} verbessern für ${next.gold} Gold">` +
            `${icon('up', 'currentColor', undefined, 16)}${next.gold}${icon('gold', 'currentColor', undefined, 14)}</button>`;
    }
    // Späherpferd bestimmen: nur mit Späherturm und für Pferde ohne Reiter
    if (!rider && !promised && (h.scout || g.state.buildings.some((b) => b.type === 'spaeherturm'))) {
      const bl = h.scout ? null : g.scoutSteedBlocker(h);
      const label = h.scout ? `${h.name} ist dein Späherpferd. Tippen: wieder für Reiter freigeben` : `${h.name} zum Späherpferd machen`;
      end += `<button type="button" class="btn spy${h.scout ? ' on' : ''}" data-steed="${h.id}" ${bl || out ? `disabled title="${bl?.long ?? 'Unterwegs'}"` : ''} aria-label="${label}" title="${h.scout ? 'Späherpferd' : 'Zum Späherpferd machen'}">${icon('eye', 'currentColor', undefined, 18)}</button>`;
    }
    if (!rider && !promised && !out) {
      const armed = this.armedRelease === h.id;
      end += `<button type="button" class="btn rel${armed ? ' armed' : ''}" data-release="${h.id}" aria-label="${h.name} freilassen${armed ? ': nochmal tippen' : ''}">${icon('close', 'currentColor', undefined, 16)}</button>`;
    }
    return `<li>${icon('horse', INK, lvl.name, 22)}<span class="rn"><b>${h.name}</b><small>${lvl.name} · ${who}</small></span>${end}</li>`;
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
    const key = [b.id, b.level, b.done, b.up?.start, sec(g.buildRemainingMs(b, now)), sec(g.upgradeRemainingMs(b, now)), sec(g.fieldRemainingMs(b, now)), g.isFieldBusy(b.id), b.baking, g.breadReady(b, now), sec(g.bakeRemainingMs(b, now)), b.away, g.toolFactor(), g.insideCount(b.id), this.armed, this.armedDismiss, b.training?.start, sec(g.trainRemainingMs(b, now)), JSON.stringify(s.army), JSON.stringify(s.horses), b.training?.horse, s.map.catch?.start, g.catchPhase(now), sec(g.catchRemainingMs(now)), s.map.scout?.start, g.scoutPhase(now), sec(g.scoutRemainingMs(now)), g.villagers.length, g.leavers.length, this.armedRelease, this.tips.key, s.battle?.start, g.drillersAt(b.id), g.villagers.filter((v) => !v.task).length, g.isHungry(), s.buildings.length, s.res.wood, s.res.food, s.res.stone, s.res.gold, s.level, g.activeBuilds(), g.capacity('wood'), g.marketLevel(), this.deal ? `${this.deal.side}${this.deal.k}${this.dealLots()}` : '', JSON.stringify(s.people), g.learnFactor(), g.unpaidWorkers(now).length, s.res.iron, s.res.coal, s.res.furs, s.forge.join('.'), JSON.stringify(s.armory), g.forging(now).map((f) => sec(g.workDurationMs(f.v.task!, f.v) * (1 - f.progress))).join('.'), g.forgingCount(), g.diggers().length, JSON.stringify(s.ships), JSON.stringify(s.shipyard), Math.round((g.shipProgress(now)?.value ?? 0) * 100), g.villagers.filter((v) => v.task?.type === 'shipwork' && !v.route.length).length, g.canCancelShip(), s.fleet?.depart, g.fleetPhase(now), sec(g.fleetRemainingMs(now)), s.res.wine, s.res.salt, s.res.spice, s.feast?.until, sec(g.feastRemainingMs(now)), JSON.stringify(s.siege)].join();
    if (key === this.key) return;
    this.key = key;

    byId('infoT').textContent = d.name;
    byId('infoLvl').textContent = `Stufe ${b.level} von ${maxLevelOf(b.type)}`;
    const parts: string[] = [];
    parts.push(
      `<div class="eff"><span class="ic">${buildingIcon(b.type)}</span><div><small>Jetzt</small><b>${effectText(b.type, b.level)}</b></div>${this.tips.button('b', `Infos: ${d.name}`)}</div>` +
        this.tips.text('b', buildingInfo(b.type)),
    );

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
          : `Wartet auf ${BAKERY.grain + BAKERY.reserve} Nahrung im Lager`;
      parts.push(`<div class="stat">${text}</div>${progressBar(ready ? 1 : g.bakeProgress(b, now))}`);
    }
    if (b.done && b.type === 'haus') {
      const away = b.away ?? 0;
      const drafted = g.draftedFrom(b.id);
      parts.push(
        `<div class="sum">${kv('people', g.residentsOf(b), 'Bewohner')}${kv('home', g.insideCount(b.id), 'zu Hause')}` +
          (drafted ? kv('sword', drafted, drafted === 1 ? 'Soldat' : 'Soldaten') : '') +
          (away ? kv('food', away, 'fortgezogen', 'warn') : '') +
          `</div>`,
      );
      if (away) parts.push(`<p class="note warn">Vor Hunger fortgezogen: zurück ab ${FOOD.returnFood} Nahrung im Lager.</p>`);
    }
    if (b.type === 'markt' && b.done) parts.push(this.tradeHtml());
    if (b.type === 'zunfthaus' && b.done) parts.push(this.guildHtml());
    const job = JOB_ORDER.find((k) => JOBS[k].work === b.type);
    if (job && b.done) parts.push(this.workplaceHtml(job));
    if (b.type === 'kaserne' && b.done) parts.push(this.barracksHtml());
    if (b.type === 'uebungsplatz' && b.done) parts.push(this.yardHtml());
    if (b.type === 'stall' && b.done) parts.push(this.stallHtml());
    if (b.type === 'spaeherturm' && b.done) parts.push(this.towerHtml());
    if (b.type === 'schmiede' && b.done) parts.push(this.forgeHtml());
    if (b.type === 'mine' && b.done) parts.push(this.mineHtml());
    if (b.type === 'hafen' && b.done) parts.push(this.harborHtml());
    if (b.type === 'lager') {
      // Eisen und Kohle erst, wenn es eine Mine gibt, Felle erst mit einer Jägerhütte
      const ore = g.mine() || s.res.iron > 0 || s.res.coal > 0 ? ORE_KEYS : [];
      const furs: ResKey[] = s.buildings.some((q) => q.type === 'jaegerhuette') || s.res.furs > 0 ? ['furs'] : [];
      // Wein, Salz und Gewürze, sobald es einen Hafen gibt
      const lux = LUXURY_KEYS.filter((k) => s.res[k] > 0 || g.harbor()?.done);
      parts.push(`<div class="sum">${(['wood', 'food', 'stone', ...ore, ...furs, ...lux] as ResKey[]).map((k) => kv(k, `${s.res[k]}/${g.capacity(k)}`, RES_NAMES[k])).join('')}</div>`);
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
    // Die Mine lehnt an der Bergwand: verschieben ja, drehen nein
    parts.push(
      `<div class="row2"><button type="button" class="btn" id="infoMove">${icon('move', '#2B1D12')}Verschieben</button>` +
        (d.cliff ? '' : `<button type="button" class="btn" id="rotBtn">${icon('rotate', '#2B1D12')}Drehen</button>`) +
        `</div>`,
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
