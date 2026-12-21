/*
 * Fenster zu einem Ort der Weltkarte: wer dort lebt, wie stark die Verteidiger sind,
 * was es zu holen gibt und wie gut die Siegchance steht. Von hier aus sieht man sich
 * einen Ort aus der Nähe an, greift ihn an oder schaut einem laufenden Kampf zu.
 */
import {
  BATTLE,
  HORSES,
  JOB_RANKS,
  LUXURY_KEYS,
  MOOD_NAMES,
  PLACES,
  RES_NAMES,
  SCOUT,
  SEA,
  SHIPS,
  SHIPYARD,
  TRADE,
  battleXp,
  isHerd,
  isSeaPlace,
  isTarget,
  placeById,
  resName,
  type PlaceDef,
} from '../game/config';
import type { LuxuryKey, TradePlan } from '../game/types';
import { formatClock, formatDuration } from '../game/format';
import type { Game } from '../game/game';
import { scoutOutMs } from '../game/worldmap';
import { byId } from './dom';
import { icon } from './icons';
import { InfoTips } from './info';
import { chanceHtml, defenseText, difficultyHtml, lootHtml, lootText, placeKindText, viewLabel } from './targets';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;

export class PlacePanel {
  private readonly sheet = byId('place');
  private readonly body = byId('placeBody');
  private id = '';
  private key = '';
  private openedAt = 0;
  private readonly tips = new InfoTips();
  /** Ferne Stadt: Handeln oder Angreifen */
  private seaTab: 'trade' | 'attack' = 'trade';
  /** Geplante Handelsfahrt */
  private plan: TradePlan = { furs: 0, wood: 0, buy: {} };

