/*
 * Dorf-Übersicht: alle Bewohner, Soldaten und Pferde auf einen Blick. Wer aufsteigen kann,
 * steht ganz oben und lässt sich gleich hier befördern. „Zeigen“ führt zur Figur im Dorf.
 */
import { HORSE_LEVELS, JOBS, JOB_ORDER, JOB_RANKS, TROOPS, VILLAGE_NAME, WEAPONS, promoteGold, rankName, titleFor, type TroopKind } from '../game/config';
import type { Game } from '../game/game';
import type { HorseData, PersonData, SoldierData } from '../game/types';
import { byId, morph } from './dom';
import { icon, type IconName } from './icons';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;
const INK = '#5C4632';
const TROOP_ICONS: Record<TroopKind, IconName> = { krieger: 'sword', bogner: 'bow', reiter: 'horse' };
const miniBar = (p: number) => `<i class="mbar"><i style="width:${Math.round(p * 100)}%"></i></i>`;

/** Wohin „Zeigen“ führt: zu einer Figur oder, wenn sie drinnen ist, zu ihrem Haus */
export type ShowTarget = { figure: number } | { building: number };

export class Overview {
  private readonly sheet = byId('people');
  private readonly body = byId('peopleBody');
  private key = '';
  private openedAt = 0;

