/*
 * Modelle für die Weltkarte: Dörfer, Räuberlager, Höhlen, Fundorte und der Kundschafter.
 * Sie sind kleiner als die Gebäude im Dorf, weil die Weltkarte ein ganzes Land zeigt.
 * Jede Funktion liefert eine Gruppe, deren Ursprung unten in der Mitte des Ortes liegt.
 */
import { Group, Mesh, MeshBasicMaterial, Object3D, SphereGeometry, TorusGeometry } from 'three';
import { box, cone, cyl, ico, makeHorse, part, roof, type HorseModel } from './models';

/** Teile eines Ortes, die die Ansicht bewegt oder ein- und ausblendet */
export interface PlaceModel {
  root: Group;
  /** Fahnen, die im Wind wehen */
  flags: Object3D[];
  /** Flackerndes Lagerfeuer */
  fires: Mesh[];
  /** Schatz, solange er noch nicht geholt ist */
  treasure: Group | null;
  /** Herden: Wildpferde, die grasen (und fortlaufen, wenn man welche gefangen hat) */
  horses?: HorseModel[];
}

/** Farben der Völker: Wände, Dächer und Banner */
export const LOOKS: Record<string, { wall: string; roof: string; banner: string }> = {
  eichenau: { wall: '#F1E4C6', roof: '#B4643A', banner: '#3F6FB0' },
  tannengrund: { wall: '#8B5E3C', roof: '#3F5E3A', banner: '#5E7A5A' },
  weidenfurt: { wall: '#EFE6D2', roof: '#4F7FA8', banner: '#D9A93B' },
  felsenheim: { wall: '#9A948A', roof: '#6E3B32', banner: '#9B2C22' },
  nebelmoor: { wall: '#7A6A4A', roof: '#8A7A4A', banner: '#3E7F74' },
  // Ferne Städte über dem Meer
  dublin: { wall: '#C9BFA8', roof: '#5E6B3A', banner: '#3E8A4A' },
  london: { wall: '#D8CCB0', roof: '#8E3B2B', banner: '#B0413E' },
  paris: { wall: '#E6DCC4', roof: '#3F4F7A', banner: '#2F4FA0' },
  sevilla: { wall: '#F4EEDD', roof: '#C0643A', banner: '#1F7A6A' },
  rom: { wall: '#E8D6B0', roof: '#B4502E', banner: '#7A2A6A' },
};

const fireMat = new MeshBasicMaterial({ color: '#FF8A3D' });
const glintMat = new MeshBasicMaterial({ color: '#FFD84A' });

/** Kleines Haus mit Satteldach; rot = Drehung um die Hochachse */
function cottage(g: Group, x: number, z: number, rot: number, wall: string, roofColor: string, s = 1): void {
  const h = new Group();
  h.position.set(x, 0, z);
  h.rotation.y = rot;
  h.scale.setScalar(s);
  h.add(part(box(0.46, 0.3, 0.38), wall, 0, 0.15, 0));
  const r = part(roof(0.56, 0.26, 0.46), roofColor, 0, 0.3, 0);
  h.add(r);
  h.add(part(box(0.1, 0.16, 0.02), '#5B3A22', 0, 0.08, 0.195));
  g.add(h);
}

/** Fahnenmast mit Banner; die Fahne kommt in die Liste, damit sie weht */
export function flagPole(g: Group, flags: Object3D[], x: number, z: number, color: string, h = 1.1): void {
  g.add(part(cyl(0.025, 0.03, h, 5), '#6B4A2F', x, h / 2, z));
  const flag = new Group();
  flag.position.set(x, h - 0.14, z);
  flag.add(part(box(0.36, 0.22, 0.02), color, 0.19, 0, 0));
  g.add(flag);
  flags.push(flag);
}

/** Ring aus angespitzten Pfählen; offen in Richtung gap (Winkel) */
function palisade(g: Group, radius: number, color = '#7A5233', gap = Math.PI / 2): void {
  const n = Math.round(radius * 14);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const d = Math.abs(Math.atan2(Math.sin(a - gap), Math.cos(a - gap)));
    if (d < 0.32) continue;
    const h = 0.26 + ((i * 7) % 3) * 0.03;
    g.add(part(box(0.06, h, 0.06), color, Math.cos(a) * radius, h / 2, Math.sin(a) * radius));
  }
}

