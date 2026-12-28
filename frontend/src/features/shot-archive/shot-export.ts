import type { ShotResponse } from '@nba-performance-explorer/contracts';
import { seasonDisplay } from '../league/league-api';
import { scopeName } from './shot-names';
import { describeRegion } from './shot-region';

/** A self-contained SVG: its title names the player, season and filters that made it. */
export function shotSvgExport(
  svg: SVGSVGElement,
  data: ShotResponse,
  group: ShotResponse['groups'][number],
  label: string,
  filters: string,
) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute('xmlns');
  copy.setAttributeNS(
    'http://www.w3.org/2000/xmlns/',
    'xmlns',
    'http://www.w3.org/2000/svg',
  );
  copy.removeAttribute('aria-hidden');
  copy.setAttribute('role', 'img');
  const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
  title.textContent = `${label}: shots, ${seasonDisplay(group.season)} ${scopeName(group.scope).toLowerCase()}`;
  const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
  const s = data.source;
  desc.textContent = [
    `${group.attempts} attempts, ${group.makes} made.`,
    filters ? `Filters: ${filters}.` : 'No filters.',
    data.region
      ? `Court region ${describeRegion(data.region)}; only attempts with a measured spot inside it.`
      : 'Whole court.',
    group.rim.attempts
      ? `${group.rim.attempts} attempts at the rim have no measured spot and show as one count.`
      : '',
    group.missingCoordinates
      ? `${group.missingCoordinates} attempts have no recorded spot and are not drawn.`
      : '',
    `${s.title}, ${s.creator}${s.licence ? `, ${s.licence}` : ''}, ${s.url}, retrieved ${s.retrievedAt.slice(0, 10)}, SHA-256 ${s.sha256}.`,
    data.coordinateSystem,
  ]
    .filter(Boolean)
    .join(' ');
  copy.prepend(title, desc);
  return new XMLSerializer().serializeToString(copy);
}
export function downloadShotFile(content: string | Blob, type: string, name: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
