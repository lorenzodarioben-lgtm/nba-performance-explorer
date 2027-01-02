import { lazy, Suspense, useState, type CSSProperties } from 'react';
import { Link, useParams } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  Scope,
  useForecast,
  useBase,
  color,
  stamp,
  local,
  number,
  pct,
  name,
  date,
  type Info,
  type Season,
  type Status,
} from './forecast';
import { Retry, Jump, TeamPicker, Logo } from './data';
import { Arena } from './Arena';
import './predictions.css';
import './scenarios.css';
import Analysis from './Analysis';
import { loadPage } from '../../routing/loadPage';
import { usePageTitle } from '../../routing/usePageTitle';
const Scenarios = loadPage(() => import('./Scenarios'), 'Opening predictions…');
const Games = lazy(() => import('./Games'));
const Evidence = lazy(() => import('./Evidence'));

function Share() {
  const [done, set] = useState('');
  const { s, team } = useBase();
  const { view } = useParams();
  async function copy() {
    const url = new URL(window.location.href);
    url.searchParams.set('team', team);
    url.searchParams.set('snapshot', s.snapshot);
    if (view === 'games') {
      const game = document.querySelector<HTMLElement>('.pr-game')?.dataset.game;
      if (game) url.searchParams.set('game', game);
    }
    if (view === 'what-if') {
      url.searchParams.set('model', s.model);
      url.searchParams.set('cutoff', s.cutoff);
    }
    try {
      await navigator.clipboard.writeText(url.href);
      set('Copied');
      window.setTimeout(() => set(''), 2000);
    } catch {
      window.prompt('Copy this link', url.href);
    }
  }
  return (
    <button className="pr-copy" onClick={copy} aria-live="polite">
      <svg
        viewBox="0 0 24 24"
        width="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path d="m10 14 4-4m-5 0 5-5a4 4 0 0 1 6 6l-4 4m-1-1-5 5a4 4 0 0 1-6-6l4-4" />
      </svg>
      {done || 'Copy link'}
    </button>
  );
}
const TITLES: Record<string, string> = {
  season: 'Season outlook',
  playoffs: 'Road to the Finals',
  'what-if': 'What if?',
  record: 'Track record',
  games: 'Game forecasts',
};
function Race() {
  const { team, season, s, order } = useBase();
  const row = season?.teams[team],
    count = season?.titles?.[team];
  if (!row) return null;
  const rate = pct(row.title).split('.');
  const leaders = order.slice(0, 5);
  if (!leaders.includes(team)) leaders[4] = team;
  return (
    <>
      <section className="pr-scene">
        <div className="pr-heading">
          <div className="pr-kicker">The title race</div>
          <h1 className={name(team).length >= 17 ? 'pr-long' : ''}>
            <TeamPicker>
              <Logo t={team} size={54} />
              {name(team)}
              <svg
                width="19"
                viewBox="0 0 20 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <path d="m2 2 8 8 8-8" />
              </svg>
            </TeamPicker>
          </h1>
          <div key={team} aria-live="polite" className="pr-odds">
            {rate[0]}
            <span>.{rate[1]?.replace('%', '')}</span>
            <small>%</small>
          </div>
          <p>
            {count != null ? (
              <>
                The {name(team)} won <b>{number(count)}</b> of&nbsp;
                <b>{number(s.paths)}</b> simulated championships.
              </>
            ) : (
              'Chance to win the NBA title'
            )}
          </p>
        </div>
        {count != null ? (
          <Arena team={team} total={s.paths} count={count} />
        ) : (
          <p>Exact title counts unavailable for this revision.</p>
        )}
        <div className="pr-actions">
          <dl>
            {[
              ['Projected W–L', row.wins.toFixed(1) + ' – ' + row.losses.toFixed(1)],
              [
                'Made playoffs',
                pct(row.playoffs, row.playoffs === 1 || !row.playoffs ? 0 : 2),
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="pr-micro">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="pr-links">
            <Jump className="pr-btn pr-red" view="what-if">
              What if? <span>↗</span>
            </Jump>
            <Jump className="pr-btn" view="playoffs">
              Playoff path <span>→</span>
            </Jump>
          </div>
        </div>
      </section>
      <nav className="pr-leaders" aria-label="Title contenders">
        {leaders.map((t) => (
          <Jump key={t} view="" toTeam={t} className={t === team ? 'is-current' : ''}>
            <Logo t={t} size={36} />
            <span>
              {t}
              <b>{pct(season!.teams[t]!.title)}</b>
            </span>
          </Jump>
        ))}
        <TeamPicker>
          All teams <span>＋</span>
        </TeamPicker>
      </nav>
      <Analysis view="race" />
    </>
  );
}
export default function Predictions() {
  const { view = '' } = useParams();
  usePageTitle(TITLES[view] ?? 'AI predictions');
  const [params, set] = useSearchParams();
  const current = useForecast<Status>('status', '');
  const [held, hold] = useState<Status>();
  const incoming = current.data;
  // Follow complete revisions automatically, keeping explicit historical links pinned.
  if (
    incoming?.available &&
    (!held || (incoming.paths > 0 && held.snapshot !== incoming.snapshot))
  )
    hold(incoming);
  const latest = incoming?.available ? incoming : held;
  const requested = params.get('snapshot') || '';
  const fallback =
    latest && !latest.paths && latest.coherent && view !== 'games' && view !== 'record'
      ? latest.coherent
      : '';
  const rev = requested || fallback || latest?.snapshot || held?.snapshot || '';
  const old = useForecast<Status>('status', rev, !!rev && rev !== latest?.snapshot);
  const s =
    rev === latest?.snapshot
      ? latest
      : (old.data ?? (rev === held?.snapshot ? held : undefined));
  const season = useForecast<Season>('season', rev, !!s?.paths);
  const context = useForecast<Info>('context', rev, !!s?.available);
  const order = Object.keys(season.data?.teams ?? context.data?.records ?? {}).sort(
    (a, b) =>
      season.data ? season.data.teams[b]!.title - season.data.teams[a]!.title : 0,
  );
  const selected = params.get('team')?.toUpperCase() ?? '';
  const team = (order.includes(selected) ? selected : order[0]) ?? '';
  const reset = () => {
    hold(latest);
    set((q) => {
      for (const key of ['snapshot', 'job', 'model', 'cutoff']) q.delete(key);
      return q;
    });
  };
  const unavailable = current.isError || incoming?.available === false;
  if (!latest?.available || !s)
    return (
      <main className="pr wrap">
        <h1>Predictions</h1>
        {incoming && !incoming.available ? (
          <section className="pmod" aria-labelledby="forecast-unavailable">
            <h2 id="forecast-unavailable">No verified forecast available</h2>
            <p role="status">
              {current.isFetching
                ? 'Checking for a published forecast…'
                : 'Projections need a published simulation. You can still explore recorded results.'}
            </p>
            <button
              type="button"
              className="btn btn--sm"
              disabled={current.isFetching}
              onClick={() => void current.refetch()}
            >
              Check again
            </button>{' '}
            <Link to="/standings">View standings</Link>
            {' · '}
            <Link to="/games">Open scoreboard</Link>
          </section>
        ) : (
          <Retry query={latest ? old : current} label="Forecast" />
        )}
        {requested && <button onClick={reset}>Open latest forecast</button>}
      </main>
    );
  const age = Math.max(
    0,
    Math.floor((current.dataUpdatedAt - Date.parse(s.cutoff)) / 60000),
  );
  const historic = s.snapshot !== latest.snapshot;
  // One plain sentence. The technical reasons stay with the evidence at the foot of the page.
  const made = local(s.cutoff);
  const note = unavailable
    ? `Couldn’t check for a newer forecast. Showing the one from ${made}.`
    : fallback
      ? `The season forecast is updating with the latest results. Showing the one from ${made}.`
      : historic
        ? `You’re viewing an earlier forecast, from ${made}.`
        : !s.paths
          ? 'The season forecast is updating with the latest results.'
          : '';
  const tabs = ['', 'season', 'playoffs', 'what-if', 'record', 'games'];
  return (
    <Scope.Provider
      value={{
        now: current.dataUpdatedAt,
        s: unavailable ? { ...s, scenarios: false } : s,
        latest,
        team,
        info: context.data,
        season: season.data,
        order,
      }}
    >
      <main className="pr wrap" style={{ '--team': color(team) } as CSSProperties}>
        <header className="pr-meta pr-micro">
          <span>
            {s.season} <i />{' '}
            {s.paths > 0 && (
              <>
                {number(s.paths)} simulated seasons <i />{' '}
              </>
            )}
            <span>{number(s.reconciliation.accepted)} games played</span>
          </span>
          <span>
            <span>
              Results through {date(s.through)} · Forecast{' '}
              {age < 60
                ? age + ' min'
                : age < 1440
                  ? Math.floor(age / 60) + ' hr'
                  : Math.floor(age / 1440) + ' d'}{' '}
              old
            </span>
            <Share />
          </span>
        </header>
        {note && (
          <div className="pr-note" role="status">
            {note}{' '}
            {historic && !fallback && !unavailable && (
              <button onClick={reset}>Load latest</button>
            )}
            {unavailable && <button onClick={() => current.refetch()}>Retry</button>}
          </div>
        )}
        {selected && order.length > 0 && team !== selected && (
          <p>Unknown team. Showing {name(team)}.</p>
        )}
        {context.isError && <Retry query={context} label="Roster and schedule" />}
        {season.isError && ['games', 'record'].includes(view) && (
          <Retry query={season} label="Season" />
        )}
        <Suspense fallback={<p role="status">Opening predictions…</p>}>
          {view === 'record' ? (
            <Evidence />
          ) : view === 'games' ? (
            <Games />
          ) : !tabs.includes(view) ? (
            <Link to="/predictions">Open title race</Link>
          ) : !s.paths ? (
            <p>
              The season forecast isn’t ready yet.{' '}
              <Jump view="games">View games →</Jump>
            </p>
          ) : !season.data ? (
            <Retry query={season} label="Season" />
          ) : view === 'what-if' ? (
            context.data ? (
              <Scenarios key={s.snapshot} />
            ) : (
              <Retry query={context} label="Roster" />
            )
          ) : view ? (
            <Analysis view={view} />
          ) : (
            <Race />
          )}
        </Suspense>
        <footer className="pr-source">
          <details>
            <summary>
              {s.season} · Evidence cutoff {stamp(s.cutoff)}
            </summary>
            <p>
              Results through {s.through}. Model {s.model} · Revision {s.snapshot} ·
              Generated {stamp(s.generated)}.
            </p>
            {s.scheduleChecked && (
              <p>
                Schedule verified {stamp(s.scheduleChecked)}.
                {s.refresh?.mode === 'offline' && ' Automatic updates are off.'}
                {s.refresh?.failure &&
                  ' The latest schedule check failed. Retrying automatically.'}
              </p>
            )}
            {s.warnings.length > 0 && <p>Forecast notes: {s.warnings.join(' · ')}.</p>}
            {s.model.startsWith('5d-') && (
              <p>
                Regular games use the 5D team blend. Play-in and playoff paths retain
                the 5A model. Player scenarios use experimental lineup ratings.
              </p>
            )}
            <p>
              Team strength stays fixed. Rest follows the schedule and is equal in the
              postseason. The team forecast excludes injury adjustments. Each light
              counts a championship, with no individual path assigned to a seat.
            </p>
            {s.paths > 0 && (
              <p>
                At {number(s.paths)} paths, sampling error is at most{' '}
                {s.worstSEpp.toFixed(2)} percentage points (one standard error) for an
                overall frequency. Small differences can change with another draw. Zero
                and 100% describe this sample only. Real-world uncertainty also includes
                model errors and future lineups.
              </p>
            )}
          </details>
          <Jump view="record">How the model performs →</Jump>
        </footer>
      </main>
    </Scope.Provider>
  );
}
