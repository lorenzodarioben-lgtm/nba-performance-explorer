import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { CurrentOverviewResponse } from '@nba-performance-explorer/contracts';
import { Reveal } from '../../motion/choreography';
import { Icon } from '../../ui/Icon';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { TeamLogo } from '../../ui/TeamLogo';
import {
  changeText,
  changeTime,
  feedAge,
  localTime,
  surname,
  untilTip,
} from './current-format';
import { useCurrentOverview } from './current-queries';
import { ReplayNote } from './MatchupSheet';
import { longDate, tipOff } from '../league/game-format';

type Game = CurrentOverviewResponse['games'][number];

function GameRow({ game }: { game: Game }) {
  const doubts = game.sides.flatMap((s) => s.notable).slice(0, 4);
  const word: Record<string, string> = {
    out: 'out',
    doubtful: 'doubtful',
    questionable: 'questionable',
  };
  return (
    <li>
      <Link
        to={`/games/${game.gameId}`}
        aria-label={`${game.away.name} at ${game.home.name}${game.startTimeUtc ? `, ${tipOff(game.startTimeUtc)}` : ''}`}
      >
        <time dateTime={game.startTimeUtc ?? game.date}>
          {game.startTimeUtc ? tipOff(game.startTimeUtc) : 'TBD'}
        </time>
        <span className="nextup__teams">
          <TeamLogo team={game.away} size={30} />
          <b>{game.away.abbreviation}</b>
          <i>at</i>
          <TeamLogo team={game.home} size={30} />
          <b>{game.home.abbreviation}</b>
        </span>
        <span className="nextup__out">
          {doubts
            .map((d) => `${surname(d.player.name)} ${word[d.status] ?? ''}`)
            .join(' · ')}
        </span>
        <Icon name="arrowRight" size={16} />
      </Link>
    </li>
  );
}

/** The day of the next games and the wait for the first one, kept current on an open page. */
function SlateHeading({ first, date }: { first: string | undefined; date: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const until = first ? untilTip(first, now) : null;
  // The overview reports scheduled times only, never game status.
  const wait = !first
    ? 'Tip-off time unconfirmed'
    : until
      ? 'First tip-off ' + until
      : 'Status unconfirmed';
  return (
    <h2 id="nextup-title">
      <span className="nextup__day">{longDate(date)} (ET)</span> <small>{wait}</small>
    </h2>
  );
}

interface NewsItem {
  key: string;
  to: string;
  player: { playerId: string; name: string } | null;
  main: string;
  detail: string;
}
/** How many updates show before asking for the rest. */
const FIRST = 5;

/**
 * Injury and roster news. The newest few are always in view; the label opens the rest. A quiet
 * day and a source that has stopped answering are said in different words.
 */
function LatestUpdates({
  news,
  trouble,
}: {
  news: NewsItem[];
  trouble: string | null;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const more = news.length > FIRST;
  const close = () => {
    setOpen(false);
    toggle.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open || !more) return;
    event.stopPropagation();
    close();
  };
  const label = <span className="nextup__label">Latest updates</span>;
  return (
    <div className="nextup__col" onKeyDown={onKeyDown}>
      <h3>
        {more ? (
          <button
            ref={toggle}
            type="button"
            className="reset nextup__toggle"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen(!open)}
          >
            {label}
            <span className="nextup__more" aria-hidden="true">
              {open ? 'Show less' : `All ${news.length}`}
              <Icon name="chevronDown" size={18} />
            </span>
          </button>
        ) : (
          label
        )}
      </h3>
      <div>
        {trouble || !news.length ? (
          <p className="nextup__state" role="status">
            {trouble ?? 'No injury or roster changes to report.'}
          </p>
        ) : null}
        <ol className="nextup__news" id={listId}>
          {(open ? news : news.slice(0, FIRST)).map((n) => (
            <li key={n.key}>
              <Link to={n.to}>
                {n.player ? (
                  <PlayerAvatar
                    playerId={n.player.playerId}
                    name={n.player.name}
                    size={36}
                  />
                ) : null}
                <span>
                  {n.main}
                  <small>{n.detail}</small>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** The next slate and the news that matters for it, straight after the introduction. */
export function NextUp() {
  const { data, isError } = useCurrentOverview();
  if (!data?.recorded || !data.games.length) return null;
  const date = data.date ?? data.games[0]!.date;
  const first = data.games.every((g) => g.startTimeUtc)
    ? data.games.map((g) => g.startTimeUtc!).sort()[0]
    : undefined;
  const news: NewsItem[] = [
    // Newest first: a player's latest status stands for the ones before it.
    ...data.changes
      .filter(
        (c, i, list) =>
          !c.player ||
          list.findIndex((x) => x.player?.playerId === c.player!.playerId) === i,
      )
      .map((c) => {
        const { main, was } = changeText(c);
        return {
          key: c.id,
          to: `/games/${c.gameId}`,
          player: c.player,
          main,
          detail: `${was ? `${was} · ` : ''}${localTime(changeTime(c))}`,
        };
      }),
    ...data.moves.map((m) => ({
      key: m.id,
      to: m.players[0]
        ? `/players/${m.players[0].playerId}`
        : `/teams/${m.teams[0]?.id}`,
      player: m.players[0] ?? null,
      main: m.lines[0]!.replace(/\.$/, ''),
      detail: `${m.type === 'trade' && m.lines.length > 1 ? 'part of a trade · ' : ''}${longDate(m.date).replace(/, \d{4}$/, '')}`,
    })),
  ];
  const late = [
    { name: 'Injury news', age: feedAge(data.feeds.report) },
    { name: 'Roster news', age: feedAge(data.feeds.moves) },
  ].filter((f) => f.age);
  const trouble = isError
    ? `Updates can’t be reached right now. These are from ${localTime(data.servedAt)}.`
    : late.length
      ? late.map((f) => `${f.name}: ${f.age!.toLowerCase()}.`).join(' ')
      : null;
  return (
    <section className="nextup wrap" aria-labelledby="nextup-title">
      {data.replay ? <ReplayNote name={data.replay} /> : null}
      <Reveal variant="fade" className="nextup__inner">
        <div className="nextup__col">
          <div>
            <SlateHeading key={first ?? date} first={first} date={date} />
            <p className="nextup__state">
              {isError && 'Refresh failed. '}Schedule as of{' '}
              <time dateTime={data.servedAt}>
                {new Date(data.servedAt).toLocaleString()}
              </time>
              . Tip-offs in your time zone.{' '}
              <Link to={'/games?date=' + date}>Check game status</Link>
            </p>
          </div>
          {/* One cell for the list and its link: the column has only two shared rows. */}
          <div>
            <ol className="nextup__games">
              {data.games.map((g) => (
                <GameRow key={g.gameId} game={g} />
              ))}
            </ol>
            {!data.replay && (
              <Link to="/predictions/games" className="link-arrow nextup__forecasts">
                Game forecasts →
              </Link>
            )}
          </div>
        </div>
        <LatestUpdates news={news} trouble={trouble} />
      </Reveal>
    </section>
  );
}
