import { useCurrentPlayer } from './current-queries';
import { localTime, plainReason } from './current-format';
import { ReplayNote } from './MatchupSheet';
import { NextGame } from './NextGame';
import { StatusMark } from './StatusMark';
import { Move } from './TeamNow';

/** One line under the introduction: tonight's status, the next game and how they got here. */
export function PlayerNow({ playerId }: { playerId: string }) {
  const { data } = useCurrentPlayer(playerId);
  if (!data || (!data.next && !data.moves.length)) return null;
  const move = data.moves[0];
  const name = move?.players.find((p) => p.playerId === playerId)?.name ?? data.name;
  const line = move?.lines.find((text) => name && text.includes(name));
  const why = plainReason(data.status?.reason ?? null);
  return (
    <section className="playernow" aria-label="Right now">
      {data.replay ? <ReplayNote name={data.replay} /> : null}
      <div className="playernow__row">
        {data.next && data.team ? (
          <NextGame game={data.next} teamId={data.team.id} />
        ) : null}
        {data.status ? (
          <p className="playernow__status">
            <StatusMark status={data.status.status} />
            <small>
              {why ? `${why} · ` : ''}
              {localTime(data.status.publishedAt)}
            </small>
          </p>
        ) : null}
        {move ? (
          <ol className="moves moves--one" aria-label="Latest move">
            <Move
              move={{
                ...move,
                lines: line ? [line] : move.lines,
              }}
            />
          </ol>
        ) : null}
      </div>
    </section>
  );
}