  constructor(
    private readonly game: Game,
    onHome: () => void,
    onView: (id: string) => void,
    onAttack: (id: string) => void,
    private readonly onClose: () => void = () => {},
  ) {
    this.sheet.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === this.sheet || t.closest('[data-close]')) this.close();
    });
    this.body.addEventListener('click', (e) => {
      if (performance.now() - this.openedAt < OPEN_GUARD_MS) return;
      const t = e.target as HTMLElement;
      if (this.tips.handle(t)) {
        this.key = '';
        this.render();
      } else if (t.closest('#placeCatch')) {
        this.game.catchHorses(this.id);
        this.key = '';
        this.render();
      } else if (t.closest('#placeHome')) {
        this.close();
        onHome();
      } else if (t.closest('#placeView') || t.closest('#placeLook')) {
        const id = this.id;
        this.close();
        onView(id);
      } else if (t.closest('#placeAttack')) {
        const id = this.id;
        this.close();
        onAttack(id);
      } else if (t.closest('[data-tab]')) {
        this.seaTab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab === 'attack' ? 'attack' : 'trade';
        this.render();
      } else if (t.closest('[data-tstep]')) {
        const b = t.closest<HTMLElement>('[data-tstep]');
        this.step(b?.dataset.tstep ?? '', Number(b?.dataset.d ?? 0));
        this.render();
      } else if (t.closest('#tradeGo')) {
        if (this.game.startTrade(this.id, this.plan)) {
          this.plan = { furs: 0, wood: 0, buy: {} };
          this.close();
        } else this.render();
      }
    });
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  /** Welcher Ort gerade angezeigt wird ('' = keiner) */
  get placeId(): string {
    return this.isOpen ? this.id : '';
  }

  open(id: string): void {
    if (id !== this.id) {
      this.tips.reset();
      // Neue Stadt: Handeln vorne, außer dort wird gerade gekämpft; alle Felle schon eingeplant
      const s = this.game.state;
      this.seaTab = s.battle?.place === id ? 'attack' : 'trade';
      this.plan = { furs: Math.min(s.res.furs, this.game.cargoHome()), wood: 0, buy: {} };
    }
    this.id = id;
    this.openedAt = performance.now();
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    byId('placeClose').focus();
  }

  close(): void {
    if (this.sheet.hidden) return;
    this.sheet.hidden = true;
    this.onClose();
  }

  render(): void {
    const g = this.game;
    const p = placeById(this.id);
    if (!p) return;
    const s = g.state;
    const now = g.now();
    const won = g.isConquered(p.id);
    const sec = (ms: number) => Math.ceil(ms / 1000);
    const key = [
      this.id, g.armyPower(), s.army.length, g.isLooted(p.id), g.isCarried(p.id), s.map.known.length, s.level, s.battle?.place, won,
      // Nur ganze Zahlen: Das Fenster wird mit innerHTML neu gezeichnet, Knöpfe sollen stehen bleiben
      this.tips.key, JSON.stringify(g.spoilsTotal(p.id)), s.horses.length, g.stallCapacity(), Math.floor(s.res.food), s.map.catch?.place, g.catchPhase(now), sec(g.catchRemainingMs(now)), sec(Math.max(0, g.shyUntil(p.id, now) - now)),
      g.catchCrew().length, g.catchCount(p.id), g.catchBlocker(p.id)?.short,
      // Seefahrt: Schiffe im Hafen, Flotte unterwegs
      g.seatsHome(), s.ships.length, g.fleetPhase(now), sec(g.fleetRemainingMs(now)), g.attackBlocker(p.id)?.short, s.battle ? now >= s.battle.start : '',
      // Handel: Plan, Vorräte, Haltung
      this.seaTab, JSON.stringify(this.plan), s.res.furs, Math.floor(s.res.wood), s.res.gold, s.res.wine, s.res.salt, s.res.spice, g.trust(p.id), g.cargoHome(), !!s.fleet?.trade,
    ].join();
    if (key === this.key) return;
    this.key = key;
    byId('placeT').textContent = p.name;
    byId('placeKind').textContent = placeKindText(p);
    // Oben die Fakten, daneben der Info-Knopf für die Beschreibung
    const lead = (facts: string[], more: string) =>
      `<div class="lead"><div class="facts">${facts.join('')}</div>${this.tips.button('p', `Infos: ${p.name}`)}</div>` + this.tips.text('p', `<p>${p.text}</p>${more}`);
    const out: string[] = [];

    if (p.kind === 'heimat') {
      const found = PLACES.length - 1;
      out.push(
        lead([`<span>Soldaten</span><b>${s.army.length} · Kampfkraft ${g.armyPower()}</b>`, `<span>Entdeckt</span><b>${s.map.known.length} von ${found} Orten</b>`], ''),
        `<button type="button" class="btn gold" id="placeHome">${icon('home', '#2B1D12')}Ins Dorf</button>`,
      );
      this.body.innerHTML = out.join('');
      return;
    }
    if (isHerd(p)) {
      this.body.innerHTML = this.herdHtml(p, lead);
      return;
    }
    if (isSeaPlace(p)) {
      this.body.innerHTML = this.seaHtml(p, lead);
      return;
    }

    const facts: string[] = [];
    if (p.leader) facts.push(`<span>Anführer</span><b>${p.leader}</b>`);
    const mood = g.mood(p.id);
    if (mood) facts.push(`<span>Haltung</span><b class="mood ${mood}">${MOOD_NAMES[mood]}</b>`);
    if (isTarget(p)) facts.push(`<span>Schwierigkeit</span><b>${difficultyHtml(p.difficulty)}</b>`);
    facts.push(`<span>Entfernung</span><b>${formatDuration(scoutOutMs(p.x, p.z) / 1000)} zu Fuß</b>`);
    if (isTarget(p) && won) {
      // Besiegt: Niemand wehrt sich mehr, die Beute gab es einmal
      facts.push(`<span>Zustand</span><b class="won">${icon('flag', '#3F7A3A', undefined, 14)} Besiegt</b>`);
      facts.push(`<span>Verteidiger</span><b>keine mehr</b>`);
    } else if (isTarget(p)) {
      facts.push(`<span>Verteidiger</span><b>${defenseText(p)}</b>`);
      facts.push(`<span>Beute</span><b class="loot">${lootHtml(p.loot)}</b>`);
      facts.push(`<span>Erfahrung</span><b>+${battleXp(p, true, 0).win} EP, +${BATTLE.xpSlain} je Verteidiger</b>`);
    }
    const spoils = g.spoilsAt(p.id).length ? g.spoilsTotal(p.id) : null;
    if (spoils) facts.push(`<span>Liegt bereit</span><b class="loot">${lootHtml(spoils)}</b>`);
    if (p.treasure) {
      const what = lootText(p.treasure);
      const where = g.isLooted(p.id) ? ' (geholt)' : g.isCarried(p.id) ? ' (kommt nach Hause)' : '';
      facts.push(`<span>Schatz</span><b>${icon('gold', '#B8861C', undefined, 14)} ${what}${where}</b>`);
    }
    const more = [
      isTarget(p) && won ? `Du hast ${p.name} besiegt. Der Ort bleibt dein, angreifen kannst du ihn nicht noch einmal.` : '',
      isTarget(p) && !won ? 'Beim Angriff stellst du deine Truppen selbst rund um den Ort auf, dann kämpfen sie von selbst.' : '',
      p.treasure && !g.isLooted(p.id) ? 'Führt der Weg deines Kundschafters hier vorbei, bringt er den Schatz mit.' : '',
      !isTarget(p) ? `Ein Kundschafter braucht ${SCOUT.cost.food} Nahrung Proviant.` : '',
    ].filter(Boolean);
    out.push(lead(facts, more.map((m) => `<p>${m}</p>`).join('')));

    if (isTarget(p) && won) {
      const note = spoils
        ? 'Hier liegt noch deine Beute. Sieh dir den Ort an und tippe sie an, um sie einzusammeln.'
        : `${p.leader ? `${p.leader} ist geschlagen. ` : ''}Hier wehrt sich niemand mehr, und die Beute ist eingesammelt.`;
      out.push(
        `<button type="button" class="btn${spoils ? ' gold' : ''}" id="placeView">${icon(spoils ? 'gold' : 'eye', '#2B1D12')}${spoils ? 'Beute holen' : viewLabel(p)}</button>`,
        `<p class="note">${note}</p>`,
      );
    } else if (isTarget(p)) {
      const blocker = g.attackBlocker(p.id);
      const here = s.battle?.place === p.id;
      const attack = here
        ? `<button type="button" class="btn gold" id="placeView">${icon('sword', '#2B1D12')}Kampf ansehen</button>`
        : blocker
          ? `<button type="button" class="btn" disabled title="${blocker.long}">${icon('sword', '#D9C8A6')}${blocker.short}</button>`
          : `<button type="button" class="btn gold" id="placeAttack">${icon('sword', '#2B1D12')}Angreifen</button>`;
      const note = here
        ? 'Deine Truppen kämpfen gerade hier.'
        : spoils
          ? 'Nach deinem Sieg liegt hier noch Beute. Sieh dir den Ort an und tippe sie an, um sie einzusammeln.'
          : blocker && s.army.length && blocker.short !== 'Nicht möglich'
            ? blocker.long
            : '';
      out.push(
        chanceHtml(g, p),
        `<div class="two">` +
          `<button type="button" class="btn${here ? '' : ' gold'}" id="${here ? 'placeLook' : 'placeView'}">${icon(spoils && !here ? 'gold' : 'eye', '#2B1D12')}${spoils && !here ? 'Beute holen' : viewLabel(p)}</button>` +
          attack +
          `</div>`,
        note ? `<p class="note">${note}</p>` : '',
      );
    }
    this.body.innerHTML = out.join('');
  }

  /** Ferne Stadt: Seeweg, Schiffe im Hafen, Flotte unterwegs, Siegchance und Angriff */
  private seaHtml(p: PlaceDef, lead: (facts: string[], more: string) => string): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const won = g.isConquered(p.id);
    const home = g.shipsHome();
    const seats = g.seatsHome();
    // Alle Soldaten, die an Bord passen würden: so lange dauert die Fahrt
    const need = Math.min(seats, g.readyTroops().reduce((n, t) => n + SHIPYARD.seats[t.kind], 0));
    const voyage = formatDuration(g.voyageMs(p.id, need) / 1000);
    const facts: string[] = [];
    if (p.leader) facts.push(`<span>Herrscher</span><b>${p.leader}</b>`);
    const mood = g.mood(p.id);
    if (mood) {
      const next = p.trade ? g.tradesToNextMood(p.id) : null;
      const more = next ? `<small> · noch ${next} ${next === 1 ? 'Handelsfahrt' : 'Handelsfahrten'} bis ${mood === 'feindselig' ? 'misstrauisch' : 'freundlich'}</small>` : '';
      facts.push(`<span>Haltung</span><b><span class="mood ${mood}">${MOOD_NAMES[mood]}</span>${more}</b>`);
    }
    facts.push(`<span>Schwierigkeit</span><b>${difficultyHtml(isTarget(p) ? p.difficulty : 1)}</b>`);
    facts.push(`<span>Seeweg</span><b>${icon('ship', '#5C4632', undefined, 14)} ${voyage} je Richtung</b>`);
    const kinds = home.map((sh) => SHIPS[sh.kind].name);
    facts.push(`<span>Im Hafen</span><b>${home.length ? `${kinds.join(', ')} · ${seats} Plätze` : 'kein Schiff'}</b>`);
    if (won) {
      facts.push(`<span>Zustand</span><b class="won">${icon('flag', '#3F7A3A', undefined, 14)} Besiegt</b>`);
    } else if (isTarget(p)) {
      facts.push(`<span>Verteidiger</span><b>${defenseText(p)}</b>`);
      facts.push(`<span>Beute</span><b class="loot">${lootHtml(p.loot)}</b>`);
      facts.push(`<span>Erfahrung</span><b>+${battleXp(p, true, 0).win} EP, +${BATTLE.xpSlain} je Verteidiger</b>`);
      facts.push(`<span>Proviant</span><b>${SEA.food} Nahrung je Soldat</b>`);
    }
    const spoils = g.spoilsAt(p.id).length ? g.spoilsTotal(p.id) : null;
    if (spoils) facts.push(`<span>Liegt bereit</span><b class="loot">${lootHtml(spoils)}</b>`);
    const more = [
      'Händler aus dem Hafen haben dir von dieser Stadt erzählt. Deine Schiffe bringen die Truppen hin, der Kampf beginnt bei der Ankunft. Danach segeln die Überlebenden heim.',
      `Eine ${SHIPS.knarr.name} hat ${SHIPS.knarr.seats} Plätze, ein ${SHIPS.langschiff.name} ${SHIPS.langschiff.seats}. Ein Reiter braucht ${SHIPYARD.seats.reiter} Plätze.`,
      p.trade
        ? `Auf einer Handelsfahrt fährt niemand zum Kämpfen mit. Eine ${SHIPS.knarr.name} lädt ${SHIPS.knarr.cargo} Waren, ein ${SHIPS.langschiff.name} ${SHIPS.langschiff.cargo}. Mit jeder Fahrt wird die Stadt freundlicher: Sie zahlt mehr und verkauft dir mehr. Greifst du sie an, ist sie dir feindselig.`
        : '',
    ].filter(Boolean);
    const out = [lead(facts, more.map((m) => `<p>${m}</p>`).join(''))];
    // Flotte unterwegs zu dieser Stadt oder auf dem Heimweg von hier
    const f = s.fleet;
    const phase = g.fleetPhase(now);
    if (f?.place === p.id && phase !== 'home') {
      const left = g.fleetRemainingMs(now);
      const who = f.trade ? 'Deine Handelsschiffe segeln' : 'Deine Flotte segelt';
      const there = f.trade ? 'Deine Händler handeln gerade hier' : 'Deine Truppen sind gelandet und kämpfen';
      const what = phase === 'out' ? `${who} hierher · noch ${formatClock(left)}` : phase === 'there' ? there : `${who} heim · noch ${formatClock(left)}`;
      const share = phase === 'there' ? 1 : f.sail ? 1 - left / f.sail : 1;
      out.push(`<div class="stat">${icon('ship', '#5C4632')} ${what}</div>` + (phase === 'there' ? '' : `<div class="pbar"><i style="width:${Math.round(share * 100)}%"></i></div>`));
    }
    // Handeln oder Angreifen
    const b = s.battle;
    const landed = b?.place === p.id && now >= b.start;
    if (p.trade) {
      const tab = (id: 'trade' | 'attack', sym: 'gold' | 'sword', label: string) =>
        `<button type="button" role="tab" data-tab="${id}" aria-selected="${this.seaTab === id}">${icon(sym, this.seaTab === id ? '#2B1D12' : '#5C4632', undefined, 16)}${label}</button>`;
      out.push(`<div class="seg" role="tablist" aria-label="Was du mit ${p.name} vorhast">${tab('trade', 'gold', 'Handeln')}${tab('attack', 'sword', won ? 'Stadt' : 'Angreifen')}</div>`);
      if (this.seaTab === 'trade') {
        out.push(this.tradeHtml(p));
        return out.join('');
      }
    }
    if (won) {
      const note = spoils ? 'Hier liegt noch deine Beute. Sieh dir die Stadt an und tippe sie an, um sie einzusammeln.' : `${p.leader ? `${p.leader} hat sich ergeben. ` : ''}Die Stadt gehört dir, die Beute ist eingesammelt.`;
      out.push(
        `<button type="button" class="btn${spoils ? ' gold' : ''}" id="placeView">${icon(spoils ? 'gold' : 'eye', '#2B1D12')}${spoils ? 'Beute holen' : viewLabel(p)}</button>`,
        `<p class="note">${note}</p>`,
      );
      return out.join('');
    }
    const blocker = g.attackBlocker(p.id);
    const attack = landed
      ? `<button type="button" class="btn gold" id="placeView">${icon('sword', '#2B1D12')}Kampf ansehen</button>`
      : blocker
        ? `<button type="button" class="btn" disabled title="${blocker.long}">${icon('sword', '#D9C8A6')}${blocker.short}</button>`
        : `<button type="button" class="btn gold" id="placeAttack">${icon('ship', '#2B1D12')}Angreifen</button>`;
    const note = landed
      ? 'Deine Truppen kämpfen gerade hier.'
      : spoils
        ? 'Nach deinem Sieg liegt hier noch Beute. Sieh dir die Stadt an und tippe sie an, um sie einzusammeln.'
        : blocker && blocker.short !== 'Nicht möglich'
          ? blocker.long
          : '';
    out.push(
      chanceHtml(g, p),
      `<div class="two">` +
        `<button type="button" class="btn${landed ? '' : ' gold'}" id="${landed ? 'placeLook' : 'placeView'}">${icon(spoils && !landed ? 'gold' : 'eye', '#2B1D12')}${spoils && !landed ? 'Beute holen' : viewLabel(p)}</button>` +
        attack +
        `</div>`,
      note ? `<p class="note">${note}</p>` : '',
    );
    return out.join('');
  }

  /** Was sich in der Handelsfahrt einstellen lässt: Höchstmengen (Vorrat, Lager und Ladung der Schiffe) */
  private tradeMax(k: string): number {
    const g = this.game;
    const s = g.state;
    const cargo = g.cargoHome();
    const bundles = Math.floor(this.plan.wood / TRADE.woodBundle);
    if (k === 'furs') return Math.max(0, Math.min(s.res.furs, cargo - bundles));
    if (k === 'wood') return Math.max(0, Math.min(Math.floor(s.res.wood / TRADE.woodBundle), cargo - this.plan.furs)) * TRADE.woodBundle;
    const pr = g.tradePrices(this.id);
    const lux = k as LuxuryKey;
    if (!pr?.goods[lux]) return 0;
    const others = LUXURY_KEYS.filter((o) => o !== lux).reduce((n, o) => n + (this.plan.buy[o] ?? 0), 0);
    return Math.max(0, Math.min(pr.offer, Math.floor(g.capacity(lux) - s.res[lux]), cargo - others));
  }

  /** Pfeil in der Handelsfahrt: Felle in Fünfern, Holz in Bündeln, Waren in Zweiern */
  private step(k: string, d: number): void {
    const size = k === 'furs' ? 5 : k === 'wood' ? TRADE.woodBundle : 2;
    const max = this.tradeMax(k);
    const now = k === 'furs' ? this.plan.furs : k === 'wood' ? this.plan.wood : (this.plan.buy[k as LuxuryKey] ?? 0);
    // Erst auf ein Vielfaches runden, dann weiter
    const next = Math.max(0, Math.min(max, d > 0 ? Math.floor(now / size) * size + size : Math.ceil(now / size) * size - size));
    if (k === 'furs') this.plan.furs = next;
    else if (k === 'wood') this.plan.wood = next;
    else this.plan.buy[k as LuxuryKey] = next;
  }

  /** Handelsfahrt planen: was die Schiffe hinbringen, was sie zurückbringen, und los */
  private tradeHtml(p: PlaceDef): string {
    const g = this.game;
    const s = g.state;
    const pr = g.tradePrices(p.id);
    if (!pr) return '';
    // Was es nicht mehr gibt, fällt aus dem Plan
    const plan = this.plan;
    plan.furs = Math.min(plan.furs, this.tradeMax('furs'));
    plan.wood = Math.min(plan.wood, this.tradeMax('wood'));
    for (const k of LUXURY_KEYS) if (plan.buy[k]) plan.buy[k] = Math.min(plan.buy[k] ?? 0, this.tradeMax(k));
    const row = (k: string, sym: 'furs' | 'wood' | LuxuryKey, title: string, price: string, value: number, unit: string) => {
      const max = this.tradeMax(k);
      return (
        `<div class="vrow"><span class="vn">${icon(sym, 'currentColor', undefined, 20)}<span><b>${title}</b><small>${price}</small></span></span>` +
        `<span class="vstep"><button type="button" class="btn" data-tstep="${k}" data-d="-1" aria-label="${title}: weniger" ${value <= 0 ? 'disabled' : ''}>−</button>` +
        `<b aria-live="polite" aria-label="${value} ${unit}">${value}</b>` +
        `<button type="button" class="btn" data-tstep="${k}" data-d="1" aria-label="${title}: mehr" ${value >= max ? 'disabled' : ''}>+</button></span></div>`
      );
    };
    const rows = [
      `<div class="vh">Verkaufen</div>`,
      row('furs', 'furs', 'Felle', `${pr.furs} Gold je Fell · du hast ${s.res.furs}`, plan.furs, resName('furs', plan.furs)),
      row('wood', 'wood', 'Holz', `${pr.wood} Gold je ${TRADE.woodBundle} Holz · du hast ${Math.floor(s.res.wood)}`, plan.wood, 'Holz'),
    ];
    const goods = LUXURY_KEYS.filter((k) => pr.goods[k]);
    if (goods.length) {
      rows.push(`<div class="vh">Kaufen · je Fahrt bis ${pr.offer}</div>`);
      for (const k of goods) rows.push(row(k, k, RES_NAMES[k], `${pr.goods[k]} Gold je Stück · im Lager ${s.res[k]} / ${g.capacity(k)}`, plan.buy[k] ?? 0, resName(k, plan.buy[k] ?? 0)));
    }
    const q = g.tradeQuote(p.id, plan);
    const bl = g.tradeBlocker(p.id, plan);
    const out = [`<div class="voyage">${rows.join('')}</div>`];
    if (q) {
      const gold = q.net >= 0 ? `+${q.net}` : `−${-q.net}`;
      const ships = q.ships ? q.ships.length : 0;
      out.push(
        `<div class="sum">` +
          `<span class="kv${q.net < 0 ? ' warn' : ''}">${icon('gold', 'currentColor', undefined, 16)}<b>${gold}</b><small>${q.net < 0 ? 'Gold zahlst du gleich' : 'Gold bringen sie mit'}</small></span>` +
          `<span class="kv">${icon('ship', 'currentColor', undefined, 16)}<b>${q.load}/${g.cargoHome()}</b><small>Ladung${ships ? ` · ${ships} ${ships === 1 ? 'Schiff' : 'Schiffe'}` : ''}</small></span>` +
          `<span class="kv">${icon('food', 'currentColor', undefined, 16)}<b>${q.food}</b><small>Proviant</small></span>` +
          `</div>`,
      );
      if (q.sail) out.push(`<p class="note">${icon('clock', '#5C4632', undefined, 14)} ${formatDuration(q.sail / 1000)} hin, ${formatDuration(TRADE.stayMs / 1000)} Handel, ${formatDuration(q.sail / 1000)} zurück.</p>`);
    }
    out.push(
      bl
        ? `<button type="button" class="btn" disabled title="${bl.long}">${icon('ship', '#D9C8A6')}${bl.short}</button>`
        : `<button type="button" class="btn gold" id="tradeGo">${icon('ship', '#2B1D12')}Handelsfahrt starten</button>`,
    );
    if (bl && bl.short !== 'Nichts geladen') out.push(`<p class="note warn">${bl.long}</p>`);
    else if (!bl && (q?.income ?? 0) + (q?.cost ?? 0) < TRADE.minValue) out.push('<p class="note">Für so wenig Ware wird die Stadt nicht freundlicher.</p>');
    return out.join('');
  }

  /** Wildpferde: Wie viele es gibt, ob sie scheu sind, und der Knopf zum Fangen */
  private herdHtml(p: PlaceDef, lead: (facts: string[], more: string) => string): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const n = isHerd(p) ? p.herd : 0;
    const crew = g.catchCrew();
    const bring = g.catchCount(p.id);
    const facts = [
      `<span>Herde</span><b>${icon('horse', '#5C4632', undefined, 14)} ${n} Wildpferde</b>`,
      `<span>Pferdeknechte</span><b>${crew.length ? `${crew.length} im Dorf · ${crew.length === 1 ? 'bringt' : 'bringen'} ${bring} ${bring === 1 ? 'Pferd' : 'Pferde'}` : 'keiner im Dorf'}</b>`,
      `<span>Reise</span><b>${formatDuration(g.catchTripMs(p.id) / 1000)} hin und zurück</b>`,
      `<span>Dein Stall</span><b>${g.stall()?.done ? `${s.horses.length} von ${g.stallCapacity()} Pferden` : 'noch keiner'}</b>`,
      `<span>Proviant</span><b>${HORSES.catchCost.food ?? 0} Nahrung</b>`,
    ];
    const [a, b, c] = HORSES.lead;
    const more =
      `<p>Nur Pferdeknechte fangen Wildpferde. Jeder führt Pferde nach Hause: ein ${JOB_RANKS[0].name} ${a}, ein ${JOB_RANKS[1].name} ${b}, ein ${JOB_RANKS[2].name} ${c}. ` +
      `Mehr, als die Herde hat und im Stall Platz ist, werden es nie. Danach ist die Herde ${formatDuration(HORSES.shyMs / 1000)} scheu.</p>`;
    const out = [lead(facts, more)];
    const trip = s.map.catch;
    if (trip?.place === p.id) {
      const phase = g.catchPhase(now);
      const names = g.catchNames();
      const one = names.length === 1;
      const what = one
        ? phase === 'out' ? 'ist unterwegs hierher' : phase === 'look' ? 'fängt gerade Pferde' : 'bringt die Pferde heim'
        : phase === 'out' ? 'sind unterwegs hierher' : phase === 'look' ? 'fangen gerade Pferde' : 'bringen die Pferde heim';
      const total = g.catchTotalMs();
      const left = g.catchRemainingMs(now);
      out.push(`<div class="stat">${icon('horse', '#5C4632')} ${one ? names[0] : 'Deine Pferdeknechte'} ${what} · noch ${formatClock(left)}</div><div class="pbar"><i style="width:${Math.round((total ? 1 - left / total : 0) * 100)}%"></i></div>`);
    }
    const shy = g.shyUntil(p.id, now);
    if (shy) out.push(`<div class="stat">Die Herde ist scheu · noch ${formatClock(shy - now)}</div>`);
    const bl = g.catchBlocker(p.id);
    out.push(
      bl
        ? `<button type="button" class="btn" disabled title="${bl.long}">${icon('horse', '#D9C8A6')}${bl.short}</button>`
        : `<button type="button" class="btn gold" id="placeCatch">${icon('horse', '#2B1D12')}Pferde fangen</button>`,
    );
    if (bl && ['Braucht einen Stall', 'Stall voll', 'Stall wird gebaut', 'Kein Pferdeknecht', 'Kein Lohn', 'Nicht im Dorf'].includes(bl.short)) out.push(`<p class="note">${bl.long}</p>`);
    return out.join('');
  }
}
