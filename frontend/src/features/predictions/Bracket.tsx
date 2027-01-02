import { Link } from 'react-router';
import type { PredictionBundle } from '@nba-performance-explorer/contracts';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  useBase,
  rounds,
  stages,
  name,
  number,
  pct,
  useForecast,
  date,
  type Team,
} from './forecast';
import { Logo, TeamPicker, Jump, Retry } from './data';
import { Progression } from './Analysis';
import './bracket.css';
type Path = NonNullable<Team['route']>;
type Series = Path['series'][number];
type Match = PredictionBundle['series'][number] & { round: string };
const includes = (g: Series, t: string) => g.host === t || g.visitor === t;
const wins = (g: Series, t: string) => g.games.filter(([, w]) => t === w).length;
const roundName = (r: string) =>
  r === 'playIn' ? 'Play-in' : rounds[r as keyof typeof rounds];
function Trophy() {
  return (
    <svg
      className="pr-cup"
      viewBox="0 0 100 136"
      aria-label="Championship trophy"
      role="img"
    >
      <defs>
        <linearGradient id="brass">
          <stop stopColor="#82501f" />
          <stop offset=".2" stopColor="#ffe598" />
          <stop offset=".39" stopColor="#b17a33" />
          <stop offset=".7" stopColor="#ffe097" />
          <stop offset=".86" stopColor="#fff6cb" />
          <stop offset="1" stopColor="#b78a41" />
        </linearGradient>
        <radialGradient id="basket" cx=".7" cy=".23" r=".8">
          <stop stopColor="#fffdd2" />
          <stop offset=".48" stopColor="#f2c86e" />
          <stop offset="1" stopColor="#986026" />
        </radialGradient>
      </defs>
      <g fill="url(#brass)" stroke="#dfb66c">
        <path d="M27 114Q44 88 12 35L66 46Q41 83 61 114Z" />
        <path d="M18 114H70V130H18Z" />
        <path d="M15 130H73V134H15Z" />
      </g>
      <g fill="none" stroke="#67471c" strokeWidth="1.6" transform="rotate(24 60 36)">
        <circle cx="60" cy="36" r="33" fill="url(#basket)" />
        <path d="M27 36H93M60 3V69M42 8Q68 33 42 64M78 8Q52 33 78 64" />
      </g>
      <path d="M14 38L69 65" stroke="#ffe39b" strokeWidth="5" />
    </svg>
  );
}
function Tree({ path }: { path: Path }) {
  const { team, info } = useBase();
  const [q, set] = useSearchParams();
  const lines = path.series;
  const route = lines.filter((g) => includes(g, team));
  const series = Number(q.get('series') ?? -1);
  const selected = lines[series] ?? route[0] ?? lines.at(-1)!;
  const focus = (g: Series) =>
    set((p) => {
      p.set('series', String(lines.indexOf(g)));
      return p;
    });
  const onRoute = (g: Series) => includes(g, team);
  function tile(g: Series) {
    const active = onRoute(g);
    return (
      <button
        className="pr-series"
        key={lines.indexOf(g)}
        data-path={active}
        data-through={g.winner === team}
        aria-pressed={selected === g}
        onClick={() => focus(g)}
      >
        {[g.host, g.visitor].map((t) => (
          <span key={t} data-win={g.winner === t} data-team={t === team}>
            <Logo t={t} size={22} />
            {t}
            <b>{wins(g, t)}</b>
          </span>
        ))}
      </button>
    );
  }
  const wing = (offset: number) => {
    const side = lines.slice(offset, offset + 10);
    return (
      <div className={'pr-wing ' + (offset ? 'pr-west' : '')}>
        {stages.slice(0, 3).map((key, k) => (
          <div key={key} className="pr-round">
            <small className="pr-micro">
              {k === 0 ? (offset ? 'West' : 'East') : roundName(key)}
            </small>
            {side.filter((g) => g.round === key).map(tile)}
          </div>
        ))}
      </div>
    );
  };
  const locked = info?.locked.filter(
    (x) =>
      includes(selected, x.h) &&
      includes(selected, x.a) &&
      (selected.round === 'playIn' ? x.id.startsWith('005') : x.id.startsWith('004')),
  );
  const choices = route.length ? route : lines.filter((g) => g.round === 'finals');
  return (
    <>
      <div className="pr-flex pr-pathbar">
        <p>
          One simulated bracket · Path #{path.path} · {name(path.champion)} win the
          title
        </p>
        <span className="pr-micro">Select a series</span>
      </div>
      <div className="pr-tree" key={team}>
        {wing(0)}
        <div className="pr-champ">
          <Trophy />
          <strong className="pr-display">{path.champion}</strong>
          <small className="pr-micro">NBA Finals</small>
          {tile(lines.at(-1)!)}
        </div>
        {wing(10)}
      </div>
      <div className="pr-route">
        {choices.map((g, i) => (
          <button key={i} onClick={() => focus(g)} aria-pressed={g === selected}>
            <small className="pr-micro">{roundName(g.round)}</small>
            <b>
              <Logo t={g.host === team ? g.visitor : g.host} size={23} />
              {g.host === team ? g.visitor : g.host} · {wins(g, team)}–
              {g.games.length - wins(g, team)}
            </b>
          </button>
        ))}
      </div>
      <div className="pr-series-detail">
        <div>
          <span className="pr-micro">Simulated · {roundName(selected.round)}</span>
          <h3>
            {selected.host} {wins(selected, selected.host)} –{' '}
            {wins(selected, selected.visitor)} {selected.visitor}
          </h3>
        </div>
        <div className="pr-winners">
          {selected.games.map(([host, winner], i) => (
            <div key={i}>
              <small>
                G{i + 1} · {host}
              </small>
              <b>
                <Logo t={winner} size={24} />
                {winner}
              </b>
            </div>
          ))}
        </div>
        <p>Host above · Winner below</p>
      </div>
      {!!locked?.length && (
        <p>
          Locked results in this series ·{' '}
          {locked.map((g) => (
            <Link className="pr-text" key={g.id} to={'/games/nba:' + g.id}>
              {date(g.date)} {g.a} {g.ap}–{g.hp} {g.h}{' '}
            </Link>
          ))}
        </p>
      )}
      <details>
        <summary>Play-in results & all series in this simulation</summary>
        <div className="pr-allseries">
          {lines.map((g, i) => (
            <button
              key={i}
              onClick={(e) => {
                focus(g);
                e.currentTarget
                  .closest('details')
                  ?.previousElementSibling?.scrollIntoView({ block: 'center' });
              }}
            >
              {roundName(g.round)} · {g.host} {wins(g, g.host)}–{wins(g, g.visitor)}{' '}
              {g.visitor}
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
export default function Bracket({ t }: { t: Team }) {
  const { team, s, info } = useBase();
  const [q, set] = useSearchParams();
  const query = useForecast<{ series: Match[]; bracket: Path | null }>(
    'postseason?team=' + team,
    s.snapshot,
  );
  // A saved team record can arrive without its sample path. Only null means no title was won.
  const sample = query.data?.bracket;
  const route = t.route ?? (sample?.champion === team ? sample : t.route);
  const stage = stages.slice(0, 4).find((k) => k === q.get('round')) ?? 'playoffs';
  const pairings =
    query.data?.series
      .filter((g) => g.round === stage)
      .sort((a, b) => b.paths - a.paths) ?? [];
  const opponent = (g: Match) => g.teams.find((t) => t !== team)!;
  const detail = pairings.find((g) => opponent(g) === q.get('opponent')) ?? pairings[0];
  const count =
    detail?.results.filter((x) => x.winner === team).reduce((n, x) => n + x.count, 0) ??
    0;
  return (
    <>
      <div className="pr-title">
        <h1>Road to the Finals</h1>
        <TeamPicker />
      </div>
      {route ? (
        <Tree path={route} />
      ) : route === undefined ? (
        query.isPending ? (
          <p role="status">Loading a sample title run…</p>
        ) : (
          <p className="pr-note">
            A sample title run isn’t available right now. The chances below are
            complete.
          </p>
        )
      ) : (
        <p className="pr-note">
          No {team} title path in {number(s.paths)} simulations. Explore advancement
          frequencies below or choose another team.
        </p>
      )}
      <div className="pr-flex pr-sub">
        <h2>
          {team} · All {number(s.paths)} paths
        </h2>
        <Jump view="season" className="pr-text">
          Season outlook →
        </Jump>
      </div>
      <Progression />
      <div className="pr-matchups">
        <div className="pr-flex">
          <h2>Possible opponents</h2>
          <select
            aria-label="Round"
            value={stage}
            onChange={(e) => {
              const value = e.target.value;
              set((p) => {
                p.set('round', value);
                p.delete('opponent');
                return p;
              });
            }}
          >
            {stages.slice(0, 4).map((k) => (
              <option key={k} value={k}>
                {rounds[k]}
              </option>
            ))}
          </select>
        </div>
        <Retry query={query} label="Matchups" />
        {detail ? (
          <>
            <div className="pr-choice">
              {pairings.map((g) => (
                <button
                  key={opponent(g)}
                  aria-pressed={g === detail}
                  onClick={() =>
                    set((p) => {
                      p.set('opponent', opponent(g));
                      return p;
                    })
                  }
                >
                  <Logo t={opponent(g)} />
                  {opponent(g)} <b>{pct(g.probability)}</b>
                </button>
              ))}
            </div>
            <p>
              {team} met {opponent(detail)} in <b>{number(detail.paths)}</b> of{' '}
              {number(s.paths)} paths. {team} won <b>{number(count)}</b> of those
              meetings{' '}
              {detail.paths >= 100
                ? '(' + pct(count / detail.paths, 1) + ').'
                : '· small sample, under 100 meetings.'}
            </p>
          </>
        ) : (
          query.data && <p>No meetings sampled at this stage.</p>
        )}
      </div>

      {info?.locked.length ? (
        <details>
          <summary>Actual postseason results</summary>
          {info.locked.map((g) => (
            <p key={g.id}>
              <Link to={'/games/nba:' + g.id}>
                {g.date} · {g.a} {g.ap}–{g.hp} {g.h}
              </Link>
            </p>
          ))}
        </details>
      ) : null}
      <div className="pr-links">
        <Link className="pr-text" to="/games/bracket">
          Historical bracket →
        </Link>
        <Link className="pr-text" to="/games/series/r4-BOS-DAL">
          Series Film Room →
        </Link>
      </div>
    </>
  );
}
