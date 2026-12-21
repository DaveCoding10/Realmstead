/* Kleine SVG-Symbole für die Oberfläche */
import type { BuildingType } from '../game/types';

const PATHS = {
  wood: '<rect x="3" y="8" width="18" height="9" rx="4.5"/><circle cx="17" cy="12.5" r="2.5"/>',
  food: '<path d="M12 21V9"/><path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 13c3 0 5-2 5-5-3 0-5 2-5 5z"/><path d="M12 8c-1.5-1-2-3-1-5 1.5 1 2 3 1 5z"/>',
  stone: '<path d="M4 18l3-9 6-4 7 6-2 7z"/>',
  gold: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  // Eisenbarren mit Oberseite
  iron: '<path d="M3 18h18l-3-7H6z"/><path d="M6 11l2-4h8l2 4"/>',
  // Kohlebrocken mit Bruchkante
  coal: '<path d="M5 18l-2-5 4-5 5 1 4-3 5 5-2 6-7 2z"/><path d="M9 13l3 1 2-3"/>',
  // Aufgespanntes Fell mit vier Läufen
  furs: '<path d="M9 3.5c1.5 1 4.5 1 6 0l1 3.5 3.5-1-1.5 4 1 5 2 3-3.5.5-1.5 2.5h-8L6.5 18.5 3 18l2-3 1-5-1.5-4 3.5 1z"/><path d="M10 10.5c1 .7 3 .7 4 0"/>',
  // Spitzhacke
  pick: '<path d="M3 9c5-5 13-5 18 0"/><path d="M12 6.5V21"/>',
  // Amboss
  anvil: '<path d="M3 8h15c0 3-2 5-5 5h-1v3h3v3H7v-3h3v-3H8c-3 0-5-2-5-5z"/><path d="M18 8l3-2"/>',
  people: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  gate: '<path d="M4 21V4M20 21V4M2.5 5h19"/><path d="M5 9l7 3v8l-7-3z"/><path d="M5 13l7 3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  path: '<path d="M4 20c4-2 4-6 8-8s4-6 8-8" stroke-dasharray="3 3"/>',
  build: '<path d="M3 21l9-9"/><path d="M12 4l6 6-3 3-6-6z"/>',
  move: '<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
  bow: '<path d="M7 3c8 3 8 15 0 18"/><path d="M7 3v18"/><path d="M3 12h17"/><path d="M17 9l3 3-3 3"/>',
  sword: '<path d="M20 4L10 14"/><path d="M20 4h-4M20 4v4"/><path d="M7 11l6 6"/><path d="M10 14l-5 5"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  horse: '<path d="M7 21l1.5-6.5L5 12l3.5-7.5 2 1.5 5 .5 3.5 4.5-1.5 2-3.5-1-1 9"/><path d="M10.5 6l-1-3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.6v.2"/>',
  up: '<path d="M12 19V6"/><path d="M6.5 11.5L12 6l5.5 5.5"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4.5h12.5l-3 4 3 4H5"/>',
  // Schiff mit Rahsegel auf den Wellen
  ship: '<path d="M3 15h18l-3 4H6z"/><path d="M12 15V3"/><path d="M7 5h10v7H7z"/><path d="M2 21c2-1 3-1 5 0s3 1 5 0 3-1 5 0 3 1 5 0"/>',
  // Anker
  anchor: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14"/><path d="M5 13c0 4 3 7 7 7s7-3 7-7"/><path d="M8 10h8"/>',
  // Weinkelch
  wine: '<path d="M7 3h10c0 5-2 8-5 8s-5-3-5-8z"/><path d="M7.5 6.5h9"/><path d="M12 11v8"/><path d="M8 20h8"/>',
  // Zugebundener Sack mit Salzkörnern
  salt: '<path d="M9 7c-3 2-5 6-5 9 0 3 3 5 8 5s8-2 8-5c0-3-2-7-5-9"/><path d="M9 7h6"/><path d="M10 3l2 4 2-4"/><path d="M10 15h.1M14 13h.1M13.5 17.5h.1"/>',
  // Scharfe Schote
  spice: '<path d="M5 19.5c6 1 12-3 14-10 .5-2-1.5-3-3-2-2 4-5 8-11 9-1.5.3-1.5 2.7 0 3z"/><path d="M16 7.5c0-2 1-3.5 3-4.5"/>',
  // Rammbock: Stamm unter einem Dach auf Rädern
  ram: '<path d="M5 11l3-5h8l3 5"/><path d="M2 13.5h20"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  // Sturmleiter
  ladder: '<path d="M7 21l3-18M17 21l-3-18M8 16.5h8M8.8 11.5h6.4M9.5 6.5h5"/>',
};
export type IconName = keyof typeof PATHS;

