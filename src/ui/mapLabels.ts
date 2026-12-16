/*
 * Beschriftungen auf der Weltkarte: Namen der entdeckten Orte, der Kundschafter und die
 * Pferdeknechte mit Restzeit.
 */
import { PLACES, isHerd } from '../game/config';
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
    // Laufender Kampf oder besiegt: statt der Kampfkraft
    const herd = isHerd(p) ? (game.shyUntil(p.id, now) ? '<small>scheu</small>' : `<small>${icon('horse', '#5C4632', undefined, 13)}${p.herd}</small>`) : '';
    // Nach einem Sieg liegt dort noch Beute: Das ist wichtiger als „besiegt“
    const spoils = game.spoilsAt(p.id).length ? `<small class="spoil">${icon('gold', '#B8861C', undefined, 13)}Beute holen</small>` : '';
    const state = game.state.battle?.place === p.id ? `<small>${icon('sword', '#9B2C22', undefined, 13)}Kampf</small>` : spoils || (game.isConquered(p.id) ? `<small class="won">${icon('flag', '#3F7A3A', undefined, 13)}besiegt</small>` : power || herd);
    labels.set(`place-${p.id}`, view.labelAnchor(p.id), `<b>${p.name}</b>${state}${loot}`, `place ${p.kind}`);
  }
  const pos = game.scoutPos(now);
  if (pos) {
    const phase = game.scoutPhase(now);
    const what = phase === 'look' ? 'schaut sich um' : phase === 'back' ? 'kehrt heim' : game.scoutMount() ? 'reitet' : 'unterwegs';
    const rides = game.scoutMount() ? icon('horse', '#F3E2C0', 'zu Pferd', 13) : '';
    labels.set('scout', { x: pos.x, y: 1.55, z: pos.z }, `<b>${game.scoutName() ?? 'Kundschafter'}</b>${rides}${what} · ${formatClock(game.scoutRemainingMs(now))}`, 'scout');
  }
  const wr = game.catchPos(now);
  if (wr) {
    const phase = game.catchPhase(now);
    const names = game.catchNames();
    const one = names.length === 1;
    const what = phase === 'look' ? (one ? 'fängt Pferde' : 'fangen Pferde') : phase === 'back' ? (one ? 'kehrt heim' : 'kehren heim') : 'unterwegs';
    labels.set('catch', { x: wr.x, y: 1.35, z: wr.z }, `<b>${one ? names[0] : 'Pferdeknechte'}</b>${what} · ${formatClock(game.catchRemainingMs(now))}`, 'scout');
  }
}