/** Wehrturm aus Stein */
export function keep(g: Group, x: number, z: number, h: number, color: string, w = 0.42): void {
  g.add(part(box(w, h, w), color, x, h / 2, z));
  g.add(part(box(w + 0.08, 0.06, w + 0.08), color, x, h, z));
  for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(part(box(0.09, 0.1, 0.09), color, x + (cx * w) / 2.3, h + 0.08, z + (cz * w) / 2.3));
  g.add(part(box(0.06, 0.12, 0.02), '#3B2A1C', x, h * 0.6, z + w / 2 + 0.005));
}

/** Zelt der Räuber */
export function tent(g: Group, x: number, z: number, color: string, rot: number): void {
  const t = part(cone(0.32, 0.42, 4), color, x, 0.21, z);
  t.rotation.y = rot;
  g.add(t);
  g.add(part(box(0.1, 0.16, 0.02), '#2B1D12', x + Math.sin(rot + Math.PI / 4) * 0.2, 0.08, z + Math.cos(rot + Math.PI / 4) * 0.2));
}

/** Lagerfeuer mit Steinkreis */
export function campfire(g: Group, fires: Mesh[], x: number, z: number): void {
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(part(ico(0.05), '#8E8A80', x + Math.cos(a) * 0.13, 0.03, z + Math.sin(a) * 0.13));
  }
  g.add(part(box(0.2, 0.03, 0.04), '#5B3A22', x, 0.03, z));
  const f = new Mesh(cone(0.07, 0.18, 5), fireMat);
  f.position.set(x, 0.1, z);
  g.add(f);
  fires.push(f);
}

/** Felshügel mit dunklem Höhleneingang nach Süden */
export function cave(g: Group, x: number, z: number, s: number): void {
  const hill = part(ico(0.6), '#8E8A80', x, 0.18 * s, z - 0.1 * s);
  hill.scale.set(s * 1.2, s * 0.75, s);
  g.add(hill);
  const top = part(ico(0.35), '#9A948A', x + 0.25 * s, 0.5 * s, z - 0.25 * s);
  top.scale.y = 0.7;
  g.add(top);
  // Dunkle Scheibe vor dem Hügel; die untere Hälfte steckt im Boden
  const mouth = part(cyl(0.2 * s, 0.2 * s, 0.04, 10), '#2A2420', x, 0, z + 0.54 * s);
  mouth.rotation.x = Math.PI / 2;
  mouth.castShadow = false;
  g.add(mouth);
}

/** Grauer Wolf, sitzend */
export function wolf(g: Group, x: number, z: number, rot: number): void {
  const w = new Group();
  w.position.set(x, 0, z);
  w.rotation.y = rot;
  const body = part(box(0.14, 0.12, 0.28), '#6E6E76', 0, 0.12, 0);
  body.rotation.x = -0.35;
  w.add(body);
  w.add(part(box(0.12, 0.11, 0.13), '#7E7E86', 0, 0.25, 0.1));
  w.add(part(box(0.06, 0.05, 0.08), '#5E5E66', 0, 0.23, 0.19));
  for (const ex of [-0.035, 0.035]) w.add(part(cone(0.025, 0.06, 4), '#5E5E66', ex, 0.33, 0.09));
  w.add(part(box(0.04, 0.04, 0.16), '#5E5E66', 0, 0.05, -0.17));
  g.add(w);
}

/** Brauner Bär auf allen vieren */
export function bear(g: Group, x: number, z: number, rot: number): void {
  const b = new Group();
  b.position.set(x, 0, z);
  b.rotation.y = rot;
  const body = part(ico(0.2), '#5B3A22', 0, 0.2, 0);
  body.scale.set(0.85, 0.75, 1.2);
  b.add(body);
  b.add(part(ico(0.11), '#6B4A2F', 0, 0.26, 0.24));
  b.add(part(box(0.06, 0.05, 0.06), '#3B2A1C', 0, 0.24, 0.34));
  for (const ex of [-0.06, 0.06]) b.add(part(ico(0.035), '#5B3A22', ex, 0.36, 0.22));
  for (const [lx, lz] of [[-0.1, 0.13], [0.1, 0.13], [-0.1, -0.13], [0.1, -0.13]]) b.add(part(box(0.07, 0.12, 0.07), '#4A2F1C', lx, 0.06, lz));
  g.add(b);
}

