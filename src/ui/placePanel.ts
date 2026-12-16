/*
 * Fenster zu einem Ort der Weltkarte: wer dort lebt, wie stark die Verteidiger sind,
 * was es zu holen gibt und wie gut die Siegchance steht. Von hier aus sieht man sich
 * einen Ort aus der Nähe an, greift ihn an oder schaut einem laufenden Kampf zu.
 */
import { BATTLE, HORSES, JOB_RANKS, MOOD_NAMES, PLACES, SCOUT, battleXp, isHerd, isTarget, placeById, type PlaceDef } from '../game/config';
import { formatClock, formatDuration } from '../game/format';
import type { Game } from '../game/game';
import { scoutOutMs } from '../game/worldmap';
import { byId } from './dom';
import { icon } from './icons';
import { InfoTips } from './info';
import { chanceHtml, defenseText, difficultyHtml, lootHtml, lootText, placeKindText, viewLabel } from './targets';

/** So lange nach dem Öffnen reagieren die Knöpfe noch nicht (gegen versehentliches Tippen) */
const OPEN_GUARD_MS = 350;

export class PlacePanel {
  private readonly sheet = byId('place');
  private readonly body = byId('placeBody');
  private id = '';
  private key = '';
  private openedAt = 0;
  private readonly tips = new InfoTips();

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
      if (this.tips.handle(t)) {
        this.key = '';
        this.render();
      } else if (t.closest('#placeCatch')) {
        this.game.catchHorses(this.id);
        this.key = '';
        this.render();
      } else if (t.closest('#placeHome')) {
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
    if (id !== this.id) this.tips.reset();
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
    const now = g.now();
    const won = g.isConquered(p.id);
    const sec = (ms: number) => Math.ceil(ms / 1000);
    const key = [
      this.id, g.armyPower(), s.army.length, g.isLooted(p.id), g.isCarried(p.id), s.map.known.length, s.level, s.battle?.place, won,
      // Nur ganze Zahlen: Das Fenster wird mit innerHTML neu gezeichnet, Knöpfe sollen stehen bleiben
      this.tips.key, JSON.stringify(g.spoilsTotal(p.id)), s.horses.length, g.stallCapacity(), Math.floor(s.res.food), s.map.catch?.place, g.catchPhase(now), sec(g.catchRemainingMs(now)), sec(Math.max(0, g.shyUntil(p.id, now) - now)),
      g.catchCrew().length, g.catchCount(p.id), g.catchBlocker(p.id)?.short,
    ].join();
    if (key === this.key) return;
    this.key = key;
    byId('placeT').textContent = p.name;
    byId('placeKind').textContent = placeKindText(p);
    // Oben die Fakten, daneben der Info-Knopf für die Beschreibung
    const lead = (facts: string[], more: string) =>
      `<div class="lead"><div class="facts">${facts.join('')}</div>${this.tips.button('p', `Infos: ${p.name}`)}</div>` + this.tips.text('p', `<p>${p.text}</p>${more}`);
    const out: string[] = [];

    if (p.kind === 'heimat') {
      const found = PLACES.length - 1;
      out.push(
        lead([`<span>Soldaten</span><b>${s.army.length} · Kampfkraft ${g.armyPower()}</b>`, `<span>Entdeckt</span><b>${s.map.known.length} von ${found} Orten</b>`], ''),
        `<button type="button" class="btn gold" id="placeHome">${icon('home', '#2B1D12')}Ins Dorf</button>`,
      );
      this.body.innerHTML = out.join('');
      return;
    }
    if (isHerd(p)) {
      this.body.innerHTML = this.herdHtml(p, lead);
      return;
    }

    const facts: string[] = [];
    if (p.leader) facts.push(`<span>Anführer</span><b>${p.leader}</b>`);
    if (p.mood) facts.push(`<span>Haltung</span><b class="mood ${p.mood}">${MOOD_NAMES[p.mood]}</b>`);
    if (isTarget(p)) facts.push(`<span>Schwierigkeit</span><b>${difficultyHtml(p.difficulty)}</b>`);
    facts.push(`<span>Entfernung</span><b>${formatDuration(scoutOutMs(p.x, p.z) / 1000)} zu Fuß</b>`);
    if (isTarget(p) && won) {
      // Besiegt: Niemand wehrt sich mehr, die Beute gab es einmal
      facts.push(`<span>Zustand</span><b class="won">${icon('flag', '#3F7A3A', undefined, 14)} Besiegt</b>`);
      facts.push(`<span>Verteidiger</span><b>keine mehr</b>`);
    } else if (isTarget(p)) {
      facts.push(`<span>Verteidiger</span><b>${defenseText(p)}</b>`);
      facts.push(`<span>Beute</span><b class="loot">${lootHtml(p.loot)}</b>`);
      facts.push(`<span>Erfahrung</span><b>+${battleXp(p, true, 0).win} EP, +${BATTLE.xpSlain} je Verteidiger</b>`);
    }
    const spoils = g.spoilsAt(p.id).length ? g.spoilsTotal(p.id) : null;
    if (spoils) facts.push(`<span>Liegt bereit</span><b class="loot">${lootHtml(spoils)}</b>`);
    if (p.treasure) {
      const what = lootText(p.treasure);
      const where = g.isLooted(p.id) ? ' (geholt)' : g.isCarried(p.id) ? ' (kommt nach Hause)' : '';
      facts.push(`<span>Schatz</span><b>${icon('gold', '#B8861C', undefined, 14)} ${what}${where}</b>`);
    }
    const more = [
      isTarget(p) && won ? `Du hast ${p.name} besiegt. Der Ort bleibt dein, angreifen kannst du ihn nicht noch einmal.` : '',
      isTarget(p) && !won ? 'Beim Angriff stellst du deine Truppen selbst rund um den Ort auf, dann kämpfen sie von selbst.' : '',
      p.treasure && !g.isLooted(p.id) ? 'Führt der Weg deines Kundschafters hier vorbei, bringt er den Schatz mit.' : '',
      !isTarget(p) ? `Ein Kundschafter braucht ${SCOUT.cost.food} Nahrung Proviant.` : '',
    ].filter(Boolean);
    out.push(lead(facts, more.map((m) => `<p>${m}</p>`).join('')));

    if (isTarget(p) && won) {
      const note = spoils
        ? 'Hier liegt noch deine Beute. Sieh dir den Ort an und tippe sie an, um sie einzusammeln.'
        : `${p.leader ? `${p.leader} ist geschlagen. ` : ''}Hier wehrt sich niemand mehr, und die Beute ist eingesammelt.`;
      out.push(
        `<button type="button" class="btn${spoils ? ' gold' : ''}" id="placeView">${icon(spoils ? 'gold' : 'eye', '#2B1D12')}${spoils ? 'Beute holen' : viewLabel(p)}</button>`,
        `<p class="note">${note}</p>`,
      );
    } else if (isTarget(p)) {
      const blocker = g.attackBlocker(p.id);
      const here = s.battle?.place === p.id;
      const attack = here
        ? `<button type="button" class="btn gold" id="placeView">${icon('sword', '#2B1D12')}Kampf ansehen</button>`
        : blocker
          ? `<button type="button" class="btn" disabled title="${blocker.long}">${icon('sword', '#D9C8A6')}${blocker.short}</button>`
          : `<button type="button" class="btn gold" id="placeAttack">${icon('sword', '#2B1D12')}Angreifen</button>`;
      const note = here
        ? 'Deine Truppen kämpfen gerade hier.'
        : spoils
          ? 'Nach deinem Sieg liegt hier noch Beute. Sieh dir den Ort an und tippe sie an, um sie einzusammeln.'
          : blocker && s.army.length && blocker.short !== 'Nicht möglich'
            ? blocker.long
            : '';
      out.push(
        chanceHtml(g, p),
        `<div class="two">` +
          `<button type="button" class="btn${here ? '' : ' gold'}" id="${here ? 'placeLook' : 'placeView'}">${icon(spoils && !here ? 'gold' : 'eye', '#2B1D12')}${spoils && !here ? 'Beute holen' : viewLabel(p)}</button>` +
          attack +
          `</div>`,
        note ? `<p class="note">${note}</p>` : '',
      );
    }
    this.body.innerHTML = out.join('');
  }

