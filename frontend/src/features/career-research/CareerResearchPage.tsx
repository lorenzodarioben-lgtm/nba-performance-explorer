import { Link, useParams } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  CAREER_METRICS,
  CareerQuerySchema,
  ResearchPlayerIdSchema,
} from '@nba-performance-explorer/contracts';
import { useCareerResearch } from './useCareerResearch';
import {
  QueryFeedback,
  ResearchShell,
  ResearchTable,
  SourceNote,
} from '../research/ResearchShell';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import styles from '../research/research.module.css';
import { useHubIdentity } from '../player-hub/hub-context';
import { CareerArc } from './CareerVisuals';
import { Slate } from '../../ui/Slate';
import { FlipValue } from '../../motion/choreography';
import type { TapeSpec } from '../../ui/Tape';
import { statLabel, statValue } from '../../ui/statLabel';

const QUERIED: TapeSpec = { code: 'NBA.com', source: 'Queried', variant: 'queried' };
const DERIVED: TapeSpec = { code: 'Calculated', variant: 'derived' };

const format = (n: number | null, ratio = false) =>
  n === null ? '—' : ratio ? `${(n * 100).toFixed(1)}%` : n.toFixed(1);
/** A counting total: whole numbers stay whole. */
const count = (n: number | null) => (n === null ? '—' : statValue(n));
export function CareerResearchPage() {
  const { playerId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const parsed = CareerQuerySchema.safeParse(Object.fromEntries(params));
  const valid =
    parsed.success &&
    ResearchPlayerIdSchema.safeParse(playerId).success &&
    [...params.keys()].every((k) => params.getAll(k).length === 1);
  const metric = parsed.success ? parsed.data.metric : 'pointsPerGame';
  const minGames = parsed.success ? parsed.data.minGames : 20;
  const scope = parsed.success ? parsed.data.scope : 'regular-season';
  const query = useCareerResearch(playerId, metric, minGames, valid, scope);
  const data = valid ? query.data : undefined;
  useHubIdentity(data ? { playerId, name: data.player.fullName } : null);
  // A source without birth dates has no ages to show, so the column stays out.
  const aged = data?.seasons.some((s) => s.ageOnOctober1 !== null) ?? false;
  return (
    <ResearchShell
      title={data ? `${data.player.fullName} · reported career` : 'Reported career'}
    >
      {!valid ? (
        <p role="alert">
          Invalid career URL.{' '}
          <button onClick={() => setParams({})}>Reset criterion</button>
        </p>
      ) : (
        <QueryFeedback pending={query.isPending} failed={query.isError} />
      )}
      {data && (
        <>
          <SaveResearchButton
            kind="analysis"
            label={`${data.player.fullName} reported career`}
            path={`/players/${playerId}/career?metric=${metric}&minGames=${minGames}&scope=${scope}`}
          />
          <SourceNote provenance={data.provenance} />
          <p>
            Birth date: {data.birthDate ?? 'not recorded'}
            {data.birthDateRetrievedAt
              ? ` (fetched ${new Date(data.birthDateRetrievedAt).toLocaleString()})`
              : ''}
            . Age reference: {data.ageReference}. Missing birth dates remain
            unavailable; experience is only the number of reported seasons.
          </p>
          <form
            className={styles.controls}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              setParams({
                metric: String(form.get('metric')),
                minGames: String(form.get('minGames')),
                scope: String(form.get('scope')),
              });
            }}
            key={`${metric}:${minGames}:${scope}`}
          >
            <label>
              Season scope
              <select name="scope" defaultValue={scope}>
                <option value="regular-season">Regular season</option>
                <option value="playoffs">Playoffs</option>
              </select>
            </label>
            <label>
              Peak criterion
              <select name="metric" defaultValue={metric}>
                {Object.entries(CAREER_METRICS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Minimum games in season
              <input
                name="minGames"
                type="number"
                min={1}
                max={82}
                required
                defaultValue={minGames}
              />
            </label>
            <button>Apply peak criterion</button>
          </form>
          {data.seasons.length > 1 ? (
            <section className="frmod" aria-labelledby="career-arc-title">
              <Slate
                id="career-arc-title"
                title="Career arc"
                tapes={[QUERIED]}
                meta={[`${data.seasons.length} reported seasons`, scope]}
              />
              <CareerArc seasons={data.seasons} scope={scope} />
            </section>
          ) : null}
          <Slate title="Qualified peak" tapes={[QUERIED, DERIVED]} />
          <div className="peakboard">
            <span className="peakboard__label">Highest {CAREER_METRICS[metric]}</span>
            <span className="peakboard__value">
              <FlipValue
                value={format(
                  data.peak.value,
                  metric === 'trueShooting' || metric === 'effectiveFieldGoal',
                )}
              />
            </span>
            <span className="peakboard__meta">
              {data.peak.seasons.length
                ? data.peak.seasons.join(' · ')
                : 'No qualifying season'}
            </span>
          </div>
          <p>
            {data.peak.qualifiedSeasons} qualified seasons; {data.peak.excludedSeasons}{' '}
            excluded for insufficient games or unavailable inputs. Highest{' '}
            {CAREER_METRICS[metric]}:{' '}
            {format(
              data.peak.value,
              metric === 'trueShooting' || metric === 'effectiveFieldGoal',
            )}
            .
          </p>
          {data.peak.seasons.length ? (
            <ul>
              {data.peak.seasons.map((s) => (
                <li key={s}>
                  <Link
                    to={`/players/${playerId}/${scope === 'playoffs' ? 'games' : 'insights'}?season=${s}${scope === 'playoffs' ? '&scope=playoffs' : ''}`}
                  >
                    {s} insights
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>No reported season qualifies.</p>
          )}
          {data.aggregate ? (
            <>
              <Slate
                title="Totals across reported seasons"
                tapes={[QUERIED, DERIVED]}
              />
              <ResearchTable label="Reported career aggregate">
                <table>
                  <caption>
                    Raw counts across {data.aggregate.seasonsReported} distinct reported
                    seasons; missing fields remain unavailable
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.aggregate)
                      .filter(([key]) => key !== 'metrics')
                      .map(([key, value]) => (
                        <tr key={key}>
                          <th scope="row">{statLabel(key)}</th>
                          <td>{count(value as number | null)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </ResearchTable>
              <p>
                Attempt-weighted career TS% estimate:{' '}
                {format(data.aggregate.metrics.trueShooting, true)}; eFG%:{' '}
                {format(data.aggregate.metrics.effectiveFieldGoal, true)}. TS uses 0.44
                × FTA.
              </p>
            </>
          ) : (
            <p role="status">
              Career records are {data.status}. No synthetic totals are shown.
            </p>
          )}
          <Slate title="Reported milestone tracker" tapes={[QUERIED, DERIVED]} />
          <p>
            Thresholds cover reported rows only. A crossing identifies a reported
            season, not the actual first career crossing or an exact game date.
            Unreported years may contain earlier achievements.
          </p>
          <ResearchTable label="Reported milestones">
            <table>
              <caption>PTS, REB and AST thresholds using raw totals</caption>
              <thead>
                <tr>
                  {[
                    'Metric',
                    'Threshold',
                    'Reported total',
                    'Reached in reported rows',
                    'Crossing reported season',
                  ].map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.milestones.map((m) => (
                  <tr key={`${m.metric}:${m.threshold}`}>
                    <th scope="row">{statLabel(m.metric)}</th>
                    <td>{m.threshold.toLocaleString('en-US')}</td>
                    <td>{count(m.reportedTotal)}</td>
                    <td>{m.reached === null ? 'Unknown' : m.reached ? 'Yes' : 'No'}</td>
                    <td>{m.reachedByReportedSeason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
          <Slate title="Season timeline" tapes={[QUERIED]} />
          <ResearchTable label="Reported season timeline">
            <table>
              <caption>
                Chronological reported {scope} seasons; gaps and missing statistics are
                retained
              </caption>
              <thead>
                <tr>
                  {[
                    'Season',
                    'Team',
                    'Games for each team',
                    ...(aged ? ['Age on October 1'] : []),
                    'GP',
                    'PTS',
                    'REB',
                    'AST',
                    'PTS/G',
                    'REB/G',
                    'AST/G',
                    'TS%',
                    'eFG%',
                    'PTS/36',
                  ].map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.seasons.map((s, i) => (
                  <tr key={s.totals.season}>
                    <th scope="row">
                      <Link
                        to={`/players/${playerId}/games?season=${s.totals.season}&scope=${scope}`}
                      >
                        {s.totals.season}
                      </Link>
                      {i > 0 &&
                        Number(s.totals.season.slice(0, 4)) -
                          Number(data.seasons[i - 1]!.totals.season.slice(0, 4)) >
                          1 &&
                        ' · preceding gap in reported seasons'}
                    </th>
                    <td>
                      {s.totals.team?.abbreviation ??
                        (s.teams.length > 1 ? 'Total' : s.teams[0]?.abbreviation) ??
                        '—'}
                    </td>
                    <td>
                      {s.teams.length
                        ? s.teams
                            .map((t) => `${t.abbreviation} (${t.gamesPlayed} GP)`)
                            .join('; ')
                        : '—'}
                    </td>
                    {aged ? <td>{s.ageOnOctober1 ?? '—'}</td> : null}
                    <td>{s.totals.gamesPlayed}</td>
                    {[s.totals.points, s.totals.rebounds, s.totals.assists].map(
                      (v, index) => (
                        <td key={index}>{count(v)}</td>
                      ),
                    )}
                    {[s.pointsPerGame, s.reboundsPerGame, s.assistsPerGame].map(
                      (v, index) => (
                        <td key={index}>{format(v)}</td>
                      ),
                    )}
                    <td>{format(s.metrics.trueShooting, true)}</td>
                    <td>{format(s.metrics.effectiveFieldGoal, true)}</td>
                    <td>{format(s.metrics.pointsPer36)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResearchTable>
        </>
      )}
    </ResearchShell>
  );
}
