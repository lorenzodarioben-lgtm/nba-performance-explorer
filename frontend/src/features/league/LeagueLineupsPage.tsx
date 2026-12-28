import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { TeamLogo } from '../../ui/TeamLogo';
import { z } from 'zod';
import {
  CanonicalTeamIdSchema,
  LeagueLineupsResponseSchema,
  LeagueSeasonLabelSchema,
  LeagueStandingsResponseSchema,
  LineupScopeSchema,
  LineupStintsResponseSchema,
  ResearchPlayerIdSchema,
  type LeagueLineupsResponse,
  type LineupScope,
} from '@nba-performance-explorer/contracts';
import { ResearchShell, ResearchTable } from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import styles from '../research/research.module.css';
import {
  fetchLeague,
  newestFirst,
  seasonDisplay,
  useLeagueSeasons,
} from './league-api';
import { LeagueFeedback, LeagueSourceNote } from './LeagueSourceNote';
import { longDate } from './game-format';

const QuerySchema = z
  .object({
    season: LeagueSeasonLabelSchema.optional(),
    team: CanonicalTeamIdSchema.optional(),
    scope: LineupScopeSchema.optional(),
    basis: z.enum(['official', 'rebuilt']).optional(),
    player: ResearchPlayerIdSchema.optional(),
    /** The five whose stints are open, as player IDs joined with hyphens. */
    unit: z
      .string()
      .regex(/^\d{1,12}(-\d{1,12}){4}$/)
      .optional(),
    minMinutes: z
      .string()
      .regex(/^\d{1,4}$/)
      .optional(),
  })
  .strict();
const r1 = (v: number | null) => (v === null ? '—' : v.toFixed(1));
const signed = (v: number | null) =>
  v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
const whole = (v: number | null) => (v === null ? '—' : String(Math.round(v)));
const signedWhole = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`;
type Lineup = LeagueLineupsResponse['lineups'][number];

const SCOPES: Record<LineupScope, string> = {
  'regular-season': 'Regular season',
  playoffs: 'Playoffs',
  'play-in': 'Play-in',
};
const minSec = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
const periodName = (p: number) => (p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`);

