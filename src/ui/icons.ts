/* Kleine SVG-Symbole für die Oberfläche */
import type { BuildingType } from '../game/types';

const PATHS = {
  wood: '<rect x="3" y="8" width="18" height="9" rx="4.5"/><circle cx="17" cy="12.5" r="2.5"/>',
  food: '<path d="M12 21V9"/><path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 13c3 0 5-2 5-5-3 0-5 2-5 5z"/><path d="M12 8c-1.5-1-2-3-1-5 1.5 1 2 3 1 5z"/>',
  stone: '<path d="M4 18l3-9 6-4 7 6-2 7z"/>',
  gold: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  people: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  path: '<path d="M4 20c4-2 4-6 8-8s4-6 8-8" stroke-dasharray="3 3"/>',
  build: '<path d="M3 21l9-9"/><path d="M12 4l6 6-3 3-6-6z"/>',
};
export type IconName = keyof typeof PATHS;

/** SVG-Symbol; mit label wird es für Screenreader beschriftet */
export function icon(name: IconName, color = '#F3D58A', label?: string, size = 18): string {
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${PATHS[name]}</svg>`;
}

const ROOF: Partial<Record<BuildingType, string>> = { haus: '#B4643A', brunnen: '#5E9BC0', saege: '#8B5A35', muehle: '#C9A36A', steinbruch: '#9A948A', kaserne: '#5E5A7A' };

/** Kleines Bild eines Gebäudes für das Baumenü */
export function buildingIcon(type: BuildingType): string {
  if (type === 'feld') {
    return '<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="6" width="20" height="16" fill="#DDB64B" stroke="#6B4A2F" stroke-width="1.5"/><path d="M4 11h20M4 16h20" stroke="#B88A2A" stroke-width="1.5"/></svg>';
  }
  return `<svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true"><rect x="5" y="13" width="18" height="11" fill="#F3E2C0" stroke="#6B4A2F" stroke-width="1.5"/><path d="M3 14 L14 5 L25 14 Z" fill="${ROOF[type] ?? '#A4532E'}" stroke="#6B4A2F" stroke-width="1.5" stroke-linejoin="round"/><rect x="12" y="17" width="4" height="7" fill="#6B4A2F"/></svg>`;
}
