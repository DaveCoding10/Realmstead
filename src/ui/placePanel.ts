/*
 * Fenster zu einem Ort der Weltkarte: wer dort lebt, wie stark die Verteidiger sind
 * und was es zu holen gibt. Angreifen kommt mit dem nächsten Update.
 */
import { KIND_NAMES, MOOD_NAMES, PLACES, RES_NAMES, SCOUT, placeById, type PlaceDef } from '../game/config';
import { formatDuration } from '../game/format';
import type { Game } from '../game/game';
import type { Cost, ResKey } from '../game/types';
import { scoutOutMs } from '../game/worldmap';
import { byId } from './dom';
import { icon } from './icons';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;

const lootText = (c: Cost): string =>
  (Object.keys(c) as ResKey[])
    .map((k) => `${c[k]} ${RES_NAMES[k]}`)
    .join(' · ');

/** Untertitel: Art des Ortes */
export function placeKindText(p: PlaceDef): string {
  return p.kind === 'volk' && p.people ? `Volk der ${p.people}` : KIND_NAMES[p.kind];
}

/** Wie die eigene Armee gegen die Verteidiger steht */
function strengthText(own: number, enemy: number): { text: string; cls: string } {
  if (!own) return { text: 'Du hast noch keine Soldaten. Bilde in der Kaserne welche aus.', cls: 'bad' };
  const r = own / enemy;
  if (r >= 1.5) return { text: 'Deine Armee ist deutlich stärker.', cls: 'good' };
  if (r >= 1) return { text: 'Deine Armee ist etwas stärker.', cls: 'good' };
  if (r >= 0.7) return { text: 'Ein knapper Kampf: Deine Armee ist etwas schwächer.', cls: 'mid' };
  return { text: 'Zu stark für deine Armee.', cls: 'bad' };
}

export class PlacePanel {
  private readonly sheet = byId('place');
  private readonly body = byId('placeBody');
  private id = '';
  private key = '';
  private openedAt = 0;

  constructor(
    private readonly game: Game,
    onHome: () => void,
    private readonly onClose: () => void = () => {},
  ) {
    this.sheet.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === this.sheet || t.closest('[data-close]')) this.close();
    });
    this.body.addEventListener('click', (e) => {
      if (performance.now() - this.openedAt < OPEN_GUARD_MS) return;
      if ((e.target as HTMLElement).closest('#placeHome')) {
        this.close();
        onHome();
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
    const key = [this.id, g.armyPower(), s.army.length, g.isLooted(p.id), g.isCarried(p.id), s.map.known.length, s.level].join();
    if (key === this.key) return;
    this.key = key;
    byId('placeT').textContent = p.name;
    byId('placeKind').textContent = placeKindText(p);
    const out: string[] = [`<p>${p.text}</p>`];

    if (p.kind === 'heimat') {
      const found = PLACES.length - 1;
      out.push(
        `<div class="facts">` +
          `<span>Soldaten</span><b>${s.army.length} · Kampfkraft ${g.armyPower()}</b>` +
          `<span>Entdeckt</span><b>${s.map.known.length} von ${found} Orten</b>` +
          `</div>`,
        `<button type="button" class="btn gold" id="placeHome">${icon('home', '#2B1D12')}Ins Dorf</button>`,
      );
      this.body.innerHTML = out.join('');
      return;
    }

    const facts: string[] = [];
    if (p.leader) facts.push(`<span>Anführer</span><b>${p.leader}</b>`);
    if (p.mood) facts.push(`<span>Haltung</span><b class="mood ${p.mood}">${MOOD_NAMES[p.mood]}</b>`);
    facts.push(`<span>Entfernung</span><b>${formatDuration(scoutOutMs(p.x, p.z) / 1000)} zu Fuß</b>`);
    out.push(`<div class="facts">${facts.join('')}</div>`);

    if (p.loot) {
      const what = lootText(p.loot);
      out.push(
        g.isLooted(p.id)
          ? `<div class="stat">${icon('check', '#5E8F2F')} Dein Kundschafter hat ${what} mitgebracht. Hier ist nichts mehr zu holen.</div>`
          : g.isCarried(p.id)
            ? `<div class="stat">${icon('gold', '#B8861C')} Dein Kundschafter bringt ${what} nach Hause.</div>`
            : `<div class="stat">${icon('gold', '#B8861C')} Hier liegt noch: ${what}. Führt der Weg deines Kundschafters hier vorbei, bringt er es mit.</div>`,
      );
    }

    if (p.power) {
      const own = g.armyPower();
      const verdict = strengthText(own, p.power);
      const max = Math.max(own, p.power, 1);
      out.push(
        `<div class="versus">` +
          `<span>${icon('sword', '#5C4632')} Verteidiger</span><div class="vbar enemy"><i style="width:${Math.round((p.power / max) * 100)}%"></i></div><b>${p.power}</b>` +
          `<span>${icon('sword', '#5C4632')} Deine Armee</span><div class="vbar own"><i style="width:${Math.round((own / max) * 100)}%"></i></div><b>${own}</b>` +
          `</div>` +
          `<p class="verdict ${verdict.cls}">${verdict.text}</p>`,
        `<button type="button" class="btn" disabled>${icon('sword', '#D9C8A6')}Angreifen</button>`,
        `<p class="muted">Angriffe kommen mit dem nächsten Update. Bis dahin: Bilde Soldaten aus und lass sie auf dem Übungsplatz üben.</p>`,
      );
    } else if (!p.loot) {
      out.push(`<p class="muted">Ein Kundschafter braucht ${SCOUT.cost.food} Nahrung Proviant.</p>`);
    }
    this.body.innerHTML = out.join('');
  }
}
