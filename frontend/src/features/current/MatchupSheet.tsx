import { useId, useState } from 'react';
import { Link } from 'react-router';
import type {
  CurrentGameResponse,
  CurrentTeamSide,
  ListedPlayer,
} from '@nba-performance-explorer/contracts';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { TeamLogo } from '../../ui/TeamLogo';
import { longDate } from '../league/game-format';
import { feedAge, localTime, plainReason } from './current-format';
import { StartingFive } from './StartingFive';
import { StatusMark } from './StatusMark';
import { WhatChanged } from './WhatChanged';

const FIRST = 6;

function Listed({ p }: { p: ListedPlayer }) {
  const why = plainReason(p.reason);
  return (
    <li>
      <PlayerAvatar playerId={p.player.playerId} name={p.player.name} size={40} />
      <span className="sheet__who">
        <Link to={`/players/${p.player.playerId}`}>{p.player.name}</Link>
        {why ? <small>{why}</small> : null}
      </span>
      <span className="sheet__status">
        <StatusMark status={p.status} />
        {p.previous && p.previous !== p.status && p.previous !== 'unlisted' ? (
          <small>was {p.previous}</small>
        ) : null}
      </span>
    </li>
  );
}

function Side({ side, closed }: { side: CurrentTeamSide; closed: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { starters, lastStarted } = side;
  const listed = side.listed.filter((p) => !p.assignment);
  const away = side.listed.filter((p) => p.assignment);
  const shown = open ? listed : listed.slice(0, FIRST);
  const more = listed.length - FIRST;
  const known = starters.players.length === 5;
  return (
    <article className="sheet__side" aria-labelledby={id}>
      <h3 id={id}>
        <TeamLogo team={side.team} size={26} />
        <Link to={`/teams/${side.team.id}`}>{side.team.name}</Link>
      </h3>
      <div className="sheet__group">
        <h4>
          {known
            ? starters.state === 'confirmed'
              ? 'Starters'
              : 'Projected starters'
            : lastStarted
              ? 'Started last game'
              : 'Starters'}
          <span className={known && starters.state === 'confirmed' ? 'is-sure' : ''}>
            {known
              ? starters.state === 'confirmed'
                ? 'Confirmed'
                : 'Not confirmed'
              : lastStarted
                ? longDate(lastStarted.date).replace(/, \d{4}$/, '')
                : ''}
          </span>
        </h4>
        {known ? (
          <StartingFive
            players={starters.players}
            label={`${side.team.name}, ${starters.state} starters`}
          />
        ) : lastStarted?.players.length ? (
          <StartingFive
            players={lastStarted.players}
            label={`${side.team.name}, starters in their last game`}
          />
        ) : null}
        {known ? null : (
          <p className="sheet__note">
            {closed
              ? 'No starting group was recorded for this game.'
              : `${lastStarted ? 'Tonight’s group is not out yet.' : 'Not out yet.'} Teams confirm theirs about half an hour before tip-off.`}
          </p>
        )}
      </div>
      <div className="sheet__group">
        <h4>
          Availability
          <span>
            {side.report === 'submitted' && side.reportPublishedAt
              ? localTime(side.reportPublishedAt)
              : ''}
          </span>
        </h4>
        {side.report === 'submitted' ? (
          listed.length ? (
            <ul className="sheet__list">
              {shown.map((p) => (
                <Listed key={p.player.playerId} p={p} />
              ))}
            </ul>
          ) : (
            <p className="sheet__clear">Everyone is available.</p>
          )
        ) : (
          <p className="sheet__note">
            {closed
              ? 'No injury report was recorded for this game.'
              : side.report === 'pending'
                ? 'The team has not handed in its report yet. It is due the evening before a game.'
                : side.report === 'not-due'
                  ? 'No injury report covers this game yet.'
                  : 'The injury report has not been received.'}
          </p>
        )}
        {more > 0 ? (
          <button
            type="button"
            className="reset link-button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Show fewer' : `${more} more`}
          </button>
        ) : null}
        {away.length ? (
          <p className="sheet__note">
            In the G League:{' '}
            {away.map((p, i) => (
              <span key={p.player.playerId}>
                {i ? ', ' : ''}
                <Link to={`/players/${p.player.playerId}`}>{p.player.name}</Link>
              </span>
            ))}
          </p>
        ) : null}
        {side.unmatched ? (
          <p className="sheet__note">
            {side.unmatched === 1
              ? 'One name on the report could not be matched to a player.'
              : `${side.unmatched} names on the report could not be matched to players.`}
          </p>
        ) : null}
      </div>
    </article>
  );
}

/** Both teams side by side: who starts, who is out and who might be. */
export function MatchupSheet({ data }: { data: CurrentGameResponse }) {
  const age = data.closed ? null : feedAge(data.feeds.report);
  const at = data.feeds.report.publishedAt;
  // Starting groups fetched while catching up were not known here before the game.
  const readAfter =
    data.closed && data.startTimeUtc
      ? data.teams
          .map((t) => t.starters.observedAt)
          .find(
            (seen) =>
              seen && Date.parse(seen) > Date.parse(data.startTimeUtc!) + 3600_000,
          )
      : null;
  return (
    <div className="sheet-wrap">
      {data.replay ? <ReplayNote name={data.replay} /> : null}
      <WhatChanged data={data} />
      <section
        className="sheet"
        aria-label={data.closed ? 'Before tip-off' : 'Who’s playing'}
      >
        {data.teams.map((side) => (
          <Side key={side.team.id} side={side} closed={data.closed} />
        ))}
      </section>
      <p className="sheet__asof">
        {data.closed
          ? `As it stood at tip-off. ${readAfter ? `Starters were read afterwards, ${localTime(readAfter)}. ` : ''}`
          : age
            ? `${age}. This may be out of date. `
            : ''}
        {!data.closed && at ? `NBA injury report of ${localTime(at)}. ` : ''}
        <Link to="/explore/coverage#cov-status">Sources</Link>
      </p>
    </div>
  );
}

export function ReplayNote({ name }: { name: string }) {
  return (
    <p className="replay-note" role="note">
      <b>Replay, not real news.</b> {name}.
    </p>
  );
}
