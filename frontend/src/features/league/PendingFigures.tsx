import { useQuery } from '@tanstack/react-query';
import {
  LeaguePendingResponseSchema,
  type LeagueLeadersResponse,
  type LeaguePendingResponse,
} from '@nba-performance-explorer/contracts';
import { Link } from 'react-router';
import { longDate } from './game-format';
import { fetchLeague } from './league-api';

/** Figures of the latest season that NBA.com's own feeds still disagree about. */
export function usePendingFigures(enabled = true) {
  return useQuery({
    queryKey: ['league', 'pending'],
    queryFn: ({ signal }) =>
      fetchLeague('/api/league/pending', signal, LeaguePendingResponseSchema.parse),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });
}

type PendingPlayer = LeaguePendingResponse['players'][number];
const list = (words: readonly string[]) =>
  words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
    : (words[0] ?? '');
const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const shortDate = (date: string) => longDate(date).replace(/, \d{4}$/, '');

function Games({ player }: { player: PendingPlayer }) {
  return player.games.map((g, i) => (
    <span key={g.id}>
      {i ? ', ' : ''}
      <Link to={`/games/${g.id}`}>
        {g.label}, {shortDate(g.date)}
      </Link>
    </span>
  ));
}

/**
 * Beside one player's current-season figures: which of them are unsettled, and why. `source`
 * says where the figures on the page come from, because the two sources fail differently.
 */
export function PlayerPending({
  playerId,
  season,
  source,
}: {
  playerId: string;
  season: string | null | undefined;
  source: 'season-table' | 'box-scores';
}) {
  const { data } = usePendingFigures();
  const player =
    data && data.season === season
      ? data.players.find((p) => p.playerId === playerId)
      : undefined;
  if (!player || (!player.fields.length && source === 'box-scores')) return null;
  return (
    <p className="pending-note">
      {player.fields.length ? (
        <>
          <strong>{sentence(list(player.fields))} pending verification.</strong>{' '}
          {player.games.length ? (
            <>
              NBA.com’s two box scores differ for {player.name} in{' '}
              <Games player={player} />.
            </>
          ) : (
            <>NBA.com’s own feeds disagree for {player.name}.</>
          )}
        </>
      ) : null}
      {player.tableBehind && source === 'season-table' ? (
        <>
          {' '}
          NBA.com’s season table, used here, has not caught up with its box scores for{' '}
          {player.name}, so other totals may be slightly low.{' '}
          <Link to={`/players/${playerId}/records?season=${season}`}>
            See totals from box scores
          </Link>
          .
        </>
      ) : null}
    </p>
  );
}

/** Beside one game: the figures its two box scores give differently. */
export function GamePending({ gameId }: { gameId: string }) {
  const { data } = usePendingFigures();
  const players =
    data?.players.filter((p) => p.games.some((g) => g.id === gameId)) ?? [];
  const fields = [...new Set(players.flatMap((p) => p.fields))];
  if (!fields.length) return null;
  return (
    <p className="pending-note">
      <strong>{sentence(list(fields))} pending verification.</strong> NBA.com’s two box
      scores for this game differ on them for {players.length}{' '}
      {players.length === 1 ? 'player' : 'players'}. Every other figure matches.
    </p>
  );
}

/** On the sources page: everyone with a held-back figure, and the game behind it. */
export function PendingList({ data }: { data: LeaguePendingResponse }) {
  const players = data.players.filter((p) => p.fields.length);
  if (!players.length) return null;
  return (
    <details className="pending-note">
      <summary>Who and which figures</summary>
      <ul>
        {players.map((p) => (
          <PendingRow
            key={p.playerId}
            playerId={p.playerId}
            name={p.name}
            season={data.season}
            player={p}
          />
        ))}
      </ul>
    </details>
  );
}

function PendingRow({
  playerId,
  name,
  season,
  player,
}: {
  playerId: string;
  name: string;
  season: string;
  player: PendingPlayer | undefined;
}) {
  return (
    <li>
      <Link to={`/players/${playerId}?season=${season}`}>{name}</Link>:{' '}
      {list(player?.fields ?? []) || 'held back'}
      {player?.games.length ? (
        <>
          {' '}
          (<Games player={player} />)
        </>
      ) : null}
    </li>
  );
}

/** Beside a ranking: who it leaves out, and whose minutes it cannot show. */
export function LeadersPending({ data }: { data: LeagueLeadersResponse }) {
  const pending = usePendingFigures(
    Boolean(data.held?.length || data.rows.some((r) => r.minutes === null && r.note)),
  ).data;
  const held = data.held ?? [];
  const blank = data.rows.filter((r) => r.minutes === null && r.note);
  if (!held.length && !blank.length) return null;
  const people = held.length ? held : blank;
  return (
    <details className="pending-note" id="pending">
      <summary>
        {held.length
          ? `${held.length} ${held.length === 1 ? 'player' : 'players'} left out while NBA.com’s feeds disagree`
          : `Minutes pending verification for ${blank.length} ${blank.length === 1 ? 'player' : 'players'} on this page`}
      </summary>
      <p>
        {held.length
          ? 'This ranking needs a figure that NBA.com’s own feeds give differently for them. They return by themselves once the feeds agree.'
          : 'Their rank here does not use minutes and is not affected.'}
      </p>
      <ul>
        {people.map((p) => (
          <PendingRow
            key={p.playerId}
            playerId={p.playerId}
            name={p.name}
            season={data.query.season}
            player={pending?.players.find((x) => x.playerId === p.playerId)}
          />
        ))}
      </ul>
    </details>
  );
}
