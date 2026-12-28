import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LeagueHonoursResponseSchema } from '@nba-performance-explorer/contracts';

import { fetchLeague } from '../league/league-api';
import { Reveal, Stagger, StaggerItem } from '../../motion/choreography';

/**
 * The homepage band for the newest rooms: large typographic tiles in the rundown's idiom. One
 * live fact (the latest Finals) comes from the cached champions query; if that source
 * is unavailable the tile simply keeps its description.
 */
export function NewRooms() {
  const honours = useQuery({
    queryKey: ['league', 'honours'],
    queryFn: ({ signal }) =>
      fetchLeague('/api/league/honours', signal, LeagueHonoursResponseSchema.parse),
    retry: false,
    staleTime: Infinity,
  });
  const title = honours.data?.champions[0];
  const finals = title
    ? `${title.season}-r4-${[title.champion.abbreviation, title.runnerUp.abbreviation].sort().join('-')}`
    : null;
  const tiles = [
    {
      to: finals ? `/games/series/${finals}` : '/games/bracket',
      kicker: 'Games',
      title: 'Series film room',
      figure: title ? `${title.wins}–${title.losses}` : '15',
      unit: title ? `${title.champion.abbreviation}, latest Finals` : 'series a season',
      blurb:
        'Any archived playoff series game by game: margins, team box scores, leaders and period scores.',
    },
    {
      to: '/my-nba/stories',
      kicker: 'My NBA',
      title: 'Statistical stories',
      figure: '6',
      unit: 'tools to embed',
      blurb:
        'Write up a finding with live charts between your notes; print or share it.',
    },
    {
      to: '/lab/workbench',
      kicker: 'Labs',
      title: 'Research workbench',
      figure: '639',
      unit: 'player rows',
      blurb: 'Rank, distribute or relate any recorded metric, with the cohort stated.',
    },
    {
      to: '/compare/recorded?players=203999,203507',
      kicker: 'Compare',
      title: 'Comparison studio',
      figure: '4',
      unit: 'players at once',
      blurb: 'One shared scale, the widest gaps first, and plain statements.',
    },
    {
      to: '/lab/shots?players=201939&season=2015-16&scope=regular-season&view=density&region=-8,-6,8,8',
      kicker: 'Labs',
      title: 'Shot Studio regions',
      figure: '31',
      unit: 'seasons of shots',
      blurb: 'Drag a box on the court; every summary follows it.',
    },
    {
      to: '/games/bracket',
      kicker: 'Games',
      title: 'Playoff bracket',
      figure: '15',
      unit: 'series a season',
      blurb: 'Every NBA postseason from 1983–84 on as series, matchups and a bracket.',
    },
  ];
  return (
    <section className="newrooms wrap" aria-labelledby="newrooms-title">
      <div className="ontape__head">
        <Reveal variant="mask">
          <h2 id="newrooms-title" className="rundown__title">
            New in the film room
          </h2>
        </Reveal>
        <Reveal variant="fade" delay={0.15}>
          <p className="ontape__note">
            Built on the NBA.com archive since 1983–84 and committed specialist studies
            — same verified sources, more ways in.{' '}
            <Link to="/tour" className="newrooms__tour">
              Take the five-minute tour →
            </Link>
          </p>
        </Reveal>
      </div>
      <Stagger as="ul" className="newrooms__grid" gap={0.06}>
        {tiles.map((tile) => (
          <StaggerItem as="li" key={tile.title}>
            <Link to={tile.to} className="newroom">
              <span className="newroom__kicker">{tile.kicker}</span>
              <span className="newroom__figure" aria-hidden="true">
                {tile.figure}
                <small>{tile.unit}</small>
              </span>
              <b className="newroom__title">{tile.title}</b>
              <span className="newroom__blurb">{tile.blurb}</span>
            </Link>
          </StaggerItem>
        ))}
      </Stagger>
    </section>
  );
}
