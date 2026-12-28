import { useState } from 'react';
import { Link } from 'react-router';
import type {
  CurrentTeamResponse,
  RosterMove,
} from '@nba-performance-explorer/contracts';
import { PlayerAvatar } from '../../ui/PlayerAvatar';
import { Slate } from '../../ui/Slate';
import { longDate } from '../league/game-format';
import { seasonDisplay } from '../league/league-api';
import { feedAge } from './current-format';
import { useCurrentTeam } from './current-queries';
import { ReplayNote } from './MatchupSheet';
import { NextGame } from './NextGame';
import { StatusMark } from './StatusMark';

const shortDate = (date: string) => longDate(date).replace(/, \d{4}$/, '');

/** A move in the league's words; a trade's lines stay together. */
export function Move({ move }: { move: RosterMove }) {
  return (
    <li>
      <time dateTime={move.date}>{shortDate(move.date)}</time>
      <span>
        {move.lines.map((line) => {
          // The first player the sentence names becomes a link, the rest of it stays as written.
          const p = move.players.find((x) => line.includes(x.name));
          const at = p ? line.indexOf(p.name) : -1;
          return (
            <span key={line} className="moves__line">
              {p ? (
                <>
                  {line.slice(0, at)}
                  <Link to={`/players/${p.playerId}`}>{p.name}</Link>
                  {line.slice(at + p.name.length)}
                </>
              ) : (
                line
              )}
            </span>
          );
        })}
      </span>
    </li>
  );
}

function Roster({ data }: { data: CurrentTeamResponse }) {
  return (
    <ul className="roster" aria-label={`${data.team.name} roster`}>
      {data.roster.map((p) => (
        <li key={p.playerId}>
          <PlayerAvatar playerId={p.playerId} name={p.name} size={48} />
          <span>
            <Link to={`/players/${p.playerId}`}>{p.name}</Link>
            <small>
              {[
                p.jersey ? `#${p.jersey}` : null,
                p.position,
                p.twoWay ? 'Two-way' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              {p.joined ? <em>Joined {shortDate(p.joined.date)}</em> : null}
            </small>
          </span>
          {p.status ? <StatusMark status={p.status.status} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** Who is on the team today, what changed lately and whom it plays next. */
export function TeamNow({ teamId, season }: { teamId: string; season: string | null }) {
  const { data } = useCurrentTeam(teamId);
  const [all, setAll] = useState(false);
  if (!data?.recorded || (season && season !== data.season)) return null;
  const age = feedAge(data.feeds.roster);
  const moves = all ? data.moves : data.moves.slice(0, 4);
  return (
    <section className="pmod teamnow" aria-labelledby="team-now">
      <Slate
        id="team-now"
        title="The team today"
        tapes={[{ code: 'NBA.com', source: 'Roster', variant: 'queried' }]}
        meta={[
          ...(data.season ? [seasonDisplay(data.season)] : []),
          `${data.roster.length} players`,
          ...(age ? [`${age}, may be out of date`] : []),
        ]}
      />
      {data.replay ? <ReplayNote name={data.replay} /> : null}
      {data.next ? <NextGame game={data.next} teamId={data.team.id} /> : null}
      <div className="teamnow__cols">
        <Roster data={data} />
        {moves.length ? (
          <div className="moves">
            <h3>Latest moves</h3>
            <ol>
              {moves.map((m) => (
                <Move key={m.id} move={m} />
              ))}
            </ol>
            {data.moves.length > 4 ? (
              <button
                type="button"
                className="reset link-button"
                aria-expanded={all}
                onClick={() => setAll(!all)}
              >
                {all ? 'Show fewer' : 'Earlier this season'}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