/** Schatz: Truhe mit Gold oder Säcke und Holz, dazu ein Glitzern */
export function treasure(x: number, z: number, kind: 'gold' | 'goods'): Group {
  const t = new Group();
  t.position.set(x, 0, z);
  if (kind === 'gold') {
    t.add(part(box(0.24, 0.13, 0.16), '#7A5233', 0, 0.065, 0));
    t.add(part(box(0.25, 0.03, 0.17), '#C9A63A', 0, 0.13, 0));
    for (const [cx, cz] of [[-0.05, 0], [0.04, 0.03], [0.01, -0.03]]) t.add(part(cyl(0.035, 0.035, 0.02, 8), '#E8C547', cx, 0.155, cz));
  } else {
    for (const [cx, cz] of [[-0.08, 0], [0.08, 0.04]]) {
      const s = part(ico(0.1), '#D8C8A0', cx, 0.1, cz);
      s.scale.y = 1.2;
      t.add(s);
    }
    t.add(part(box(0.3, 0.06, 0.08), '#A87B4F', 0, 0.03, -0.12));
    t.add(part(box(0.3, 0.06, 0.08), '#9A6A3E', 0, 0.09, -0.12));
  }
  const glint = new Mesh(ico(0.04), glintMat);
  glint.position.set(0.05, 0.32, 0);
  glint.name = 'glint';
  t.add(glint);
  return t;
}

type Maker = (m: PlaceModel) => void;

/** Ringmauer aus Stein mit Toren nach vorne (+z) und Ecktürmen */
function cityWall(g: Group, r: number, color: string): void {
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const d = Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2)));
    if (d < 0.25) continue;
    const seg = part(box(0.08, 0.24, (2 * Math.PI * r) / n + 0.02), color, Math.cos(a) * r, 0.12, Math.sin(a) * r);
    seg.rotation.y = -a;
    g.add(seg);
    if (i % 4 === 2) g.add(part(cyl(0.09, 0.1, 0.38, 7), color, Math.cos(a) * r, 0.19, Math.sin(a) * r));
  }
  for (const x of [-0.17, 0.17]) g.add(part(box(0.14, 0.36, 0.14), color, x, 0.18, r));
}

