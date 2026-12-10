/*
 * Welche Beschriftungen über der Welt schweben: Baustellen und Aufwertungen
 * mit Restzeit, reife Felder, fertiges Brot, die Ausbildung in der Kaserne und der
 * Fortschritt der Bewohner bei der Arbeit und der Soldaten beim Üben.
 */
import { BUILDINGS } from '../game/config';
import { formatClock } from '../game/format';
import type { Game } from '../game/game';
import type { LabelLayer } from '../render/labels';
import { icon } from './icons';

const bar = (p: number) => `<div class="pb"><i style="width:${Math.round(p * 100)}%"></i></div>`;

export function updateWorldLabels(game: Game, labels: LabelLayer, now: number): void {
  for (const b of game.state.buildings) {
    const name = BUILDINGS[b.type].name;
    if (!b.done) {
      labels.set(`b${b.id}`, game.labelAnchor(b), `<b>${name}</b>${formatClock(game.buildRemainingMs(b, now))}${bar(game.buildProgress(b, now))}`);
    } else if (b.up) {
      labels.set(`u${b.id}`, game.labelAnchor(b), `<b>Stufe ${b.level + 1}</b>${formatClock(game.upgradeRemainingMs(b, now))}${bar(game.upgradeProgress(b, now))}`);
    } else if (b.type === 'feld' && game.fieldProgress(b, now) >= 1 && !game.isFieldBusy(b.id)) {
      labels.set(`r${b.id}`, game.labelAnchor(b), `${icon('food', '#2B1D12')} Reif · antippen`, 'ripe');
    } else if (game.breadReady(b, now) && !game.isFieldBusy(b.id)) {
      labels.set(`r${b.id}`, game.labelAnchor(b), `${icon('food', '#2B1D12')} Brot fertig · antippen`, 'ripe');
    } else if (b.training) {
      labels.set(`t${b.id}`, game.labelAnchor(b), `<b>Ausbildung</b>${formatClock(game.trainRemainingMs(b, now))}${bar(game.trainProgress(b, now))}`);
    }
  }
  // Fortschritt bei der Arbeit und beim Üben
  for (const v of [...game.villagers, ...game.soldiers]) {
    if (game.isWorking(v)) labels.set(`w${v.id}`, { x: v.pos.x, y: 0.8, z: v.pos.z }, bar(game.workProgress(v, now)), 'work');
  }
}
