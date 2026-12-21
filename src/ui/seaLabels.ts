/*
 * Beschriftungen auf der Seekarte: Namen der fernen Städte mit Kampfkraft oder Zustand,
 * der Heimathafen und die Flotte mit Restzeit.
 */
import { SEA_PLACES, VILLAGE_NAME, placeById } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { LabelLayer } from '../render/labels';
import type { SeaView } from '../render/seaView';
import { icon } from './icons';

export function updateSeaLabels(game: Game, view: SeaView, labels: LabelLayer, now: number): void {
  const fleet = game.state.fleet;
  const phase = game.fleetPhase(now);
  for (const p of SEA_PLACES) {
    const power = p.power ? `<small>${icon('sword', '#5C4632', undefined, 13)}${p.power}</small>` : '';
    const spoils = game.spoilsAt(p.id).length ? `<small class="spoil">${icon('gold', '#B8861C', undefined, 13)}Beute holen</small>` : '';
    const fight = game.state.battle?.place === p.id && now >= game.state.battle.start;
    const coming = fleet?.place === p.id && phase === 'out';
    const state = fight
      ? `<small>${icon('sword', '#9B2C22', undefined, 13)}Kampf</small>`
      : coming
        ? `<small>${icon('ship', '#2F5E8E', undefined, 13)}${fleet?.trade ? 'Händler kommen' : 'Flotte kommt'}</small>`
        : spoils || (game.isConquered(p.id) ? `<small class="won">${icon('flag', '#3F7A3A', undefined, 13)}besiegt</small>` : power);
    labels.set(`sea-${p.id}`, view.labelAnchor(p.id), `<b>${p.name}</b>${state}`, 'place volk');
  }
  labels.set('sea-home', view.labelAnchor('home'), `<b>${VILLAGE_NAME}</b><small>${icon('anchor', '#5C4632', undefined, 13)}Heimathafen</small>`, 'place heimat');
  const at = view.fleetAnchor();
  if (fleet && at && phase !== 'home') {
    const where = placeById(fleet.place)?.name ?? 'der Stadt';
    const there = fleet.trade ? `handelt in ${where}` : `vor ${where}`;
    const what = phase === 'out' ? `nach ${where} · ${formatClock(game.fleetRemainingMs(now))}` : phase === 'back' ? `heimwärts · ${formatClock(game.fleetRemainingMs(now))}` : there;
    const n = fleet.ships.length;
    labels.set('sea-fleet', at, `<b>${n === 1 ? 'Dein Schiff' : `Deine ${n} Schiffe`}</b>${what}`, 'scout');
  }
}
