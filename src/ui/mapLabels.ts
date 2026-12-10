/*
 * Beschriftungen auf der Weltkarte: Namen der entdeckten Orte und der Kundschafter mit Restzeit.
 */
import { PLACES } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { LabelLayer } from '../render/labels';
import type { MapView } from '../render/mapView';
import { icon } from './icons';

export function updateMapLabels(game: Game, view: MapView, labels: LabelLayer, now: number): void {
  for (const p of PLACES) {
    if (!game.isKnown(p.id)) continue;
    const power = p.power ? `<small>${icon('sword', '#5C4632', undefined, 13)}${p.power}</small>` : '';
    const loot = p.treasure && !game.isLooted(p.id) ? `<small>${icon('gold', '#B8861C', undefined, 13)}</small>` : '';
    // Laufender Kampf oder geplündert: statt der Kampfkraft
    const state = game.state.battle?.place === p.id ? `<small>${icon('sword', '#9B2C22', undefined, 13)}Kampf</small>` : game.raidedUntil(p.id, now) ? '<small>geplündert</small>' : power;
    labels.set(`place-${p.id}`, view.labelAnchor(p.id), `<b>${p.name}</b>${state}${loot}`, `place ${p.kind}`);
  }
  const pos = game.scoutPos(now);
  if (pos) {
    const phase = game.scoutPhase(now);
    const what = phase === 'look' ? 'schaut sich um' : phase === 'back' ? 'kehrt heim' : 'unterwegs';
    labels.set('scout', { x: pos.x, y: 1.35, z: pos.z }, `<b>Kundschafter</b>${what} · ${formatClock(game.scoutRemainingMs(now))}`, 'scout');
  }
}