/** Kirche mit Turm; dome = Kuppel statt Turmspitze */
function church(g: Group, x: number, z: number, roofColor: string, s = 1, dome = false): void {
  const c = new Group();
  c.position.set(x, 0, z);
  c.scale.setScalar(s);
  c.add(part(box(0.3, 0.3, 0.5), '#CFC6B4', 0, 0.15, -0.05));
  c.add(part(roof(0.36, 0.2, 0.54), roofColor, 0, 0.3, -0.05));
  if (dome) {
    c.add(part(cyl(0.2, 0.2, 0.16, 10), '#D8D0BE', 0, 0.38, -0.05));
    const d = part(new SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#9AA7A0', 0, 0.46, -0.05);
    c.add(d);
    c.add(part(box(0.03, 0.12, 0.03), '#E8C547', 0, 0.71, -0.05));
  } else {
    c.add(part(box(0.16, 0.62, 0.16), '#CFC6B4', 0, 0.31, 0.24));
    const spire = part(cone(0.13, 0.3, 4), roofColor, 0, 0.77, 0.24);
    spire.rotation.y = Math.PI / 4;
    c.add(spire);
  }
  g.add(c);
}

/** Ferne Stadt: Mauerring, Häuser in den Farben der Stadt, Kirche und Burg mit Banner */
function seaCity(id: string, opts: { towers?: number; dome?: boolean; flat?: boolean; tall?: boolean } = {}): Maker {
  return (m) => {
    const g = m.root;
    const l = LOOKS[id];
    const stone = '#B3AB9C';
    cityWall(g, 1.15, stone);
    const spots: [number, number, number][] = [[-0.55, 0.45, 0.3], [0.55, 0.5, -0.2], [-0.75, -0.05, 1.2], [0.8, 0.05, -1.1], [-0.35, 0.75, 0.1], [0.3, 0.8, -0.3], [-0.6, -0.55, 0.6]];
    for (const [x, z, rot] of spots) {
      if (opts.flat) {
        // Weiße Häuser mit flachen Dächern
        g.add(part(box(0.3, 0.22, 0.26), l.wall, x, 0.11, z));
        g.add(part(box(0.32, 0.03, 0.28), l.roof, x, 0.235, z));
      } else cottage(g, x, z, rot, l.wall, l.roof, 0.8);
    }
    church(g, 0.45, -0.25, l.roof, 1, opts.dome);
    if ((opts.towers ?? 1) > 1) church(g, -0.2, 0.25, l.roof, 0.8);
    keep(g, -0.25, -0.5, opts.tall ? 1.15 : 0.85, '#A39C90', 0.46);
    flagPole(g, m.flags, -0.25, -0.5, l.banner, opts.tall ? 1.55 : 1.3);
  };
}

const MAKERS: Record<string, Maker> = {
  dublin: seaCity('dublin'),
  london: seaCity('london', { tall: true }),
  paris: seaCity('paris', { towers: 2 }),
  sevilla: seaCity('sevilla', { flat: true, tall: true }),
  rom: seaCity('rom', { dome: true, towers: 2 }),
  eichenau(m) {
    const g = m.root;
    const l = LOOKS.eichenau;
    cottage(g, -0.55, -0.35, 0.2, l.wall, l.roof);
    cottage(g, 0.45, -0.5, -0.3, l.wall, l.roof);
    cottage(g, -0.7, 0.45, 0.5, l.wall, l.roof, 0.9);
    cottage(g, 0.6, 0.4, -0.2, l.wall, l.roof, 0.9);
    keep(g, 0, -0.05, 0.75, '#A9A49A');
    // Felder vor dem Dorf
    for (const [fx, fz, c] of [[-0.15, 0.85, '#DDB64B'], [0.35, 0.95, '#7FB347']] as const) {
      const f = part(box(0.42, 0.03, 0.3), c, fx, 0.015, fz);
      f.castShadow = false;
      g.add(f);
    }
    flagPole(g, m.flags, 0.05, -0.1, l.banner, 1.25);
  },
  tannengrund(m) {
    const g = m.root;
    const l = LOOKS.tannengrund;
    palisade(g, 1.05, '#6B4A2F');
    cottage(g, -0.4, -0.3, 0.4, l.wall, l.roof);
    cottage(g, 0.4, -0.35, -0.4, l.wall, l.roof);
    cottage(g, -0.3, 0.4, 0.9, l.wall, l.roof, 0.9);
    cottage(g, 0.45, 0.35, -0.8, l.wall, l.roof, 0.85);
    // Holzstapel
    for (let i = 0; i < 3; i++) g.add(part(cyl(0.05, 0.05, 0.36, 6), '#9A6A3E', 0.05, 0.05 + i * 0.07, 0.1).rotateZ(Math.PI / 2));
    flagPole(g, m.flags, 0, -0.05, l.banner);
  },
  weidenfurt(m) {
    const g = m.root;
    const l = LOOKS.weidenfurt;
    cottage(g, -0.5, -0.35, 0.1, l.wall, l.roof);
    cottage(g, 0.35, -0.45, -0.2, l.wall, l.roof);
    cottage(g, -0.55, 0.45, 0.3, l.wall, l.roof, 0.9);
    // Marktstände mit bunten Planen
    for (const [sx, sz, c] of [[0.2, 0.25, '#B0413E'], [0.55, 0.45, '#D9A93B']] as const) {
      g.add(part(box(0.26, 0.12, 0.16), '#8B5E3C', sx, 0.06, sz));
      const tarp = part(box(0.3, 0.02, 0.2), c, sx, 0.25, sz);
      tarp.rotation.x = 0.25;
      g.add(tarp);
      for (const px of [-0.12, 0.12]) g.add(part(box(0.025, 0.24, 0.025), '#6B4A2F', sx + px, 0.12, sz - 0.08));
    }
    flagPole(g, m.flags, 0.05, -0.05, l.banner);
  },
  felsenheim(m) {
    const g = m.root;
    const l = LOOKS.felsenheim;
    // Ringmauer mit vier Türmen und einem hohen Bergfried
    const w = 0.85;
    for (const [x, z, sx, sz] of [[0, -w, 2 * w, 0.12], [0, w, 2 * w, 0.12], [-w, 0, 0.12, 2 * w], [w, 0, 0.12, 2 * w]]) {
      g.add(part(box(sx, 0.36, sz), '#8A847A', x, 0.18, z));
    }
    g.add(part(box(0.3, 0.24, 0.14), '#3B2A1C', 0, 0.12, w + 0.01));
    for (const [x, z] of [[-w, -w], [w, -w], [-w, w], [w, w]]) keep(g, x, z, 0.55, '#9A948A', 0.26);
    keep(g, 0, -0.15, 1.05, l.wall, 0.46);
    cottage(g, -0.4, 0.35, 0, '#B5AEA2', l.roof, 0.8);
    cottage(g, 0.42, 0.35, 0, '#B5AEA2', l.roof, 0.8);
    flagPole(g, m.flags, 0, -0.15, l.banner, 1.6);
  },
  nebelmoor(m) {
    const g = m.root;
    const l = LOOKS.nebelmoor;
    // Pfahlhütten mit Schilfdächern und Stegen dazwischen
    for (const [x, z, s] of [[-0.45, -0.3, 1], [0.45, -0.25, 0.9], [-0.25, 0.45, 0.85], [0.5, 0.5, 0.8]]) {
      for (const [px, pz] of [[-0.14, -0.12], [0.14, -0.12], [-0.14, 0.12], [0.14, 0.12]]) g.add(part(cyl(0.02, 0.02, 0.2, 4), '#5B3A22', x + px * s, 0.1, z + pz * s));
      g.add(part(box(0.38 * s, 0.04, 0.32 * s), '#7A5233', x, 0.2, z));
      g.add(part(cyl(0.15 * s, 0.17 * s, 0.22 * s, 7), l.wall, x, 0.22 + 0.11 * s, z));
      g.add(part(cone(0.27 * s, 0.26 * s, 7), l.roof, x, 0.33 + 0.24 * s, z));
    }
    g.add(part(box(0.9, 0.025, 0.1), '#8B5E3C', 0, 0.1, 0.1));
    g.add(part(box(0.1, 0.025, 0.7), '#8B5E3C', 0.05, 0.1, 0.05));
    flagPole(g, m.flags, 0.05, 0.05, l.banner);
  },
  hohlweg(m) {
    robbers(m, 2, 0.7);
  },
  dornwald(m) {
    robbers(m, 3, 0.85);
    // Dornenhecken
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const b = part(ico(0.14), '#4C6B35', Math.cos(a) * 0.95, 0.1, Math.sin(a) * 0.95);
      b.scale.y = 0.7;
      m.root.add(b);
    }
  },
  raeuberburg(m) {
    const g = m.root;
    // Dunkler Felsen, darauf eine halb verfallene Burg
    const rock = part(ico(0.75), '#4A4642', 0, 0.2, -0.3);
    rock.scale.set(1.3, 0.55, 1);
    g.add(rock);
    keep(g, -0.45, -0.35, 0.95, '#55504A', 0.36);
    keep(g, 0.5, -0.2, 0.7, '#55504A', 0.3);
    g.add(part(box(0.9, 0.34, 0.12), '#5E5852', 0.02, 0.4, -0.3));
    g.add(part(box(0.3, 0.2, 0.12), '#5E5852', -0.1, 0.62, -0.3));
    tent(g, -0.3, 0.45, '#5C4632', 0.6);
    campfire(g, m.fires, 0.3, 0.45);
    flagPole(g, m.flags, -0.45, -0.35, '#222222', 1.6);
  },
  wolfsbau(m) {
    cave(m.root, 0, -0.1, 1);
    wolf(m.root, -0.35, 0.45, 0.5);
    wolf(m.root, 0.3, 0.5, -0.4);
  },
  baerenhoehle(m) {
    cave(m.root, 0, -0.15, 1.35);
    bear(m.root, 0.15, 0.55, -0.3);
  },
  ruine(m) {
    const g = m.root;
    // Mauerreste und umgestürzte Säulen
    for (const [x, z, h, w] of [[-0.6, -0.4, 0.5, 0.5], [-0.1, -0.55, 0.28, 0.6], [0.55, -0.3, 0.62, 0.16], [0.6, 0.3, 0.35, 0.16], [-0.55, 0.3, 0.2, 0.35]]) {
      g.add(part(box(w, h, 0.16), '#A9A49A', x, h / 2, z));
    }
    for (const [x, z] of [[0.1, 0.1], [-0.2, 0.55]]) g.add(part(box(0.24, 0.12, 0.14), '#9A948A', x, 0.06, z).rotateY(0.6));
    g.add(part(cyl(0.07, 0.07, 0.5, 7), '#B5AEA2', 0.25, 0.07, 0.45).rotateZ(Math.PI / 2));
    m.treasure = treasure(-0.05, 0.05, 'gold');
    g.add(m.treasure);
  },
  hof(m) {
    const g = m.root;
    // Scheune mit eingesunkenem Dach, Zaunreste und ein Heuhaufen
    g.add(part(box(0.7, 0.4, 0.5), '#8B5E3C', -0.2, 0.2, -0.25));
    const r = part(roof(0.84, 0.32, 0.6), '#5C4632', -0.2, 0.4, -0.25);
    r.rotation.z = 0.12;
    g.add(r);
    g.add(part(box(0.16, 0.26, 0.02), '#3B2A1C', -0.2, 0.13, 0.005));
    cottage(g, 0.55, -0.35, -0.3, '#D8CBB0', '#6B5A4A', 0.85);
    g.add(part(cone(0.22, 0.3, 7), '#D9B85C', 0.5, 0.15, 0.4));
    for (let i = 0; i < 4; i++) g.add(part(box(0.04, 0.18, 0.04), '#7A5233', -0.7 + i * 0.25, 0.09, 0.7));
    g.add(part(box(0.5, 0.03, 0.03), '#7A5233', -0.45, 0.14, 0.7));
    m.treasure = treasure(0.05, 0.3, 'goods');
    g.add(m.treasure);
  },
  weidenhang(m) {
    herd(m, [[-0.38, -0.12, 0.7], [0.4, 0.32, -2.0]]);
  },
  pferdeau(m) {
    herd(m, [[0.38, -0.25, -0.8], [-0.38, 0.3, 2.3]]);
  },
  rossheide(m) {
    herd(m, [[-0.55, -0.2, 0.4], [0.5, -0.38, -1.6], [0.05, 0.52, 2.6]]);
  },
  mine(m) {
    const g = m.root;
    cave(g, 0, -0.15, 1.1);
    // Stützbalken am Stolleneingang
    for (const px of [-0.2, 0.2]) g.add(part(box(0.05, 0.34, 0.05), '#7A5233', px, 0.17, 0.33));
    g.add(part(box(0.5, 0.06, 0.06), '#7A5233', 0, 0.35, 0.33));
    // Lore auf Schienen
    g.add(part(box(0.06, 0.02, 0.7), '#6B5A4A', -0.07, 0.01, 0.6));
    g.add(part(box(0.06, 0.02, 0.7), '#6B5A4A', 0.07, 0.01, 0.6));
    g.add(part(box(0.22, 0.12, 0.26), '#55504A', 0, 0.09, 0.72));
    m.treasure = treasure(0.45, 0.55, 'gold');
    for (let i = 0; i < 3; i++) m.treasure.add(part(ico(0.07), '#8E8A80', -0.6 + i * 0.09, 0.05, -0.1 + (i % 2) * 0.08));
    g.add(m.treasure);
  },
};

