import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import type { PredictionBundle } from '@nba-performance-explorer/contracts';
import { teamLogo } from '../teams/teamLogos';
export type Status = Pick<
  PredictionBundle,
  'snapshot' | 'paths' | 'cutoff' | 'model' | 'season' | 'through' | 'generated'
> & {
  available: boolean;
  scenarios: boolean;
  precise: boolean;
  warnings: string[];
  coherent: string | null;
  worstSEpp: number;
  mode: string;
  scheduleChecked?: string;
  refresh?: { mode: string; changed: string | null; failure: string | null };
  reconciliation: { accepted: number; future: number; phase: string };
};
export type Team = PredictionBundle['teams'][string] & {
  p10_50_90: number[];
  swing:
    | (NonNullable<PredictionBundle['teams'][string]['swing']> & {
        ifWin: number;
        ifLoss: number;
      })
    | null;
};
export type Game = PredictionBundle['games'][number] & {
  neutral: boolean | null;
  drivers: Record<string, number | null>;
};
export type Season = {
  titles: Record<string, number> | null;
  teams: Record<string, Omit<Team, 'route' | 'opponents'>>;
};
export type Player = { id: string; team: string; name: string; minutes: number };
export type Fixture = Pick<Game, 'home' | 'away' | 'date' | 'tip' | 'id'>;
export type Info = {
  records: Record<string, { id: string; w: number; l: number }>;
  players: Player[];
  blocked: string[];
  schedule: Fixture[];
  locked: { id: string; h: string; a: string; hp: number; ap: number; date: string }[];
  graded: {
    id: string;
    home: string;
    away: string;
    homeWin: number;
    score: number[];
    issued: string;
    tip: string;
  }[];
};
export type Base = {
  now: number;
  s: Status;
  latest: Status;
  team: string;
  season: Season | undefined;
  info: Info | undefined;
  order: string[];
};
export const Scope = createContext<Base>(null!);
export const useBase = () => useContext(Scope);
export const number = (n: number) => n.toLocaleString('en-US');
export const pct = (x: number, n = 2) =>
  x > 0 && x * 100 < 0.5 * 10 ** -n
    ? '<' + (10 ** -n).toFixed(n) + '%'
    : x < 1 && (1 - x) * 100 < 0.5 * 10 ** -n
      ? '>' + (100 - 10 ** -n).toFixed(n) + '%'
      : (x * 100).toFixed(n) + '%';
export const sign = (v: number, n = 2) =>
  (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(n);
export const date = (d: string) =>
  new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
export const local = (d: string) =>
  new Date(d).toLocaleString('en-GB', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
export const stamp = (d: string) => d.slice(0, 10) + ' · ' + d.slice(11, 16) + ' UTC';
export const byTeam = (g: Fixture, t: string) => g.home === t || g.away === t;
export const versus = (g: Fixture) => g.away + ' at ' + g.home;
export const east = new Set(
  'ATL BOS BKN CHA CHI CLE DET IND MIA MIL NYK ORL PHI TOR WAS'.split(' '),
);
const paints: Record<string, string> = {
  ATL: '#ff6555',
  BOS: '#50e5a3',
  BKN: '#e1dfdc',
  CHA: '#48d9dc',
  CHI: '#ff526a',
  CLE: '#ffbe5c',
  DAL: '#64c2ff',
  DEN: '#ffcd4f',
  DET: '#ff586c',
  GSW: '#ffd450',
  HOU: '#ff4e66',
  IND: '#ffd450',
  LAC: '#ff6d63',
  LAL: '#ffcf58',
  MEM: '#93bfec',
  MIA: '#ff5477',
  MIL: '#83dc9b',
  MIN: '#91de54',
  NOP: '#e6c38a',
  NYK: '#ff9349',
  OKC: '#47c9ff',
  ORL: '#5bbaff',
  PHI: '#5eacff',
  PHX: '#ffa34c',
  POR: '#ff625b',
  SAC: '#bf97ff',
  SAS: '#d1dce5',
  TOR: '#ff5168',
  UTA: '#b79cff',
  WAS: '#ff6b7d',
};
export const color = (t: string) => paints[t] ?? '#89d9ff';
// IDs follow the official NBA franchise sequence. The local logo registry supplies names.
const clubs =
  'ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA'.split(
    ' ',
  );
export const teamId = (t: string) => 'nba:' + (1610612737 + clubs.indexOf(t));
export const mark = (t: string) => teamLogo(teamId(t));
export const name = (t: string) => mark(t)?.identity ?? t;
export const nick = (t: string) =>
  t === 'POR' ? 'Trail Blazers' : name(t).split(' ').at(-1)!;
export const city = (t: string) => name(t).slice(0, -nick(t).length).trim();
export function url(
  view: string,
  team: string,
  snapshot: string,
  fields: Record<string, string> = {},
) {
  return (
    '/predictions' +
    (view ? '/' + view : '') +
    '?' +
    new URLSearchParams({ team, snapshot, ...fields })
  );
}
export async function read<T>(path: string, snapshot: string, signal: AbortSignal) {
  const res = await fetch(
    '/api/predictions/' +
      path +
      (snapshot
        ? (path.includes('?') ? '&' : '?') + 'snapshot=' + encodeURIComponent(snapshot)
        : ''),
    { signal },
  );
  if (!res.ok)
    throw Error(
      res.status === 404 ? 'No forecast for this selection.' : 'Forecast unavailable.',
    );
  const body = await res.json();
  if (snapshot && snapshot !== body.snapshot) {
    // Only the standalone audit can display an older, explicitly dated report.
    if (
      path !== 'performance' ||
      res.headers.get('x-nba-saved') !== '1' ||
      !body.performance ||
      !/^[a-f0-9]{20}$/.test(body.snapshot) ||
      typeof body.generated !== 'string' ||
      !Number.isFinite(Date.parse(body.generated))
    )
      throw Error('Forecast revision changed.');
  }
  return body as T;
}
export function useForecast<T>(path: string, snapshot: string, enabled = true) {
  return useQuery({
    queryKey: ['predictions', snapshot, path],
    queryFn: ({ signal }) => read<T>(path, snapshot, signal),
    staleTime: path === 'status' || path === 'performance' ? 30000 : Infinity,
    refetchInterval: path === 'status' ? 60000 : false,
    retry: false,
    enabled,
  });
}
export const rounds = {
  playoffs: 'First round',
  semis: 'Conf. semis',
  confFinals: 'Conf. finals',
  finals: 'NBA Finals',
  title: 'Champion',
};
export const stages = Object.keys(rounds) as (keyof typeof rounds)[];
