import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { CSSProperties } from 'react';
import type { LeagueGameDetailResponse } from '@nba-performance-explorer/contracts';
import { useSearchParams } from '../../routing/useSearchParams';
import { useCurrentPlayerImage } from '../players/current-image';
import {
  useForecast,
  useBase,
  date,
  local,
  stamp,
  pct,
  sign,
  name,
  nick,
  color,
  versus,
  teamId,
  type Game,
} from './forecast';
import { Jump, Retry, Logo } from './data';
import './games.css';
function Portrait({ t }: { t: string }) {
  const { info } = useBase();
  const p = info?.players.find((p) => p.team === t);
  const img = useCurrentPlayerImage(p?.id ?? '');
  return img ? (
    <img
      className={'pr-star ' + img.kind}
      src={img.src}
      srcSet={img.srcSet}
      sizes="300px"
      alt={p?.name ?? ''}
      style={{
        objectPosition: img.kind === 'action' ? img.objectPosition : 'center top',
      }}
    />
  ) : (
    <Logo t={t} size={155} />
  );
}
function prior(g: Game, now: number) {
  return now < Date.parse(g.tip) ? 'Scheduled' : 'Tip time passed';
}
const descriptions: Record<string, [string, string, number?]> = {
  elo: ['Prior strength', 'Elo'],
  margin10: ['Last 10 margin', 'pts'],
  offense: ['Offence', 'per 100'],
  rest: ['Rest', 'days'],
  margin40: ['Last 40 margin', 'pts'],
  b2b: ['Back-to-back', 'flag'],
  games7: ['Last seven days', 'games'],
  opponent: ['Opponents', 'Elo'],
  defense: ['Defence allowed', 'per 100'],
  pace: ['Pace', 'possessions'],
  efg: ['Effective shooting', 'pp', 100],
  turnover: ['Turnover rate', 'pp', 100],
  orb: ['Offensive rebound rate', 'pp', 100],
  ftr: ['Free throws / shot', '', 1],
  venue: ['Home court', 'flag'],
};
function Explain({ g }: { g: Game }) {
  const { s } = useBase();
  const items = Object.entries(descriptions).map(([key, [label, unit, mult]]) => {
    const v = g.drivers[key];
    return (
      <div key={key}>
        <span>{label}</span>
        <strong>
          {v == null
            ? '—'
            : sign(v * (mult ?? 1), key === 'ftr' ? 3 : Number.isInteger(v) ? 0 : 1)}
        </strong>
        <small>{unit}</small>
      </div>
    );
  });
  return (
    <section className="pr-why">
      <h2>Matchup differences</h2>
      <p>
        {g.home} minus {g.away}. These are model inputs. Each figure describes a
        difference between teams, in its own units.
      </p>
      <div className="pr-drivers">{items.slice(0, 4)}</div>
      <details>
        <summary>Team inputs, assumptions & Elo</summary>
        {s.model.startsWith('5d-') && (
          <p>
            The regular-season blend also tracks opponent-adjusted scoring and defence
            at two speeds, plus shooting and possession matchups.
          </p>
        )}
        <div className="pr-drivers">{items.slice(4)}</div>
        <p>
          Margins shrink toward zero using five extra games. Opponent strength and rates
          use up to 30 recent games. Rest caps at five days. A positive back-to-back
          flag means only the home side played the previous night. A one for home court
          means the model gives the host home advantage.
        </p>
        <p>
          {g.neutral === true
            ? 'Neutral court.'
            : g.neutral === null
              ? 'Venue unconfirmed. Designated home court assumed.'
              : 'Home court applied.'}{' '}
          Sequential Elo estimates {pct(g.elo)} for {g.home}. The official team model
          excludes availability reports.{' '}
          {g.experimentalHome !== null && (
            <>
              The experimental rotation gives {pct(g.experimentalHome)} for {g.home}.
            </>
          )}
        </p>
        <p>
          Snapshot cutoff {stamp(s.cutoff)} · {s.model}
        </p>
      </details>
      <details>
        <summary>
          Forecast history · {g.history.length}{' '}
          {g.history.length === 1 ? 'issue' : 'issues'}
        </summary>
        {g.history.length ? (
          g.history.map((v, i) => (
            <p key={v.issued}>
              {stamp(v.issued)} · {g.home} {pct(v.homeWin)}{' '}
              {i > 0
                ? '(' + sign(100 * (v.homeWin - g.history[i - 1]!.homeWin)) + ' pp)'
                : ''}{' '}
              · Tip {local(v.tip)} · {(v as typeof v & { model?: string }).model}
            </p>
          ))
        ) : (
          <p>No issued forecast on file.</p>
        )}
      </details>
    </section>
  );
}
function Match({ g }: { g: Game }) {
  const { s, now } = useBase();
  const id = 'nba:' + g.id;
  const actual = useQuery<LeagueGameDetailResponse>({
    queryKey: ['league', 'game', id],
    queryFn: async ({ signal }) => {
      const r = await fetch('/api/league/games/' + encodeURIComponent(id), { signal });
      if (!r.ok) throw Error();
      return r.json();
    },
    enabled: now >= Date.parse(g.tip),
    retry: false,
    staleTime: 60000,
    refetchInterval: (q) => (q.state.data?.game.status === 'final' ? false : 60000),
  });
  const live = actual.data?.game;
  const scores = g.scores;
  const range = (['away', 'home', 'margin', 'total'] as const).map((k, i) => {
    const v = scores[k],
      min =
        i < 2
          ? Math.min(scores.home.interval[0], scores.away.interval[0]) - 5
          : v.interval[0] - 4;
    const max =
      i < 2
        ? Math.max(scores.home.interval[1], scores.away.interval[1]) + 5
        : v.interval[1] + 4;
    const position = (n: number) => (100 * (n - min)) / (max - min) + '%';
    return (
      <div className="pr-scoreline" key={k}>
        <b>{[g.away, g.home, g.home + ' margin', 'Total'][i]}</b>
        <strong>{k === 'margin' ? sign(v.mean, 1) : v.mean.toFixed(1)}</strong>
        <span>
          <i
            style={{
              left: position(v.interval[0]),
              right: 100 - parseFloat(position(v.interval[1])) + '%',
              background: i < 2 ? color(k === 'home' ? g.home : g.away) : undefined,
            }}
          />
          <em style={{ left: position(v.mean) }} />
        </span>
        <small>{v.interval.join(' to ')}</small>
      </div>
    );
  });
  const side = (t: string, chance: number) => (
    <div className="pr-side" style={{ '--club': color(t) } as CSSProperties}>
      <Portrait t={t} />
      <div>
        <Jump view="season" toTeam={t}>
          <Logo t={t} size={38} />
          {nick(t)}
        </Jump>
        <b className="pr-display">{pct(chance, 1)}</b>
      </div>
    </div>
  );
  return (
    <article className="pr-game" data-game={g.id} key={g.id}>
      <div className="pr-tip">
        <span className="pr-kicker">Pregame win chance</span>
        <span>
          {local(g.tip)} · {live?.status ?? prior(g, now)}
        </span>
      </div>
      <div className="pr-duel">
        {side(g.away, g.awayWin)}
        {side(g.home, g.homeWin)}
      </div>
      <div
        className="pr-split"
        role="img"
        aria-label={
          g.away + ' ' + pct(g.awayWin) + ' and ' + g.home + ' ' + pct(g.homeWin)
        }
      >
        <div style={{ width: g.awayWin * 100 + '%', background: color(g.away) }} />
        <div style={{ width: g.homeWin * 100 + '%', background: color(g.home) }} />
      </div>
      <div className="pr-tip">
        <span>
          {g.issued ? 'Issued ' + stamp(g.issued) : 'Unissued estimate'} · Includes OT
        </span>
        <Link className="pr-text" to={'/games/' + id}>
          Game page →
        </Link>
      </div>
      {live?.status === 'final' && (
        <p className="pr-note">
          Final score · {g.away} {live.away.score} – {live.home.score} {g.home}.
          Probabilities above were frozen before tip.
        </p>
      )}
      {live?.status === 'live' && (
        <p>Game in progress. The forecast remains at its pregame value.</p>
      )}
      <div className="pr-scout">
        <section>
          <h2>Projected score</h2>
          <p>
            Average points and central {pct(scores.level, 0)} ranges. Team scores share
            a scale. Total and margin have their own.
          </p>
          {range}
        </section>
        <Explain g={g} />
      </div>
      <div className="pr-links">
        {[g.away, g.home].map((t) => (
          <Link
            key={t}
            className="pr-text"
            to={'/teams/' + teamId(t) + '?season=' + s.season}
          >
            {name(t)} →
          </Link>
        ))}
      </div>
    </article>
  );
}
export default function Games() {
  const { s, info, team, now } = useBase();
  const [q, set] = useSearchParams();
  const id = q.get('game')?.replace(/^nba:/, '');
  const selected = useForecast<{ game: Game }>(
    'games/' + (id ?? ''),
    s.snapshot,
    !!id && /^00[245]\d{7}$/.test(id),
  );
  const day = (id ? selected.data?.game.date : q.get('date')) || '';
  const slate = useForecast<{ games: Game[]; date?: string }>(
    'slate' + (day ? '?date=' + encodeURIComponent(day) : ''),
    s.snapshot,
    !id || !!day,
  );
  const games = slate.data?.games ?? [];
  const current = day || slate.data?.date || '';
  const dates = Array.from(new Set(info?.schedule.map((x) => x.date))).sort();
  const next = dates.find((d) => d > current);
  const prev = dates.filter((d) => d < current).at(-1);
  const selectedGame = id
    ? selected.data?.game
    : (games.find((g) => [g.home, g.away].includes(team)) ?? games[0]);
  const grade = info?.graded.find((g) => g.id === id);

  function choose(d: string) {
    set((p) => {
      p.delete('game');
      if (d) p.set('date', d);
      else p.delete('date');
      return p;
    });
  }
  function pick(game: string) {
    set((p) => {
      p.delete('date');
      p.set('game', game);
      return p;
    });
  }
  return (
    <>
      <div className="pr-title">
        <h1>Game forecasts</h1>
        <div className="pr-date">
          <label htmlFor="forecast-date">NBA date</label>
          <button
            disabled={!prev}
            onClick={() => prev && choose(prev)}
            aria-label="Previous slate"
          >
            ‹
          </button>
          <input
            id="forecast-date"
            aria-label="NBA date"
            type="date"
            value={current}
            onChange={(e) => choose(e.target.value)}
          />
          <button
            disabled={!next}
            onClick={() => next && choose(next)}
            aria-label="Next slate"
          >
            ›
          </button>
        </div>
      </div>
      {id && !selectedGame ? (
        grade ? (
          <div>
            <h2>{versus({ ...grade, date: grade.tip.slice(0, 10) })}</h2>
            <p>
              Issued {stamp(grade.issued)} · {grade.home} {pct(grade.homeWin)} pregame ·
              Final {grade.away} {grade.score[1]} – {grade.home} {grade.score[0]}
            </p>
            <Link className="pr-text" to={'/games/nba:' + grade.id}>
              Box score →
            </Link>
          </div>
        ) : (
          <>
            {/^00[245]\d{7}$/.test(id) ? (
              <Retry query={selected} label="Game on this revision" />
            ) : (
              <p>Unknown matchup.</p>
            )}
            <button className="pr-text" onClick={() => choose('')}>
              Open next slate
            </button>
          </>
        )
      ) : (
        <>
          <Retry query={slate} label="Slate" />
          {!selectedGame && slate.data && (
            <p>
              No forecasts for this NBA date.{' '}
              {next || dates[0] ? (
                <button className="pr-text" onClick={() => choose(next ?? dates[0]!)}>
                  Open {date(next ?? dates[0]!)} →
                </button>
              ) : (
                <Jump view="record">See issued games →</Jump>
              )}
            </p>
          )}
          {selectedGame && (
            <div className="pr-slate">
              <section aria-label="Forecast slate">
                <div className="pr-micro">{games.length} games · Local tips</div>
                <select
                  aria-label="Choose matchup"
                  value={selectedGame.id}
                  onChange={(e) => pick(e.target.value)}
                >
                  {games.map((g) => (
                    <option key={g.id} value={g.id}>
                      {versus(g)} · {local(g.tip)}
                    </option>
                  ))}
                </select>
                <div className="pr-matches">
                  {games.map((g) => (
                    <button
                      key={g.id}
                      onClick={() => pick(g.id)}
                      aria-pressed={selectedGame.id === g.id}
                    >
                      <small>
                        {local(g.tip)} · {prior(g, now)}
                      </small>
                      {[g.away, g.home].map((t, i) => (
                        <span key={t}>
                          <Logo t={t} size={24} />
                          {name(t)}
                          <b>{pct(i ? g.homeWin : g.awayWin, 1)}</b>
                        </span>
                      ))}
                    </button>
                  ))}
                </div>
              </section>
              <Match g={selectedGame} />
            </div>
          )}
        </>
      )}
    </>
  );
}
