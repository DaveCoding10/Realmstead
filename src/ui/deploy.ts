/*
 * Aufstellen vor einem Angriff: welcher Soldat wo steht. Das ist nur ein Plan der Oberfläche;
 * erst „Angreifen!“ gibt ihn an das Spiel weiter, das ihn noch einmal prüft.
 */
import { autoDeploy, canDeploy, deployCells } from '../game/battle';
import { SHIPYARD, TROOP_ORDER, troopPower, type TroopKind } from '../game/config';
import type { Game } from '../game/game';
import type { SiteLayout } from '../game/sites';
import type { SoldierData } from '../game/types';
import type { PlacedTroop } from '../render/siteView';

/** So weit stehen zwei Figuren mindestens auseinander, wenn man an dieselbe Stelle tippt */
const GAP = 0.36;

/** full = auf den Schiffen ist kein Platz mehr (nur bei fernen Städten) */
export type PlaceResult = 'ok' | 'bad' | 'none' | 'full';

export class Deployment {
  readonly placed: PlacedTroop[] = [];
  /** Welche Truppenart als Nächstes aufgestellt wird */
  kind: TroopKind = 'krieger';
  private readonly cells: Uint8Array;
  /** Plätze an Bord der Schiffe; an Land unbegrenzt */
  readonly seats: number;

  constructor(
    private readonly game: Game,
    readonly layout: SiteLayout,
  ) {
    this.cells = deployCells(layout);
    this.seats = game.attackSeats(layout.id);
    if (!this.left(this.kind)) this.kind = this.nextKind() ?? 'krieger';
  }

  /** Soldaten einer Art, die bereit sind (die stärksten zuerst) */
  private ready(kind: TroopKind): SoldierData[] {
    const horse = (s: SoldierData) => this.game.horseOf(s.id)?.level ?? 0;
    return this.game
      .readyTroops()
      .filter((s) => s.kind === kind)
      .sort((a, b) => b.rank - a.rank || horse(b) - horse(a) || b.drills - a.drills || a.id - b.id);
  }

  /** Erste Truppenart, von der noch jemand aufgestellt werden kann (und an Bord passt) */
  private nextKind(): TroopKind | undefined {
    return TROOP_ORDER.find((k) => this.left(k) > 0 && this.fits(k)) ?? TROOP_ORDER.find((k) => this.left(k) > 0);
  }

  /** Belegte Plätze an Bord: ein Reiter braucht zwei */
  used(): number {
    return this.placed.reduce((n, p) => n + SHIPYARD.seats[p.kind], 0);
  }

  /** Übers Meer? Dann zählen die Plätze an Bord */
  get bySea(): boolean {
    return Number.isFinite(this.seats);
  }

  /** Passt noch ein Soldat dieser Art an Bord? */
  fits(kind: TroopKind): boolean {
    return this.used() + SHIPYARD.seats[kind] <= this.seats;
  }

  /** Wie ein Soldat in den Kampf zieht: Art, Rang und bei Reitern die Stufe seines Pferdes */
  private troop(s: SoldierData): Omit<PlacedTroop, 'x' | 'z'> {
    const horse = s.kind === 'reiter' ? { horse: this.game.horseOf(s.id)?.level ?? 1 } : {};
    return { soldier: s.id, kind: s.kind, rank: s.rank, ...horse };
  }

  /** So viele Soldaten dieser Art sind zu Hause */
  total(kind: TroopKind): number {
    return this.ready(kind).length;
  }

  /** So viele davon warten noch darauf, aufgestellt zu werden */
  left(kind: TroopKind): number {
    return this.ready(kind).filter((s) => !this.placed.some((p) => p.soldier === s.id)).length;
  }

  canPlace(x: number, z: number): boolean {
    return canDeploy(this.layout, x, z, this.cells);
  }

  /** Den nächsten Soldaten der gewählten Art an diese Stelle (oder knapp daneben) stellen */
  place(x: number, z: number): PlaceResult {
    if (!this.canPlace(x, z)) return 'bad';
    let kind = this.left(this.kind) ? this.kind : this.nextKind();
    if (!kind) return 'none';
    if (!this.fits(kind)) {
      // Reiter passt nicht mehr, ein Krieger vielleicht schon
      const other = TROOP_ORDER.find((k) => this.left(k) > 0 && this.fits(k));
      if (!other) return 'full';
      kind = other;
    }
    const sol = this.ready(kind).find((s) => !this.placed.some((p) => p.soldier === s.id));
    if (!sol) return 'none';
    const spot = this.freeSpot(x, z);
    this.placed.push({ ...this.troop(sol), x: spot.x, z: spot.z });
    // Sind von einer Art alle aufgestellt, geht es mit der nächsten weiter
    if (!this.left(this.kind)) this.kind = this.nextKind() ?? this.kind;
    return 'ok';
  }

  /** Nächste freie Stelle um den Punkt, damit Figuren nicht ineinander stehen */
  private freeSpot(x: number, z: number): { x: number; z: number } {
    const free = (px: number, pz: number) => this.canPlace(px, pz) && this.placed.every((p) => Math.hypot(p.x - px, p.z - pz) >= GAP);
    if (free(x, z)) return { x, z };
    for (let ring = 1; ring <= 4; ring++) {
      const n = ring * 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const px = x + Math.cos(a) * GAP * ring;
        const pz = z + Math.sin(a) * GAP * ring;
        if (free(px, pz)) return { x: px, z: pz };
      }
    }
    return { x, z };
  }

  /** Einen aufgestellten Soldaten zurücknehmen */
  remove(soldier: number): void {
    const i = this.placed.findIndex((p) => p.soldier === soldier);
    if (i < 0) return;
    const [p] = this.placed.splice(i, 1);
    this.kind = p.kind;
  }

  /** Alle übrigen Soldaten aufstellen: neben die schon aufgestellten, sonst im Süden */
  placeAll(): number {
    const all = TROOP_ORDER.flatMap((kind) => this.ready(kind).filter((s) => !this.placed.some((p) => p.soldier === s.id)));
    // Übers Meer nur so viele, wie an Bord Platz haben
    let free = this.seats - this.used();
    const rest = all.filter((s) => {
      if (SHIPYARD.seats[s.kind] > free) return false;
      free -= SHIPYARD.seats[s.kind];
      return true;
    });
    if (!rest.length) return 0;
    const n = this.layout.size;
    let side: 0 | 1 | 2 | 3 = 0;
    if (this.placed.length) {
      const dx = this.placed.reduce((a, p) => a + p.x, 0) / this.placed.length - n / 2;
      const dz = this.placed.reduce((a, p) => a + p.z, 0) / this.placed.length - n / 2;
      side = Math.abs(dz) >= Math.abs(dx) ? (dz >= 0 ? 0 : 2) : dx >= 0 ? 1 : 3;
    }
    const troops = autoDeploy(
      this.layout,
      rest.map((s) => this.troop(s)),
      side,
      this.cells,
    );
    for (const t of troops) {
      const spot = this.freeSpot(t.x, t.z);
      this.placed.push({ ...t, x: spot.x, z: spot.z });
    }
    return troops.length;
  }

  /** Kampfkraft der aufgestellten Truppen */
  power(): number {
    return troopPower(this.placed);
  }

  /** Für das Spiel: wer wo steht */
  orders(): { soldier: number; x: number; z: number }[] {
    return this.placed.map((p) => ({ soldier: p.soldier, x: p.x, z: p.z }));
  }
}
