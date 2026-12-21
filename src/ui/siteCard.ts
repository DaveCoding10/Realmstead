/*
 * Karte unten links, solange man einen fremden Ort aus der Nähe ansieht. Sie hat vier Zustände:
 * - Ansehen: Name, Anführer, Schwierigkeit, Beute, Siegchance und „Angreifen“.
 * - Aufstellen: Truppenart wählen, Siegchance der aufgestellten Truppen, „Angreifen!“.
 * - Kampf: Wer noch steht, Zeit, „Überspringen“.
 * - Ergebnis: Sieg oder Niederlage, Beute, Gefallene.
 * Dazu die Namensschilder über dem Anführer und der Beute.
 */
import { BATTLE, SHIPYARD, SIEGE, TROOPS, TROOP_ORDER, battleXp, isSeaPlace, isTarget, placeById, winPercent } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { BattleData, Cost } from '../game/types';
import type { LabelLayer } from '../render/labels';
import type { FightStatus, SiteView } from '../render/siteView';
import type { DeployKind, Deployment } from './deploy';
import { byId } from './dom';
import { icon } from './icons';
import { chanceClass, difficultyHtml, lootHtml, placeKindText } from './targets';

export type CardMode = 'view' | 'deploy' | 'battle' | 'result';

/** Was die Knöpfe der Karte auslösen */
export interface SiteActions {
  /** Zurück zur Weltkarte */
  back(): void;
  /** Ins Dorf */
  home(): void;
  /** Aufstellen beginnen */
  deploy(): void;
  /** Aufstellen abbrechen */
  cancel(): void;
  /** Alle übrigen Truppen aufstellen */
  placeAll(): void;
  /** Angriff mit den aufgestellten Truppen */
  launch(): void;
  /** Kampf überspringen */
  skip(): void;
  /** Truppenart zum Aufstellen wählen */
  pick(kind: DeployKind): void;
}

/** Ausgang eines Kampfes für die Ergebnis-Karte */
export interface FightResult {
  battle: BattleData;
  loot: Cost;
  xp: number;
}

export class SiteCard {
  private readonly el = byId('siteCard');
  /** Inhalt und Knöpfe getrennt: Die Knöpfe werden nur neu gezeichnet, wenn sie sich ändern */
  private readonly info = document.createElement('div');
  private readonly buttons = document.createElement('div');
  private id = '';
  private html = ['', ''];
  mode: CardMode = 'view';
  /** Plan beim Aufstellen */
  deployment: Deployment | null = null;
  /** Stand des Kampfes (aus der Ansicht) */
  status: FightStatus | null = null;
  result: FightResult | null = null;