  constructor(
    private readonly game: Game,
    onShow: (t: ShowTarget) => void,
  ) {
    this.sheet.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === this.sheet || t.closest('[data-close]')) this.close();
    });
    this.body.addEventListener('click', (e) => {
      if (performance.now() - this.openedAt < OPEN_GUARD_MS) return;
      const t = e.target as HTMLElement;
      const num = (sel: string, key: string) => Number(t.closest<HTMLElement>(sel)?.dataset[key]);
      if (t.closest('[data-promote]')) {
        this.game.promoteWorker(num('[data-promote]', 'promote'));
        this.render();
      } else if (t.closest('[data-promote-sol]')) {
        this.game.promoteSoldier(num('[data-promote-sol]', 'promoteSol'));
        this.render();
      } else if (t.closest('[data-fig]')) {
        const id = num('[data-fig]', 'fig');
        this.close();
        onShow({ figure: id });
      } else if (t.closest('[data-house]')) {
        const id = num('[data-house]', 'house');
        this.close();
        onShow({ building: id });
      }
    });
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }

  open(): void {
    this.openedAt = performance.now();
    this.key = '';
    this.render();
    this.sheet.hidden = false;
    this.body.scrollTop = 0;
    byId('peopleClose').focus();
  }

  close(): void {
    this.sheet.hidden = true;
  }

  render(): void {
    const g = this.game;
    const s = g.state;
    const ready = g.readyWorkers();
    const readySol = g.readySoldiers();
    const people = s.people.filter((p) => !ready.includes(p)).sort((a, b) => this.personOrder(a) - this.personOrder(b) || a.name.localeCompare(b.name, 'de'));
    const army = s.army.filter((sol) => !readySol.includes(sol)).sort((a, b) => this.troopOrder(a) - this.troopOrder(b) || (a.name ?? '').localeCompare(b.name ?? '', 'de'));
    const horses = [...s.horses].sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'de'));
    const rows = {
      ready: [...ready.map((p) => this.personRow(p, true)), ...readySol.map((sol) => this.soldierRow(sol, true))],
      people: people.map((p) => this.personRow(p, false)),
      army: army.map((sol) => this.soldierRow(sol, false)),
      horses: horses.map((h) => this.horseRow(h)),
    };
    const html = [
      rows.ready.length ? this.group(`Bereit zum Aufstieg (${rows.ready.length})`, rows.ready, 'up') : '',
      this.group(`Bewohner (${s.people.length})`, rows.people, 'people', s.people.length ? '' : 'Noch keine Bewohner.'),
      s.army.length ? this.group(`Soldaten (${s.army.length})`, rows.army, 'sword') : '',
      s.horses.length ? this.group(`Pferde (${s.horses.length})`, rows.horses, 'horse') : '',
    ].join('');
    const key = html + s.res.gold;
    if (key === this.key) return;
    this.key = key;
    // Die Zahlen stehen an den Abschnitten; oben reicht der Name des Dorfes
    byId('peopleSub').textContent = VILLAGE_NAME;
    morph(this.body, html);
  }

  /** Abschnitt mit Überschrift; ohne Einträge steht ein kurzer Satz da */
  private group(title: string, rows: string[], ic: IconName, empty = ''): string {
    const list = rows.length ? `<ul class="roster">${rows.join('')}</ul>` : empty ? `<p class="muted">${empty}</p>` : '';
    return `<section class="ovg"><h3 class="grp">${icon(ic, INK, undefined, 16)}${title}</h3>${list}</section>`;
  }

  /** Berufe in der Reihenfolge des Zunfthauses, Helfer zuletzt; Höhere Stufen zuerst */
  private personOrder(p: PersonData): number {
    const k = p.job;
    return k ? JOB_ORDER.indexOf(k) * 10 - this.game.jobRank(p, k) : 1000;
  }

  private troopOrder(sol: SoldierData): number {
    return ['krieger', 'bogner', 'reiter'].indexOf(sol.kind) * 10 - sol.rank;
  }

  /** Knopf „Zeigen“: zur Figur oder, wenn sie drinnen ist, zu ihrem Haus; leer, wenn sie nicht im Dorf ist */
  private showBtn(name: string, figure: number | undefined, house?: number): string {
    const v = figure === undefined ? undefined : this.game.figure(figure);
    if (v && !v.inside) return `<button type="button" class="btn rel" data-fig="${v.id}" aria-label="${name} im Dorf zeigen" title="Zeigen">${icon('eye', 'currentColor', undefined, 16)}</button>`;
    if (v && house !== undefined && this.game.getBuilding(house)) {
      return `<button type="button" class="btn rel" data-house="${house}" aria-label="Haus von ${name} zeigen" title="Haus zeigen">${icon('home', 'currentColor', undefined, 16)}</button>`;
    }
    return '';
  }

  private personRow(p: PersonData, ready: boolean): string {
    const g = this.game;
    const k = p.job;
    const v = g.villagers.find((w) => w.person === p.id) ?? g.leavers.find((w) => w.person === p.id);
    const r = k ? g.jobRank(p, k) : 0;
    const title = k ? `${titleFor(JOBS[k].name, p.f)} · ${titleFor(JOB_RANKS[r].name, p.f)}` : titleFor('Helfer', p.f);
    const trip = g.onTrip(p.id);
    const doing = p.away ? 'vor Hunger fortgezogen' : trip === 'scout' ? 'erkundet die Weltkarte' : trip === 'catch' ? 'fängt Wildpferde' : v ? (g.figureInfo(v.id)?.doing ?? '') : '';
    const dot = k ? `<i class="jd ${k}"></i>` : '<i class="jd helfer"></i>';
    let end = '';
    let bar = '';
    if (ready && k) {
      const next = JOB_RANKS[r + 1];
      const bl = g.promoteWorkerBlocker(p);
      const gold = promoteGold('job', r + 1);
      const to = titleFor(next.name, p.f);
      end =
        `<button type="button" class="btn upb" data-promote="${p.id}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${p.name} wird ${to} für ${gold} Gold">` +
        `${icon('up', 'currentColor', undefined, 16)}${gold}${icon('gold', 'currentColor', undefined, 14)}</button>`;
      return `<li class="ready">${dot}<span class="rn"><b>${p.name}</b><small>${title} → ${to}</small></span>${end}</li>`;
    }
    if (k && JOB_RANKS[r + 1]) bar = miniBar(g.jobProgress(p, k));
    end = this.showBtn(p.name, v?.id, p.house);
    return `<li${p.away || trip ? ' class="off"' : ''}>${dot}<span class="rn"><b>${p.name}</b><small>${[title, doing].filter(Boolean).join(' · ')}</small>${bar}</span>${end}</li>`;
  }

  private soldierRow(sol: SoldierData, ready: boolean): string {
    const g = this.game;
    const rank = titleFor(rankName(sol.kind, sol.rank).name, sol.f);
    const name = sol.name ?? rank;
    const horse = g.horseOf(sol.id);
    const kind = titleFor(TROOPS[sol.kind].name, sol.f);
    const ic = icon(TROOP_ICONS[sol.kind], INK, TROOPS[sol.kind].name, 20);
    if (ready) {
      const bl = g.promoteSoldierBlocker(sol);
      const gold = promoteGold('troop', sol.rank + 1);
      const to = titleFor(rankName(sol.kind, sol.rank + 1).name, sol.f);
      const end = g.inBattle(sol.id)
        ? `<em class="tag">${g.awayWord(sol.id)}</em>`
        : g.inRaid(sol.id)
          ? '<em class="tag">verteidigt</em>'
          : `<button type="button" class="btn upb" data-promote-sol="${sol.id}" ${bl ? `disabled title="${bl.long}"` : ''} aria-label="${name} befördern: ${to} für ${gold} Gold">` +
          `${icon('up', 'currentColor', undefined, 16)}${gold}${icon('gold', 'currentColor', undefined, 14)}</button>`;
      return `<li class="ready">${ic}<span class="rn"><b>${name}</b><small>${kind} · ${rank} → ${to}</small></span>${end}</li>`;
    }
    const v = g.soldiers.find((w) => w.soldier === sol.id);
    const fight = g.inBattle(sol.id) || g.inRaid(sol.id);
    const doing = g.inRaid(sol.id) ? 'verteidigt das Dorf' : fight ? g.awayWord(sol.id) : v ? (g.figureInfo(v.id)?.doing ?? '') : 'in der Kaserne';
    const weapon = sol.weapon ? `mit ${WEAPONS[sol.kind].single}` : '';
    const sub = [kind, sol.name ? rank : '', weapon, horse ? `auf ${horse.name}` : '', doing].filter(Boolean).join(' · ');
    const bar = TROOPS[sol.kind].ranks[sol.rank + 1] ? miniBar(g.drillProgress(sol)) : '';
    const end = fight ? '' : this.showBtn(name, v?.id);
    return `<li${fight ? ' class="off"' : ''}>${ic}<span class="rn"><b>${name}</b><small>${sub}</small>${bar}</span>${end}</li>`;
  }

  private horseRow(h: HorseData): string {
    const g = this.game;
    const lvl = HORSE_LEVELS[h.level - 1] ?? HORSE_LEVELS[0];
    const rider = h.rider === undefined ? undefined : g.state.army.find((a) => a.id === h.rider);
    const scout = g.state.map.scout?.horse === h.id;
    const back = !scout && g.horseOut(h.id);
    const where = scout
      ? `mit ${g.scoutName() ?? 'dem Kundschafter'} unterwegs`
      : back
        ? 'kommt zurück in den Stall'
        : rider
          ? `${titleFor('Reiter', rider.f)}: ${rider.name ?? '?'}${g.inBattle(rider.id) ? ` · ${g.awayWord(rider.id)}` : ''}`
          : 'im Stall';
    return `<li${scout ? ' class="off"' : ''}>${icon('horse', INK, lvl.name, 20)}<span class="rn"><b>${h.name}</b><small>${lvl.name} · ${where}</small></span></li>`;
  }
}
