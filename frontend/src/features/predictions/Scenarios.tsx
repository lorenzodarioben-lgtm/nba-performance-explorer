import { matchesRecipe } from './recipe';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from '../../routing/useSearchParams';
import { useCurrentPlayerImage, playerFace } from '../players/current-image';
import { useCurrentPhotos } from '../current/current-updates';
import {
  byTeam,
  color,
  date,
  name,
  number,
  pct,
  sign,
  stamp,
  useBase,
  versus,
  type Player,
} from './forecast';
import { Jump, Logo, TeamPicker } from './data';

const types = {
  out: 'Out',
  available: 'Available',
  move: 'Move',
  swap: 'Swap',
  force: 'Game winner',
  streak: 'Win streak',
};
type Kind = keyof typeof types;
type Pair = {
  reference: number;
  counterfactual: number;
  delta: number;
  pairedSE: number;
};
type Metrics = Record<'wins' | 'playoffs' | 'title', Pair>;
type Rotation = Record<string, Record<string, number>>;
type Result = {
  teams: string[];
  snapshot: string;
  cutoff: string;
  paths: number;
  experimental: boolean;
  request: Record<string, string | number>;
  results: Record<string, Metrics>;
  games: {
    id: string;
    official: number;
    reference: number;
    counterfactual: number;
    deltaPP: number;
    referenceMinutes?: Rotation;
    counterfactualMinutes?: Rotation;
  }[];
};
type Job = {
  id: string;
  status: string;
  error?: string;
  expires: string;
  result?: Result;
};
const fold = (str: string) => str.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function PlayerChoice({
  p,
  choices,
  onPick,
  caption,
}: {
  p: Player;
  choices: Player[];
  onPick: (p: Player) => void;
  caption: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [search, set] = useState('');
  const photos = useCurrentPhotos();
  const img = useCurrentPlayerImage(p.id);
  const matches = choices.filter((x) =>
    fold(x.name + ' ' + x.team).includes(fold(search.trim())),
  );
  function pick(v: Player) {
    ref.current?.close();
    onPick(v);
  }
  return (
    <>
      <button
        className="pr-athlete"
        onClick={() => {
          set('');
          ref.current?.showModal();
        }}
        style={{ '--side': color(p.team) } as CSSProperties}
      >
        {img ? (
          <img
            className={'pr-photo ' + img.kind}
            src={img.src}
            srcSet={img.srcSet}
            sizes="220px"
            alt=""
            style={{
              objectPosition:
                img.kind === 'action' ? img.objectPosition : 'center bottom',
            }}
          />
        ) : (
          <Logo t={p.team} size={84} />
        )}
        <span>
          <small className="pr-micro">{caption}</small>
          <b className="pr-display">{p.name}</b>
          <span>
            <Logo t={p.team} size={23} />
            {p.team} · {p.minutes.toFixed(1)} min
          </span>
          <u>Change player</u>
        </span>
      </button>
      <dialog
        className="pr-dialog"
        ref={ref}
        aria-label="Player search"
        onClick={(e) => {
          if (e.currentTarget === e.target) ref.current?.close();
        }}
      >
        <div>
          <div className="pr-flex">
            <h2>{caption}</h2>
            <button onClick={() => ref.current?.close()} aria-label="Close">
              ×
            </button>
          </div>
          <input
            type="search"
            autoFocus
            value={search}
            placeholder="Search player or team code"
            aria-label="Search player or team code"
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                matches.length === 1
              ) {
                e.preventDefault();
                pick(matches[0]!);
              }
            }}
          />
          <div className="pr-micro">Prior minutes · last 10 appearances</div>
          <div className="pr-list">
            {matches.slice(0, 55).map((v) => {
              const face = playerFace(v.id, photos);
              return (
                <button key={v.id} onClick={() => pick(v)}>
                  {face ? (
                    <img width="40" height="40" loading="lazy" src={face.src} alt="" />
                  ) : (
                    <Logo t={v.team} />
                  )}
                  <b>{v.name}</b>
                  {v.team}
                  <small>{v.minutes.toFixed(1)}</small>
                </button>
              );
            })}
            {!matches.length && <p>No eligible players found.</p>}
            {matches.length > 55 && (
              <p>Showing 55 of {matches.length}. Type to narrow the list.</p>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
const errors: Record<number, string> = {
  403: 'The local scenario worker is disabled.',
  404: 'This run expired. Run the recipe again.',
  409: 'The snapshot is stale. Refresh the base before running.',
  429: 'Another simulation is running. Try again shortly.',
  503: 'Season data is on hold.',
};
class JobHttpError extends Error {
  constructor(readonly status: number) {
    super(errors[status] ?? 'The scenario service could not complete this request.');
  }
}

async function jobRequest(path: string, init: RequestInit) {
  const r = await fetch('/api/predictions/scenarios' + path, init);
  if (!r.ok) throw new JobHttpError(r.status);
  return (await r.json()) as Job;
}
export default function Scenarios() {
  const { team, info, s, latest, order, season, now } = useBase();
  const { players, schedule, blocked } = info!;
  const [q, update] = useSearchParams();
  const rawKind = q.get('kind') || 'out';
  const kind = (Object.hasOwn(types, rawKind) ? rawKind : 'out') as Kind;
  const isPlayer = !['force', 'streak'].includes(kind);
  const trade = kind === 'move' || kind === 'swap';
  const player =
    players.find((p) => p.id === q.get('player')) ??
    players.find((p) => p.team === team);
  const targets = order.filter((t) => t !== team && players.some((p) => p.team === t));
  const target = q.get('target') || targets[0] || '';
  const other =
    players.find((p) => p.id === q.get('other')) ??
    players.find((p) => p.team === target);
  const dest = kind === 'swap' ? (other?.team ?? '') : target;
  const anchor = trade ? dest : team;
  const options = schedule.filter((g) => byTeam(g, anchor));
  const n = Number(
    q.get('games') || Math.min(kind === 'streak' ? 5 : 10, options.length),
  );
  const fixture = options.find((g) => g.id === q.get('game')) ?? options[0];
  const end = kind === 'force' ? fixture : options[n - 1];
  const affected = schedule.filter(
    (g) => end && g.tip <= end.tip && (byTeam(g, team) || byTeam(g, anchor)),
  );
  const job = q.get('job');
  const [busy, setBusy] = useState(false),
    [message, notify] = useState('');
  const pending = useRef<AbortController | null>(null);
  const cache = useQueryClient();
  const summary =
    kind === 'force'
      ? team + ' beat ' + (fixture?.home === team ? fixture?.away : fixture?.home)
      : kind === 'streak'
        ? team + ' win ' + n + ' straight'
        : (kind === 'swap'
            ? player?.name + ' for ' + other?.name
            : player?.name +
              ' ' +
              (kind === 'move' ? 'to ' + dest : types[kind]?.toLowerCase())) +
          ' · ' +
          n +
          ' ' +
          anchor +
          ' games';
  const recipe: Record<string, string | number> = {
    snapshot: s.snapshot,
    effective: s.cutoff,
    kind,
  };
  if (isPlayer) recipe.player = player?.id ?? '';
  if (kind === 'swap') recipe.other = other?.id ?? '';
  if (kind === 'move' || !isPlayer) recipe.team = trade ? dest : team;
  if (kind === 'force') recipe.game = fixture?.id ?? '';
  else recipe.games = n;
  const invalid =
    !Object.hasOwn(types, rawKind) ||
    !end ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 82 ||
    (isPlayer &&
      (!player ||
        player.team !== team ||
        (q.has('player') && player.id !== q.get('player')) ||
        affected.some((g) => blocked.includes(g.id)))) ||
    (trade &&
      (!targets.includes(dest) ||
        (kind === 'swap' &&
          (!other || (q.has('other') && q.get('other') !== other.id))))) ||
    (kind === 'force' && q.has('game') && fixture?.id !== q.get('game'));
  const mismatch =
    (q.has('model') && q.get('model') !== s.model) ||
    (q.has('cutoff') && q.get('cutoff') !== s.cutoff);
  const inactive =
    !s.scenarios || s.snapshot !== latest.snapshot || s.warnings.length > 0 || mismatch;
  const query = useQuery<Job>({
    queryKey: ['prediction-job', job],
    enabled: !!job && /^[a-f0-9]{24}$/.test(job),
    // A lost status response does not cancel the backend job. Retry only
    // these reads, never a submission or an expired or invalid recipe.
    retry: (failures, error) =>
      failures < 2 &&
      (error instanceof JobHttpError
        ? error.status >= 500 || error.status === 408
        : error instanceof TypeError || error.name === 'TimeoutError'),
    retryDelay: (attempt) => 400 * (attempt + 1),
    refetchOnWindowFocus: false,
    refetchOnReconnect: (query) => query.state.data?.status === 'running',
    queryFn: ({ signal }) =>
      jobRequest('/' + job, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      }),

    // The POST returns the job itself. Skip a redundant immediate round trip.
    staleTime: 800,
    refetchInterval: ({ state }) => {
      if (
        state.data?.status !== 'running' ||
        state.error ||
        state.dataUpdateCount >= 75
      )
        return false;
      return state.dataUpdateCount >= 4 && state.dataUpdateCount < 15 ? 500 : 1050;
    },
  });
  const data = query.data,
    late =
      data?.status === 'running' &&
      (cache.getQueryState(['prediction-job', job])?.dataUpdateCount ?? 0) >= 75;
  const running =
    busy ||
    (!!job &&
      !query.error &&
      !late &&
      (query.isFetching || data?.status === 'running'));
  const result =
    data?.result && data.id === job && matchesRecipe(data.result, recipe) && !mismatch
      ? data.result
      : null;
  const key = q.toString();
  const [lastKey, remember] = useState(key);
  if (key !== lastKey) {
    remember(key);
    notify('');
    setBusy(false);
  }
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [key],
  );
  function change(fields: Record<string, string>, reset = false) {
    update((old) => {
      const params = reset ? new URLSearchParams({ team }) : old;
      params.delete('job');
      params.delete('inspect');
      for (const [k, v] of Object.entries(fields))
        if (v) params.set(k, v);
        else params.delete(k);
      params.set('snapshot', s.snapshot);
      return params;
    });
  }
  async function run(full: boolean) {
    if (pending.current || invalid || running || inactive) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    notify('');
    try {
      const created = await jobRequest(full ? '?depth=full' : '', {
        method: 'POST',
        body: JSON.stringify(recipe),
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
      });
      if (controller.signal.aborted) return;
      cache.setQueryData(['prediction-job', created.id], created);
      change(
        {
          kind,
          team,
          job: created.id,
          model: s.model,
          cutoff: s.cutoff,
          ...(isPlayer ? { player: player!.id } : {}),
          ...(trade ? { target: dest } : {}),
          ...(kind === 'swap' ? { other: other!.id } : {}),
          ...(kind === 'force' ? { game: fixture!.id } : { games: String(n) }),
        },
        true,
      );
    } catch (err) {
      if (!controller.signal.aborted)
        notify(err instanceof Error ? err.message : 'Worker unavailable.');
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        pending.current = null;
      }
    }
  }
  const error =
    message ||
    query.error?.message ||
    (data && Date.parse(data.expires) <= now
      ? 'Job expired. Run again to refresh this saved comparison.'
      : '') ||
    data?.error ||
    (late
      ? 'The worker took too long. Try again.'
      : data?.result && !result
        ? 'This result belongs to a different recipe. Run again.'
        : job && !/^[a-f0-9]{24}$/.test(job)
          ? 'Invalid run link. Reset or run again.'
          : '');
  return (
    <>
      <div className="pr-title">
        <h1>
          What if<span>?</span>
        </h1>
        <TeamPicker />
      </div>
      <div className="pr-tabs">
        {(Object.keys(types) as Kind[]).map((k) => (
          <button
            key={k}
            aria-pressed={kind === k}
            onClick={() =>
              change(
                { kind: k, player: isPlayer && player?.team === team ? player.id : '' },
                true,
              )
            }
          >
            {types[k]}
          </button>
        ))}
      </div>
      <section className="pr-lab">
        <div className="pr-editor">
          {isPlayer && player && (
            <PlayerChoice
              caption="Player"
              p={player}
              choices={players}
              onPick={(p) =>
                change({ kind, team: p.team, player: p.id }, p.team !== team)
              }
            />
          )}
          {!isPlayer && (
            <div className="pr-club">
              <Logo t={team} size={92} />
              <h2>{name(team)}</h2>
            </div>
          )}
          {kind === 'move' && (
            <label className="pr-dest">
              <Logo t={team} size={38} /> → <Logo t={target} size={38} />
              <select
                aria-label="Destination team"
                value={target}
                onChange={(e) => change({ target: e.target.value, games: '' })}
              >
                {targets.map((t) => (
                  <option value={t} key={t}>
                    {name(t)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === 'swap' && other && (
            <PlayerChoice
              p={other}
              caption="In exchange"
              choices={players.filter((p) => p.team !== team)}
              onPick={(p) =>
                change({
                  other: p.id,
                  target: p.team,
                  ...(p.team === dest ? {} : { games: '' }),
                })
              }
            />
          )}
          {kind === 'force' ? (
            <label>
              Choose a win for {team}
              <select
                value={fixture?.id ?? ''}
                onChange={(e) => change({ game: e.target.value })}
              >
                {options.map((g) => (
                  <option value={g.id} key={g.id}>
                    {date(g.date)} · {versus(g)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {trade ? 'Both rosters change through' : 'Duration'}
              <select value={n} onChange={(e) => change({ games: e.target.value })}>
                {options.map((g, i) => (
                  <option value={i + 1} key={g.id}>
                    {i + 1} {anchor} game{i ? 's' : ''} · {date(g.date)} · {versus(g)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isPlayer && (
            <p>
              {trade
                ? 'Incoming players can play. Salary cap and trade rules are excluded. Both teams revert after the window.'
                : 'Prior minutes use up to ten appearances. Reported outs sit in the reference rotation. Other players keep their usual roles.'}
            </p>
          )}
          {invalid ? (
            <div className="pr-note">
              This combination has no eligible window. Change the player or reset the
              recipe.
            </div>
          ) : (
            <div className="pr-summary">
              <strong>{summary}</strong>
              <small>
                {end && date(end.date)} · {kind === 'force' ? 1 : affected.length}{' '}
                affected {kind === 'force' || affected.length === 1 ? 'game' : 'games'}{' '}
                · {isPlayer ? 'Experimental rotations' : 'Team model'}
              </small>
            </div>
          )}
          <div className="pr-runs">
            <button
              className="pr-btn pr-red"
              disabled={running || invalid || inactive}
              onClick={() => run(false)}
            >
              Run preview · 512
            </button>
            {s.precise && (
              <button
                className="pr-btn"
                disabled={running || invalid || inactive}
                onClick={() => run(true)}
              >
                Run 10,000
              </button>
            )}
            <button
              className="pr-text"
              onClick={() => {
                change({}, true);
                document.querySelector('.pr-title')?.scrollIntoView();
              }}
            >
              Reset
            </button>
          </div>
          {inactive && (
            <p className="pr-note">
              {mismatch
                ? 'The linked model or cutoff has changed. Reset to use this base.'
                : !s.scenarios
                  ? 'A local scenario worker is required.'
                  : 'Runs require a fresh, current revision.'}
            </p>
          )}
          {running && (
            <p role="status">
              {busy
                ? 'Submitting recipe…'
                : query.failureCount
                  ? 'Connection interrupted. Checking the same run again…'
                  : 'Running paired simulations…'}
            </p>
          )}
          {error && (
            <p role="alert" className="pr-note">
              {error}
              {job &&
                (late ||
                  (query.error &&
                    !(
                      query.error instanceof JobHttpError && query.error.status < 500
                    ))) && (
                  <button onClick={() => void query.refetch()}>
                    Check this run again
                  </button>
                )}
            </p>
          )}
        </div>
        <div className="pr-output">
          {result ? (
            <Results key={job} result={result} />
          ) : (
            <>
              <div className="pr-kicker">Official team forecast</div>
              <h2>{name(team)}</h2>
              <div className="pr-official">
                {Object.entries({
                  wins: 'Projected wins',
                  playoffs: 'Playoffs',
                  title: 'Champions',
                }).map(([k, label]) => {
                  const v = season!.teams[team]![k as keyof Metrics];
                  return (
                    <div key={k}>
                      <span className="pr-micro">{label}</span>
                      <b className="pr-display">
                        {k === 'wins' ? v.toFixed(1) : pct(v)}
                      </b>
                    </div>
                  );
                })}
              </div>
              <p>
                {isPlayer
                  ? 'The official forecast leaves out injuries. Run this change to compare two experimental rotations on the same paths.'
                  : 'Run the team model twice on the same paths, with and without the selected wins.'}
              </p>
              <h3>Games in focus</h3>
              {(kind === 'force' && fixture ? [fixture] : affected)
                .slice(0, 5)
                .map((g) => (
                  <Jump
                    key={g.id}
                    view="games"
                    fields={{ game: g.id }}
                    className="pr-fixture"
                  >
                    <small>{date(g.date)}</small>
                    <Logo t={g.away} />
                    {versus(g)}
                    <Logo t={g.home} />
                    <span>Forecast →</span>
                  </Jump>
                ))}
            </>
          )}
        </div>
      </section>
    </>
  );
}

function Results({ result: r }: { result: Result }) {
  const { team, s, info, season } = useBase();
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    anchor.current?.closest('.pr-output')?.scrollIntoView({ block: 'start' });
  }, []);
  const [q, set] = useSearchParams();
  const selected = Object.hasOwn(r.results, q.get('inspect') ?? '')
    ? q.get('inspect')!
    : team;
  const choose = (t: string) =>
    set(
      (p) => {
        p.set('inspect', t);
        return p;
      },
      { replace: true },
    );
  const [metric, sort] = useState<keyof Metrics>('wins');
  const metrics = r.results[selected]!;
  const labels = { wins: 'Projected wins', playoffs: 'Playoffs', title: 'Title' };
  const keys = Object.keys(labels) as (keyof Metrics)[];
  const getName = (id: string) =>
    info!.players.find((p) => p.id === id)?.name ?? 'Player ' + id;
  const list = Object.keys(r.results).sort(
    (a, b) => r.results[b]![metric].delta - r.results[a]![metric].delta,
  );
  return (
    <>
      <div className="pr-flex" ref={anchor}>
        <div className="pr-kicker">
          {r.experimental ? 'Experimental' : 'Team model'} · {number(r.paths)} paired
          paths
        </div>
        <select
          value={selected}
          onChange={(e) => choose(e.target.value)}
          aria-label="Inspect team"
        >
          {[...list].sort().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      <h2 aria-live="polite">{name(selected)}</h2>
      {r.teams.length > 1 && (
        <div className="pr-switch">
          {r.teams.map((t) => (
            <button key={t} aria-pressed={selected === t} onClick={() => choose(t)}>
              <Logo t={t} size={22} />
              {t} · {sign(r.results[t]!.wins.delta)} wins
            </button>
          ))}
        </div>
      )}
      <div
        className="pr-pairs"
        key={selected + r.paths + JSON.stringify(r.request)}
        style={{ '--side': color(selected) } as CSSProperties}
      >
        {keys.map((k) => {
          const m = metrics[k],
            format = (v: number) => (k === 'wins' ? v.toFixed(2) : pct(v));
          const scale = k === 'wins' ? 100 / 82 : 100;
          const a = m.reference * scale,
            b = m.counterfactual * scale;
          return (
            <div key={k}>
              <div className="pr-flex">
                <strong>{labels[k]}</strong>
                <b>
                  {sign(m.delta)} {k === 'wins' ? 'wins' : 'pp'}
                </b>
              </div>
              <div className="pr-flex pr-pairnum">
                <span>
                  {format(m.reference)} → <strong>{format(m.counterfactual)}</strong>
                </span>
                <small>SE {m.pairedSE.toFixed(2)}</small>
              </div>
              <div className="pr-scale">
                <div style={{ width: a + '%' }} />
                <i style={{ left: a + '%' }} />
                <span
                  style={{ left: b + '%', '--shift': (a - b) * 0.01 } as CSSProperties}
                />
                <em
                  style={{ left: Math.min(a, b) + '%', width: Math.abs(a - b) + '%' }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <p>
        White line = reference. Dot = scenario. Wins span 0–82 and chances span 0–100%.
        Changes use wins or percentage points (pp). SE measures sampling noise in that
        change.{' '}
        {r.paths < 1000
          ? 'Small shifts and rare titles can be noisy in a preview.'
          : ''}
      </p>
      <p>
        Official {selected} · {season!.teams[selected]!.wins.toFixed(1)} wins ·{' '}
        {pct(season!.teams[selected]!.playoffs)} playoffs ·{' '}
        {pct(season!.teams[selected]!.title)} title
      </p>
      <p className="pr-micro">
        {stamp(s.cutoff)} · {s.model}
      </p>
      {r.teams.map((t) => {
        const g = r.games.find((g) => g.referenceMinutes?.[t]);
        const a = g?.referenceMinutes?.[t],
          b = g?.counterfactualMinutes?.[t];
        if (!a || !b) return null;
        const delta = (id: string) => (b[id] ?? 0) - (a[id] ?? 0);
        const players = Array.from(
          new Set([...Object.keys(a), ...Object.keys(b)]),
        ).sort((x, y) => delta(y) - delta(x));
        return (
          <details key={t}>
            <summary>{t} · Who picks up minutes?</summary>
            <p>
              First affected game · {info!.schedule.find((f) => f.id === g.id)?.date}.
              Each team shares 240 minutes with a 40-minute cap.
            </p>
            {players.map((id) => (
              <div className="pr-flex pr-line" key={id}>
                <b>{getName(id)}</b>
                <span>
                  {(a[id] ?? 0).toFixed(1)} → {(b[id] ?? 0).toFixed(1)} (
                  {sign(delta(id), 1)})
                </span>
              </div>
            ))}
          </details>
        );
      })}
      <details>
        <summary>Home win chances · {r.games.length} games</summary>
        <p>Official · reference → scenario. Each row opens its pregame forecast.</p>
        {r.games.map((g) => {
          const f = info!.schedule.find((f) => f.id === g.id);
          return f ? (
            <Jump
              key={g.id}
              view="games"
              fields={{ game: g.id }}
              className="pr-flex pr-line"
            >
              <b>
                {date(f.date)} · {versus(f)}
              </b>
              <span>
                {pct(g.official, 1)} · {pct(g.reference, 1)} →{' '}
                {pct(g.counterfactual, 1)}
              </span>
            </Jump>
          ) : null;
        })}
      </details>
      <div className="pr-flex">
        <h3>Across the league</h3>
        <select
          aria-label="Rank effects by"
          value={metric}
          onChange={(e) => sort(e.target.value as keyof Metrics)}
        >
          {keys.map((k) => (
            <option value={k} key={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </div>
      <p>Choose a team to inspect the change above.</p>
      {list.map((t) => (
        <button
          key={t}
          onClick={(e) => {
            choose(t);
            e.currentTarget.closest('.pr-output')?.scrollIntoView({ block: 'start' });
          }}
          className="pr-flex pr-line"
          aria-pressed={selected === t}
        >
          <Logo t={t} size={24} />
          <b>{name(t)}</b>
          <span>
            {sign(r.results[t]![metric].delta)} {metric === 'wins' ? 'wins' : 'pp'}
          </span>
        </button>
      ))}
    </>
  );
}
