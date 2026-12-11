/*
 * Fenster zu einem Ort der Weltkarte: wer dort lebt, wie stark die Verteidiger sind,
 * was es zu holen gibt und wie gut die Siegchance steht. Von hier aus sieht man sich
 * einen Ort aus der Nähe an, greift ihn an oder schaut einem laufenden Kampf zu.
 */
import { BATTLE, MOOD_NAMES, PLACES, SCOUT, battleXp, isTarget, placeById } from '../game/config';
import { formatDuration } from '../game/format';
import type { Game } from '../game/game';
import { scoutOutMs } from '../game/worldmap';
import { byId } from './dom';
import { icon } from './icons';
import { chanceHtml, defenseText, difficultyHtml, lootHtml, lootText, placeKindText, viewLabel } from './targets';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;

export class PlacePanel {
  private readonly sheet = byId('place');
  private readonly body = byId('placeBody');
  private id = '';
  private key = '';
  private openedAt = 0;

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
      if (t.closest('#placeHome')) {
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
    const raided = g.raidedUntil(p.id);
    const key = [this.id, g.armyPower(), s.army.length, g.isLooted(p.id), g.isCarried(p.id), s.map.known.length, s.level, s.battle?.place, raided && Math.ceil((raided - g.now()) / 60000)].join();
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
    if (isTarget(p)) facts.push(`<span>Schwierigkeit</span><b>${difficultyHtml(p.difficulty)}</b>`);
    facts.push(`<span>Entfernung</span><b>${formatDuration(scoutOutMs(p.x, p.z) / 1000)} zu Fuß</b>`);
    if (isTarget(p)) {
      facts.push(`<span>Verteidiger</span><b>${defenseText(p)}</b>`);
      facts.push(`<span>Beute</span><b class="loot">${lootHtml(p.loot)}</b>`);
      facts.push(`<span>Erfahrung</span><b>+${battleXp(p, true, 0).win} EP für den Sieg, dazu ${BATTLE.xpSlain} je besiegtem Verteidiger</b>`);
    }
    out.push(`<div class="facts">${facts.join('')}</div>`);

    if (p.treasure) {
      const what = lootText(p.treasure);
      out.push(
        g.isLooted(p.id)
          ? `<div class="stat">${icon('check', '#5E8F2F')} Dein Kundschafter hat ${what} mitgebracht. Hier ist nichts mehr zu holen.</div>`
          : g.isCarried(p.id)
            ? `<div class="stat">${icon('gold', '#B8861C')} Dein Kundschafter bringt ${what} nach Hause.</div>`
            : `<div class="stat">${icon('gold', '#B8861C')} Hier liegt noch: ${what}. Führt der Weg deines Kundschafters hier vorbei, bringt er es mit.</div>`,
      );
    }

    if (isTarget(p)) {
      const blocker = g.attackBlocker(p.id);
      const here = s.battle?.place === p.id;
      const attack = here
        ? `<button type="button" class="btn gold" id="placeView">${icon('sword', '#2B1D12')}Kampf ansehen</button>`
        : blocker
          ? `<button type="button" class="btn" disabled title="${blocker.long}">${icon('sword', '#D9C8A6')}${blocker.short}</button>`
          : `<button type="button" class="btn gold" id="placeAttack">${icon('sword', '#2B1D12')}Angreifen</button>`;
      const note = here
        ? 'Deine Truppen kämpfen gerade hier. Schau zu, wie es steht.'
        : raided
          ? `Geplündert: In ${formatDuration(Math.ceil((raided - g.now()) / 60000) * 60)} sind Verteidiger und Beute wieder da.`
          : blocker && s.army.length && blocker.short !== 'Nicht möglich'
            ? blocker.long
            : 'Beim Angriff stellst du deine Truppen selbst rund um den Ort auf, dann kämpfen sie von selbst.';
      out.push(
        chanceHtml(g, p),
        `<div class="two">` + `<button type="button" class="btn${here ? '' : ' gold'}" id="${here ? 'placeLook' : 'placeView'}">${icon('eye', '#2B1D12')}${viewLabel(p)}</button>` + attack + `</div>`,
        `<p class="muted">${note}</p>`,
      );
    } else if (!p.treasure) {
      out.push(`<p class="muted">Ein Kundschafter braucht ${SCOUT.cost.food} Nahrung Proviant.</p>`);
    }
    this.body.innerHTML = out.join('');
  }
}
