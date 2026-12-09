/*
 * Welche Beschriftungen über der Welt schweben:
 * Baustellen mit Restzeit, reife Felder und der Arbeitsfortschritt der Bewohner.
 */
import { BUILDINGS } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { LabelLayer } from '../render/labels';
import { icon } from './icons';

const bar = (p: number) => `<div class="pb"><i style="width:${Math.round(p * 100)}%"></i></div>`;

export function updateWorldLabels(game: Game, labels: LabelLayer, now: number): void {
  for (const b of game.state.buildings) {
    if (!b.done) {
      const html = `<b>${BUILDINGS[b.type].name}</b>${formatClock(game.buildRemainingMs(b, now))}${bar(game.buildProgress(b, now))}`;
      labels.set(`b${b.id}`, game.labelAnchor(b), html);
    } else if (b.type === 'feld' && game.fieldProgress(b, now) >= 1 && !game.isFieldBusy(b.id)) {
      labels.set(`r${b.id}`, game.labelAnchor(b), `${icon('food', '#2B1D12')} Reif · antippen`, 'ripe');
    }
  }
  for (const v of game.villagers) {
    if (v.task && !v.dest) labels.set(`w${v.id}`, { x: v.pos.x, y: 0.8, z: v.pos.z }, bar(game.workProgress(v, now)), 'work');
  }
}