/** Herde Wildpferde auf einer Wiese mit ein paar Büschen */
function herd(m: PlaceModel, spots: [number, number, number][]): void {
  const g = m.root;
  m.horses = spots.map(([x, z, rot], i) => {
    const h = makeHorse(1);
    // Wildpferde haben verschiedene Farben
    h.coat.color.set(['#9A6E46', '#C9A27A', '#5E4030', '#E6DCCB'][i % 4]);
    h.root.position.set(x, 0, z);
    h.root.rotation.y = rot;
    h.root.scale.setScalar(1.35);
    g.add(h.root);
    return h;
  });
  for (const [x, z, s] of [[-0.75, -0.45, 1], [0.7, -0.6, 0.8], [0.15, 0.85, 0.7]]) g.add(part(ico(0.18 * s), '#5F8A45', x, 0.12 * s, z));
}

/** Räuberlager: Zelte, Lagerfeuer, schwarze Fahne */
function robbers(m: PlaceModel, tents: number, r: number): void {
  const g = m.root;
  const colors = ['#7A3B2A', '#5C4632', '#6B5A3A'];
  for (let i = 0; i < tents; i++) {
    const a = (i / tents) * Math.PI * 2 + 0.8;
    tent(g, Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, colors[i % colors.length], a);
  }
  campfire(g, m.fires, 0, 0.05);
  // Beutekisten
  g.add(part(box(0.16, 0.12, 0.12), '#8B5E3C', r * 0.6, 0.06, r * 0.3));
  flagPole(g, m.flags, -r * 0.5, -r * 0.4, '#222222', 0.95);
}

