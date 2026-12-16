/*
 * Info-Knopf: Lange Erklärungen stehen nicht mehr in den Fenstern, sondern erst nach einem
 * Tippen auf das kleine „i“. Dazu die Texte zu jedem Gebäude.
 */
import {
  ARMY,
  BAKERY,
  BUILDINGS,
  FOOD,
  FORGE,
  GUILD,
  HORSES,
  HORSE_LEVELS,
  HUNTING,
  JOB_RANKS,
  MINE,
  PROMOTION,
  SCOUT,
  TROOPS,
  TROOP_ORDER,
  WAGES,
  WAGE_MINUTES,
  WEAPONS,
  DEFENSE,
  RAID,
  SEA,
  SHIPS,
  SHIPYARD,
} from '../game/config';
import type { BuildingType } from '../game/types';
import { icon } from './icons';

/** Merkt sich, welche Info-Texte gerade aufgeklappt sind */
export class InfoTips {
  private readonly open = new Set<string>();

  /** Der kleine runde Knopf mit dem „i“ */
  button(key: string, label: string): string {
    const on = this.open.has(key);
    return `<button type="button" class="ibtn${on ? ' on' : ''}" data-info="${key}" aria-expanded="${on}" aria-label="${label}" title="${label}">${icon('info', 'currentColor', undefined, 18)}</button>`;
  }

  /** Der Text zum Knopf; leer, solange er zugeklappt ist */
  text(key: string, html: string): string {
    return this.open.has(key) ? `<div class="more" role="note">${html}</div>` : '';
  }

  isOpen(key: string): boolean {
    return this.open.has(key);
  }

  /** Tippen auf einen Info-Knopf klappt seinen Text auf oder zu; true, wenn es einer war */
  handle(target: HTMLElement): boolean {
    const k = target.closest<HTMLElement>('[data-info]')?.dataset.info;
    if (!k) return false;
    if (!this.open.delete(k)) this.open.add(k);
    return true;
  }

  /** Alles zuklappen (beim Öffnen eines anderen Fensters) */
  reset(): void {
    this.open.clear();
  }

  /** Für den Schlüssel, an dem das Fenster erkennt, ob es neu zeichnen muss */
  get key(): string {
    return [...this.open].join('|');
  }
}

/** Zahl mit Komma statt Punkt („5,5“) */
const fmt = (n: number) => String(n).replace('.', ',');

const troopLine = () =>
  TROOP_ORDER.map((k) => {
    const t = TROOPS[k];
    const from = t.minLevel > 1 ? ` (ab Kaserne Stufe ${t.minLevel})` : '';
    return `<b>${t.name}${from}:</b> ${t.text}`;
  }).join('<br>');

