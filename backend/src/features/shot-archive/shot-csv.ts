import type { ShotAttempt, ShotQuery } from '@nba-performance-explorer/contracts';
import type { ShotArchiveProvider } from './shot-provider.js';

/** Quoted, and a leading formula character is defused so a spreadsheet shows it as text. */
export const csvCell = (v: string | number | null) => {
  const text = v === null ? '' : String(v);
  const safe = typeof v === 'string' && /^[=+@\-\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};
const line = (cells: (string | number | null)[]) =>
  cells.map(csvCell).join(',') + '\r\n';

const FILTERS: [keyof ShotQuery, string][] = [
  ['players', 'Players'],
  ['vs', 'Second player and season'],
  ['team', 'Team'],
  ['opponent', 'Opponent'],
  ['game', 'Game'],
  ['from', 'From'],
  ['to', 'To'],
  ['period', 'Period'],
  ['type', 'Type'],
  ['zone', 'Zone'],
  ['result', 'Result'],
  ['action', 'Shot description'],
  ['region', 'Court region (ft)'],
  ['minDistance', 'Minimum distance (ft)'],
  ['maxDistance', 'Maximum distance (ft)'],
];
const shown = (v: unknown) =>
  Array.isArray(v)
    ? v.join(' ')
    : typeof v === 'object' && v !== null
      ? Object.values(v).join(' ')
      : String(v);

export function shotCsvHeader(
  q: ShotQuery,
  out: Awaited<ReturnType<ShotArchiveProvider['exportRows']>>,
) {
  const s = out.source;
  return [
    line([
      'Season',
      q.season,
      'Competition',
      q.scope,
      'Attempts in this file',
      out.total,
    ]),
    line(['Source', s.title, s.creator, s.url, s.licence, s.licenceUrl]),
    line(['Retrieved', s.retrievedAt, 'SHA256', s.sha256]),
    line(['Coverage', out.provenance.coverage]),
    line([
      'Filters',
      FILTERS.filter(
        ([k]) =>
          q[k] !== undefined &&
          !(k === 'minDistance' && q[k] === 0) &&
          !(k === 'maxDistance' && q[k] === 90),
      )
        .map(([k, label]) => `${label}: ${shown(q[k])}`)
        .join('; ') || 'None',
    ]),
    line([
      'Coordinates',
      'Tenths of a foot from the basket; blank where no spot was measured. Position says why.',
    ]),
    line([
      'Shot ID',
      'Game ID',
      'Player ID',
      'Player',
      'Team ID',
      'Team',
      'Opponent',
      'Date',
      'Period',
      'Minutes remaining',
      'Seconds remaining',
      'Type',
      'Made',
      'Zone',
      'Area',
      'Range',
      'Distance feet',
      'X',
      'Y',
      'Position',
      'Description',
      'From play-by-play',
    ]),
  ].join('');
}
export const shotCsvRow = (r: ShotAttempt) =>
  line([
    r.id,
    r.gameId,
    r.playerId,
    r.playerName,
    r.team.id,
    r.team.abbreviation,
    r.team.id === r.home.id ? r.away.abbreviation : r.home.abbreviation,
    r.date,
    r.period,
    r.minutesRemaining,
    r.secondsRemaining,
    r.type,
    r.made ? 1 : 0,
    r.zone,
    r.area,
    r.range,
    r.distanceFeet,
    r.x,
    r.y,
    r.position,
    r.action,
    r.recovered ? 1 : 0,
  ]);
