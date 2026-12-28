import type { ShotResponse, ShotScope } from '@nba-performance-explorer/contracts';
import { seasonDisplay } from '../league/league-api';

type Group = ShotResponse['groups'][number];

export const scopeName = (scope: ShotScope) =>
  scope === 'playoffs'
    ? 'Playoffs'
    : scope === 'play-in'
      ? 'Play-in'
      : 'Regular season';

/** Court headings: the season is added only when the courts come from different ones. */
export function courtNames(groups: readonly Group[]) {
  const [a, b] = groups;
  const apart = a && b && (a.season !== b.season || a.scope !== b.scope);
  return groups.map((g) =>
    apart
      ? `${g.label}, ${seasonDisplay(g.season)}${g.scope === 'regular-season' ? '' : ` ${scopeName(g.scope).toLowerCase()}`}`
      : g.label,
  );
}

const FILTER_LABELS: [string, string][] = [
  ['opponent', 'against'],
  ['game', 'game'],
  ['zone', 'zone'],
  ['type', 'type'],
  ['result', 'result'],
  ['action', 'shot'],
  ['from', 'from'],
  ['to', 'to'],
  ['period', 'period'],
  ['minDistance', 'from (ft)'],
  ['maxDistance', 'to (ft)'],
];
/** The filters in force, in words, for file names and saved work. */
export function describeFilters(params: URLSearchParams) {
  return FILTER_LABELS.flatMap(([key, label]) => {
    const v = params.get(key);
    return v ? [`${label} ${v.replace(/^nba:/, '')}`] : [];
  }).join(', ');
}
export const fileSlug = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 90);