/** Modell eines Ortes der Weltkarte (siehe PLACES in config.ts) */
export function makePlace(id: string): PlaceModel {
  const m: PlaceModel = { root: new Group(), flags: [], fires: [], treasure: null };
  (MAKERS[id] ?? MAKERS.hohlweg)(m);
  m.root.traverse((o) => (o.userData.placeId = id));
  return m;
}

/* ---------- Kundschafter und Ziel ---------- */

/**
 * Kundschafter: grüner Umhang mit Kapuze, Wanderstab und Rucksack. Reitet er, ist das Pferd
 * zu sehen und er sitzt im Sattel (der Stab bleibt dann daheim).
 */
export function makeScout(): { root: Group; body: Group; horse: HorseModel; staff: Mesh } {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.07, 0.12, 0.3, 7), '#3E6B3A', 0, 0.15, 0));
  body.add(part(new SphereGeometry(0.085, 8, 6), '#F1D2B0', 0, 0.37, 0));
  body.add(part(cone(0.1, 0.16, 7), '#355E32', 0, 0.48, -0.01));
  body.add(part(box(0.14, 0.16, 0.08), '#8B5E3C', 0, 0.22, -0.1));
  const staff = part(box(0.02, 0.5, 0.02), '#7A5233', 0.12, 0.22, 0.06);
  body.add(staff);
  root.add(body);
  const horse = makeHorse(1);
  horse.root.visible = false;
  root.add(horse.root);
  root.scale.setScalar(1.9);
  return { root, body, horse, staff };
}

