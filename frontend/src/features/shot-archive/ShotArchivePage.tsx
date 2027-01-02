import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  ShotQuerySchema,
  ShotRegionSchema,
  ShotResponseSchema,
  shotGameCohort,
  ShotZoneSchema,
  type ShotDirectory,
  type ShotLeagueBaseline,
  type ShotResponse,
  type ShotScope,
} from '@nba-performance-explorer/contracts';
import { createApiUrl } from '../../shared/api/createApiUrl';
import { fetchLeague, LeagueApiError, seasonDisplay } from '../league/league-api';
import {
  QueryFeedback,
  ResearchShell,
  ResearchTable,
  SourceNote,
} from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import styles from '../research/research.module.css';
import { downloadShotFile, shotSvgExport } from './shot-export';
import { ShotDistanceProfile } from './ShotDistanceProfile';
import { useShotDirectory } from './ShotChartCard';
import { SavedViews } from '../my-nba/SavedViews';
import { ZoneStrip } from './ZoneStrip';
import { marksOf, periodLabel, ShotCourt, type ShotView } from './ShotCourt';
import { courtNames, describeFilters, fileSlug, scopeName } from './shot-names';
import { EFFICIENCY_FULL_SCALE } from './shot-scales';
import { describeRegion, regionParam, REGION_LIMITS } from './shot-region';
import { Segmented } from '../../ui/Segmented';
import { Slate } from '../../ui/Slate';
import { Icon } from '../../ui/Icon';

const VIEWS: readonly { value: ShotView; label: string }[] = [
  { value: 'dots', label: 'Dots' },
  { value: 'density', label: 'Density' },
  { value: 'efficiency', label: 'Efficiency' },
  { value: 'zones', label: 'Zones' },
];
/** Filters that belong to one season, so choosing another season clears them. */
const SEASON_BOUND = ['team', 'opponent', 'game', 'from', 'to', 'action', 'page'];
/** Whose shots, when: a change here is a different chart, not a refinement of this one. */
const SUBJECT = ['players', 'vs', 'season', 'scope', 'game', 'team'];
const subjectOf = (query: string) => {
  const p = new URLSearchParams(query);
  // A link without a season is the original 2018 study; the first edit writes that out.
  if (!p.has('season')) p.set('season', '2017-18');
  if (!p.has('scope')) p.set('scope', 'playoffs');
  return SUBJECT.map((k) => p.get(k) ?? '').join('|');
};

function subscribeNarrow(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia('(max-width: 1023px)');
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
function useNarrow() {
  return useSyncExternalStore(
    subscribeNarrow,
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1023px)').matches,
    () => false,
  );
}
const ratio = (n: number | null) =>
  n === null ? 'Unavailable' : `${(n * 100).toFixed(1)}%`;
const whole = (n: number) => n.toLocaleString('en-US');

/** League share and FG% for one source zone, with the filtered group's FG% gap in points. */
function LeagueZoneCells({
  league,
  zone,
  fg,
}: {
  league: ShotLeagueBaseline;
  zone: string;
  fg: number | null;
}) {
  const l = league.zones.find((x) => x.zone === zone);
  const gap =
    fg === null || l?.fgPercentage == null ? null : (fg - l.fgPercentage) * 100;
  return (
    <>
      <td>{l ? ratio(l.share) : 'Unavailable'}</td>
      <td>{l ? ratio(l.fgPercentage) : 'Unavailable'}</td>
      <td>
        {gap === null ? 'Unavailable' : `${gap > 0 ? '+' : ''}${gap.toFixed(1)} pts`}
      </td>
    </>
  );
}

const REGION_FIELDS = [
  { label: 'Region left edge (ft across)', limits: REGION_LIMITS.x },
  { label: 'Region near edge (ft out)', limits: REGION_LIMITS.y },
  { label: 'Region right edge (ft across)', limits: REGION_LIMITS.x },
  { label: 'Region far edge (ft out)', limits: REGION_LIMITS.y },
] as const;

/** The keyboard route to a court region: four whole-foot bounds, applied together. */
function RegionFields({
  value,
  onApply,
}: {
  value: string | null;
  onApply: (next: string) => void;
}) {
  const [fields, setFields] = useState(() => {
    const parts = value?.split(',') ?? [];
    return REGION_FIELDS.map((_, i) => parts[i] ?? '');
  });
  const candidate = fields.join(',');
  const ok = ShotRegionSchema.safeParse(candidate).success;
  return (
    <fieldset className="studio__region">
      <legend>Court region (whole feet from the basket)</legend>
      {REGION_FIELDS.map((field, i) => (
        <label key={field.label}>
          {field.label}
          <input
            type="number"
            step={1}
            min={field.limits[0]}
            max={field.limits[1]}
            value={fields[i]}
            onChange={(e) =>
              setFields(fields.map((v, k) => (k === i ? e.target.value : v)))
            }
          />
        </label>
      ))}
      <p className="studio__regionhint">
        Across runs {REGION_LIMITS.x[0]} to {REGION_LIMITS.x[1]}; out runs{' '}
        {REGION_LIMITS.y[0]} to {REGION_LIMITS.y[1]}. Left must be below right and near
        below far.
      </p>
      <div className="studio__regionbtns">
        <button
          type="button"
          className="btn btn--sm"
          disabled={!ok || candidate === value}
          onClick={() => onApply(candidate)}
        >
          Apply region
        </button>
        {value ? (
          <button
            type="button"
            className="btn btn--sm btn--quiet"
            onClick={() => onApply('')}
          >
            Clear region
          </button>
        ) : null}
      </div>
    </fieldset>
  );
}

