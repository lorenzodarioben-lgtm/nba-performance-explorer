import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  ShotBoxQuerySchema,
  ShotBoxResponseSchema,
  type ShotBoxResponse,
  type ShotScope,
} from '@nba-performance-explorer/contracts';
import { useState } from 'react';
import { fetchLeague, LeagueApiError, seasonDisplay } from '../league/league-api';
import { longDate } from '../league/game-format';
import styles from '../research/research.module.css';
import { studioPath, useShotDirectory } from './ShotChartCard';
import { scopeName } from './shot-names';
import {
  ResearchShell,
  ResearchTable,
  SourceNote,
  QueryFeedback,
} from '../research/ResearchShell';
import { MirrorBars } from '../../charts/MirrorBars';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
const percent = (v: number | null) =>
  v === null ? 'Unavailable' : `${(100 * v).toFixed(1)}%`;
function Cells({ row }: { row: ShotBoxResponse['teams'][number] }) {
  return (
    <>
      <td>
        {row.makes}/{row.attempts}
      </td>
      <td>
        {row.twoMakes}/{row.twoAttempts}
      </td>
      <td>
        {row.threeMakes}/{row.threeAttempts}
      </td>
      <td>{percent(row.fgPercentage)}</td>
      <td>{percent(row.threePercentage)}</td>
      <td>{percent(row.efgPercentage)}</td>
      <td>{row.fieldGoalPoints}</td>
      <td>
        {row.freeThrows === null || row.freeThrowAttempts === null
          ? '—'
          : `${row.freeThrows}/${row.freeThrowAttempts}`}
      </td>
      <td>{row.totalPoints ?? '—'}</td>
      <td>{row.minutes === null ? '—' : Math.round(row.minutes)}</td>
      <td>{row.rebounds ?? '—'}</td>
      <td>{row.assists ?? '—'}</td>
    </>
  );
}
const HEADINGS = [
  'FGM/FGA',
  '2PM/2PA',
  '3PM/3PA',
  'FG',
  '3P',
  'eFG',
  'FG points',
  'FTM/FTA',
  'Points',
  'MIN',
  'REB',
  'AST',
];
/**
 * One game's shooting for every player. The picker (season, competition, team) finds a game; the
 * game ID alone is what a saved link carries.
 */
