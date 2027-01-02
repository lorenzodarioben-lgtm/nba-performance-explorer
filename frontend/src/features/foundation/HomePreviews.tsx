import {
  parseGameDetail,
  LeagueHonoursResponseSchema,
  LeagueStandingsResponseSchema,
} from '@nba-performance-explorer/contracts';
import { marksOf } from '../shot-archive/ShotCourt';
import { studioPath, useShots } from '../shot-archive/ShotChartCard';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { TeamLogo } from '../../ui/TeamLogo';

import { BasketballCourt } from '../../charts/BasketballCourt';
import { Reveal } from '../../motion/choreography';
import { Icon } from '../../ui/Icon';
import { Tape, type TapeSpec } from '../../ui/Tape';
import {
  fetchLeague,
  newestFirst,
  seasonDisplay,
  useLeagueSeasons,
} from '../league/league-api';
import { longDate } from '../league/game-format';

// Home previews read the same genuine archives their destination pages use (and share their
// query keys, so the data is already in the cache when the reader follows the link). While a
// preview loads it shows a still frame; if its archive is unavailable it says so plainly.

const NBA: TapeSpec = { code: 'NBA.com', source: 'Archive', variant: 'archive' };
const SHOTS: TapeSpec = { code: 'NBA.com', source: 'Shots', variant: 'archive' };

function PreviewCard({
  to,
  title,
  eyebrow,
  tape,
  children,
  cta,
}: {
  to: string;
  title: string;
  eyebrow: string;
  tape: TapeSpec;
  children: ReactNode;
  cta: string;
}) {
  return (
    <article className="preview">
      <div className="preview__head">
        <span className="t-eyebrow">{eyebrow}</span>
        <Tape {...tape} />
      </div>
      <h3 className="preview__title">{title}</h3>
      <div className="preview__body">{children}</div>
      <Link to={to} className="link-arrow preview__cta">
        {cta}
        <Icon name="arrowRight" size={15} />
      </Link>
    </article>
  );
}

function Still({ label }: { label: string }) {
  return (
    <div className="preview__still" aria-hidden="true">
      <span>{label}</span>
    </div>
  );
}

function Unavailable() {
  return <p className="preview__off">This archive is not reachable right now.</p>;
}

const CURRY = { players: '201939', season: '2015-16', scope: 'regular-season' };
function ShotPreview() {
  const query = useShots(CURRY);
  const group = query.data?.groups[0];
  const marks = group ? marksOf(group).filter((mark) => mark.y <= 417.5) : null;
  return (
    <PreviewCard
      to={studioPath(CURRY)}
      eyebrow="Shot Studio"
      title="Stephen Curry, 2015–16"
      tape={SHOTS}
      cta="Open the shot chart"
    >
      {query.isPending ? (
        <Still label="Court" />
      ) : query.isError || !marks || !group ? (
        <Unavailable />
      ) : (
        <>
          <BasketballCourt side="bottom" className="preview__court">
            {(projection) =>
              marks.map((mark) => {
                const [x, y] = projection.point(mark.x, mark.y);
                return mark.made ? (
                  <circle
                    key={mark.id}
                    cx={x}
                    cy={y}
                    r={3}
                    fill="#f4f3f1"
                    stroke="#0a0a0b"
                    strokeWidth={0.75}
                    className="shot-mark"
                  />
                ) : (
                  <path
                    key={mark.id}
                    d={`M${x - 2.5} ${y - 2.5}L${x + 2.5} ${y + 2.5}M${x - 2.5} ${y + 2.5}L${x + 2.5} ${y - 2.5}`}
                    stroke="#ef4444"
                    strokeWidth={1.4}
                    className="shot-mark"
                  />
                );
              })
            }
          </BasketballCourt>
          <p className="preview__fact">
            <b>{group.attempts.toLocaleString('en-US')}</b> attempts ·{' '}
            <b>
              {group.fgPercentage === null
                ? '—'
                : `${(group.fgPercentage * 100).toFixed(1)}%`}
            </b>{' '}
            FG
          </p>
        </>
      )}
    </PreviewCard>
  );
}

