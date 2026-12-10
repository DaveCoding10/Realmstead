/*
 * Karte unten links, solange man einen fremden Ort aus der Nähe ansieht: Name, Anführer,
 * Schwierigkeit, Beute und Siegchance. Dazu die Namensschilder über dem Anführer und der Beute.
 */
import { isTarget, placeById } from '../game/config';
import type { Game } from '../game/game';
import type { LabelLayer } from '../render/labels';
import type { SiteView } from '../render/siteView';
import { byId } from './dom';
import { icon } from './icons';
import { chanceClass, difficultyHtml, lootHtml, placeKindText } from './targets';

export class SiteCard {
  private readonly el = byId('siteCard');
  private id = '';
  private key = '';

  constructor(
    private readonly game: Game,
    onBack: () => void,
  ) {
    this.el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('#siteBack')) onBack();
    });
  }

  show(id: string): void {
    this.id = id;
    this.key = '';
    this.render();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  render(): void {
    const p = placeById(this.id);
    if (!isTarget(p)) return;
    const g = this.game;
    const key = [this.id, g.armyPower(), g.state.army.length].join();
    if (key === this.key) return;
    this.key = key;
    const percent = g.winPercent(p.id);
    const cls = chanceClass(percent);
    this.el.innerHTML =
      `<div class="sc-h"><h2>${p.name}</h2><span class="sc-pct ${cls}">Siegchance <b>${percent} %</b></span></div>` +
      `<div class="sc-sub">${p.leader ? `<b>${p.leader}</b> · ` : ''}${placeKindText(p)}</div>` +
      `<div class="sc-row">${difficultyHtml(p.difficulty)}<span class="loot" title="Beute bei einem Sieg">${lootHtml(p.loot)}</span></div>` +
      `<div class="chance ${cls}"><div class="vbar"><i style="width:${percent}%"></i></div>` +
      `<div class="ch-sub">${icon('sword', '#5C4632', undefined, 14)} Deine Armee ${g.armyPower()} · Verteidiger ${p.power}</div></div>` +
      `<div class="two">` +
      `<button type="button" class="btn gold" id="siteBack">${icon('map', '#2B1D12')}Zur Karte</button>` +
      `<button type="button" class="btn" disabled title="Kommt mit dem nächsten Update">${icon('sword', '#D9C8A6')}Angreifen <small>bald</small></button>` +
      `</div>`;
  }
}

/** Namensschild über dem Jarl (oder Räuberhauptmann) und ein Zeichen über der Beute */
export function updateSiteLabels(view: SiteView, labels: LabelLayer, id: string): void {
  const p = placeById(id);
  if (!p) return;
  const leader = view.leaderAnchor();
  if (leader && p.leader) labels.set('site-leader', leader, `<b>${p.leader}</b>`, 'leader');
  const loot = view.lootAnchor();
  if (loot) labels.set('site-loot', loot, `${icon('gold', '#B8861C', undefined, 13)}<b>Beute</b>`, 'loot');
}