export function ShotBoxPage() {
  const [params, setParams] = useSearchParams();
  const valid =
    ShotBoxQuerySchema.safeParse(Object.fromEntries(params)).success &&
    [...params.keys()].every((k) => params.getAll(k).length === 1);
  const query = useQuery({
    queryKey: ['research', 'shooting-box', params.toString()],
    queryFn: ({ signal }) =>
      fetchLeague(`/api/shots/box?${params}`, signal, ShotBoxResponseSchema.parse),
    enabled: valid,
    retry: false,
    staleTime: 3600_000,
    refetchOnWindowFocus: false,
  });
  const data = valid ? query.data : undefined;
  const [pick, setPick] = useState<{
    season?: string;
    scope?: ShotScope;
    team?: string;
  }>({});
  const listing = useShotDirectory('2017-18', 'playoffs');
  const seasons = listing.data?.seasons ?? [];
  const season = pick.season ?? data?.season ?? seasons[0]?.season ?? '2017-18';
  const offered = seasons.find((s) => s.season === season)?.scopes ?? [];
  const wanted = pick.scope ?? data?.scope ?? 'regular-season';
  const scope = offered.length && !offered.includes(wanted) ? offered[0]! : wanted;
  const teams = useShotDirectory(season, scope, {}, seasons.length > 0);
  const team = pick.team ?? data?.home.id ?? '';
  const known = teams.data?.teams.some((t) => t.id === team) ? team : '';
  const narrowed = useShotDirectory(season, scope, { team: known }, known !== '');
  const list = known ? narrowed.data : teams.data;
  const games = list?.gamesListed ? list.games : [];
  const update = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p);
  };
  const game = params.get('game') ?? '';
  const title = data ? `${data.away.abbreviation} at ${data.home.abbreviation}` : '';
  return (
    <ResearchShell
      title="Game shooting"
      lede={<p>Twos, threes and points for every player in one game since 1996–97.</p>}
    >
      <div className={styles.controls}>
        <label>
          Shooting season
          <select
            value={season}
            onChange={(e) => setPick({ season: e.target.value, scope, team: known })}
          >
            {!seasons.some((s) => s.season === season) ? (
              <option value={season}>{seasonDisplay(season)}</option>
            ) : null}
            {seasons.map((s) => (
              <option key={s.season} value={s.season}>
                {seasonDisplay(s.season)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Shooting competition
          <select
            value={scope}
            onChange={(e) =>
              setPick({ season, scope: e.target.value as ShotScope, team: known })
            }
          >
            {(offered.length ? offered : [scope]).map((s) => (
              <option key={s} value={s}>
                {scopeName(s)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Shooting team
          <select
            value={known}
            onChange={(e) => setPick({ season, scope, team: e.target.value })}
          >
            <option value="">Any team</option>
            {teams.data?.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Recorded shooting game
          <select
            value={games.some((g) => g.id === game) ? game : ''}
            onChange={(e) => update('game', e.target.value)}
            disabled={!games.length}
          >
            <option value="">
              {games.length
                ? 'Choose a game'
                : teams.isPending || (known && narrowed.isPending)
                  ? 'Loading games…'
                  : 'Choose a team first'}
            </option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.date} {g.away} at {g.home}
              </option>
            ))}
          </select>
        </label>
        <label>
          Shooting box minimum attempts
          <input
            type="number"
            min={1}
            max={1000}
            value={params.get('minAttempts') ?? '1'}
            onChange={(e) => update('minAttempts', e.target.value)}
          />
        </label>
      </div>
      {!game ? (
        <>
          <QueryFeedback pending={listing.isPending} failed={listing.isError} />
          {!listing.isError && <p role="status">Choose a game to see its shooting.</p>}
        </>
      ) : !valid ? (
        <p role="alert">
          That link does not name a game with shots. Choose one above, with a minimum
          from 1 to 1000 attempts.
        </p>
      ) : query.error instanceof LeagueApiError && query.error.status === 404 ? (
        <p role="status">{query.error.message}</p>
      ) : (
        <QueryFeedback pending={query.isPending} failed={query.isError} />
      )}
      {data && (
        <>
          <SourceNote provenance={data.provenance} />
          <h2>
            {data.away.name} at {data.home.name}, {longDate(data.date)}
          </h2>
          <p>
            {data.observedAttempts} attempts by{' '}
            {data.players.filter((p) => p.attempts > 0).length} shooters.{' '}
            {data.reconciled
              ? 'Every player’s attempts, makes and threes equal the box score.'
              : data.difference}
          </p>
          <p className="intel-links">
            <Link to={`/games/${data.gameId}`}>Game page</Link>
            <Link
              to={studioPath({
                season: data.season,
                scope: data.scope,
                game: data.gameId,
              })}
            >
              Shot chart
            </Link>
          </p>
          <label>
            Shareable shooting table URL
            <input
              readOnly
              value={`${window.location.origin}/games/shooting?${params}`}
            />
          </label>
          <SaveResearchButton
            kind="page"
            label={`${title} shooting, ${longDate(data.date)}`}
            path={`/games/shooting?${params}`}
          />
          {data.teams[0] && data.teams[1] ? (
            <MirrorBars
              nameA={data.teams[0].team.name}
              nameB={data.teams[1].team.name}
              rows={(
                [
                  ['FGA', 'attempts'],
                  ['FGM', 'makes'],
                  ['2PA', 'twoAttempts'],
                  ['2PM', 'twoMakes'],
                  ['3PA', 'threeAttempts'],
                  ['3PM', 'threeMakes'],
                  ['FG points', 'fieldGoalPoints'],
                ] as const
              ).map(([label, key]) => ({
                label,
                a: data.teams[0]![key],
                b: data.teams[1]![key],
                displayA: String(data.teams[0]![key]),
                displayB: String(data.teams[1]![key]),
              }))}
            />
          ) : null}
          <ResearchTable label="Observed team shooting">
            <table>
              <caption>Team totals</caption>
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  {HEADINGS.map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.teams.map((r) => (
                  <tr key={r.team.id}>
                    <th scope="row">{r.team.name}</th>
                    <Cells row={r} />
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
          <ResearchTable label="Observed player shooting">
            <table>
              <caption>
                Everyone who played. FG points plus free throws equal points.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col">Team</th>
                  {HEADINGS.map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.players.map((r) => (
                  <tr key={r.playerId}>
                    <th scope="row">
                      <Link to={`/players/${r.playerId}`}>{r.name}</Link>
                    </th>
                    <td>{r.team.abbreviation}</td>
                    <Cells row={r} />
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
          <p>
            Shots: <a href={data.source.url}>{data.source.title}</a>,{' '}
            {data.source.creator}. Free throws, minutes, rebounds and assists: NBA.com
            box score.
          </p>
        </>
      )}
    </ResearchShell>
  );
}
