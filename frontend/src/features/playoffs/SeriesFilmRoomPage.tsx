import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  LeagueGameDetailResponseSchema,
  LeagueSeriesFilmRoomResponseSchema,
  LeagueSeriesIdSchema,
  type LeagueSeriesFilmRoomResponse,
  type LeagueSeriesGameAnalysis,
} from '@nba-performance-explorer/contracts';

import { ResearchShell, ResearchTable } from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import { calendarLabel, LineScore, MarginFlow } from '../league/Scoreboard';
import { fetchLeague, seasonDisplay } from '../league/league-api';
import { LeagueFeedback, LeagueSourceNote } from '../league/LeagueSourceNote';
import { BarChart } from '../../charts/BarChart';
import { MirrorBars } from '../../charts/MirrorBars';
import { useMotionAllowed } from '../../motion/MotionPreference';
import { springs } from '../../motion/tokens';
import { Slate } from '../../ui/Slate';
import { TeamLogo } from '../../ui/TeamLogo';
import { ROUND_NAMES } from './bracket-layout';

const periodName = (p: number) => (p <= 4 ? `Q${p}` : p === 5 ? 'OT' : `${p - 4}OT`);
const signed = (v: number, digits = 0) => {
  const text = Math.abs(v).toFixed(digits);
  return Number(text) === 0 ? text : `${v > 0 ? '+' : '−'}${text}`;
};
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
const endYearOf = (season: string) => String(Number(season.slice(0, 4)) + 1);