/** Pferdeknecht: brauner Umhang, Lasso über der Schulter; auf dem Heimweg führt er ein Pferd */
export function makeWrangler(): { root: Group; body: Group; horse: HorseModel } {
  const root = new Group();
  const body = new Group();
  body.add(part(cyl(0.07, 0.12, 0.3, 7), '#8B5E3C', 0, 0.15, 0));
  body.add(part(new SphereGeometry(0.085, 8, 6), '#F1D2B0', 0, 0.37, 0));
  body.add(part(cyl(0.13, 0.13, 0.02, 10), '#5C4632', 0, 0.44, 0));
  body.add(part(cyl(0.07, 0.08, 0.08, 8), '#5C4632', 0, 0.48, 0));
  const lasso = part(new TorusGeometry(0.09, 0.015, 5, 12), '#D9B85B', 0.1, 0.24, 0);
  lasso.rotation.y = Math.PI / 2;
  body.add(lasso);
  root.add(body);
  const horse = makeHorse(1);
  horse.root.position.set(0.12, 0, -0.42);
  horse.root.scale.setScalar(0.95);
  root.add(horse.root);
  root.scale.setScalar(1.9);
  return { root, body, horse };
}

/** Fähnchen am Ziel des Kundschafters; steht höher als der Nebel */
export function makeTargetPin(): Group {
  const g = new Group();
  g.add(part(cyl(0.03, 0.03, 1.3, 5), '#5B3A22', 0, 0.65, 0));
  g.add(part(box(0.42, 0.26, 0.02), '#C0392B', 0.21, 1.15, 0));
  g.add(part(cyl(0.12, 0.14, 0.05, 8), '#5B3A22', 0, 0.025, 0));
  return g;
}
