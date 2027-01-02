import { lazy, Suspense, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  useBase,
  useForecast,
  name,
  rounds,
  stages,
  teamId,
  pct,
  number,
  east,
  date,
  versus,
  byTeam,
  type Team,
  type Game,
} from './forecast';
import { Logo, TeamPicker, Retry, Jump } from './data';
import './analysis.css';
const Bracket = lazy(() => import('./Bracket'));
export function Progression() {
  const { season, team } = useBase();
  const t = season!.teams[team]!;
  return (
    <div className="pr-stages">
      {stages.map((k, i) => (
        <div key={k}>
          <div className="pr-micro">{rounds[k]}</div>
          <b className="pr-display">{pct(t[k])}</b>
          <div>
            <i style={{ width: t[k] * 100 + '%', animationDelay: i * 55 + 'ms' }} />
          </div>
        </div>
      ))}
    </div>
  );
}
function Swing({ data }: { data: Team['swing'] }) {
  const { s, info, team, now } = useBase();
  // An older forecast's schedule can include games that have since been played.
  const upcoming = info?.schedule.find(
    (g) => byTeam(g, team) && !(Date.parse(g.tip ?? '') < now),
  );
  const id = data?.game ?? upcoming?.id;
  const query = useForecast<{ game: Game }>('games/' + id, s.snapshot, !!id);
  const game = query.data?.game;
  return (
    <section className="pr-swing">
      <div className="pr-kicker">{data ? 'Biggest playoff swing' : 'Next matchup'}</div>
      {id && <Retry query={query} label="Matchup" />}
      {game && (
        <Jump view="games" className="pr-opener" fields={{ game: game.id }}>
          <Logo t={game.away} size={34} />
          <h3>{versus(game)}</h3>
          <Logo t={game.home} size={34} />
          <span>{date(game.date)} →</span>
        </Jump>
      )}
      {data ? (
        <>
          <p>
            {team} made the playoffs{' '}
            <strong>{data.deltaPP.toFixed(1)} percentage points</strong> more often in
            paths with a win.
          </p>
          {(['Win', 'Loss'] as const).map((k) => (
            <div className="pr-swingrow" key={k}>
              <span>
                {k} · {number(k === 'Win' ? data.winN : data.lossN)}
              </span>
              <div>
                <i
                  style={{ width: data[('if' + k) as 'ifWin' | 'ifLoss'] * 100 + '%' }}
                />
              </div>
              <b>{pct(data[('if' + k) as 'ifWin' | 'ifLoss'])}</b>
            </div>
          ))}
          <details>
            <summary>How this game was chosen</summary>
            <p>
              Largest supported playoff gap among the next ten games. Each group needs
              250 paths and the gap must exceed three sampling standard errors. This
              gap’s error is {data.sePP.toFixed(2)} points. Other results differ too, so
              the association alone cannot establish cause.
            </p>
          </details>
        </>
      ) : (
        <p>
          No game among the next ten cleared the sample and uncertainty thresholds for a
          playoff swing.{' '}
          {game && (
            <>
              The pregame model gives {team} a{' '}
              {pct(team === game.home ? game.homeWin : game.awayWin)} chance in this
              matchup.
            </>
          )}
        </p>
      )}
      {game && (
        <Jump
          view="what-if"
          className="pr-text"
          fields={{ kind: 'force', game: game.id }}
        >
          Test a {team} win →
        </Jump>
      )}
    </section>
  );
}
function Profile({
  t,
  opponents,
  pending,
}: {
  t: Pick<Team, 'seeds' | 'playoffs' | 'swing'>;
  opponents: Team['opponents'] | undefined;
  pending: ReactNode;
}) {
  const { team, s } = useBase();
  return (
    <div className="pr-profile">
      <section>
        <div className="pr-kicker">Playoff seed</div>
        <div className="pr-seeds">
          {t.seeds.map((v, i) => (
            <div key={i}>
              <b>{pct(v, v < 0.01 && v > 0 ? 2 : 1)}</b>
              <span>
                <i style={{ height: v * 100 + '%', animationDelay: i * 40 + 'ms' }} />
              </span>
              <small>#{i + 1}</small>
            </div>
          ))}
        </div>
        <p>Missed the playoffs in {pct(1 - t.playoffs)} of paths.</p>
        <Link className="pr-text" to={'/teams/' + teamId(team) + '?season=' + s.season}>
          {name(team)} team page →
        </Link>
      </section>
      <section>
        <div className="pr-kicker">Likely first round</div>
        {!opponents ? (
          pending
        ) : opponents.length ? (
          <>
            {opponents.slice(0, 3).map((o) => (
              <Jump
                key={o.team}
                view="playoffs"
                fields={{ opponent: o.team }}
                className="pr-opp"
              >
                <Logo t={o.team} />
                <b>{name(o.team)}</b>
                <small>{number(o.paths)}</small>
                <strong>{pct(o.givenPlayoffs, 1)}</strong>
              </Jump>
            ))}
            <p>
              Of {number(opponents.reduce((a, b) => a + b.paths, 0))} paths where {team}{' '}
              made the field.
            </p>
          </>
        ) : (
          <p>No playoff appearances in this sample.</p>
        )}
        <Jump view="playoffs" className="pr-text">
          Explore the bracket →
        </Jump>
      </section>
      <Swing data={t.swing} />
    </div>
  );
}
const columns = {
  wins: 'W–L projection',
  direct: 'Top six',
  playIn: 'Play-in',
  playoffs: 'Playoffs',
  title: 'Title',
};
type Sort = keyof typeof columns;
function Table() {
  const { s, season, info, team, order } = useBase();
  const [q, set] = useSearchParams();
  const sort = Object.hasOwn(columns, q.get('sort') ?? '')
    ? (q.get('sort') as Sort)
    : 'wins';
  const asc = q.get('dir') === 'up';
  const league = q.get('scope') === 'league';
  function rank(key: Sort) {
    set((p) => {
      p.set('sort', key);
      p.set('dir', sort === key && !asc ? 'up' : 'down');
      return p;
    });
  }
  const teams = season!.teams;
  const ordered = [...order].sort(
    (a, b) =>
      (teams[b]![sort] - teams[a]![sort]) * (asc ? -1 : 1) ||
      teams[b]!.wins - teams[a]!.wins,
  );
  const cols = Object.keys(columns) as Sort[];
  return (
    <section className="pr-standings">
      <div className="pr-flex">
        <h2>Projected standings</h2>
        <select
          aria-label="Grouping"
          value={league ? 'league' : 'conference'}
          onChange={(e) => {
            const val = e.target.value;
            set((p) => {
              p.set('scope', val);
              p.set('sort', val === 'league' ? 'title' : 'wins');
              p.delete('dir');
              return p;
            });
          }}
        >
          <option value="conference">East & West</option>
          <option value="league">League · title</option>
        </select>
      </div>
      <p>
        Wins span the 10th to 90th percentiles. Top six qualify directly. Places 7–10
        enter the play-in. Playoffs includes every team in the final 16.
      </p>
      <div className="pr-mobile-sort">
        Sort by{' '}
        <select
          aria-label="Sort projections"
          value={sort}
          onChange={(e) => rank(e.target.value as Sort)}
        >
          {cols.map((k) => (
            <option value={k} key={k}>
              {columns[k]}
            </option>
          ))}
        </select>
        <button className="pr-btn" onClick={() => rank(sort)}>
          {asc ? 'Ascending ↑' : 'Descending ↓'}
        </button>
      </div>
      {(league ? ['League'] : ['East', 'West']).map((conf) => (
        <table className="pr-table" key={conf}>
          <caption>
            {conf} <small>{s.season}</small>
          </caption>
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th className="pr-wide" scope="col">
                Now
              </th>
              {cols.map((k) => (
                <th
                  key={k}
                  className={k === 'direct' || k === 'playIn' ? 'pr-wide' : ''}
                  scope="col"
                  aria-sort={sort === k ? (asc ? 'ascending' : 'descending') : 'none'}
                >
                  <button onClick={() => rank(k)}>
                    {k === 'wins' ? (
                      <>
                        <span className="pr-wide">Proj. </span>W–L
                      </>
                    ) : (
                      columns[k]
                    )}{' '}
                    {sort === k ? (asc ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
              <th className="pr-wide" scope="col">
                Win spread
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered
              .filter((t) => league || east.has(t) === (conf === 'East'))
              .map((t, i) => {
                const row = teams[t]!,
                  record = info?.records[t],
                  lo = row.p10_50_90[0]!,
                  hi = row.p10_50_90[2]!;
                return (
                  <tr
                    key={t}
                    data-active={team === t}
                    className={
                      !league && sort === 'wins' && !asc && [5, 9].includes(i)
                        ? 'pr-cut'
                        : ''
                    }
                  >
                    <th scope="row">
                      <button
                        aria-label={'View ' + name(t) + ' season outlook'}
                        onClick={() => {
                          set((p) => {
                            p.set('team', t);
                            return p;
                          });
                          document
                            .querySelector('.pr-title')
                            ?.scrollIntoView({ block: 'start' });
                        }}
                      >
                        <small>{i + 1}</small>
                        <Logo t={t} />
                        <span className="pr-wide">{name(t)}</span>
                        <span className="pr-narrow">{t}</span>
                      </button>
                    </th>
                    <td className="pr-wide">
                      {record ? record.w + '–' + record.l : '—'}
                    </td>
                    <td>
                      {row.wins.toFixed(1)}
                      <span className="pr-wide"> – {row.losses.toFixed(1)}</span>
                      <span className="pr-narrow">–{row.losses.toFixed(1)}</span>
                    </td>
                    {(['direct', 'playIn', 'playoffs', 'title'] as const).map((k) => (
                      <td
                        key={k}
                        className={k === 'direct' || k === 'playIn' ? 'pr-wide' : ''}
                      >
                        {pct(row[k])}
                      </td>
                    ))}
                    <td className="pr-wide">
                      <div className="pr-range">
                        <span>
                          <i
                            style={{
                              left: (lo / 82) * 100 + '%',
                              width: ((hi - lo) / 82) * 100 + '%',
                            }}
                          />
                          <b style={{ left: (row.wins / 82) * 100 + '%' }} />
                        </span>
                        {lo}–{hi}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      ))}
    </section>
  );
}
export default function Analysis({ view }: { view: string }) {
  const { team, s, season, info } = useBase();
  const query = useForecast<{ team: Team }>('teams/' + team, s.snapshot, !!team);
  const row = season!.teams[team]!,
    current = info?.records[team];
  if (view === 'playoffs')
    return (
      <Suspense fallback={<p>Opening bracket…</p>}>
        {query.data ? (
          <Bracket t={query.data.team} />
        ) : (
          <Retry query={query} label="Bracket" />
        )}
      </Suspense>
    );
  return (
    <>
      {view === 'race' ? (
        <div className="pr-flex pr-sub">
          <h2>{team} in the postseason</h2>
          <Jump view="season" className="pr-text">
            Season outlook →
          </Jump>
        </div>
      ) : (
        <>
          <div className="pr-title">
            <h1>Season outlook</h1>
            <TeamPicker />
          </div>
          <div className="pr-season">
            <div>
              <Logo t={team} size={56} />
              <h2>{name(team)}</h2>
            </div>
            {[
              ['Now', current ? current.w + '–' + current.l : '—'],
              ['Projected', row.wins.toFixed(1) + ' – ' + row.losses.toFixed(1)],
              ['Win range', row.p10_50_90[0] + '–' + row.p10_50_90[2]],
              ['Top six', pct(row.direct)],
              ['Play-in', pct(row.playIn)],
            ].map(([k, v]) => (
              <div key={k}>
                <span className="pr-micro">{k}</span>
                <b className="pr-display">{v}</b>
              </div>
            ))}
          </div>
        </>
      )}
      <Progression key={team} />
      <Profile
        t={row}
        opponents={query.data?.team.opponents}
        pending={<Retry query={query} label="Opponent probabilities" />}
      />
      {view === 'season' && <Table />}
    </>
  );
}