export function SeriesFilmRoomPage() {
  const { seriesId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const id = LeagueSeriesIdSchema.safeParse(seriesId);
  const gameParam = params.get('game');
  const validGame =
    gameParam === null ||
    (/^[1-7]$/.test(gameParam) && params.getAll('game').length === 1);
  const extra = [...params.keys()].some((k) => k !== 'game');
  const valid = id.success && validGame && !extra;
  const query = useQuery({
    queryKey: ['league', 'series', seriesId],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/series/${encodeURIComponent(seriesId)}`,
        signal,
        LeagueSeriesFilmRoomResponseSchema.parse,
      ),
    enabled: valid,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const data = valid ? query.data : undefined;
  const title = data
    ? `${data.series.teams[0].abbreviation} vs ${data.series.teams[1].abbreviation} film room`
    : 'Series film room';
  return (
    <ResearchShell
      title={title}
      lede={
        <p>
          {data
            ? `${endYearOf(data.season)} NBA playoffs, game by game: every archived final, series progression, box-score totals, game leaders and period breakdowns where available.`
            : 'One NBA playoff series, game by game: every archived final, the series score as it stood, box-score profiles and period breakdowns where available.'}
        </p>
      }
    >
      <nav className="intel-links" aria-label="Related playoff research">
        <Link
          to={
            data
              ? `/games/bracket?season=${data.season}&series=${data.series.id}`
              : '/games/bracket'
          }
        >
          Back to the bracket
        </Link>
        {data ? (
          <Link to={`/standings/race?season=${data.season}`}>
            {seasonDisplay(data.season)} standings race
          </Link>
        ) : null}
      </nav>
      {!valid ? (
        <p role="alert">
          This series link is not supported. Choose a series from{' '}
          <Link to="/games/bracket">the playoff bracket</Link>.
        </p>
      ) : (
        <LeagueFeedback pending={query.isPending} error={query.error} />
      )}
      {data ? (
        <FilmRoom
          data={data}
          selectedNumber={Math.min(
            Number(gameParam ?? data.series.games.length),
            data.series.games.length,
          )}
          onSelect={(n) =>
            setParams(n === data.series.games.length ? {} : { game: String(n) })
          }
        />
      ) : null}
    </ResearchShell>
  );
}

function FilmRoom({
  data,
  selectedNumber,
  onSelect,
}: {
  data: LeagueSeriesFilmRoomResponse;
  selectedNumber: number;
  onSelect: (n: number) => void;
}) {
  const { series, analysis } = data;
  const [a, b] = series.teams;
  const selected = analysis.games.find((g) => g.number === selectedNumber)!;
  const entry = series.games.find((g) => g.number === selectedNumber)!;
  const teamOf = (teamId: string) => (teamId === a.id ? a : b);
  const roundName = series.round ? ROUND_NAMES[series.round] : 'Playoff series';
  const seed = (i: 0 | 1) => (series.seeds ? series.seeds[i] : null);
  const year = endYearOf(data.season);
  const tapes = [
    { code: 'NBA.com', source: 'Archived', variant: 'archive' as const },
    {
      code: analysis.periodBreakdownAvailable
        ? 'FINAL + PERIOD SCORES'
        : 'FINAL + BOX SCORES',
      variant: 'derived' as const,
    },
  ];
  // New saved/shared links always use the canonical season-specific ID so repeated matchups cannot collide.
  const path = `/games/series/${series.id}${selectedNumber === series.games.length ? '' : `?game=${selectedNumber}`}`;
  return (
    <>
      <section className="fr-hero" aria-label="Series result">
        <span className="fr-hero__kicker">
          Film room · {roundName}
          {series.conference ? ` · ${series.conference}ern Conference` : ''} · {year} (
          {seasonDisplay(data.season)})
        </span>
        <div className="fr-hero__board">
          {([0, 1] as const).map((i) => {
            const team = series.teams[i];
            const won = series.winner?.id === team.id;
            return (
              <div
                key={team.id}
                className={`fr-hero__side ${won ? 'is-won' : series.winner ? 'is-out' : ''}`}
              >
                {seed(i) !== null ? (
                  <span className="fr-hero__seed">Seed {seed(i)}</span>
                ) : null}
                <span className="fr-hero__abbr fr-hero__abbr--logo">
                  <TeamLogo team={team} season={data.season} size={56} priority />
                  {team.abbreviation}
                </span>
                <span className="fr-hero__name">{team.name}</span>
                <span className="fr-hero__wins num">{series.wins[i]}</span>
              </div>
            );
          })}
        </div>
        <p className="fr-hero__result">
          {series.winner
            ? `${series.winner.name} won the series ${Math.max(...series.wins)}–${Math.min(...series.wins)}, clinching in Game ${series.games.length} (best of ${series.maxGames}).`
            : `Undecided in the record: ${a.abbreviation} ${series.wins[0]}–${series.wins[1]} ${b.abbreviation} after ${series.games.length} archived games.`}
          {data.champion && series.round === 4
            ? ` ${data.champion.name} are the ${year} NBA champions.`
            : ''}
        </p>
        <nav className="fr-hero__nav" aria-label="Neighbouring series">
          {data.previous.map((prev, i) =>
            prev ? (
              <Link key={prev} to={`/games/series/${prev}`}>
                ← How {series.teams[i as 0 | 1].abbreviation} got here
              </Link>
            ) : null,
          )}
          {data.next ? (
            <Link to={`/games/series/${data.next}`}>
              {series.winner?.abbreviation} next →
            </Link>
          ) : null}
        </nav>
      </section>

      <section className="pmod" aria-labelledby="fr-tape">
        <Slate
          id="fr-tape"
          title="The series, game by game"
          tapes={tapes}
          meta={[
            `${series.games.length} archived games`,
            `Home team won ${series.homeWins}`,
            series.overtimeGames ? `${series.overtimeGames} overtime` : 'No overtime',
          ]}
        />
        <p className="fr-note fr-tape__key">
          Each card&rsquo;s bar grows left when {a.abbreviation} won and right when{' '}
          {b.abbreviation} won, scaled to the series&rsquo; widest margin. Arrow keys
          move between games.
        </p>
        <GameTape data={data} selectedNumber={selectedNumber} onSelect={onSelect} />
        <figure className="pmod__figure">
          <figcaption className="pmod__caption">
            Final margin each game, from {a.name}&apos;s side. Choose a bar to open that
            game.
          </figcaption>
          <BarChart
            data={analysis.games.map((g) => ({
              key: g.gameId,
              label: `Game ${g.number}`,
              value: g.margin,
              tone: g.margin > 0 ? 'accent' : 'default',
              detail: [
                { label: 'Winner', value: teamOf(g.winnerId).abbreviation },
                { label: 'Total points', value: String(g.total) },
              ],
            }))}
            label={`${a.abbreviation} final margin by game`}
            format={(v) => signed(v)}
            height={200}
            selected={selectedNumber - 1}
            onSelect={(i) => onSelect(i + 1)}
            tickLabel={(_, i) => `G${i + 1}`}
          />
        </figure>
      </section>

      <AnimatePresence mode="wait" initial={false}>
        <GamePanel
          key={selected.gameId}
          data={data}
          analysis={selected}
          entry={entry}
        />
      </AnimatePresence>

      <SeriesIntelligence data={data} tapes={tapes} />

      <p className="intel-game__links">
        <Link to={`/teams/${a.id}/season?season=${data.season}`}>
          {a.abbreviation} {seasonDisplay(data.season)} season
        </Link>
        <Link to={`/teams/${b.id}/season?season=${data.season}`}>
          {b.abbreviation} {seasonDisplay(data.season)} season
        </Link>
        {Number(data.season.slice(0, 4)) >= 1996
          ? [a, b].map((t) => (
              <Link
                key={t.id}
                to={`/lab/lineups/nba?season=${data.season}&team=${t.id}&scope=playoffs`}
              >
                {t.abbreviation} playoff lineups
              </Link>
            ))
          : null}
        <Link to={`/games/bracket?season=${data.season}&series=${series.id}`}>
          Series on the bracket
        </Link>
      </p>
      <SaveResearchButton
        kind="analysis"
        label={`${year} ${roundName}: ${a.abbreviation}–${b.abbreviation} film room`}
        path={path}
      />
      <LeagueSourceNote provenance={data.provenance} />
    </>
  );
}

/** The series as a strip of game cards; arrow keys move between games (one tab stop). */
function GameTape({
  data,
  selectedNumber,
  onSelect,
}: {
  data: LeagueSeriesFilmRoomResponse;
  selectedNumber: number;
  onSelect: (n: number) => void;
}) {
  const { series, analysis } = data;
  const [a, b] = series.teams;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const maxMargin = Math.max(...analysis.games.map((g) => Math.abs(g.margin)), 1);
  const move = (e: KeyboardEvent, index: number) => {
    const last = analysis.games.length - 1;
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? Math.min(last, index + 1)
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? Math.max(0, index - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (to === null) return;
    e.preventDefault();
    onSelect(to + 1);
    refs.current[to]?.focus();
  };
  return (
    <ol className="fr-tape" aria-label="Games in the series">
      {analysis.games.map((g, i) => {
        const game = series.games[i]!.game;
        const on = g.number === selectedNumber;
        const winner = g.winnerId === a.id ? a : b;
        const after = series.games[i]!.after;
        const hasOt = (g.overtimePeriods ?? 0) > 0 || g.periods.length > 4;
        return (
          <li key={g.gameId}>
            <button
              ref={(node) => {
                refs.current[i] = node;
              }}
              type="button"
              className={`reset fr-card ${on ? 'is-on' : ''} ${g.margin > 0 ? 'is-a' : 'is-b'}`}
              aria-pressed={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onSelect(g.number)}
              onKeyDown={(e) => move(e, i)}
              aria-label={`Game ${g.number}, ${calendarLabel(game.date)}: ${winner.name} won ${Math.max(game.homeScore, game.awayScore)}–${Math.min(game.homeScore, game.awayScore)}${hasOt ? ' in overtime' : ''}; series ${a.abbreviation} ${after[0]}–${after[1]} ${b.abbreviation}${g.clinching ? ', series clinched' : ''}`}
            >
              <span className="fr-card__no">G{g.number}</span>
              <span className="fr-card__date">{calendarLabel(game.date)}</span>
              <span className="fr-card__score num">
                <span className={game.away.id === winner.id ? 'is-won' : ''}>
                  {game.away.abbreviation} {game.awayScore}
                </span>
                <span className={game.home.id === winner.id ? 'is-won' : ''}>
                  @ {game.home.abbreviation} {game.homeScore}
                </span>
              </span>
              <span className="fr-card__bar" aria-hidden="true">
                <i
                  style={{
                    width: `${(50 * Math.abs(g.margin)) / maxMargin}%`,
                    [g.margin > 0 ? 'right' : 'left']: '50%',
                  }}
                />
              </span>
              <span className="fr-card__after num">
                {after[0]}–{after[1]}
                {g.clinching ? <b>clinched</b> : null}
                {hasOt ? <em> · OT</em> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function GamePanel({
  data,
  analysis,
  entry,
}: {
  data: LeagueSeriesFilmRoomResponse;
  analysis: LeagueSeriesGameAnalysis;
  entry: LeagueSeriesFilmRoomResponse['series']['games'][number];
}) {
  const allowed = useMotionAllowed();
  const { series } = data;
  const [a, b] = series.teams;
  const game = entry.game;
  // Archived period scores cover almost every playoff game; the game page's own lookup fills a gap.
  const liveDetail = useQuery({
    queryKey: ['league', 'game', game.id],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/games/${encodeURIComponent(game.id)}`,
        signal,
        LeagueGameDetailResponseSchema.parse,
      ),
    enabled: analysis.periods.length < 4,
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const livePeriods = liveDetail.data?.lineScore?.periods ?? [];
  const effectiveQuarters = game.quarters.length >= 4 ? game.quarters : livePeriods;
  const aHome = game.home.id === a.id;
  let running = 0;
  const effectivePeriods =
    analysis.periods.length >= 4
      ? analysis.periods
      : effectiveQuarters.map((q) => {
          const pts: [number, number] = aHome ? [q.home, q.away] : [q.away, q.home];
          running += pts[0] - pts[1];
          return { period: q.period, points: pts, cumulativeMargin: running };
        });

  const hasPeriods = effectivePeriods.length >= 4;
  const sumRange = (from: number, to: number): [number, number] =>
    effectivePeriods
      .filter((p) => p.period >= from && p.period <= to)
      .reduce<
        [number, number]
      >((t, p) => [t[0] + p.points[0], t[1] + p.points[1]], [0, 0]);
  const halves =
    analysis.halves ??
    (hasPeriods
      ? {
          first: sumRange(1, 2),
          second: sumRange(3, 4),
          overtime: effectivePeriods.length > 4 ? sumRange(5, 10) : null,
        }
      : null);
  const afterThree = hasPeriods ? effectivePeriods[2]!.cumulativeMargin : null;
  const leaderAfterThree =
    afterThree === null ? null : afterThree > 0 ? a : afterThree < 0 ? b : null;
  const wonFromBehindAfterThree =
    analysis.wonFromBehindAfterThree ??
    (afterThree !== null &&
      afterThree !== 0 &&
      Math.sign(afterThree) !== Math.sign(analysis.margin));

  const lineScoreGame = {
    home: game.home,
    away: game.away,
    homeScore: game.homeScore,
    awayScore: game.awayScore,
    quarters: effectiveQuarters,
  };
  const otCount = hasPeriods
    ? Math.max(0, effectivePeriods.length - 4)
    : (game.overtimePeriods ?? 0);

  return (
    <motion.section
      className="pmod fr-game"
      aria-labelledby="fr-game-title"
      initial={allowed ? { opacity: 0, y: 12 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={allowed ? { opacity: 0, y: -8 } : { opacity: 1 }}
      transition={allowed ? springs.data : { duration: 0 }}
      aria-live="polite"
    >
      <Slate
        id="fr-game-title"
        title={`Game ${analysis.number}: ${game.away.abbreviation} ${game.awayScore} @ ${game.home.abbreviation} ${game.homeScore}`}
        tapes={[{ code: 'NBA.com', source: 'Archived', variant: 'archive' }]}
        meta={[
          calendarLabel(game.date),
          game.venue ??
            (liveDetail.data?.venue?.arena
              ? [liveDetail.data.venue.arena, liveDetail.data.venue.city]
                  .filter(Boolean)
                  .join(', ')
              : otCount > 0
                ? `${otCount} OT`
                : 'Regulation'),
          `Series after: ${a.abbreviation} ${entry.after[0]}–${entry.after[1]} ${b.abbreviation}`,
        ]}
        actions={
          <Link className="btn btn--sm" to={`/games/${game.id}`}>
            {game.hasPlayByPlay
              ? 'Open box score & play-by-play'
              : 'Open full box score'}
          </Link>
        }
      />
      {hasPeriods ? (
        <>
          <div className="fr-game__grid">
            <div>
              <h3 className="fr-sub">Line score</h3>
              <LineScore game={lineScoreGame} />
              <h3 className="fr-sub">Margin at each period&rsquo;s end</h3>
              <MarginFlow game={lineScoreGame} />
            </div>
            <div>
              <h3 className="fr-sub">Points by period</h3>
              <MirrorBars
                nameA={a.abbreviation}
                nameB={b.abbreviation}
                sharedMax={Math.max(...effectivePeriods.flatMap((p) => p.points), 1)}
                rows={effectivePeriods.map((p) => ({
                  label: periodName(p.period),
                  a: p.points[0],
                  b: p.points[1],
                  displayA: String(p.points[0]),
                  displayB: String(p.points[1]),
                }))}
              />
              {halves ? (
                <dl className="statgrid fr-game__facts">
                  <div className="statgrid__cell">
                    <dt>First half</dt>
                    <dd>
                      {halves.first[0]}–{halves.first[1]}
                    </dd>
                  </div>
                  <div className="statgrid__cell">
                    <dt>Second half</dt>
                    <dd>
                      {halves.second[0]}–{halves.second[1]}
                    </dd>
                  </div>
                  {halves.overtime ? (
                    <div className="statgrid__cell">
                      <dt>Overtime</dt>
                      <dd>
                        {halves.overtime[0]}–{halves.overtime[1]}
                      </dd>
                    </div>
                  ) : null}
                  <div className="statgrid__cell">
                    <dt>After three</dt>
                    <dd>
                      {leaderAfterThree
                        ? `${leaderAfterThree.abbreviation} +${Math.abs(afterThree!)}`
                        : 'Level'}
                    </dd>
                  </div>
                </dl>
              ) : null}
              {wonFromBehindAfterThree ? (
                <p className="fr-note">
                  {(analysis.margin > 0 ? a : b).name} trailed after three quarters and
                  won. Quarter totals only — play-by-play is separate on the game page.
                </p>
              ) : null}
            </div>
          </div>
          <ResearchTable label={`Game ${analysis.number} period scores`}>
            <table>
              <caption>
                Points per period and {a.abbreviation}&rsquo;s running margin
              </caption>
              <thead>
                <tr>
                  <th scope="col">Period</th>
                  <th scope="col">{a.abbreviation}</th>
                  <th scope="col">{b.abbreviation}</th>
                  <th scope="col">{a.abbreviation} running margin</th>
                </tr>
              </thead>
              <tbody>
                {effectivePeriods.map((p) => (
                  <tr key={p.period}>
                    <th scope="row">{periodName(p.period)}</th>
                    <td>{p.points[0]}</td>
                    <td>{p.points[1]}</td>
                    <td>{signed(p.cumulativeMargin)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
        </>
      ) : (
        <div className="fr-note">
          <p>
            No verified period scores are available for Game {analysis.number}
            {otCount > 0 ? ` (${otCount} OT recorded from team minutes)` : ''}. Final
            score, archived game leaders and the full box score remain available.
          </p>
        </div>
      )}
      {game.leaders.some((l) => l.points || l.rebounds || l.assists) ? (
        <div className="fr-leaders">
          <h3 className="fr-sub">Archived game leaders</h3>
          <dl>
            {game.leaders.map((l) => {
              const team = l.teamId === a.id ? a : b;
              const items = (
                [
                  ['Points', l.points],
                  ['Rebounds', l.rebounds],
                  ['Assists', l.assists],
                ] as const
              ).filter(([, v]) => v !== null);
              return (
                <div key={l.teamId}>
                  <dt>{team.abbreviation}</dt>
                  <dd>
                    {items.length
                      ? items.map(([label, ref], i) => (
                          <span key={label}>
                            {i ? ' · ' : ''}
                            {label}:{' '}
                            <Link
                              to={`/players/${ref!.playerId}?season=${data.season}`}
                            >
                              {ref!.name}
                            </Link>{' '}
                            {ref!.value}
                          </span>
                        ))
                      : 'Not recorded'}
                  </dd>
                </div>
              );
            })}
          </dl>
          <p className="fr-note">
            Derived from the archived NBA.com player box lines for Game{' '}
            {analysis.number}.
          </p>
        </div>
      ) : null}
      <p className="fr-note">{data.playByPlayNote}</p>
    </motion.section>
  );
}

function SeriesIntelligence({
  data,
  tapes,
}: {
  data: LeagueSeriesFilmRoomResponse;
  tapes: { code: string; source?: string; variant: 'archive' | 'derived' }[];
}) {
  const { series, analysis } = data;
  const [a, b] = series.teams;
  const [boxA, boxB] = analysis.teamBox;
  const gameNo = (id: string) => analysis.games.find((g) => g.gameId === id)!.number;
  const team = (id: string) => (id === a.id ? a : b);
  return (
    <section className="pmod" aria-labelledby="fr-intel">
      <Slate
        id="fr-intel"
        title="Series intelligence"
        tapes={[tapes[1]!]}
        meta={[
          `All ${analysis.games.length} archived games`,
          `${a.abbreviation} side first`,
        ]}
      />
      <dl className="statgrid fr-intel">
        <div className="statgrid__cell">
          <dt>Wins</dt>
          <dd>
            {a.abbreviation} {series.wins[0]} · {b.abbreviation} {series.wins[1]}
          </dd>
        </div>
        <div className="statgrid__cell">
          <dt>Points per game</dt>
          <dd>
            {analysis.pointsPerGame[0].toFixed(1)}–
            {analysis.pointsPerGame[1].toFixed(1)}
          </dd>
        </div>
        <div className="statgrid__cell">
          <dt>{a.abbreviation} average margin</dt>
          <dd>{signed(analysis.averageMargin, 1)}</dd>
        </div>
        <div className="statgrid__cell">
          <dt>Average total</dt>
          <dd>{analysis.averageTotal.toFixed(1)}</dd>
        </div>
        <div className="statgrid__cell">
          <dt>Closest game</dt>
          <dd>
            {analysis.closest.margin} pts · G
            {analysis.closest.gameIds.map(gameNo).join(', G')}
          </dd>
        </div>
        <div className="statgrid__cell">
          <dt>Largest margin</dt>
          <dd>
            {team(analysis.largest.winnerId).abbreviation} by {analysis.largest.margin}{' '}
            · G{gameNo(analysis.largest.gameId)}
          </dd>
        </div>
        {analysis.widestPeriod ? (
          <div className="statgrid__cell">
            <dt>Widest period gap</dt>
            <dd>
              {analysis.widestPeriod.period}:{' '}
              {analysis.widestPeriod.margin === 0
                ? 'level'
                : `${(analysis.widestPeriod.margin > 0 ? a : b).abbreviation} +${Math.abs(analysis.widestPeriod.margin)}`}
            </dd>
          </div>
        ) : null}
        {analysis.comebacksAfterThree !== null ? (
          <div className="statgrid__cell">
            <dt>Won after trailing at Q3</dt>
            <dd>{analysis.comebacksAfterThree}</dd>
          </div>
        ) : null}
      </dl>

      <ResearchTable label="Series team box-score comparison">
        <table>
          <caption>
            Archived team box totals across all {analysis.games.length} games
          </caption>
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">PPG</th>
              <th scope="col">RPG</th>
              <th scope="col">APG</th>
              <th scope="col">TOV</th>
              <th scope="col">FG%</th>
              <th scope="col">3P%</th>
              <th scope="col">FT%</th>
              <th scope="col">eFG%</th>
              <th scope="col">TS%</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                [a, boxA],
                [b, boxB],
              ] as const
            ).map(([t, box]) => (
              <tr key={t.id}>
                <th scope="row">{t.abbreviation}</th>
                <td>{box.pointsPerGame.toFixed(1)}</td>
                <td>{box.reboundsPerGame?.toFixed(1) ?? '—'}</td>
                <td>{box.assistsPerGame?.toFixed(1) ?? '—'}</td>
                <td>{box.turnoversPerGame?.toFixed(1) ?? '—'}</td>
                <td>{pct(box.fieldGoalPercentage)}</td>
                <td>{pct(box.threePointPercentage)}</td>
                <td>{pct(box.freeThrowPercentage)}</td>
                <td>{pct(box.effectiveFieldGoalPercentage)}</td>
                <td>{pct(box.trueShootingPercentage)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ResearchTable>

      {analysis.periodBreakdownAvailable && analysis.periodTotals.length > 0 ? (
        <div className="fr-periods">
          <h3 className="fr-sub">Points by period across the series</h3>
          <MirrorBars
            nameA={a.abbreviation}
            nameB={b.abbreviation}
            sharedMax={Math.max(...analysis.periodTotals.flatMap((p) => p.points), 1)}
            rows={analysis.periodTotals.map((p) => ({
              label: p.period,
              a: p.points[0],
              b: p.points[1],
              displayA: String(p.points[0]),
              displayB: String(p.points[1]),
            }))}
          />
        </div>
      ) : null}

      <ResearchTable label="Series exact values">
        <table>
          <caption>
            Every archived game; margins from {a.abbreviation}&rsquo;s side
          </caption>
          <thead>
            <tr>
              <th scope="col">Game</th>
              <th scope="col">Winner</th>
              <th scope="col">{a.abbreviation}</th>
              <th scope="col">{b.abbreviation}</th>
              <th scope="col">Margin</th>
              {analysis.periodBreakdownAvailable ? (
                <>
                  <th scope="col">After Q3</th>
                  <th scope="col">1st half</th>
                  <th scope="col">2nd half</th>
                </>
              ) : (
                <th scope="col">Overtime</th>
              )}
            </tr>
          </thead>
          <tbody>
            {analysis.games.map((g) => {
              const aPts = (g.total + g.margin) / 2;
              return (
                <tr key={g.gameId}>
                  <th scope="row">
                    <Link to={`/games/${g.gameId}`}>Game {g.number}</Link>
                  </th>
                  <td>{team(g.winnerId).abbreviation}</td>
                  <td>{aPts}</td>
                  <td>{g.total - aPts}</td>
                  <td>{signed(g.margin)}</td>
                  {analysis.periodBreakdownAvailable && g.halves ? (
                    <>
                      <td>{signed(g.periods[2]!.cumulativeMargin)}</td>
                      <td>
                        {g.halves.first[0]}–{g.halves.first[1]}
                      </td>
                      <td>
                        {g.halves.second[0]}–{g.halves.second[1]}
                      </td>
                    </>
                  ) : (
                    <td>
                      {g.overtimePeriods && g.overtimePeriods > 0
                        ? `${g.overtimePeriods} OT`
                        : '—'}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ResearchTable>
      <p className="fr-note">
        {data.periodNote} {data.playByPlayNote}
      </p>
    </section>
  );
}
