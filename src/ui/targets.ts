/*
 * Texte und Bausteine zu Orten, die man angreifen kann: Schwierigkeit, Beute, Verteidiger
 * und Siegchance. Gebraucht vom Ortsfenster der Weltkarte und von der Ansicht aus der Nähe.
 */
import { DEFENDERS, DEFENDER_ORDER, DIFFICULTY_NAMES, KIND_NAMES, MAX_DIFFICULTY, RES_NAMES, isSeaPlace, type PlaceDef } from '../game/config';
import type { Game } from '../game/game';
import type { SiteThing } from '../game/sites';
import type { Cost, ResKey } from '../game/types';
import type { SitePick } from '../render/siteView';
import { icon } from './icons';

const RES_COLORS: Record<ResKey, string> = { wood: '#8B5A35', food: '#9A7A12', stone: '#6B665E', gold: '#B8861C', iron: '#5E6670', coal: '#2E2B29', furs: '#8A5E3A', wine: '#7A2440', salt: '#7C8794', spice: '#B4471F' };

/** Untertitel: Art des Ortes */
export function placeKindText(p: PlaceDef): string {
  if (p.kind === 'stadt' && p.people) return `Ferne Stadt der ${p.people}`;
  return p.kind === 'volk' && p.people ? `Volk der ${p.people}` : KIND_NAMES[p.kind];
}

/** Beschriftung des Knopfes zum Ansehen */
export function viewLabel(p: PlaceDef): string {
  if (p.kind === 'volk') return 'Dorf ansehen';
  if (p.kind === 'tiere') return 'Höhle ansehen';
  if (p.kind === 'stadt') return 'Stadt ansehen';
  return p.id === 'raeuberburg' ? 'Burg ansehen' : 'Lager ansehen';
}

/** Schwierigkeit als Punkte, z. B. ●●○○○ Mittel */
export function difficultyHtml(d: number): string {
  let dots = '';
  for (let i = 1; i <= MAX_DIFFICULTY; i++) dots += `<i class="${i <= d ? 'on' : ''}"></i>`;
  return `<span class="dl"><span class="diff d${d}" role="img" aria-label="Schwierigkeit ${d} von ${MAX_DIFFICULTY}">${dots}</span>${DIFFICULTY_NAMES[d - 1]}</span>`;
}

/** Beute mit Symbolen */
export function lootHtml(c: Cost): string {
  return (Object.keys(c) as ResKey[])
    .filter((k) => (c[k] ?? 0) > 0)
    .map((k) => `<span class="lootitem">${icon(k, RES_COLORS[k], RES_NAMES[k], 15)}${c[k]}</span>`)
    .join('');
}