  constructor(
    private readonly game: Game,
    actions: SiteActions,
  ) {
    this.info.className = 'sc-part';
    this.buttons.className = 'sc-part';
    this.el.append(this.info, this.buttons);
    this.el.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn || btn.disabled) return;
      if (btn.id === 'siteBack') actions.back();
      else if (btn.id === 'siteHome') actions.home();
      else if (btn.id === 'siteAttack') actions.deploy();
      else if (btn.id === 'depBack') actions.cancel();
      else if (btn.id === 'depAll') actions.placeAll();
      else if (btn.id === 'depGo') actions.launch();
      else if (btn.id === 'fightSkip') actions.skip();
      else if (btn.dataset.kind) actions.pick(btn.dataset.kind as DeployKind);
      this.render();
    });
  }

  show(id: string, mode: CardMode = 'view'): void {
    this.id = id;
    this.setMode(mode);
    this.el.hidden = false;
  }

  setMode(mode: CardMode): void {
    this.mode = mode;
    this.render();
  }

  hide(): void {
    this.el.hidden = true;
    this.deployment = null;
    this.status = null;
    this.result = null;
  }

  /**
   * Neu zeichnen, aber nur, was sich geändert hat. Die Uhr im Kampf tickt jede Sekunde;
   * würden dabei auch die Knöpfe ersetzt, ginge ein Tippen genau in diesem Moment verloren.
   */
  render(): void {
    const p = placeById(this.id);
    if (!isTarget(p)) return;
    const [info, buttons] = this.mode === 'deploy' ? this.deployHtml() : this.mode === 'battle' ? this.battleHtml() : this.mode === 'result' ? this.resultHtml() : this.viewHtml();
    if (info !== this.html[0]) this.info.innerHTML = info;
    if (buttons !== this.html[1]) this.buttons.innerHTML = buttons;
    this.html = [info, buttons];
  }

  /** Ansehen: alles über den Ort und der Knopf zum Angreifen */
  private viewHtml(): [string, string] {
    const g = this.game;
    const p = placeById(this.id);
    if (!isTarget(p)) return ['', ''];
    const spoils = g.spoilsAt(p.id).length ? lootHtml(g.spoilsTotal(p.id)) : '';
    const spoilNote = `<p class="sc-note spoil">Hier liegt noch deine Beute: <span class="loot">${spoils}</span> Tippe die Säcke und Haufen an, um sie einzusammeln.</p>`;
    if (g.isConquered(p.id)) {
      // Besiegt: keine Siegchance und kein Angriff mehr, nur noch die Beute, falls etwas liegt
      return [
        `<div class="sc-h"><h2>${p.name}</h2><span class="sc-pct good">${icon('flag', '#3F7A3A', undefined, 15)}<b>Besiegt</b></span></div>` +
          `<div class="sc-sub">${p.leader ? `<b>${p.leader}</b> · ` : ''}${placeKindText(p)}</div>` +
          (spoils ? spoilNote : `<p class="sc-note">${p.leader ? `${p.leader} ist geschlagen. ` : ''}Hier wehrt sich niemand mehr, und die Beute ist eingesammelt.</p>`),
        `<div class="two">` +
          `<button type="button" class="btn gold" id="siteBack">${icon(isSeaPlace(p) ? 'ship' : 'map', '#2B1D12')}Zur Karte</button>` +
          `<button type="button" class="btn" id="siteHome">${icon('home', '#2B1D12')}Ins Dorf</button>` +
          `</div>`,
      ];
    }
    const percent = g.winPercent(p.id);
    const cls = chanceClass(percent);
    const blocker = g.attackBlocker(p.id);
    const note = spoils
      ? spoilNote
      : blocker && blocker.short !== 'Nicht möglich'
        ? `<p class="sc-note">${blocker.long}</p>`
        : '';
    return [
      `<div class="sc-h"><h2>${p.name}</h2><span class="sc-pct ${cls}">Siegchance <b>${percent} %</b></span></div>` +
        `<div class="sc-sub">${p.leader ? `<b>${p.leader}</b> · ` : ''}${placeKindText(p)}</div>` +
        `<div class="sc-row">${difficultyHtml(p.difficulty)}<span class="loot" title="Beute bei einem Sieg">${lootHtml(p.loot)}<span class="xp" title="Erfahrung bei einem Sieg, dazu ${BATTLE.xpSlain} EP für jeden besiegten Verteidiger">+${battleXp(p, true, 0).win} EP</span></span></div>` +
        `<div class="chance ${cls}"><div class="vbar"><i style="width:${percent}%"></i></div>` +
        `<div class="ch-sub">${icon('sword', '#5C4632', undefined, 14)} Deine Armee ${g.armyPower()} · Verteidiger ${p.power}</div></div>` +
        note,
      `<div class="two">` +
      `<button type="button" class="btn" id="siteBack">${icon(isSeaPlace(p) ? 'ship' : 'map', '#2B1D12')}Zur Karte</button>` +
      (blocker
        ? `<button type="button" class="btn" disabled title="${blocker.long}">${icon('sword', '#D9C8A6')}${blocker.short}</button>`
        : `<button type="button" class="btn gold" id="siteAttack">${icon('sword', '#2B1D12')}Angreifen</button>`) +
        `</div>`,
    ];
  }

  /** Aufstellen: Truppenart, Siegchance der Aufgestellten und los */
  private deployHtml(): [string, string] {
    const d = this.deployment;
    const p = placeById(this.id);
    if (!d || !isTarget(p)) return ['', ''];
    const placed = d.placed.length;
    const left = TROOP_ORDER.reduce((n, k) => n + d.left(k), 0);
    // Übers Meer: Wer nicht mehr an Bord passt, bleibt daheim
    const fit = TROOP_ORDER.some((k) => d.left(k) > 0 && d.fits(k));
    const percent = placed ? winPercent(d.power(), p.power) : 0;
    const cls = chanceClass(percent);
    // Nur Truppenarten, die es gibt (Krieger immer, damit die Leiste nicht leer ist)
    const kinds = TROOP_ORDER.filter((kind) => kind === 'krieger' || d.total(kind) > 0);
    let chips = kinds.map((kind) => {
      const total = d.total(kind);
      const on = d.kind === kind && total > 0;
      const sym = kind === 'bogner' ? 'bow' : kind === 'reiter' ? 'horse' : 'sword';
      return (
        `<button type="button" class="chip${on ? ' on' : ''}" data-kind="${kind}" aria-pressed="${on}" ${total ? '' : 'disabled'} ` +
        `aria-label="${TROOPS[kind].plural}: noch ${d.left(kind)} von ${total}">${icon(sym, on ? '#2B1D12' : '#5C4632', undefined, 16)}${TROOPS[kind].plural}<b>${d.left(kind)}</b></button>`
      );
    }).join('');
    // Belagerungsgerät: nur gegen Orte mit Mauer, und nur, was im Dorf bereitsteht
    for (const k of ['leiter', 'rammbock'] as const) {
      if (!d.gear(k)) continue;
      const n = d.available(k);
      const on = d.kind === k && n > 0;
      const name = k === 'leiter' ? 'Leitern' : n === 1 ? SIEGE.rammbock.name : SIEGE.rammbock.plural;
      const label = k === 'leiter' ? `Krieger mit Sturmleiter: noch ${n}` : `Rammböcke: noch ${n} von ${d.gear(k)}`;
      chips +=
        `<button type="button" class="chip gear${on ? ' on' : ''}" data-kind="${k}" aria-pressed="${on}" ${n ? '' : 'disabled'} aria-label="${label}">` +
        `${icon(k === 'leiter' ? 'ladder' : 'ram', on ? '#2B1D12' : '#5C4632', undefined, 16)}${name}<b>${n}</b></button>`;
    }
    const gearHint =
      d.kind === 'rammbock'
        ? ' Der Rammbock rollt zur Mauer und schlägt ein Loch hinein.'
        : d.kind === 'leiter'
          ? ' Ein Krieger nimmt eine Sturmleiter mit und klettert über die Mauer.'
          : '';
    const hint = !placed && !d.rams.length
      ? (d.bySea
          ? `Tippe auf die helle Fläche, dort gehen deine Truppen an Land. An Bord ist Platz für ${d.seats}, ein Reiter braucht ${SHIPYARD.seats.reiter}.`
          : 'Tippe auf die helle Fläche rund um den Ort, dort stellen sich deine Truppen auf. Du kannst von jeder Seite angreifen.') +
        (d.walled && !d.gear('leiter') && !d.gear('rammbock') && this.game.harbor()?.done ? ' Gegen Mauern helfen Rammbock und Sturmleitern aus dem Hafen.' : gearHint)
      : left && !fit
        ? 'Die Schiffe sind voll. Wer nicht an Bord passt, bleibt daheim. Tippe auf eine Figur, um sie zurückzunehmen.'
        : left
          ? `Tippe auf eine Figur, um sie zurückzunehmen.${gearHint}`
          : 'Alle Truppen stehen bereit. Tippe auf eine Figur, um sie zurückzunehmen.';
    const seats = d.bySea
      ? `<div class="sc-seats${left && !fit ? ' full' : ''}">${icon('ship', '#5C4632', undefined, 15)} Plätze an Bord <b>${d.used()} / ${d.seats}</b></div>`
      : '';
    return [
      `<div class="sc-h"><h2>Aufstellen</h2><span class="sc-pct ${placed ? cls : ''}">Siegchance <b>${placed ? `${percent} %` : '–'}</b></span></div>` +
        `<div class="chips" role="group" aria-label="Truppenart zum Aufstellen">${chips}</div>` +
        seats +
        `<p class="sc-note">${hint}</p>`,
      `<div class="three">` +
      `<button type="button" class="btn" id="depBack">Zurück</button>` +
      `<button type="button" class="btn" id="depAll" ${left && fit ? '' : 'disabled'}>Alle aufstellen</button>` +
        `<button type="button" class="btn gold" id="depGo" ${placed ? '' : 'disabled'}>${icon('sword', placed ? '#2B1D12' : '#D9C8A6')}Angreifen!</button>` +
        `</div>`,
    ];
  }

  /** Kampf: wer noch steht und wie lange es schon dauert */
  private battleHtml(): [string, string] {
    const p = placeById(this.id);
    const s = this.status;
    if (!p) return ['', ''];
    const time = formatClock((s?.seconds ?? 0) * 1000);
    const ownShare = s && s.ownTotal ? s.own / s.ownTotal : 1;
    const foeShare = s && s.foesTotal + s.towersTotal ? (s.foes + s.towers) / (s.foesTotal + s.towersTotal) : 1;
    return [
      `<div class="sc-h"><h2>Kampf um ${p.name}</h2><span class="sc-time" aria-label="Kampfdauer">${time}</span></div>` +
      `<div class="fight">` +
      `<span class="own">Deine Truppen <b>${s ? `${s.own} / ${s.ownTotal}` : '…'}</b></span>` +
      `<span class="foe">Verteidiger <b>${s ? `${s.foes} / ${s.foesTotal}` : '…'}</b></span>` +
      (s?.towersTotal ? `<span class="foe">Türme <b>${s.towers} / ${s.towersTotal}</b></span>` : '') +
      `</div>` +
      `<div class="duel" aria-hidden="true"><i class="own" style="width:${Math.round(ownShare * 50)}%"></i><i class="foe" style="width:${Math.round(foeShare * 50)}%"></i></div>` +
      `<p class="sc-note">${s?.done ? 'Der Kampf ist entschieden …' : 'Deine Truppen kämpfen von selbst. Wer fällt, kommt nicht zurück.'}</p>`,
      `<div class="two">` +
        `<button type="button" class="btn" id="siteBack">${icon(isSeaPlace(p) ? 'ship' : 'map', '#2B1D12')}Zur Karte</button>` +
        `<button type="button" class="btn gold" id="fightSkip">Überspringen</button>` +
        `</div>`,
    ];
  }

  /** Ergebnis: Sieg oder Niederlage, Beute, Gefallene, Erfahrung */
  private resultHtml(): [string, string] {
    const r = this.result;
    const p = placeById(this.id);
    if (!r || !p) return ['', ''];
    const b = r.battle;
    const fallenText = TROOP_ORDER.map((kind) => {
      const n = b.troops.filter((t) => t.kind === kind && b.fallen.includes(t.soldier)).length;
      return n ? `${n} ${n === 1 ? TROOPS[kind].name : TROOPS[kind].plural}` : '';
    })
      .filter(Boolean)
      .join(' und ');
    const fallen = !b.fallen.length
      ? 'Keiner deiner Soldaten ist gefallen.'
      : b.fallen.length === b.troops.length
        ? `Keiner hat überlebt: ${fallenText} sind gefallen.`
        : `Gefallen: ${fallenText}. Sie kehren nicht zurück.`;
    const slain = b.slain === 1 ? '1 Verteidiger besiegt.' : `${b.slain} Verteidiger besiegt.`;
    const leader = p.leader && b.won ? ` ${p.leader} ist geschlagen.` : '';
    const xp = isTarget(p) ? battleXp(p, b.won, b.slain) : { win: 0, slain: 0, total: r.xp };
    const parts = [xp.win ? `${xp.win} für den Sieg` : '', xp.slain ? `${xp.slain} für ${b.slain} besiegte Verteidiger` : ''].filter(Boolean);
    // Belagerungsgerät: Löcher in der Mauer, und ob der Rammbock heil heimkommt
    const rams = b.rams?.length ?? 0;
    const back = Math.min(rams, b.ramsLeft ?? 0);
    const holes = b.holes ?? 0;
    const ladders = b.troops.filter((t) => t.ladder).length;
    const nobody = b.fallen.length === b.troops.length;
    const gear = [
      holes ? `${holes === 1 ? 'Ein Loch' : `${holes} Löcher`} in der Mauer.` : '',
      !rams ? '' : nobody ? (rams === 1 ? 'Ohne deine Leute bleibt der Rammbock beim Feind.' : 'Ohne deine Leute bleiben die Rammböcke beim Feind.') : back === rams ? (rams === 1 ? 'Der Rammbock kommt wieder mit.' : 'Die Rammböcke kommen wieder mit.') : back ? `${rams - back} Rammbock zerbrochen, einer kommt wieder mit.` : rams === 1 ? 'Der Rammbock ist zerbrochen.' : 'Die Rammböcke sind zerbrochen.',
      ladders ? (ladders === 1 ? 'Die Sturmleiter bleibt an der Mauer.' : `${ladders} Sturmleitern bleiben an der Mauer.`) : '',
    ].filter(Boolean);
    const gearRow = gear.length ? `<p class="sc-note">${icon('ram', '#5C4632', undefined, 14)} ${gear.join(' ')}</p>` : '';
    const xpRow = r.xp ? `<div class="sc-row"><span>Erfahrung</span><span class="xp-got"><b>+${r.xp} EP</b>${parts.length > 1 ? `<small>${parts.join(' · ')}</small>` : ''}</span></div>` : '';
    return [
      `<div class="sc-h"><h2 class="${b.won ? 'win' : 'loss'}">${b.won ? 'Sieg!' : 'Niederlage'}</h2><span class="sc-pct">${p.name}</span></div>` +
      (b.won
        ? `<div class="sc-row"><span>Beute</span><span class="loot">${lootHtml(r.loot)}</span></div>` +
          `<p class="sc-note spoil">${this.game.spoilsAt(p.id).length ? 'Die Beute liegt im Ort. Tippe die Säcke und Haufen an, um sie einzusammeln.' : 'Alles eingesammelt und im Lager.'}</p>`
        : `<p class="sc-note">Deine Truppen konnten ${p.name} nicht einnehmen.${b.fallen.length < b.troops.length ? ' Die Überlebenden kehren heim.' : ''}</p>`) +
      xpRow +
      `<p class="sc-note">${slain}${leader} ${fallen}</p>` +
      gearRow,
      `<div class="two">` +
        `<button type="button" class="btn gold" id="siteBack">${icon(isSeaPlace(p) ? 'ship' : 'map', '#2B1D12')}Zur Karte</button>` +
        `<button type="button" class="btn" id="siteHome">${icon('home', '#2B1D12')}Ins Dorf</button>` +
        `</div>`,
    ];
  }
}

/** Namensschild über dem Jarl (oder Räuberhauptmann) und ein Zeichen über der Beute */
export function updateSiteLabels(view: SiteView, labels: LabelLayer, id: string, conquered = false): void {
  const p = placeById(id);
  if (!p) return;
  const leader = view.leaderAnchor();
  if (leader && p.leader) labels.set('site-leader', leader, `<b>${p.leader}</b>`, 'leader');
  // Liegt nach einem Sieg Beute herum, zeigt das Schild darauf; sonst steht es über dem Lager.
  // Ist der Ort besiegt, gibt es dort nichts mehr zu holen: dann kein Schild über dem Lager
  const spoil = view.spoilAnchor();
  const loot = view.lootAnchor();
  if (spoil) labels.set('site-spoils', spoil, `${icon('gold', '#B8861C', undefined, 13)}<b>Einsammeln</b>`, 'loot');
  else if (loot && !conquered) labels.set('site-loot', loot, `${icon('gold', '#B8861C', undefined, 13)}<b>Beute</b>`, 'loot');
}