/** SVG-Symbol; mit label wird es für Screenreader beschriftet */
export function icon(name: IconName, color = '#F3D58A', label?: string, size = 18): string {
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${PATHS[name]}</svg>`;
}

const ROOF: Partial<Record<BuildingType, string>> = { haus: '#B4643A', brunnen: '#5E9BC0', saege: '#8B5A35', muehle: '#C9A36A', steinbruch: '#9A948A', stall: '#9C5B3A' };

/** Kleines Bild eines Gebäudes für das Baumenü */
export function buildingIcon(type: BuildingType): string {
  if (type === 'feld') {
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="6" width="20" height="16" fill="#DDB64B" stroke="#6B4A2F" stroke-width="1.5"/><path d="M4 11h20M4 16h20" stroke="#B88A2A" stroke-width="1.5"/></svg>';
  }
  if (type === 'lager') {
    // Kisten und ein Fass
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="3" y="13" width="10" height="10" fill="#C89B5E" stroke="#6B4A2F" stroke-width="1.5"/><rect x="8" y="5" width="9" height="8" fill="#D9B07A" stroke="#6B4A2F" stroke-width="1.5"/><path d="M3 18h10M12.5 9h4.5" stroke="#6B4A2F" stroke-width="1.2"/><rect x="15" y="13" width="9" height="10" rx="3" fill="#8A5A34" stroke="#6B4A2F" stroke-width="1.5"/><path d="M15 16.5h9M15 19.5h9" stroke="#4A3423" stroke-width="1.2"/></svg>';
  }
  if (type === 'markt') {
    // Marktstand mit gestreifter Markise und Waren
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="5" y="15" width="18" height="9" fill="#C89B5E" stroke="#6B4A2F" stroke-width="1.5"/><path d="M3 12l3-7h4l-1.5 7z" fill="#B0413E"/><path d="M8.5 12l1.5-7h4v7z" fill="#F1E4C6"/><path d="M14 12V5h4l1.5 7z" fill="#B0413E"/><path d="M19.5 12L18 5h4l3 7z" fill="#F1E4C6"/><path d="M3 12l3-7h16l3 7z" fill="none" stroke="#6B4A2F" stroke-width="1.5" stroke-linejoin="round"/><circle cx="9" cy="14" r="2" fill="#C0392B"/><circle cx="14" cy="14" r="2" fill="#6CA052"/><circle cx="19" cy="14" r="2" fill="#E08A2E"/></svg>';
  }
  if (type === 'baeckerei') {
    // Laib Brot mit Einschnitten
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M3 19c0-6 5-10 11-10s11 4 11 10v2H3z" fill="#D9A55B" stroke="#6B4A2F" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 12l2 4M14 11v5M19 12l-2 4" stroke="#8A5A2B" stroke-width="1.5" stroke-linecap="round"/></svg>';
  }
  if (type === 'schmiede') {
    // Amboss mit Funken
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M4 11h17c0 3-2 5-5 5h-1v3h3v4H9v-4h3v-3H9c-3 0-5-2-5-5z" fill="#6E6E76" stroke="#3B3B40" stroke-width="1.5" stroke-linejoin="round"/><path d="M20 4l-1 3M24 6l-3 2M16 5l1 2" stroke="#F0A23B" stroke-width="1.6" stroke-linecap="round"/></svg>';
  }
  if (type === 'mine') {
    // Stolleneingang mit Holzrahmen im Fels, davor ein Erzwagen
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M1 25L4 8l6-5 8 1 6 5 3 16z" fill="#8E897F" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 25V13h12v12z" fill="#1E1A17"/><path d="M8 25V12M20 25V12M6.5 12h15" stroke="#7A5532" stroke-width="2.4" stroke-linecap="round"/><path d="M12 25l1-5h7l1 5z" fill="#5B5B62" stroke="#2F2F33" stroke-width="1.2" stroke-linejoin="round"/><circle cx="15" cy="19.5" r="1.3" fill="#B87A4A"/><circle cx="18" cy="19.5" r="1.3" fill="#2B2B2E"/><circle cx="14" cy="25" r="1.3" fill="#3B3B40"/><circle cx="19" cy="25" r="1.3" fill="#3B3B40"/></svg>';
  }
  if (type === 'steinbruch') {
    // Steinbrocken
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M3 23l3-8 6-3 4 4-1 7z" fill="#A9A49A" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/><path d="M14 23l2-9 5-4 4 5v8z" fill="#8E897F" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 6l4-2 3 3-2 3h-4z" fill="#C2BDB2" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  }
  if (type === 'kaserne') {
    // Wehrturm mit Zinnen und rotem Banner
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M7 25V10h3V7h3v3h2V7h3v3h3v15z" fill="#A9A49A" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 25v-6a2 2 0 0 1 4 0v6" fill="#5B3A22" stroke="#3B2A1C" stroke-width="1.2"/><path d="M14 7V2" stroke="#6B4A2F" stroke-width="1.5"/><path d="M14 2.5h6l-1.5 2 1.5 2h-6z" fill="#B0413E"/></svg>';
  }
  if (type === 'zunfthaus') {
    // Fachwerkhaus mit Dachreiter und blauem Zunftschild
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="14" width="20" height="10" fill="#E6D3AE" stroke="#6B4A2F" stroke-width="1.5"/><path d="M2 15L14 6l12 9z" fill="#8E3B2B" stroke="#6B4A2F" stroke-width="1.5" stroke-linejoin="round"/><path d="M17 8V4h3v6" fill="#E6D3AE" stroke="#6B4A2F" stroke-width="1.2"/><path d="M16.5 4l2-2.5 2 2.5z" fill="#5E5A7A"/><path d="M4 19h20M9 14v10M19 14v10" stroke="#6B4A2F" stroke-width="1.2"/><circle cx="14" cy="18" r="2.6" fill="#2F5E8E" stroke="#1F3F60" stroke-width="1"/><rect x="12.5" y="21" width="3" height="3" fill="#5B3A22"/></svg>';
  }
  if (type === 'fischerhuette') {
    // Hütte mit Schilfdach am Wasser, davor ein Fisch
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M2 22c3-1.5 5-1.5 8 0s5 1.5 8 0 5-1.5 8 0v4H2z" fill="#5E9BC0"/><rect x="5" y="11" width="13" height="9" fill="#8A6542" stroke="#4A3524" stroke-width="1.5"/><path d="M3 12l8.5-7 8.5 7z" fill="#D2B05E" stroke="#8A7233" stroke-width="1.5" stroke-linejoin="round"/><rect x="10" y="15" width="3.5" height="5" fill="#4A3524"/><path d="M18 17h7M21 13v7" stroke="#6B4A2F" stroke-width="1.5" stroke-linecap="round"/><path d="M19.5 9.5c1.5-1.6 3.6-1.6 5 0-1.4 1.6-3.5 1.6-5 0zM19.5 9.5l-1.6-1.2v2.4z" fill="#A9B8C2" stroke="#55606A" stroke-width="0.9" stroke-linejoin="round"/></svg>';
  }
  if (type === 'jaegerhuette') {
    // Blockhütte mit Geweih über der Tür, daneben ein Fell im Rahmen
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="3" y="13" width="13" height="10" fill="#8A5E3A" stroke="#4A3524" stroke-width="1.5"/><path d="M3 16.5h13M3 20h13" stroke="#5B3A22" stroke-width="1.1"/><path d="M1.5 14L9.5 7l8 7z" fill="#5E4B36" stroke="#3E3226" stroke-width="1.5" stroke-linejoin="round"/><rect x="8" y="17" width="3.5" height="6" fill="#3E2A1E"/><path d="M7.5 12.5l2.2 1.8 2.2-1.8M7.3 11l.7 1.3M12 11l-.7 1.3" stroke="#E6D8B8" stroke-width="1.1" stroke-linecap="round" fill="none"/><path d="M18 9v15M26 9v15M17.5 9.5h9" stroke="#6B4A2F" stroke-width="1.5" stroke-linecap="round"/><path d="M19.5 11.5c1 .6 3 .6 5 0l.4 2.5 1 .3-.8 2 .5 3.5-1.6.6h-4l-1.6-.6.5-3.5-.8-2 1-.3z" fill="#A0703F" stroke="#6B4A2F" stroke-width="0.9" stroke-linejoin="round"/></svg>';
  }
  if (type === 'uebungsplatz') {
    // Strohpuppe und gekreuzte Schwerter
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M3 25h22" stroke="#B89B62" stroke-width="2.5" stroke-linecap="round"/><path d="M10 24V8M5 13h10" stroke="#6B4A2F" stroke-width="1.8" stroke-linecap="round"/><rect x="7.5" y="10" width="5" height="8" rx="2" fill="#D9C27A" stroke="#8A7233" stroke-width="1.2"/><circle cx="10" cy="6.5" r="2.5" fill="#E2CD8A" stroke="#8A7233" stroke-width="1.2"/><path d="M17 22l8-12M25 22l-8-12" stroke="#8C9096" stroke-width="2" stroke-linecap="round"/><path d="M18 18l3 2M24 18l-3 2" stroke="#6B4A2F" stroke-width="1.6" stroke-linecap="round"/></svg>';
  }
  if (type === 'spaeherturm') {
    // Hölzerner Turm mit Plattform, Spitzdach und blauer Fahne
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M9 26l2-14h6l2 14" fill="none" stroke="#6B4A2F" stroke-width="1.8" stroke-linejoin="round"/><path d="M10.2 20h7.6M10.8 16h6.4" stroke="#8B5E3C" stroke-width="1.3"/><rect x="7" y="10" width="14" height="2.5" fill="#A07A4F" stroke="#6B4A2F" stroke-width="1.2"/><path d="M6 10l8-6 8 6z" fill="#4F6B45" stroke="#2F4A36" stroke-width="1.2" stroke-linejoin="round"/><path d="M14 4V1" stroke="#6B4A2F" stroke-width="1.3"/><path d="M14 1.2h4l-1 1.2 1 1.2h-4z" fill="#2F5E8E"/></svg>';
  }
  if (type === 'bogenturm') {
    // Steinturm mit Zinnen, oben ein Bogen und eine rote Fahne
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M8 26V12h12v14z" fill="#A9A49A" stroke="#55504A" stroke-width="1.5" stroke-linejoin="round"/><path d="M6 12V8h3v2h2.5V8h5v2H19V8h3v4z" fill="#BDB7AB" stroke="#55504A" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 26v-5a2 2 0 0 1 4 0v5" fill="#3A2A1C"/><path d="M13.6 15h.8v3h-.8z" fill="#2B1D12"/><path d="M11 2c4 1.5 4 6.5 0 8" fill="none" stroke="#7A5233" stroke-width="1.6" stroke-linecap="round"/><path d="M11 2v8M9 6h8" stroke="#D9C8A6" stroke-width="1.1" stroke-linecap="round"/><path d="M20 8V2" stroke="#6B4A2F" stroke-width="1.3"/><path d="M20 2.3h4.5l-1.2 1.3 1.2 1.3H20z" fill="#B0413E"/></svg>';
  }
  if (type === 'hafen') {
    // Werkhalle am Wasser, davor ein Schiff mit rot-weißem Segel
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M1 22c3-1.5 5-1.5 8 0s5 1.5 8 0 5-1.5 8 0 3 1 3 1v5H1z" fill="#5E9BC0"/><rect x="15" y="9" width="11" height="9" fill="#D9C49A" stroke="#6B4A2F" stroke-width="1.4"/><path d="M14 10l6.5-5 6.5 5z" fill="#6E4A35" stroke="#4A3226" stroke-width="1.3" stroke-linejoin="round"/><rect x="18.5" y="12.5" width="4" height="5.5" fill="#3B2A1C"/><path d="M2.5 19h11l-2 3h-7z" fill="#8A5A34" stroke="#4A3524" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 19V5" stroke="#5B3A22" stroke-width="1.4"/><path d="M4 6.5h8v8H4z" fill="#F1EBDD" stroke="#6B4A2F" stroke-width="1"/><path d="M6.7 6.5v8M9.3 6.5v8" stroke="#B23A2E" stroke-width="1.5"/></svg>';
  }
  if (type === 'katapult') {
    // Fahrgestell mit Rädern, schräger Wurfarm mit Stein
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M3 19h22" stroke="#7A5233" stroke-width="3" stroke-linecap="round"/><circle cx="7" cy="22" r="3.2" fill="#6B4A2F" stroke="#3B2A1C" stroke-width="1.3"/><circle cx="21" cy="22" r="3.2" fill="#6B4A2F" stroke="#3B2A1C" stroke-width="1.3"/><path d="M11 19l4-9 4 9" fill="none" stroke="#7A5233" stroke-width="2" stroke-linejoin="round"/><path d="M8 17L22 5" stroke="#9A7148" stroke-width="2.4" stroke-linecap="round"/><circle cx="22.5" cy="4.5" r="2.6" fill="#8E8A80" stroke="#55504A" stroke-width="1.2"/></svg>';
  }
  return `<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="5" y="13" width="18" height="11" fill="#F3E2C0" stroke="#6B4A2F" stroke-width="1.5"/><path d="M3 14 L14 5 L25 14 Z" fill="${ROOF[type] ?? '#A4532E'}" stroke="#6B4A2F" stroke-width="1.5" stroke-linejoin="round"/><rect x="12" y="17" width="4" height="7" fill="#6B4A2F"/></svg>`;
}

/** Kleines Bild eines Zauntors für das Zaun-Fenster */
export function gateIcon(): string {
  return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M2 25h24" stroke="#86AE5A" stroke-width="2.5" stroke-linecap="round"/><path d="M3 6.5h22" stroke="#7A5532" stroke-width="2.6" stroke-linecap="round"/><path d="M4 25V4.5h2.6V25zM21.4 25V4.5H24V25z" fill="#7A5532" stroke="#4A3524" stroke-width="1.1" stroke-linejoin="round"/><path d="M7 12l8 3.5M7 19l8 3.5M15 15.5v7M7 19l8-3.5" stroke="#A47A4C" stroke-width="2.2" stroke-linecap="round"/></svg>';
}

/** Kleines Bild eines Zauns für das Baumenü */
export function fenceIcon(): string {
  return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><path d="M2 25h24" stroke="#86AE5A" stroke-width="2.5" stroke-linecap="round"/><path d="M3 12h22M3 18h22" stroke="#A47A4C" stroke-width="2.6" stroke-linecap="round"/><path d="M6 24V9l1.5-2L9 9v15zM13 24V8l1.5-2L16 8v16zM20 24V9l1.5-2L23 9v15z" fill="#7A5532" stroke="#4A3524" stroke-width="1.1" stroke-linejoin="round"/></svg>';
}