/** Beute als Text, z. B. „80 Nahrung und 50 Gold“ */
export function lootText(c: Cost): string {
  const parts = (Object.keys(c) as ResKey[]).filter((k) => (c[k] ?? 0) > 0).map((k) => `${c[k]} ${RES_NAMES[k]}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/** Verteidiger als Liste; der Anführer steht mit Namen darin */
export function defenseText(p: PlaceDef): string {
  const d = p.defense ?? {};
  return DEFENDER_ORDER.filter((k) => (d[k] ?? 0) > 0)
    .map((k) => {
      const n = d[k] ?? 0;
      if ((k === 'jarl' || k === 'hauptmann' || k === 'herr') && p.leader) return p.leader;
      return n === 1 ? `1 ${DEFENDERS[k].name}` : `${n} ${DEFENDERS[k].plural}`;
    })
    .join(', ');
}

/** Farbe der Siegchance */
export function chanceClass(percent: number): 'good' | 'mid' | 'bad' {
  return percent >= 60 ? 'good' : percent >= 40 ? 'mid' : 'bad';
}

/** Farbe und Satz zur Siegchance */
function verdict(percent: number, soldiers: number): { cls: string; text: string } {
  if (!soldiers) return { cls: 'bad', text: 'Du hast noch keine Soldaten. Bilde in der Kaserne welche aus.' };
  if (percent >= 80) return { cls: 'good', text: 'Deine Armee ist klar überlegen.' };
  if (percent >= 60) return { cls: 'good', text: 'Gute Aussichten für deine Armee.' };
  if (percent >= 40) return { cls: 'mid', text: 'Ein knapper Kampf. Mit mehr Übung stehen deine Chancen besser.' };
  if (percent >= 15) return { cls: 'bad', text: 'Schwierig: Die Verteidiger sind stärker als deine Armee.' };
  return { cls: 'bad', text: 'Viel zu stark für deine Armee. Bilde mehr Soldaten aus.' };
}

/** Siegchance mit Balken, Kampfkraft beider Seiten und einem Satz dazu */
export function chanceHtml(game: Game, p: PlaceDef): string {
  const percent = game.winPercent(p.id);
  const v = verdict(percent, game.state.army.length);
  return (
    `<div class="chance ${v.cls}">` +
    `<div class="ch-top"><span>Siegchance</span><b>${percent} %</b></div>` +
    `<div class="vbar"><i style="width:${percent}%"></i></div>` +
    `<div class="ch-sub">${icon('sword', '#5C4632', undefined, 14)} Deine Armee ${game.armyPower()} · Verteidiger ${p.power ?? 0}</div>` +
    `<p class="verdict ${v.cls}">${v.text}</p>` +
    `</div>`
  );
}

const THINGS: Record<SiteThing, string> = {
  halle: 'Langhaus',
  haus: 'Wohnhaus',
  feld: 'Feld',
  lager: 'Vorratslager',
  brunnen: 'Brunnen',
  markt: 'Markt',
  turm: 'Wachturm',
  zelt: 'Zelt',
  feuer: 'Lagerfeuer',
  hoehle: 'Höhle',
  burg: 'Bergfried',
  beute: 'Beute',
  holz: 'Holzstapel',
  kirche: 'Kirche',
  steinhaus: 'Steinhaus',
};

/** Satz zu dem, was man aus der Nähe antippt */
export function siteTapText(p: PlaceDef, pick: SitePick, conquered = false): string {
  if (pick.kind === 'unit' && (pick.fallen || conquered)) {
    if (pick.unit === 'jarl') return `${p.leader ?? 'Der Jarl'} ist im Kampf gefallen. ${p.name} gehört jetzt dir.`;
    if (pick.unit === 'hauptmann') return `${p.leader ?? 'Der Hauptmann'} ist besiegt. Seine Räuber überfallen niemanden mehr.`;
    if (pick.unit === 'herr') return `${p.leader ?? 'Der Stadtherr'} hat sich ergeben. ${p.name} zahlt dir Tribut.`;
    if (pick.unit === 'wolf' || pick.unit === 'baer') return `Ein besiegter ${DEFENDERS[pick.unit].name}. Die Bauern können wieder ruhig schlafen.`;
    return `${DEFENDERS[pick.unit].name} · gefallen im Kampf gegen deine Truppen.`;
  }
  if (pick.kind === 'unit') {
    const d = DEFENDERS[pick.unit];
    const power = `Kampfkraft ${d.power}`;
    if (pick.unit === 'jarl') return `${p.leader ?? 'Der Jarl'} herrscht über ${p.name} · ${power}.`;
    if (pick.unit === 'hauptmann') return `${p.leader ?? 'Der Hauptmann'} führt die Räuber an · ${power}.`;
    if (pick.unit === 'herr') return `${p.leader ?? 'Der Stadtherr'} herrscht über ${p.name} · ${power}.`;
    if (pick.unit === 'bogner') return `Bogenschütze · ${power}. Schießt von weitem.`;
    return `${d.name} · ${power}.`;
  }
  const loot = p.loot ? lootText(p.loot) : '';
  if (conquered) {
    if (pick.thing === 'lager') return 'Vorratslager. Leer: Die Beute hast du schon.';
    if (pick.thing === 'hoehle') return p.id === 'baerenhoehle' ? 'Die Höhle des Bären ist leer.' : 'Die Höhle der Wölfe ist leer.';
    if (pick.thing === 'halle') return `Langhaus von ${p.leader ?? 'dem Jarl'}. Jetzt weht hier deine Fahne.`;
    if (pick.thing === 'turm') return 'Wachturm. Oben steht niemand mehr.';
    if (pick.thing === 'burg') return isSeaPlace(p) ? `Burg von ${p.name}. Jetzt weht hier deine Fahne.` : 'Bergfried. Hier versteckt sich niemand mehr.';
  }
  switch (pick.thing) {
    case 'halle':
      return `Langhaus von ${p.leader ?? 'dem Jarl'}. Hier lebt die ganze Sippe des Jarls.`;
    case 'turm':
      return `Wachturm · Kampfkraft ${DEFENDERS.turm.power}. Von oben schießt ein Bogenschütze.`;
    case 'lager':
      return `Vorratslager. Bei einem Sieg gehört die Beute dir: ${loot}.`;
    case 'beute':
      return `Beute. Bei einem Sieg gehört sie dir: ${loot}.`;
    case 'hoehle':
      return p.id === 'baerenhoehle' ? 'Höhle des Bären.' : 'Höhle der Wölfe.';
    case 'burg':
      if (isSeaPlace(p)) return `Burg von ${p.leader ?? 'dem Stadtherrn'}. Von hier aus herrscht er über ${p.name}.`;
      return `Bergfried. Hier hat sich ${p.leader ?? 'der Hauptmann'} verschanzt.`;
    case 'kirche':
      return `Kirche von ${p.name}. Ihr Turm ist weit über das Meer zu sehen.`;
    default:
      return `${THINGS[pick.thing]} von ${p.name}.`;
  }
}
