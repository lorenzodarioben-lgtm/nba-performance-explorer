import { useState } from 'react';
import {
  number,
  pct,
  stamp,
  useBase,
  useForecast,
  versus,
  type Game,
} from './forecast';
import { Jump, Retry } from './data';
import './evidence.css';
type Metric = { n: number; logLoss: number; brier: number; accuracy: number };
type Band = { band: number; n: number; mean: number | null; wins: number };
type Checks = {
  bins: Band[];
  start: string;
  end: string;
  fit: number;
  archive: number;
};
type Errors = Record<
  'team' | 'margin' | 'total',
  { mae: number; coverage: number; width: number }
>;
type Report = {
  snapshot: string;
  generated: string;
  season: string;
  calibration?: Checks;
  performance: {
    passD?: {
      baseline: { loss: number };
      stack: { loss: number; n: number; accuracy: number };
      recovered: number;
      morning: { n: number };
      evening: { n: number };
    };
    frozen: { decade: Metric; elo: Metric };
    live: { n: number; team: Metric | null; elo: Metric | null };
    injuries: {
      counts: Record<string, number>;
      team: Metric;
      experimental: Metric;
      reports: number;
    };
    scores: Record<string, { games: number; ridge: Errors; league: Errors }>;
    reconstruction: Record<string, { paths: number; winsMAE: number }>;
  };
};
function Metrics({ a, b }: { a: Metric; b: Metric }) {
  return (
    <table className="pr-metrics">
      <thead>
        <tr>
          <th>Matched games</th>
          <th>Team model</th>
          <th>Sequential Elo</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries({
          Games: [number(a.n), number(b.n)],
          Accuracy: [pct(a.accuracy), pct(b.accuracy)],
          'Log loss ↓': [a.logLoss.toFixed(5), b.logLoss.toFixed(5)],
          'Brier ↓': [a.brier.toFixed(5), b.brier.toFixed(5)],
        }).map(([k, v]) => (
          <tr key={k}>
            <th scope="row">{k}</th>
            <td>{v[0]}</td>
            <td>{v[1]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Calibration({ bins }: { bins: Band[] }) {
  const [index, set] = useState(
    bins.reduce((a, b, i) => (b.n > bins[a]!.n ? i : a), 0),
  );
  const band = bins[index]!;
  const max = Math.max(...bins.map((b) => b.n));
  return (
    <section className="pr-cal">
      <h2>Did the odds hold up?</h2>
      <p>Choose a band of 5A home win predictions. The line marks perfect agreement.</p>
      <div className="pr-chart">
        <svg
          viewBox="0 0 440 240"
          aria-label="Predicted versus observed home wins"
          role="img"
        >
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <path d={'M44 ' + (210 - v * 1.9) + 'h376'} stroke="#33343b" />
              <text x="36" y={214 - v * 1.9} textAnchor="end">
                {v}%
              </text>
              <text x={44 + 3.76 * v} y="231" textAnchor="middle">
                {v}%
              </text>
            </g>
          ))}
          <path d="M44 210 420 20" stroke="#bbb" strokeDasharray="4 4" />
          {bins.map(
            (v, i) =>
              v.n > 0 && (
                <g key={i} onClick={() => set(i)} style={{ cursor: 'pointer' }}>
                  <circle
                    cx={44 + 376 * v.mean!}
                    cy={210 - (190 * v.wins) / v.n}
                    r={4 + Math.sqrt(v.n / max) * 5}
                    fill={index === i ? '#ff5252' : '#e5e5e9'}
                  />
                  {index === i && (
                    <circle
                      cx={44 + 376 * v.mean!}
                      cy={210 - (190 * v.wins) / v.n}
                      r="14"
                      fill="none"
                      stroke="#ff5252"
                    />
                  )}
                </g>
              ),
          )}
        </svg>
        <div className="pr-micro">Observed ↑ · Predicted →</div>
        <div className="pr-bands">
          {bins.map((v, i) => (
            <button
              key={i}
              aria-pressed={index === i}
              disabled={!v.n}
              onClick={() => set(i)}
              aria-label={
                v.band +
                ' to ' +
                (v.band + 10) +
                ' percent, ' +
                v.n +
                ' games, ' +
                v.wins +
                ' home wins'
              }
            >
              {v.band}–{v.band + 10}
            </button>
          ))}
        </div>
      </div>
      <p aria-live="polite">
        In the {band.band}–{band.band + 10}% band, the model averaged{' '}
        <strong>{pct(band.mean!, 1)}</strong>. Home teams won{' '}
        <strong>
          {band.wins} of {band.n}
        </strong>{' '}
        games ({pct(band.wins / band.n, 1)}). Small groups are less reliable.
      </p>
    </section>
  );
}
export default function Evidence() {
  const { s, info } = useBase();
  const query = useForecast<Report>('performance', s.snapshot);
  const sample = useForecast<{ games: Game[] }>('slate', s.snapshot);
  const [year, set] = useState('');
  if (!query.data) return <Retry query={query} label="Track record" />;
  const {
    calibration: c,
    performance: {
      frozen: { decade: a, elo: b },
      live,
      injuries,
      scores,
      reconstruction,
      passD,
    },
  } = query.data;
  const years = Object.keys(scores).sort();
  const origin = year || years.at(-1)!;
  const row = scores[origin];
  const saved = query.data.snapshot !== s.snapshot;
  const issues = info?.graded ?? [];
  const g = sample.data?.games.find((x) => x.issued) ?? null;
  return (
    <>
      <div className="pr-title">
        <h1>Track record</h1>
      </div>
      {saved && (
        <p className="pr-note" role="status">
          Saved report from {stamp(query.data.generated)}. Results for the selected
          forecast are unavailable.{' '}
          <button disabled={query.isFetching} onClick={() => query.refetch()}>
            Check for updates
          </button>
        </p>
      )}
      <div className="pr-audit">
        <section>
          <div className="pr-kicker">
            {passD ? '5D · Five-season replay · 2021–26' : '5A · Frozen test · 2025–26'}
          </div>
          <div className="pr-hit pr-display">
            {pct(passD?.stack.accuracy ?? a.accuracy)}
          </div>
          {passD && (
            <p>
              Across {number(passD.stack.n)} regular games, 5D and 5A picked the same
              number of winners. The blend reduced average log loss from{' '}
              {passD.baseline.loss.toFixed(5)} to {passD.stack.loss.toFixed(5)}. This
              comparison is retrospective.
            </p>
          )}
          <p>
            In the frozen 2025–26 test, 5A picked the winner in{' '}
            {number(Math.round(a.accuracy * a.n))} of {number(a.n)} held-out games.
            Sequential Elo got {pct(b.accuracy)} right.
          </p>
          {c && (
            <div className="pr-micro">
              {c.start} to {c.end}
            </div>
          )}
          <Metrics a={a} b={b} />
          <details>
            <summary>What do the scores mean?</summary>
            <p>
              Accuracy counts correct favourites. Log loss penalises confident misses
              heavily. Brier averages the squared gap between the home win probability
              and the result, scored as one or zero. Lower is better for both losses.
              Elo updates team strength after each result.
            </p>
            {c && (
              <p>
                The frozen logistic model fit {number(c.fit)} regular-season games from
                the previous decade. The wider archive holds {number(c.archive)} games.
                This test measures single games. It cannot validate championship
                chances.
              </p>
            )}
          </details>
        </section>
        {c && c.bins.reduce((n, x) => n + x.n, 0) === a.n ? (
          <Calibration bins={c.bins} />
        ) : (
          <p>Verified calibration bins are unavailable for this sample.</p>
        )}
      </div>
      <div className="pr-audit pr-lower">
        <section>
          <div className="pr-kicker">{query.data.season} · Annual refit</div>
          <h2>Issued before tip</h2>
          {live.n && live.team && live.elo ? (
            <Metrics a={live.team} b={live.elo} />
          ) : (
            <p>Awaiting eligible results. No prospective games have been graded yet.</p>
          )}
          <p>
            The latest matching forecast must be issued at least 15 minutes before tip
            or earlier observed play. Replays and What if runs are excluded.
          </p>
          {saved ? null : issues.length ? (
            issues.slice(-5).map((x) => (
              <Jump
                key={x.id}
                view="games"
                fields={{ game: x.id }}
                className="pr-issue"
              >
                {x.away} at {x.home} · {stamp(x.issued)} · {x.home} {pct(x.homeWin)} ·
                Final {x.score[1]}–{x.score[0]} →
              </Jump>
            ))
          ) : g ? (
            <Jump view="games" fields={{ game: g.id }} className="pr-issue">
              <strong>
                {versus(g)} · {g.home} {pct(g.homeWin)}
              </strong>
              <span>{stamp(g.issued!)} · Open forecast →</span>
            </Jump>
          ) : (
            <Retry query={sample} label="Example" />
          )}
          <h3>Experimental player adjustments</h3>
          {passD && (
            <p>
              Dated transactions and prior appearances raised strict matches to{' '}
              {passD.recovered} of 174. The expanded study covers {passD.morning.n}{' '}
              morning and {passD.evening.n} evening matches. Evening results were
              promising. Morning estimates remain uncertain. Official odds exclude
              injuries.
            </p>
          )}
          <p>
            The original 5A/5B study found {injuries.team.n} of{' '}
            {Object.values(injuries.counts).reduce((a, b) => a + b, 0)} candidates
            matched {injuries.reports} reconstructed reports. On those games, log loss
            was {injuries.experimental.logLoss.toFixed(5)} with adjustments versus{' '}
            {injuries.team.logLoss.toFixed(5)} for teams alone. That small sample gives
            no clear reason to switch.
          </p>
          <details>
            <summary>Why so few matches?</summary>
            <p>
              {injuries.counts['unresolved absence']} had unresolved absences and{' '}
              {injuries.counts['missing submission or matchup']} lacked a submission or
              matchup. The comparison reconstructs a 10 am Eastern cutoff using reports
              retrieved later.
            </p>
          </details>
        </section>
        <section>
          <div className="pr-kicker">Score model · Includes overtime</div>
          <div className="pr-flex">
            <h2>Point errors</h2>
            <select
              aria-label="Score season"
              value={origin}
              onChange={(e) => set(e.target.value)}
            >
              {years.map((k) => (
                <option key={k} value={k}>
                  {k}–{String(+k + 1).slice(-2)}
                </option>
              ))}
            </select>
          </div>
          {row && (
            <>
              <p>
                {origin === years.at(-1) ? 'Retrospective check' : 'Rolling evaluation'}{' '}
                · {number(row.games)} games. Error is the average absolute miss in
                points. Coverage measures how often the actual value fell inside the
                central 80% interval.
              </p>

              <table className="pr-metrics">
                <thead>
                  <tr>
                    <th>Projection</th>
                    <th>Error</th>
                    <th>Coverage</th>
                    <th>Width</th>
                  </tr>
                </thead>
                <tbody>
                  {(['team', 'total', 'margin'] as const).map((k) => (
                    <tr key={k}>
                      <th scope="row">{k}</th>
                      <td>{row.ridge[k].mae.toFixed(2)}</td>
                      <td>{pct(row.ridge[k].coverage, 1)}</td>
                      <td>{row.ridge[k].width.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <details>
            <summary>How a season is simulated</summary>
            <p>
              Team strength, shooting and recent form stay at the cutoff. Schedule load,
              rest and venue move forward. Each game draws a winner and a compatible
              final score. Tiebreaks, the play-in and best-of-seven series determine a
              champion.
            </p>
            <p>
              Score projections use ridge models for margin and total with paired
              historical errors. Interval width is in points.
            </p>
            {Object.entries(reconstruction).map(([d, v]) => (
              <p key={d}>
                5B · {d} replay · {v.paths} paths · {v.winsMAE.toFixed(2)} wins average
                absolute error. Replays use corrected boxes and the eventual schedule.
              </p>
            ))}
          </details>
        </section>
      </div>
    </>
  );
}