  /** Wildpferde: Wie viele es gibt, ob sie scheu sind, und der Knopf zum Fangen */
  private herdHtml(p: PlaceDef, lead: (facts: string[], more: string) => string): string {
    const g = this.game;
    const s = g.state;
    const now = g.now();
    const n = isHerd(p) ? p.herd : 0;
    const crew = g.catchCrew();
    const bring = g.catchCount(p.id);
    const facts = [
      `<span>Herde</span><b>${icon('horse', '#5C4632', undefined, 14)} ${n} Wildpferde</b>`,
      `<span>Pferdeknechte</span><b>${crew.length ? `${crew.length} im Dorf · ${crew.length === 1 ? 'bringt' : 'bringen'} ${bring} ${bring === 1 ? 'Pferd' : 'Pferde'}` : 'keiner im Dorf'}</b>`,
      `<span>Reise</span><b>${formatDuration(g.catchTripMs(p.id) / 1000)} hin und zurück</b>`,
      `<span>Dein Stall</span><b>${g.stall()?.done ? `${s.horses.length} von ${g.stallCapacity()} Pferden` : 'noch keiner'}</b>`,
      `<span>Proviant</span><b>${HORSES.catchCost.food ?? 0} Nahrung</b>`,
    ];
    const [a, b, c] = HORSES.lead;
    const more =
      `<p>Nur Pferdeknechte fangen Wildpferde. Jeder führt Pferde nach Hause: ein ${JOB_RANKS[0].name} ${a}, ein ${JOB_RANKS[1].name} ${b}, ein ${JOB_RANKS[2].name} ${c}. ` +
      `Mehr, als die Herde hat und im Stall Platz ist, werden es nie. Danach ist die Herde ${formatDuration(HORSES.shyMs / 1000)} scheu.</p>`;
    const out = [lead(facts, more)];
    const trip = s.map.catch;
    if (trip?.place === p.id) {
      const phase = g.catchPhase(now);
      const names = g.catchNames();
      const one = names.length === 1;
      const what = one
        ? phase === 'out' ? 'ist unterwegs hierher' : phase === 'look' ? 'fängt gerade Pferde' : 'bringt die Pferde heim'
        : phase === 'out' ? 'sind unterwegs hierher' : phase === 'look' ? 'fangen gerade Pferde' : 'bringen die Pferde heim';
      const total = g.catchTotalMs();
      const left = g.catchRemainingMs(now);
      out.push(`<div class="stat">${icon('horse', '#5C4632')} ${one ? names[0] : 'Deine Pferdeknechte'} ${what} · noch ${formatClock(left)}</div><div class="pbar"><i style="width:${Math.round((total ? 1 - left / total : 0) * 100)}%"></i></div>`);
    }
    const shy = g.shyUntil(p.id, now);
    if (shy) out.push(`<div class="stat">Die Herde ist scheu · noch ${formatClock(shy - now)}</div>`);
    const bl = g.catchBlocker(p.id);
    out.push(
      bl
        ? `<button type="button" class="btn" disabled title="${bl.long}">${icon('horse', '#D9C8A6')}${bl.short}</button>`
        : `<button type="button" class="btn gold" id="placeCatch">${icon('horse', '#2B1D12')}Pferde fangen</button>`,
    );
    if (bl && ['Braucht einen Stall', 'Stall voll', 'Stall wird gebaut', 'Kein Pferdeknecht', 'Kein Lohn', 'Nicht im Dorf'].includes(bl.short)) out.push(`<p class="note">${bl.long}</p>`);
    return out.join('');
  }
}