/** Was ein Gebäude tut, ausführlich; steht hinter dem Info-Knopf */
export function buildingInfo(type: BuildingType): string {
  const lines = ((): string[] => {
    switch (type) {
      case 'haus':
        return [
          `Hier wohnen deine Bewohner. Sie arbeiten für dich und essen ${FOOD.perVillagerPerMin} Nahrung pro Minute.`,
          `Fehlt Nahrung, ziehen sie fort. Sie kommen zurück, sobald ${FOOD.returnFood} Nahrung im Lager sind.`,
        ];
      case 'feld':
        return ['Hier wächst Getreide. Ist es reif, tippe auf das Feld. Hast du Bauern, ernten sie von selbst.'];
      case 'lager':
        return ['Hier liegen Holz, Nahrung und Stein, später auch Eisen, Kohle und Felle. Ist das Lager voll, geht nichts mehr hinein. Eine höhere Stufe schafft Platz.'];
      case 'brunnen':
        return ['Frisches Wasser: Alle Bewohner arbeiten schneller.'];
      case 'saege':
        return ['Jeder Hieb bringt mehr Holz. Hier arbeiten die Holzfäller, die du im Zunfthaus vergibst.'];
      case 'muehle':
        return ['Jede Ernte bringt mehr Nahrung. Hier arbeiten die Bauern, die du im Zunfthaus vergibst.'];
      case 'steinbruch':
        return ['Erst mit dem Steinbruch gibt es Stein: Tippe auf Felsen. Hier arbeiten die Steinhauer.'];
      case 'fischerhuette':
        return ['Fischer angeln am Wasser bei der Hütte. Jeder Fang bringt Nahrung.'];
      case 'jaegerhuette':
        return [
          `Jäger aus dem Zunfthaus ziehen von selbst am Waldrand hinaus. Nach etwa ${Math.round(HUNTING.huntMs / 1000)} Sekunden kommen sie mit einem Reh zurück und laden es an der Hütte ab: ${HUNTING.meat[0]} Nahrung und ${HUNTING.furs[0]} Fell, auf Stufe 2 ${HUNTING.meat[1]} Nahrung und ${HUNTING.furs[1]} Felle.`,
          'Felle verkaufst du am Markt, jedes für 1 Gold. Ist das Lager voll, verkauft der Markt sie von selbst.',
        ];
      case 'baeckerei':
        return [
          `Der Bäcker macht aus Getreide mehr Nahrung. Gebacken wird, sobald ${BAKERY.grain + BAKERY.reserve} Nahrung im Lager sind.`,
          'Ist das Brot fertig, tippe auf die Bäckerei. Hast du einen Bäcker, holt er es von selbst.',
        ];
      case 'schmiede': {
        const pct = Math.round((WEAPONS.krieger.dmg - 1) * 100);
        return [
          'Werkzeuge aus der Schmiede: Bewohner arbeiten und Baumeister bauen schneller.',
          `<b>Waffen (ab Level ${BUILDINGS.mine.level}):</b> Bestelle hier Waffen und bezahle sie mit Eisen und Kohle aus der Mine. Ein Schmied aus dem Zunfthaus schmiedet sie, jede dauert etwa ${Math.round(FORGE.forgeMs / 1000)} Sekunden. Du kannst bis zu ${FORGE.queue} Waffen zugleich bestellen.`,
          `Jede fertige Waffe bekommt von selbst der beste Soldat ohne Eisenwaffe. Er kämpft dann +${WEAPONS.krieger.power} stärker und richtet ${pct} % mehr Schaden an. Ist keiner da, kommt die Waffe ins Waffenlager und wartet auf den nächsten Soldaten.`,
        ];
      }
      case 'mine':
        return [
          'Die Mine steht an der Bergwand am oberen Rand deines Dorfes. Bergleute aus dem Zunfthaus gehen von selbst in den Stollen und holen Eisen und Kohle.',
          `Ein Gang dauert etwa ${Math.round(MINE.digMs / 1000)} Sekunden und bringt ${MINE.ore[0]} Erz, auf Stufe 2 ${MINE.ore[1]}. Die Bergleute holen etwa ${MINE.ironPerCoal}-mal so viel Eisen wie Kohle. Ist das Lager voll, warten sie.`,
          'Eisen und Kohle brauchst du für Waffen aus der Schmiede.',
        ];
      case 'markt':
        return [
          'Tippe auf einen Preis, wähle die Menge mit den Pfeilen und bestätige. Gedrückt halten zählt schneller.',
          'Ist das Lager voll, verkauft der Markt den Überschuss von selbst.',
        ];
      case 'zunfthaus':
        return [
          `Hier gibst du Helfern einen Beruf. Wer einen hat, arbeitet von selbst und macht nach jeder Arbeit eine Pause. Mindestens ${GUILD.minHelpers} Bewohner bleiben Helfer, die machen, was du antippst.`,
          `<b>Lohn:</b> Alle ${WAGE_MINUTES} Minuten bekommt ein ${JOB_RANKS[0].name} ${WAGES.gold[0]} Gold, ein ${JOB_RANKS[1].name} ${WAGES.gold[1]} und ein ${JOB_RANKS[2].name} ${WAGES.gold[2]} Gold. Fehlt das Gold, wird nicht gearbeitet.`,
          `<b>Aufsteigen:</b> Mit jeder Arbeit lernt man dazu. Ist genug gelernt, erscheint ein goldener Pfeil: Für ${PROMOTION.job[0]} Gold wird ein ${JOB_RANKS[0].name} ${JOB_RANKS[1].name}, für ${PROMOTION.job[1]} Gold ein ${JOB_RANKS[1].name} ${JOB_RANKS[2].name}. Die Arbeit geht dann schneller, der Lohn steigt.`,
        ];
      case 'kaserne':
        return [
          `Hier bildest du Helfer zu Soldaten aus. Soldaten essen mit, arbeiten aber nicht. Mindestens ${ARMY.minWorkers} Bewohner arbeiten immer weiter.`,
          `<b>Befördern:</b> Auf dem Übungsplatz üben Soldaten von selbst. Ist genug geübt, erscheint ein goldener Pfeil: Für ${PROMOTION.troop[0]} und später ${PROMOTION.troop[1]} Gold steigt ein Soldat im Rang auf und kämpft besser.`,
          troopLine(),
          'Auf der Weltkarte greifst du mit deinen Soldaten fremde Orte an. Wer im Kampf fällt, kommt nicht zurück.',
        ];
      case 'uebungsplatz':
        return ['Soldaten üben hier von selbst. Nach genug Übungen kannst du sie in der Kaserne gegen Gold befördern. Hungrige Soldaten üben nicht.'];
      case 'stall': {
        const [, reit, ross] = HORSE_LEVELS;
        return [
          `Hier wohnen deine Pferde. Wildpferde fängst du auf der Weltkarte. Jedes Pferd frisst ${HORSES.food} Nahrung pro Minute. Fehlt Nahrung, laufen Pferde davon.`,
          `Jeder Reiter braucht ein Pferd. Ein besseres Pferd macht ihn stärker und schneller: ${reit.name} für ${reit.gold} Gold, ${ross.name} für ${ross.gold} Gold (ab Stall Stufe ${ross.stall}).`,
          `<b>Pferdeknechte:</b> Sie pflegen die Pferde und fangen auf der Weltkarte Wildpferde. Ein ${JOB_RANKS[0].name} führt ${HORSES.lead[0]} Pferd nach Hause, ein ${JOB_RANKS[1].name} ${HORSES.lead[1]}, ein ${JOB_RANKS[2].name} ${HORSES.lead[2]}.`,
        ];
      }
      case 'spaeherturm': {
        const [wild, , ross] = HORSE_LEVELS;
        const pct = (f: number) => Math.round((f - 1) * 100);
        return [
          'Hier wohnt dein Kundschafter. Er erkundet die Weltkarte, aber nur, wenn du ihn losschickst: Tippe auf der Weltkarte in den Nebel.',
          `<b>Zu Pferd:</b> Steht ein freies Pferd im Stall, reitet er darauf und ist schneller: auf einem ${wild.name} ${pct(SCOUT.ride[0])} %, auf einem ${ross.name} ${pct(SCOUT.ride[2])} %. Solange er unterwegs ist, kann das Pferd keinen Reiter tragen.`,
          '<b>Späherpferd:</b> Im Stall kannst du ein Pferd mit dem Auge zum Späherpferd machen. Darauf reitet nur noch dein Kundschafter, kein Reiter nimmt es ihm weg.',
          `<b>Erfahrung:</b> Jede Reise lehrt ihn etwas. Als ${JOB_RANKS[1].name} und ${JOB_RANKS[2].name} ist er schneller und sieht weiter.`,
        ];
      }
      case 'bogenturm': {
        const [a, b] = DEFENSE.bogenturm;
        return [
          `Ab Level ${RAID.level} überfallen Räuber dein Dorf. Sie wollen zum Lager, plündern dort und fliehen mit der Beute.`,
          `Der Bogenschütze oben im Turm schießt von selbst auf den nächsten Räuber: ${fmt(a.range)} Felder weit, auf Stufe 2 ${fmt(b.range)} Felder und stärker.`,
          '<b>Tipp:</b> Stelle Türme zwischen den Dorfrand und das Lager. Die Räuber kommen von Süden oder Osten.',
        ];
      }
      case 'katapult': {
        const [a, b] = DEFENSE.katapult;
        return [
          `Das Katapult wirft schwere Steine bis zu ${fmt(a.range)} Felder weit (Stufe 2: ${fmt(b.range)}). Ein Stein trifft alle Räuber rund um den Einschlag.`,
          `Es braucht ${Math.round(a.every)} Sekunden zum Nachladen und trifft nichts, was näher als ${fmt(a.min)} Felder steht. Stelle Bogenschützentürme oder Soldaten dazu.`,
        ];
      }
      case 'hafen': {
        const { knarr, langschiff } = SHIPS;
        const min = (s: { steps: number }) => Math.round((s.steps * SHIPYARD.workMs) / 60000);
        return [
          `Der Hafen steht direkt am Fluss. Hier bestellst du Schiffe, und ein Schiffsbauer aus dem Zunfthaus baut sie auf der Helling. Eine ${knarr.name} braucht ${knarr.steps} Arbeitsgänge (etwa ${min(knarr)} Minuten Arbeit), ein ${langschiff.name} ${langschiff.steps}. Zwei Schiffsbauer bauen doppelt so schnell.`,
          `<b>Plätze an Bord:</b> Eine ${knarr.name} nimmt ${knarr.seats} Soldaten mit, ein ${langschiff.name} (ab Hafen Stufe ${langschiff.minLevel}) ${langschiff.seats}. Ein Reiter braucht mit seinem Pferd ${SHIPYARD.seats.reiter} Plätze. Im Hafen liegen höchstens ${SHIPYARD.berths[0]} Schiffe, auf Stufe 2 ${SHIPYARD.berths[1]}.`,
          `<b>Seefahrt:</b> Auf der Seekarte segelst du zu fernen Städten wie London, Paris und Rom. Die Fahrt dauert einige Minuten, jeder Soldat braucht ${SEA.food} Nahrung als Proviant. Der Kampf beginnt bei der Ankunft, danach segeln die Überlebenden heim. Solange die Flotte unterwegs ist, fehlen die Soldaten im Dorf.`,
        ];
      }
    }
  })();
  return lines.map((l) => `<p>${l}</p>`).join('');
}