/** Puts the chosen player beside themselves, or anyone else, in a different season. */
function VersusFields({
  value,
  player,
  seasons,
  onApply,
}: {
  value: string | null;
  player: string;
  seasons: ShotDirectory['seasons'];
  onApply: (next: string) => void;
}) {
  const [who, season, scope] = (value ?? '').split(':');
  const directory = useShotDirectory(season ?? '', scope ?? '', {}, Boolean(value));
  const scopes = seasons.find((s) => s.season === season)?.scopes ?? [];
  const pick = (next: { who?: string; season?: string; scope?: string }) => {
    const s = next.season ?? season!;
    const offered = seasons.find((x) => x.season === s)?.scopes ?? [];
    const c = next.scope ?? scope ?? 'regular-season';
    onApply(
      `${next.who ?? (who || player)}:${s}:${offered.includes(c as ShotScope) ? c : offered[0]}`,
    );
  };
  return (
    <fieldset className="studio__region studio__region--stack">
      <legend>Compare with another season</legend>
      <label>
        Second season
        <select
          value={season ?? ''}
          onChange={(e) =>
            e.target.value ? pick({ season: e.target.value }) : onApply('')
          }
        >
          <option value="">None</option>
          {seasons.map((s) => (
            <option key={s.season} value={s.season}>
              {seasonDisplay(s.season)}
            </option>
          ))}
        </select>
      </label>
      {value ? (
        <>
          <label>
            Second competition
            <select value={scope} onChange={(e) => pick({ scope: e.target.value })}>
              {scopes.map((s) => (
                <option key={s} value={s}>
                  {scopeName(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Player in the second season
            <select value={who} onChange={(e) => pick({ who: e.target.value })}>
              {!directory.data?.players.some((p) => p.id === who) ? (
                <option value={who}>
                  {directory.isPending
                    ? 'Loading players…'
                    : 'Not in this season: choose a player'}
                </option>
              ) : null}
              {directory.data?.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.teams.join(', ')})
                </option>
              ))}
            </select>
          </label>
        </>
      ) : null}
    </fieldset>
  );
}

export function ShotArchivePage() {
  // Each court registers its own SVG under its group key, so an export always takes the
  // panel it belongs to (never "the n-th svg on the page").
  const courts = useRef(new Map<string, SVGSVGElement>());
  const [activeShot, setActiveShot] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [exporting, setExporting] = useState<'idle' | 'busy' | string>('idle');
  const narrow = useNarrow();
  const [params, setParams] = useSearchParams();
  const bare = params.size === 0;
  // A link without a season is one of the studio's original 2018 playoff links and still opens
  // that study. The bare address opens the newest season.
  const ofGame = shotGameCohort(params.get('game') ?? '');
  const seasonParam = params.get('season') ?? ofGame?.season ?? '2017-18';
  const scopeParam = params.get('scope') ?? ofGame?.scope ?? 'playoffs';
  const apiParams = new URLSearchParams(params);
  if (ofGame) {
    apiParams.set('season', seasonParam);
    apiParams.set('scope', scopeParam);
  }
  apiParams.delete('view');
  const parsed = ShotQuerySchema.safeParse(Object.fromEntries(apiParams));
  const mode = params.get('view') ?? 'dots';
  const valid =
    parsed.success &&
    ['dots', 'density', 'efficiency', 'zones'].includes(mode) &&
    [...params.keys()].every((k) => params.getAll(k).length === 1);
  const selections = (params.get('players')?.split(',') ?? []).filter(Boolean);
  const directory = useShotDirectory(seasonParam, scopeParam, {}, valid);
  const narrowed = useShotDirectory(
    seasonParam,
    scopeParam,
    { player: selections[0], team: params.get('team') ?? undefined },
    valid && !bare && Boolean(selections[0] || params.get('team')),
  );
  const seasons = directory.data?.seasons ?? [];
  const newest = seasons[0];
  useEffect(() => {
    if (bare && newest)
      setParams(
        {
          season: newest.season,
          scope: newest.scopes.includes('regular-season')
            ? 'regular-season'
            : newest.scopes[0]!,
          view: 'density',
        },
        { replace: true },
      );
  }, [bare, newest, setParams]);
  const apiQuery = apiParams.toString();
  const query = useQuery({
    queryKey: ['research', 'shot-events', apiQuery],
    queryFn: ({ signal }) =>
      fetchLeague(`/api/shots?${apiQuery}`, signal, ShotResponseSchema.parse),
    enabled: valid && !bare,
    // Filters refine in place, but another player, season or game never sits under the old chart.
    placeholderData: (previous, earlier) =>
      earlier && subjectOf(String(earlier.queryKey[2])) === subjectOf(apiQuery)
        ? previous
        : undefined,
    retry: false,
    staleTime: 3600_000,
    refetchInterval: (q) => (q.state.data?.inProgress ? 30_000 : false),
    refetchOnWindowFocus: false,
  });
  const data = valid && !bare ? query.data : undefined;
  const region = data?.region ?? null;
  const change = (edit: (p: URLSearchParams) => void) => {
    const copy = new URLSearchParams(params);
    // Once anything is edited the address names its season, so it always reopens the same way.
    copy.set('season', seasonParam);
    copy.set('scope', scopeParam);
    edit(copy);
    setActiveShot(null);
    setParams(copy);
  };
  const update = (key: string, value: string) =>
    change((p) => {
      if (value) p.set(key, value);
      else p.delete(key);
      if (key !== 'page' && key !== 'view') p.delete('page');
    });
  const chooseSeason = (season: string, scope: string) =>
    change((p) => {
      for (const k of SEASON_BOUND) p.delete(k);
      const offered = seasons.find((s) => s.season === season)?.scopes ?? [];
      p.set('season', season);
      p.set(
        'scope',
        offered.includes(scope as ShotScope) ? scope : (offered[0] ?? scope),
      );
    });
  const choosePlayer = (index: number, value: string) =>
    change((p) => {
      const copy = [...selections];
      copy[index] = value;
      if (index === 0 && !value) copy.length = 0;
      const next = copy.filter(Boolean);
      if (next.length) p.set('players', next.join(','));
      else p.delete('players');
      // One second court at a time: a peer in this season, or a player from another one.
      if (next.length !== 1) p.delete('vs');
      p.delete('page');
      p.delete('game');
    });
  const share = new URLSearchParams(params);
  share.set('season', seasonParam);
  share.set('scope', scopeParam);
  const names = data ? courtNames(data.groups) : [];
  const groups = useMemo(
    () =>
      (data?.groups ?? []).map((g) => ({
        group: g,
        marks: marksOf(g),
        key: `${g.playerId ?? 'all'}:${g.season}:${g.scope}`,
      })),
    [data?.groups],
  );
  const maxDensity = Math.max(
    1,
    ...groups.flatMap(({ group }) => group.cells.map((cell) => cell.attempts)),
  );
  const maxDistanceBin = Math.max(
    1,
    ...groups.flatMap(({ group }) => group.distances.map((bin) => bin.attempts)),
  );
  let active = null;
  for (const [i, g] of groups.entries()) {
    const mark = activeShot ? g.marks.find((m) => m.id === activeShot) : undefined;
    if (mark) active = { ...mark, who: names[i]! };
  }
  const row = activeShot ? data?.shots.find((s) => s.id === activeShot) : undefined;
  const zone = params.get('zone');
  const toggleZone = (next: string) => update('zone', zone === next ? '' : next);
  const seasonText = `${seasonDisplay(seasonParam)} ${scopeName(scopeParam as ShotScope).toLowerCase()}`;
  const filters = describeFilters(params);
  const saveLabel = data
    ? `${names.join(' and ')} shots, ${seasonText}${filters ? ` (${filters})` : ''}`.slice(
        0,
        100,
      )
    : '';
  const games = narrowed.data?.games ?? directory.data?.games ?? [];
  const gamesListed = narrowed.data?.gamesListed ?? directory.data?.gamesListed ?? true;
  const failure = query.error instanceof LeagueApiError ? query.error : null;
  const tooDense = groups.filter(({ group }) => mode === 'dots' && !group.marks);
  const exportCsv = async () => {
    setExporting('busy');
    try {
      const all = new URLSearchParams(apiParams);
      all.delete('page');
      const response = await fetch(createApiUrl(`/api/shots/export?${all}`));
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? 'The file could not be prepared.');
      }
      downloadShotFile(
        await response.blob(),
        'text/csv;charset=utf-8',
        `shots-${fileSlug(`${names.join('-')}-${seasonParam}-${scopeParam}-${filters}`)}.csv`,
      );
      setExporting('idle');
    } catch (error) {
      setExporting(
        error instanceof Error ? error.message : 'The file could not be prepared.',
      );
    }
  };
  return (
    <ResearchShell
      title="Shot studio"
      lede={
        <p>
          Every recorded field-goal attempt since 1996–97: regular season, playoffs and
          play-in, by player, team or game.
        </p>
      }
    >
      {!valid ? (
        <p role="alert" className="notice notice--error">
          Invalid shot filters. Choose up to two different players, a season from
          1996–97 on, dates and distances in order, and a court region inside the court.{' '}
          <Link to="/lab/shots">Start again</Link>
        </p>
      ) : failure && failure.status === 404 ? (
        <div role="status" className="notice">
          <p>{failure.message}</p>
          <p>
            Choose another season or competition,{' '}
            <button
              type="button"
              className="reset link-button"
              onClick={() =>
                change((p) => {
                  for (const k of [...SEASON_BOUND, 'players', 'vs']) p.delete(k);
                })
              }
            >
              or show everyone in this one
            </button>
            .
          </p>
        </div>
      ) : (
        <QueryFeedback
          pending={false}
          failed={query.isError || (bare && directory.isError)}
        />
      )}
      {valid && query.isError && failure?.status !== 404 ? (
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            void query.refetch();
            void directory.refetch();
          }}
        >
          Try again
        </button>
      ) : null}
      <div className="studio">
        <details className="studio__rail" open={!narrow}>
          <summary>
            <Icon name="filter" size={16} />
            Filters
          </summary>
          <div className={`${styles.controls} studio__filters`}>
            <label>
              Shot season
              <select
                value={seasonParam}
                onChange={(e) => chooseSeason(e.target.value, scopeParam)}
              >
                {!seasons.some((s) => s.season === seasonParam) && (
                  <option value={seasonParam}>{seasonDisplay(seasonParam)}</option>
                )}
                {seasons.map((s) => (
                  <option key={s.season} value={s.season}>
                    {seasonDisplay(s.season)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Shot competition
              <select
                value={scopeParam}
                onChange={(e) => chooseSeason(seasonParam, e.target.value)}
              >
                {(
                  seasons.find((s) => s.season === seasonParam)?.scopes ?? [
                    scopeParam as ShotScope,
                  ]
                ).map((s) => (
                  <option key={s} value={s}>
                    {scopeName(s)}
                  </option>
                ))}
              </select>
            </label>
            {[0, 1].map((i) => (
              <label key={i}>
                {i === 0 ? 'Shot player' : 'Compare shot player'}
                <select
                  value={selections[i] ?? ''}
                  disabled={i === 1 && !selections[0]}
                  onChange={(e) => choosePlayer(i, e.target.value)}
                >
                  <option value="">{i === 0 ? 'All players' : 'No comparison'}</option>
                  {selections[i] &&
                  directory.data &&
                  !directory.data.players.some((p) => p.id === selections[i]) ? (
                    <option value={selections[i]}>Not in this season</option>
                  ) : null}
                  {directory.data?.players.map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      disabled={selections[1 - i] === p.id}
                    >
                      {p.name} ({p.teams.join(', ')}) · {whole(p.attempts)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {selections.length === 1 ? (
              <VersusFields
                value={params.get('vs')}
                player={selections[0]!}
                seasons={seasons}
                onApply={(next) =>
                  change((p) => {
                    if (next) {
                      p.set('vs', next);
                      // These belong to one season, so they cannot narrow both courts.
                      for (const k of ['team', 'opponent', 'game', 'from', 'to'])
                        p.delete(k);
                    } else p.delete('vs');
                    p.delete('page');
                  })
                }
              />
            ) : null}
            {params.get('vs') ? (
              <p className="studio__regionhint">
                Team, game and date filters apply to one season, so they are off while
                two seasons are compared.
              </p>
            ) : (
              <>
                <label>
                  Shot team
                  <select
                    value={params.get('team') ?? ''}
                    onChange={(e) => update('team', e.target.value)}
                  >
                    <option value="">All teams</option>
                    {directory.data?.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Shot opponent
                  <select
                    value={params.get('opponent') ?? ''}
                    onChange={(e) => update('opponent', e.target.value)}
                  >
                    <option value="">All opponents</option>
                    {directory.data?.teams.map((t) => (
                      <option key={t.id} value={t.abbreviation}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Shot game
                  <select
                    value={params.get('game') ?? ''}
                    disabled={!gamesListed && !params.get('game')}
                    onChange={(e) => update('game', e.target.value)}
                  >
                    <option value="">
                      {gamesListed ? 'All games' : 'Choose a player or team first'}
                    </option>
                    {params.get('game') &&
                    !games.some((g) => g.id === params.get('game')) ? (
                      <option value={params.get('game')!}>This game</option>
                    ) : null}
                    {games.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.date} {g.away} at {g.home} · {g.attempts} att
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              Shot zone
              <select
                value={params.get('zone') ?? ''}
                onChange={(e) => update('zone', e.target.value)}
              >
                <option value="">All zones</option>
                {ShotZoneSchema.options.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <label>
              Shot type
              <select
                value={params.get('type') ?? ''}
                onChange={(e) => update('type', e.target.value)}
              >
                <option value="">Twos and threes</option>
                <option value="2PT">Twos</option>
                <option value="3PT">Threes</option>
              </select>
            </label>
            <label>
              Shot description
              <select
                value={params.get('action') ?? ''}
                onChange={(e) => update('action', e.target.value)}
              >
                <option value="">All shots</option>
                {params.get('action') &&
                !directory.data?.actions.some(
                  (a) => a.name === params.get('action'),
                ) ? (
                  <option value={params.get('action')!}>{params.get('action')}</option>
                ) : null}
                {directory.data?.actions.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name} · {whole(a.attempts)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Shot result
              <select
                value={params.get('result') ?? ''}
                onChange={(e) => update('result', e.target.value)}
              >
                <option value="">Makes and misses</option>
                <option value="made">Makes</option>
                <option value="missed">Misses</option>
              </select>
            </label>
            {params.get('vs')
              ? null
              : (['from', 'to'] as const).map((k) => (
                  <label key={k}>
                    {k === 'from' ? 'Shot from date' : 'Shot to date'}
                    <input
                      type="date"
                      value={params.get(k) ?? ''}
                      min={data?.sourceFrom}
                      max={data?.sourceTo}
                      onChange={(e) => update(k, e.target.value)}
                    />
                  </label>
                ))}
            <label>
              Shot period
              <select
                value={params.get('period') ?? ''}
                onChange={(e) => update('period', e.target.value)}
              >
                <option value="">All periods</option>
                {Array.from({ length: 8 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {periodLabel(i + 1)}
                  </option>
                ))}
              </select>
            </label>
            {(['minDistance', 'maxDistance', 'minAttempts'] as const).map((k, i) => (
              <label key={k}>
                {
                  [
                    'Minimum shot distance (ft)',
                    'Maximum shot distance (ft)',
                    'Minimum attempts for ratios',
                  ][i]
                }
                <input
                  type="number"
                  min={i === 2 ? 1 : 0}
                  max={i === 2 ? 1000 : 90}
                  value={params.get(k) ?? (i === 0 ? '0' : i === 1 ? '90' : '10')}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
            <RegionFields
              key={params.get('region') ?? ''}
              value={params.get('region')}
              onApply={(next) => update('region', next)}
            />
          </div>
        </details>
        <div className="studio__canvas">
          <div className="studio__bar">
            <span className="studio__updating" role="status" aria-live="polite">
              {valid && (bare ? directory.isPending : query.isPending)
                ? 'Loading research data…'
                : query.isPlaceholderData
                  ? 'Updating shots…'
                  : ''}
            </span>
            <Segmented
              label="Shot visualization"
              options={VIEWS}
              value={
                (VIEWS.some((view) => view.value === mode) ? mode : 'dots') as ShotView
              }
              onChange={(next) => update('view', next === 'dots' ? '' : next)}
            />
            <button
              type="button"
              className="btn btn--sm"
              aria-pressed={selecting}
              onClick={() => setSelecting(!selecting)}
            >
              <Icon name="filter" size={15} />
              {selecting ? 'Drawing a region: drag on a court' : 'Draw a court region'}
            </button>
            {params.get('region') ? (
              <button
                type="button"
                className="btn btn--sm btn--quiet"
                onClick={() => update('region', '')}
              >
                Clear region
              </button>
            ) : null}
            {data ? (
              <button
                type="button"
                className="btn btn--sm"
                disabled={
                  query.isPlaceholderData ||
                  exporting === 'busy' ||
                  !data.filteredAttempts
                }
                onClick={() => void exportCsv()}
              >
                <Icon name="download" size={15} />
                {query.isPlaceholderData
                  ? 'Updating CSV…'
                  : exporting === 'busy'
                    ? 'Preparing file…'
                    : `Export ${whole(data.filteredAttempts)} shots (CSV)`}
              </button>
            ) : null}
          </div>
          {exporting !== 'idle' && exporting !== 'busy' ? (
            <p role="alert" className="studio__note studio__note--warn">
              {exporting}
            </p>
          ) : null}
          {data ? (
            <>
              <p className="studio__mode" data-testid="shot-selection">
                <b>
                  {[
                    ...new Set(
                      data.groups.map(
                        (g) =>
                          `${seasonDisplay(g.season)} ${scopeName(g.scope).toLowerCase()}`,
                      ),
                    ),
                  ].join(' and ') || seasonText}
                </b>
                {filters ? ` · ${filters}` : ''}. {whole(data.filteredAttempts)}{' '}
                attempts in {whole(data.filteredGames)}{' '}
                {data.filteredGames === 1 ? 'game' : 'games'}
                {data.inProgress ? ', game in progress' : ''}.{' '}
                {mode === 'density' || tooDense.length
                  ? 'Brighter 5-foot squares hold more attempts, on one scale for every court.'
                  : mode === 'efficiency'
                    ? `Efficiency colours only 5×5 foot cells with at least ${data.minAttempts} attempts, by points per attempt compared with this court’s own average: red above, blue below, full colour at ${EFFICIENCY_FULL_SCALE} points. Dashed cells hold too few attempts for a rate.`
                    : mode === 'zones'
                      ? 'Each zone is shaded by its share of attempts and shows its FG%. Zone outlines are approximate; no attempt is reassigned.'
                      : 'White circles are makes, red crosses are misses. Select one to read it.'}
              </p>
              {tooDense.length ? (
                <p className="studio__note" role="status">
                  Too many attempts to draw one by one, so this shows density. Choose a
                  player or a game to see dots.
                </p>
              ) : null}
              {region ? (
                <p className="studio__mode studio__mode--region" role="status">
                  <b>Region:</b> {describeRegion(region)}. Every number here counts only
                  attempts with a measured spot inside it.
                </p>
              ) : null}
              {mode === 'zones' ? (
                <div
                  className="zonechips"
                  role="group"
                  aria-label="Filter by source zone"
                >
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={!zone}
                    onClick={() => update('zone', '')}
                  >
                    All zones
                  </button>
                  {ShotZoneSchema.options.map((z) => (
                    <button
                      key={z}
                      type="button"
                      className="chip"
                      aria-pressed={zone === z}
                      onClick={() => toggleZone(z)}
                    >
                      {z}
                    </button>
                  ))}
                </div>
              ) : null}
              {mode === 'efficiency' ? (
                <div className="efflegend" aria-hidden="true">
                  <span className="efflegend__scale">
                    <i style={{ background: 'rgba(59,130,246,0.9)' }} />
                    <i style={{ background: 'rgba(59,130,246,0.4)' }} />
                    <i style={{ background: 'rgba(239,68,68,0.4)' }} />
                    <i style={{ background: 'rgba(239,68,68,0.9)' }} />
                  </span>
                  <span>
                    −{EFFICIENCY_FULL_SCALE} · court average · +{EFFICIENCY_FULL_SCALE}
                  </span>
                  <span className="efflegend__thin">
                    <i /> fewer than {data.minAttempts} attempts
                  </span>
                </div>
              ) : null}
              <div className="studio__panels" data-panels={groups.length}>
                {groups.map(({ group: g, marks, key }, index) => (
                  <CourtPanel
                    key={key}
                    group={g}
                    name={names[index]!}
                    data={data}
                    mode={mode as ShotView}
                    marks={marks}
                    maxDensity={maxDensity}
                    maxDistanceBin={maxDistanceBin}
                    activeShot={activeShot}
                    onActiveShot={setActiveShot}
                    zone={zone}
                    onZone={toggleZone}
                    selecting={selecting}
                    onRegion={(next) => {
                      setSelecting(false);
                      update('region', next);
                    }}
                    svgRef={(node) => {
                      if (node) courts.current.set(key, node);
                      else courts.current.delete(key);
                    }}
                    exportPending={query.isPlaceholderData}
                    onExport={() => {
                      const svg = courts.current.get(key);
                      if (svg)
                        downloadShotFile(
                          shotSvgExport(svg, data, g, names[index]!, filters),
                          'image/svg+xml',
                          `shots-${fileSlug(`${names[index]}-${g.season}-${g.scope}-${filters}-${mode}`)}.svg`,
                        );
                    }}
                  />
                ))}
              </div>
              {data.groups.length === 2 ? (
                <ZoneStrip
                  a={{ ...data.groups[0]!, label: names[0]! }}
                  b={{ ...data.groups[1]!, label: names[1]! }}
                />
              ) : null}
              <div
                className={`studio__readout ${active || row ? 'is-active' : ''}`}
                aria-live="polite"
              >
                {active || row ? (
                  <>
                    <span
                      className={`studio__result ${(active?.made ?? row?.made) ? 'is-made' : 'is-miss'}`}
                    >
                      {(active?.made ?? row?.made) ? 'Made' : 'Missed'}
                    </span>
                    <b>{row?.playerName ?? active?.who}</b>
                    <span>
                      {(active?.three ?? row?.type === '3PT') ? '3PT' : '2PT'}
                      {row ? ` · ${row.action}` : ''} ·{' '}
                      {active?.feet ?? row?.distanceFeet ?? 'unknown'} ft
                    </span>
                    <span>
                      {active?.date ?? row?.date} ·{' '}
                      {periodLabel(active?.period ?? row!.period)}{' '}
                      {active?.clock ??
                        `${row!.minutesRemaining}:${String(row!.secondsRemaining).padStart(2, '0')}`}
                    </span>
                    <Link to={`/games/${active?.gameId ?? row!.gameId}`}>
                      {active?.matchup ??
                        `${row!.away.abbreviation} at ${row!.home.abbreviation}`}
                    </Link>
                  </>
                ) : (
                  <span className="t-meta">Select a shot or a row to read it</span>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
      {data && (
        <>
          <SourceNote provenance={data.provenance} />
          {params.get('result') && (
            <p>
              Only {params.get('result') === 'made' ? 'makes' : 'misses'} are shown, so
              shooting percentages here describe that choice, not the player.
            </p>
          )}
          <label>
            Shareable shot URL
            <input readOnly value={`${window.location.origin}/lab/shots?${share}`} />
          </label>
          <SaveResearchButton
            kind="analysis"
            label={saveLabel}
            path={`/lab/shots?${share}`}
          />
          <SavedViews
            path={`/lab/shots?${share}`}
            prefix="/lab/shots"
            title="Saved studio views"
            placeholder="e.g. Curry above the break"
          />
          <ShotRows
            data={data}
            activeShot={activeShot}
            onActiveShot={setActiveShot}
            onPage={(p) => update('page', String(p))}
          />
          <aside aria-label="Shot dataset attribution" className="source-note">
            <p>
              <a href={data.source.url}>{data.source.title}</a>. {data.source.creator}.
              {data.source.licence ? (
                <>
                  {' '}
                  {data.source.licenceUrl ? (
                    <a href={data.source.licenceUrl}>{data.source.licence}</a>
                  ) : (
                    data.source.licence
                  )}
                  .
                </>
              ) : null}{' '}
              {data.source.originalSource} Retrieved{' '}
              {data.source.retrievedAt.slice(0, 10)}.
            </p>
            <p>
              Coordinates are tenths of a foot from the basket.{' '}
              {data.coordinateEvidence} Zones are NBA.com’s own.
              {seasonParam === '1996-97'
                ? ' The three-point line was 22 feet all the way round this season.'
                : ''}
            </p>
          </aside>
        </>
      )}
    </ResearchShell>
  );
}

function CourtPanel({
  group: g,
  name,
  data,
  mode,
  marks,
  maxDensity,
  maxDistanceBin,
  activeShot,
  onActiveShot,
  zone,
  onZone,
  selecting,
  onRegion,
  svgRef,
  exportPending,
  onExport,
}: {
  group: ShotResponse['groups'][number];
  name: string;
  data: ShotResponse;
  mode: ShotView;
  marks: ReturnType<typeof marksOf>;
  maxDensity: number;
  maxDistanceBin: number;
  activeShot: string | null;
  onActiveShot: (id: string | null) => void;
  zone: string | null;
  onZone: (zone: string) => void;
  selecting: boolean;
  onRegion: (region: string) => void;
  svgRef: (node: SVGSVGElement | null) => void;
  exportPending: boolean;
  onExport: () => void;
}) {
  const league = g.baseline;
  const unzoned = g.attempts - g.zones.reduce((a, z) => a + z.attempts, 0);
  const cells = mode === 'density' || mode === 'efficiency' || !g.marks;
  return (
    <section className="studio__panel" aria-label={`${name} shot summary`}>
      <div className="studio__panelhead">
        <h2>{name}</h2>
        <dl className="studio__stats">
          <div>
            <dt>Att</dt>
            <dd>{whole(g.attempts)}</dd>
          </div>
          <div>
            <dt>Makes</dt>
            <dd>{whole(g.makes)}</dd>
          </div>
          <div>
            <dt>FG</dt>
            <dd>{ratio(g.fgPercentage)}</dd>
          </div>
          <div>
            <dt>eFG</dt>
            <dd>{ratio(g.efgPercentage)}</dd>
          </div>
          <div>
            <dt>Pts/att</dt>
            <dd>{g.pointsPerAttempt?.toFixed(3) ?? 'Unavailable'}</dd>
          </div>
        </dl>
      </div>
      {g.playerId && g.teams.length ? (
        <p className="studio__note">{g.teams.map((t) => t.name).join(', ')}</p>
      ) : null}
      <div className="studio__court">
        <ShotCourt
          view={mode}
          group={g}
          marks={marks}
          maxDensity={maxDensity}
          activeShot={activeShot}
          onActiveShot={onActiveShot}
          title={name}
          selectedZone={zone}
          onZone={onZone}
          region={data.region}
          selecting={selecting}
          onRegion={(next) => onRegion(regionParam(next))}
          svgRef={svgRef}
        />
      </div>
      {!g.attempts ? (
        <p role="status" className="studio__note studio__note--warn">
          No attempts match these filters.
        </p>
      ) : null}
      {g.rim.attempts || g.missingCoordinates ? (
        <p className="studio__note">
          {g.rim.attempts
            ? `${whole(g.rim.attempts)} layups, dunks and tips have no measured spot and show as one count at the rim. `
            : ''}
          {g.missingCoordinates
            ? `${whole(g.missingCoordinates)} attempts have no recorded spot: counted in the totals, not drawn.`
            : ''}
        </p>
      ) : null}
      <ShotDistanceProfile
        group={{ ...g, label: name }}
        maxAttempts={maxDistanceBin}
        minAttempts={data.minAttempts}
      />
      <button
        type="button"
        className="btn btn--sm btn--quiet"
        disabled={exportPending}
        onClick={onExport}
      >
        <Icon name="download" size={15} />
        Export {name} plot SVG
      </button>
      <ResearchTable label={`${name} shot zones`}>
        <table>
          <caption>
            Attempts by zone
            {league
              ? `. League columns cover all ${whole(league.attempts)} attempts in the ${seasonDisplay(g.season)} ${scopeName(g.scope).toLowerCase()} and ignore the filters`
              : ''}
          </caption>
          <thead>
            <tr>
              {[
                'Zone',
                'Attempts',
                'Makes',
                'FG',
                'eFG',
                'Points/attempt',
                ...(league ? ['League share', 'League FG', 'FG vs league'] : []),
              ].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.zones.map((z) => (
              <tr key={z.zone}>
                <th scope="row">{z.zone}</th>
                <td>{whole(z.attempts)}</td>
                <td>{whole(z.makes)}</td>
                <td>{ratio(z.fgPercentage)}</td>
                <td>{ratio(z.efgPercentage)}</td>
                <td>{z.pointsPerAttempt?.toFixed(3) ?? 'Unavailable'}</td>
                {league ? (
                  <LeagueZoneCells league={league} zone={z.zone} fg={z.fgPercentage} />
                ) : null}
              </tr>
            ))}
            {unzoned > 0 ? (
              <tr>
                <th scope="row">No zone recorded</th>
                <td>{whole(unzoned)}</td>
                <td>{whole(g.makes - g.zones.reduce((a, z) => a + z.makes, 0))}</td>
                <td colSpan={league ? 6 : 3}>Counted in the totals above</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </ResearchTable>
      {league ? (
        <p className="t-meta" data-testid="league-zone-baseline">
          League baseline: {whole(league.attempts)} attempts in {whole(league.games)}{' '}
          games. {league.verification}
        </p>
      ) : null}
      {cells && (
        <ResearchTable label={`${name} density values`}>
          <table>
            <caption>Every 5×5 foot square with an attempt</caption>
            <thead>
              <tr>
                {['X from (ft)', 'Y from (ft)', 'Attempts', 'Makes', 'FG'].map(
                  (label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {g.cells.map((c) => (
                <tr key={`${c.x}:${c.y}`}>
                  <td>{c.x}</td>
                  <td>{c.y}</td>
                  <td>{whole(c.attempts)}</td>
                  <td>{whole(c.makes)}</td>
                  <td>{ratio(c.fgPercentage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResearchTable>
      )}
    </section>
  );
}

function ShotRows({
  data,
  activeShot,
  onActiveShot,
  onPage,
}: {
  data: ShotResponse;
  activeShot: string | null;
  onActiveShot: (id: string | null) => void;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(data.filteredAttempts / data.pageSize));
  return (
    <>
      <Slate
        title="Shot by shot"
        meta={[
          `Page ${data.page} of ${whole(pages)}`,
          `${whole(data.filteredAttempts)} shots`,
        ]}
      />
      <div className="studio__pager">
        <button disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
          Previous shot page
        </button>
        <button disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>
          Next shot page
        </button>
      </div>
      {!data.shots.length ? (
        <p role="status">
          {data.filteredAttempts
            ? 'This page is past the last shot. Go back to page 1.'
            : 'No shots match. Remove a filter to see more.'}{' '}
          {data.page > 1 ? (
            <button
              type="button"
              className="reset link-button"
              onClick={() => onPage(1)}
            >
              Go to page 1
            </button>
          ) : null}
        </p>
      ) : (
        <ResearchTable label="Shot event exact values">
          <table>
            <caption>Shots in playing order, with their recorded position</caption>
            <thead>
              <tr>
                {[
                  'Game',
                  'Player',
                  'Team',
                  'Clock',
                  'Result',
                  'Shot',
                  'Zone',
                  'Distance (ft)',
                  'X / Y (0.1 ft)',
                ].map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.shots.map((r) => (
                <tr
                  key={r.id}
                  className={activeShot === r.id ? 'is-hl' : undefined}
                  onPointerEnter={() => onActiveShot(r.id)}
                  onFocus={() => onActiveShot(r.id)}
                >
                  <th scope="row">
                    <Link to={`/games/${r.gameId}`}>
                      {r.date} {r.away.abbreviation} at {r.home.abbreviation}
                    </Link>
                  </th>
                  <td>
                    <Link to={`/players/${r.playerId}`}>{r.playerName}</Link>
                  </td>
                  <td>{r.team.abbreviation}</td>
                  <td>
                    {periodLabel(r.period)} {r.minutesRemaining}:
                    {String(r.secondsRemaining).padStart(2, '0')}
                  </td>
                  <td>
                    {r.made ? 'Made' : 'Missed'} {r.type}
                  </td>
                  <td>
                    {r.action}
                    {r.recovered ? ' (from play-by-play)' : ''}
                  </td>
                  <td>{r.zone ? `${r.zone} · ${r.area ?? ''}` : 'Not recorded'}</td>
                  <td>{r.distanceFeet ?? 'Unknown'}</td>
                  <td>
                    {r.position === 'located'
                      ? `${r.x} / ${r.y}`
                      : r.position === 'rim'
                        ? 'At the rim, not measured'
                        : 'Not recorded'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResearchTable>
      )}
    </>
  );
}