/** The newest archived season's conference leaders; the standings page adds today's table. */
function StandingsPreview() {
  const seasons = useLeagueSeasons();
  const season = newestFirst(seasons.data?.seasons ?? [])[0]?.season;
  const query = useQuery({
    queryKey: ['league', 'standings', season],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/standings?season=${season}`,
        signal,
        LeagueStandingsResponseSchema.parse,
      ),
    enabled: Boolean(season),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const failed = seasons.isError || query.isError;
  return (
    <PreviewCard
      to="/standings"
      eyebrow="Seasons"
      title={
        season ? `${seasonDisplay(season)} conference leaders` : 'Conference leaders'
      }
      tape={NBA}
      cta="Open the standings"
    >
      {failed ? (
        <Unavailable />
      ) : !query.data ? (
        <Still label="Standings" />
      ) : (
        <div className="preview__ladders">
          {query.data.conferences.map(({ conference, rows }) => (
            <ol
              key={conference}
              className="preview__ladder"
              aria-label={`${conference} top eight`}
            >
              {rows.slice(0, 8).map((row) => (
                <li key={row.team.id}>
                  <span>{row.rank}</span>
                  <b className="withlogo">
                    <TeamLogo team={row.team} season={query.data.season} size={18} />
                    {row.team.abbreviation}
                  </b>
                  <em className="num">
                    {row.wins}–{row.losses}
                  </em>
                </li>
              ))}
            </ol>
          ))}
        </div>
      )}
    </PreviewCard>
  );
}

/** The game that decided the latest championship in the archive. */
function FinalPreview() {
  const honours = useQuery({
    queryKey: ['league', 'honours'],
    queryFn: ({ signal }) =>
      fetchLeague('/api/league/honours', signal, LeagueHonoursResponseSchema.parse),
    retry: false,
    staleTime: Infinity,
  });
  const title = honours.data?.champions[0];
  const query = useQuery({
    queryKey: ['league', 'game', title?.lastGame],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/games/${encodeURIComponent(title!.lastGame)}`,
        signal,
        parseGameDetail,
      ),
    enabled: Boolean(title),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  const last = query.data?.game;
  return (
    <PreviewCard
      to={last ? `/games/${last.id}` : '/games'}
      eyebrow="Games"
      title={
        title
          ? `The game that won the ${seasonDisplay(title.season)} title`
          : 'The last title'
      }
      tape={NBA}
      cta="Open the game"
    >
      {honours.isError || query.isError ? (
        <Unavailable />
      ) : !last ? (
        <Still label="Final" />
      ) : (
        <div className="preview__score">
          <span className="preview__final">Final · {longDate(last.date)}</span>
          {(['away', 'home'] as const).map((side) => {
            const score = last[side].score;
            const other = last[side === 'away' ? 'home' : 'away'].score;
            return (
              <span
                key={side}
                className={`preview__side ${(score ?? 0) > (other ?? 0) ? 'is-won' : ''}`}
              >
                <b className="withlogo">
                  <TeamLogo team={last[side].team} season={title!.season} size={28} />
                  {last[side].team.abbreviation}
                </b>
                <em className="num">{score}</em>
              </span>
            );
          })}
          <dl className="preview__highs">
            {query.data!.highs.slice(0, 3).map((high) => (
              <div key={high.key}>
                <dt>{high.label}</dt>
                <dd>
                  <b className="num">{high.value}</b>{' '}
                  {high.players.map((p) => p.name).join(', ')}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </PreviewCard>
  );
}

export function HomePreviews() {
  return (
    <div className="previews">
      <Reveal variant="rise">
        <ShotPreview />
      </Reveal>
      <Reveal variant="rise" delay={0.08}>
        <StandingsPreview />
      </Reveal>
      <Reveal variant="rise" delay={0.16}>
        <FinalPreview />
      </Reveal>
    </div>
  );
}