/** Five-player lineups and on/off splits for one team, season and competition (1996–97 on). */
export function LeagueLineupsPage() {
  const [params, setParams] = useSearchParams();
  const parsed = QuerySchema.safeParse(Object.fromEntries(params));
  const valid =
    parsed.success && [...params.keys()].every((k) => params.getAll(k).length === 1);
  const q = parsed.success ? parsed.data : {};
  const seasons = useLeagueSeasons();
  const eligible = (seasons.data?.seasons ?? []).filter(
    (s) => Number(s.season.slice(0, 4)) >= 1996,
  );
  const season = q.season ?? eligible.at(-1)?.season;
  const standings = useQuery({
    queryKey: ['league', 'standings', season],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/standings?season=${season}`,
        signal,
        LeagueStandingsResponseSchema.parse,
      ),
    enabled: valid && Boolean(season),
    retry: false,
    staleTime: 60 * 60_000,
  });
  const teams = (
    standings.data?.conferences.flatMap((c) => c.rows.map((r) => r.team)) ?? []
  )
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const team =
    q.team ?? teams.find((t) => t.abbreviation === 'BOS')?.id ?? teams[0]?.id;
  const scope = q.scope ?? 'regular-season';
  // A short series leaves few minutes together, so playoffs start from a lower bar.
  const minMinutes = q.minMinutes ?? (scope === 'regular-season' ? '50' : '10');
  const api = new URLSearchParams({
    season: season ?? '',
    team: team ?? '',
    minMinutes,
  });
  if (q.scope) api.set('scope', q.scope);
  if (q.basis) api.set('basis', q.basis);
  if (q.player) api.set('player', q.player);
  const query = useQuery({
    queryKey: ['league', 'lineups', api.toString()],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/lineups?${api}`,
        signal,
        LeagueLineupsResponseSchema.parse,
      ),
    enabled: valid && Boolean(season && team),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const [picked, setPicked] = useState<string[]>([]);
  const update = (patch: Record<string, string | null>) => {
    const copy = new URLSearchParams(params);
    // A unit and a player belong to one team and season.
    if ('season' in patch || 'team' in patch) {
      copy.delete('unit');
      copy.delete('player');
    }
    if ('scope' in patch) copy.delete('unit');
    if (season) copy.set('season', season);
    if (team) copy.set('team', team);
    for (const [k, v] of Object.entries(patch)) {
      if (v) copy.set(k, v);
      else copy.delete(k);
    }
    setPicked([]);
    setParams(copy);
  };
  const data = valid ? query.data : undefined;
  const chosen = (data?.lineups ?? []).filter((l) => picked.includes(l.id));
  const toggle = (id: string) =>
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2),
    );
  const path = `/lab/lineups/nba${params.size ? `?${params}` : ''}`;
  return (
    <ResearchShell
      title="Lineups"
      lede={
        <p>
          Every five-player group a team used, how it did, and each player’s on/off
          split. Regular season, playoffs and play-in since 1996–97.
        </p>
      }
    >
      <p>
        Also: <Link to="/lab/lineups">2017–18 lineup research dataset</Link> ·{' '}
        <Link to="/leaders/teams">Team ratings</Link>
      </p>
      {!valid ? (
        <p role="alert">
          This lineups link is not supported.{' '}
          <button type="button" onClick={() => setParams({})}>
            Start again
          </button>
        </p>
      ) : (
        <LeagueFeedback
          pending={Boolean(season && team) && query.isPending}
          error={seasons.error ?? query.error}
        />
      )}
      <div className={styles.controls}>
        <label>
          Season
          <select
            value={season ?? ''}
            onChange={(e) => update({ season: e.target.value })}
          >
            {newestFirst(eligible).map((s) => (
              <option key={s.season} value={s.season}>
                {seasonDisplay(s.season)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Team
          <select value={team ?? ''} onChange={(e) => update({ team: e.target.value })}>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Competition
          <select
            value={scope}
            onChange={(e) =>
              update({
                scope: e.target.value === 'regular-season' ? null : e.target.value,
              })
            }
          >
            {(Object.keys(SCOPES) as LineupScope[])
              .filter((s) => s === scope || !data || data.scopes.includes(s))
              .map((s) => (
                <option key={s} value={s}>
                  {SCOPES[s]}
                </option>
              ))}
          </select>
        </label>
        <label>
          Figures
          <select
            value={q.basis ?? ''}
            onChange={(e) => update({ basis: e.target.value || null })}
          >
            <option value="">NBA.com’s when published</option>
            <option value="rebuilt">Rebuilt from stints</option>
          </select>
        </label>
        <label>
          With player
          <select
            value={q.player ?? ''}
            onChange={(e) => update({ player: e.target.value || null })}
          >
            <option value="">Anyone</option>
            {q.player && !data?.onOff.some((p) => p.playerId === q.player) ? (
              <option value={q.player}>Chosen player</option>
            ) : null}
            {data?.onOff.map((p) => (
              <option key={p.playerId} value={p.playerId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Minimum minutes together
          <input
            type="number"
            min={0}
            max={4000}
            value={minMinutes}
            onChange={(e) => update({ minMinutes: e.target.value || null })}
          />
        </label>
      </div>
      {data ? (
        <>
          <p className="season-mark">
            <TeamLogo team={data.team} season={data.season} size={44} fallback="abbr" />
            <span>
              <b>{data.team.name}</b> {seasonDisplay(data.season)}
              <small>
                {data.totalLineups} five-player units,{' '}
                {SCOPES[data.scope].toLowerCase()}
              </small>
            </span>
          </p>
          <p className="team-note" data-testid="lineup-basis">
            <b>
              {data.basis === 'official' ? 'NBA.com’s own ratings' : 'Rebuilt ratings'}
            </b>
            {data.basisNote ? `. ${data.basisNote}` : '.'}
            {data.games
              ? ` ${data.games.used} of ${data.games.eligible} games counted.`
              : ''}
          </p>
          {data.games?.excluded.length ? (
            <ul className="league-unavailable">
              {data.games.excluded.map((g) => (
                <li key={g.gameId}>
                  <Link to={`/games/${g.gameId}`}>{longDate(g.date)}</Link> is left out:{' '}
                  {g.reason.toLowerCase()}.
                </li>
              ))}
            </ul>
          ) : null}
          <ul className="league-unavailable">
            {data.definitions.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          {chosen.length === 2 ? (
            <Compare a={chosen[0]!} b={chosen[1]!} />
          ) : (
            <p className="team-note">
              Choose two lineups to compare them side by side.
            </p>
          )}
          <ResearchTable label="Lineups">
            <table>
              <caption>
                {data.lineups.length} of {data.totalLineups} lineups with at least{' '}
                {data.minMinutes} minutes together, most minutes first
                {data.lineups.length === 60 ? ' (first 60)' : ''}
              </caption>
              <thead>
                <tr>
                  {[
                    'Compare',
                    'Lineup',
                    'Stints',
                    'GP',
                    'MIN',
                    'POSS',
                    'ORtg',
                    'DRtg',
                    'Net',
                    'Pace',
                  ].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.lineups.map((l) => (
                  <tr
                    key={l.id}
                    className={picked.includes(l.id) ? 'is-picked' : undefined}
                  >
                    <td>
                      <input
                        type="checkbox"
                        checked={picked.includes(l.id)}
                        onChange={() => toggle(l.id)}
                        aria-label={`Compare ${l.players.map((p) => p.name).join(', ')}`}
                      />
                    </td>
                    <th scope="row">
                      {l.players.map((p, i) => (
                        <span key={p.playerId}>
                          {i ? ', ' : ''}
                          <Link to={`/players/${p.playerId}`}>{p.name}</Link>
                        </span>
                      ))}
                    </th>
                    <td>
                      <button
                        type="button"
                        className="reset link-button"
                        aria-label={`Stints for ${l.players.map((p) => p.name).join(', ')}`}
                        onClick={() => {
                          update({ unit: unitOf(l) });
                        }}
                      >
                        Show
                      </button>
                    </td>
                    <td>{l.gamesPlayed}</td>
                    <td>{Math.round(l.ratings.minutes)}</td>
                    <td>{Math.round(l.ratings.possessions)}</td>
                    <td>{r1(l.ratings.offRating)}</td>
                    <td>{r1(l.ratings.defRating)}</td>
                    <td>{signed(l.ratings.netRating)}</td>
                    <td>{r1(l.pace)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
          {!data.lineups.length ? (
            <p role="status">
              No lineup played {data.minMinutes} minutes together. Lower the minimum to
              see the rest.
            </p>
          ) : null}
          {q.unit ? (
            <UnitStints
              season={data.season}
              scope={data.scope}
              team={data.team.id}
              unit={q.unit}
              onClose={() => update({ unit: null })}
            />
          ) : null}
          <h2 className="record-book__h">On and off the floor</h2>
          <ResearchTable label="On/off splits">
            <table>
              <caption>
                Team ratings with each player on the floor and off it; most minutes on
                first
              </caption>
              <thead>
                <tr>
                  {[
                    'Player',
                    'MIN on',
                    'POSS on',
                    'Net on',
                    'MIN off',
                    'POSS off',
                    'Net off',
                    'On − off',
                  ].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.onOff.map((p) => (
                  <tr key={p.playerId}>
                    <th scope="row">
                      <Link to={`/players/${p.playerId}`} className="withface">
                        <PlayerAvatar playerId={p.playerId} name={p.name} size={28} />
                        {p.name}
                      </Link>
                    </th>
                    <td>{Math.round(p.on.minutes)}</td>
                    <td>{Math.round(p.on.possessions)}</td>
                    <td>{signed(p.on.netRating)}</td>
                    <td>{Math.round(p.off.minutes)}</td>
                    <td>{Math.round(p.off.possessions)}</td>
                    <td>{signed(p.off.netRating)}</td>
                    <td>{signed(p.netDifference)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
          <SaveResearchButton
            kind="analysis"
            label={`${data.team.name} ${seasonDisplay(data.season)} ${SCOPES[data.scope].toLowerCase()} lineups`}
            path={path}
          />
          <LeagueSourceNote provenance={data.provenance} />
        </>
      ) : null}
    </ResearchShell>
  );
}

const unitOf = (l: Lineup) => l.players.map((p) => p.playerId).join('-');

/** Every stretch one five-man unit shared the floor, game by game. */
function UnitStints({
  season,
  scope,
  team,
  unit,
  onClose,
}: {
  season: string;
  scope: LineupScope;
  team: string;
  unit: string;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const api = new URLSearchParams({ season, scope, team, unit });
  const query = useQuery({
    queryKey: ['league', 'lineup-stints', api.toString()],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/lineups/stints?${api}`,
        signal,
        LineupStintsResponseSchema.parse,
      ),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const ready = Boolean(query.data);
  useEffect(() => {
    if (ready) heading.current?.focus();
  }, [ready, unit]);
  const d = query.data;
  return (
    <section aria-labelledby="unit-stints">
      <h2 className="record-book__h" id="unit-stints" tabIndex={-1} ref={heading}>
        {d ? d.players.map((p) => p.name).join(', ') : 'Lineup stints'}
      </h2>
      <button type="button" className="btn btn--sm" onClick={onClose}>
        Close stints
      </button>
      <LeagueFeedback pending={query.isPending} error={query.error} />
      {d ? (
        <>
          <p>
            {d.pointsFor}–{d.pointsAgainst} in {Math.round(d.ratings.minutes)} minutes
            across {d.games.length} {d.games.length === 1 ? 'game' : 'games'}, rebuilt
            from recorded stints. Net rating {signed(d.ratings.netRating)}.
          </p>
          <ResearchTable label="Lineup stints">
            <table>
              <caption>Each time these five were on the floor together</caption>
              <thead>
                <tr>
                  {['Game', 'Period', 'Clock', 'Time', 'Score', '+/-', 'POSS'].map(
                    (h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {d.games.flatMap((g) =>
                  g.stints.map((s, i) => (
                    <tr key={`${g.gameId}:${s.period}:${s.from}:${i}`}>
                      <th scope="row">
                        <Link to={`/games/${g.gameId}`}>
                          {g.date} {g.home ? 'vs' : 'at'} {g.opponent.abbreviation}
                        </Link>
                      </th>
                      <td>{periodName(s.period)}</td>
                      <td>
                        {s.from}–{s.to}
                      </td>
                      <td>{minSec(s.seconds)}</td>
                      <td>
                        {s.pointsFor}–{s.pointsAgainst}
                      </td>
                      <td>{signedWhole(s.pointsFor - s.pointsAgainst)}</td>
                      <td>
                        {s.possessions}/{s.opponentPossessions}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </ResearchTable>
        </>
      ) : null}
    </section>
  );
}

function Compare({ a, b }: { a: Lineup; b: Lineup }) {
  const rows: [string, (l: Lineup) => number | null, (v: number | null) => string][] = [
    ['Minutes together', (l) => l.ratings.minutes, whole],
    ['Possessions', (l) => l.ratings.possessions, whole],
    ['Offensive rating', (l) => l.ratings.offRating, r1],
    ['Defensive rating', (l) => l.ratings.defRating, r1],
    ['Net rating', (l) => l.ratings.netRating, signed],
    ['Pace', (l) => l.pace, r1],
  ];
  const label = (l: Lineup) =>
    l.players.map((p) => p.name.split(' ').at(-1)).join(', ');
  return (
    <ResearchTable label="Lineup comparison">
      <table>
        <caption>
          Same team, season and definitions; the smaller sample sets how much a
          difference can mean
        </caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">{label(a)}</th>
            <th scope="col">{label(b)}</th>
            <th scope="col">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, get, fmt]) => {
            const va = get(a),
              vb = get(b);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{fmt(va)}</td>
                <td>{fmt(vb)}</td>
                <td>
                  {va === null || vb === null
                    ? '—'
                    : fmt === whole
                      ? signedWhole(va - vb)
                      : signed(va - vb)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ResearchTable>
  );
}
