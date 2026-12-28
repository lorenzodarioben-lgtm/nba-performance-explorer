import type { z } from 'zod';
import {
  CoverageResponseSchema,
  type CoverageDatasetSchema,
  type CoverageDataset,
  type CoverageResponse,
  type DataSource,
} from '@nba-performance-explorer/contracts';
import type { RecordedArchiveProvider } from '../recorded-archive/recorded-provider.js';
import type { ShotArchiveProvider } from '../shot-archive/shot-provider.js';
import { STUDY_SCOPE, STUDY_SEASON, studySource } from '../shot-archive/shot-sources.js';
import { EVENT_SCOPES } from '../event-archive/event-manifest.js';
import type { LineupStudyProvider } from '../lineup-study/lineup-study-provider.js';
import { archiveSnapshot } from '../wiki-archive/archive-provider.js';
import { buildPlayoffBracket } from '../wiki-archive/playoff-series.js';

const WIKIPEDIA = {
  licence: 'CC BY-SA 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
};
const field = (
  name: string,
  label: string,
  rows: readonly unknown[],
  has: (row: never) => boolean,
  note: string | null = null,
) => ({
  field: name,
  label,
  available: rows.filter((r) => has(r as never)).length,
  total: rows.length,
  note,
});
const span = (dates: readonly string[]) => {
  const sorted = [...dates].sort();
  return { retrievedFrom: sorted[0] ?? null, retrievedTo: sorted.at(-1) ?? null };
};

export interface CoverageInputs {
  recorded: RecordedArchiveProvider | undefined;
  shots: ShotArchiveProvider | undefined;
  lineups: LineupStudyProvider | undefined;
  playerSource: DataSource | 'unknown';
  archiveMode: 'live' | 'bundled';
}

const sumBy = <T>(rows: readonly T[], of: (row: T) => number) =>
  rows.reduce((a, r) => a + of(r), 0);
const n = (v: number) => v.toLocaleString('en-US');

/**
 * Shots, play-by-play and lineup stints, from the counts measured when each season was built and
 * checked against its box scores. The missing records are listed with the season they belong to.
 */
function eventDatasets(shots: ShotArchiveProvider): CoverageDataset[] {
  const { events, league } = shots;
  const seasons = events.manifest.seasons;
  if (!seasons.length) return [];
  const from = seasons[0]!.season,
    to = seasons.at(-1)!.season;
  const rows = seasons.flatMap((s) =>
    EVENT_SCOPES.flatMap((scope) =>
      s.shotCoverage[scope]
        ? [
            {
              season: s.season,
              scope,
              shots: s.shotCoverage[scope],
              plays: s.playCoverage[scope],
              stints: s.stintCoverage[scope],
            },
          ]
        : [],
    ),
  );
  const times = seasons.flatMap((s) => s.sources.map((x) => x.retrievedAt));
  const eligible = sumBy(rows, (r) => r.shots.eligible);
  const allGames = sumBy(league.seasons, (s) => {
    const x = league.summary(s).scopes;
    return x['regular-season'].gameCount + (x.playoffs?.gameCount ?? 0);
  });
  const playIn = sumBy(
    rows.filter((r) => r.scope === 'play-in'),
    (r) => r.shots.eligible,
  );
  const bySeason = (
    pick: (r: (typeof rows)[number]) => [available: number, total: number],
  ) =>
    [...rows].reverse().map((r) => {
      const [available, total] = pick(r);
      return { season: r.season, scope: r.scope, available, total };
    });
  const early = `Games before 1996–97 (${n(allGames - (eligible - playIn))} archived box scores): NBA.com publishes no shot locations or play-by-play for them, checked with a regular-season and a playoff game from every one of those seasons`;
  const common = {
    season: to,
    seasonFrom: from,
    scope: 'all' as const,
    storage: 'committed-with-app' as const,
    ...span(times),
    sourceUpdatedAt: null,
  };
  const attempts = sumBy(rows, (r) => r.shots.attempts);
  const withShots = sumBy(rows, (r) => r.shots.withShots);
  const reconciled = sumBy(rows, (r) => r.shots.reconciled);
  const located = sumBy(rows, (r) => r.shots.located);
  const atRim = sumBy(rows, (r) => r.shots.atRim);
  const plays = sumBy(rows, (r) => r.plays?.withPlays ?? 0);
  const finals = sumBy(rows, (r) => r.plays?.finalMatches ?? 0);
  const verified = sumBy(rows, (r) => r.stints?.verified ?? 0);
  const lineupGames = sumBy(rows, (r) => r.stints?.eligible ?? 0);
  const study = events.entry(STUDY_SEASON)?.shotCoverage[STUDY_SCOPE];
  return [
    {
      ...common,
      id: 'shots',
      title: 'Shot locations',
      completeness: withShots === eligible ? 'complete-scope' : 'partial-scope',
      completenessNote: `${n(withShots)} of ${n(eligible)} games since ${from} have shots. In ${n(reconciled)} every player’s attempts, makes and threes equal the box score.`,
      source: {
        name: 'NBA.com shot charts, compiled by Vladislav Shufinskiy; the current season read from NBA.com',
        url: 'https://github.com/shufinskiy/nba_data',
        licence: 'Apache-2.0 (compiled files)',
        licenceUrl: 'https://github.com/shufinskiy/nba_data/blob/main/LICENSE',
        version: null,
      },
      counts: [
        { label: 'Field-goal attempts', value: attempts },
        { label: 'Games', value: withShots },
        { label: 'Games equal to the box score', value: reconciled },
        {
          label: 'Attempts restored from play-by-play',
          value: sumBy(rows, (r) => r.shots.recovered),
        },
      ],
      fields: [
        {
          field: 'coordinates',
          label: 'Measured court spot',
          available: located,
          total: attempts,
          note: `${n(atRim)} more are layups, dunks and tips NBA.com files at the basket without a spot.`,
        },
      ],
      unavailable: [early, 'Free throws have no location', 'Defender and shot clock'],
      bySeason: bySeason((r) => [r.shots.reconciled, r.shots.eligible]),
      bySeasonLabel: 'Games whose shots equal every box score',
      tools: [
        { label: 'Shot studio', to: `/lab/shots?season=${to}&scope=regular-season` },
        { label: 'Game shooting', to: '/games/shooting' },
      ],
    },
    {
      ...common,
      id: 'play-by-play',
      title: 'Play-by-play',
      completeness: plays === eligible ? 'complete-scope' : 'partial-scope',
      completenessNote: `${n(plays)} of ${n(eligible)} games since ${from}. In ${n(finals)} the plays end on the official final score.`,
      source: {
        name: 'NBA.com play-by-play, compiled by Vladislav Shufinskiy; missing games read from NBA.com',
        url: 'https://github.com/shufinskiy/nba_data',
        licence: 'Apache-2.0 (compiled files)',
        licenceUrl: 'https://github.com/shufinskiy/nba_data/blob/main/LICENSE',
        version: null,
      },
      counts: [
        { label: 'Plays', value: sumBy(rows, (r) => r.plays?.events ?? 0) },
        { label: 'Games', value: plays },
        { label: 'Games ending on the official score', value: finals },
      ],
      fields: [],
      unavailable: [early],
      bySeason: bySeason((r) => [r.plays?.finalMatches ?? 0, r.shots.eligible]),
      bySeasonLabel: 'Games whose plays reach the official final',
      tools: [{ label: 'Games', to: '/games' }],
    },
    {
      ...common,
      id: 'lineups',
      title: 'Five-player lineups',
      completeness: verified === lineupGames ? 'complete-scope' : 'partial-scope',
      completenessNote: `${n(verified)} of ${n(lineupGames)} games since ${from} passed every check: five a side throughout, no gaps, minutes and points equal to the box score. The rest are left out, not guessed.`,
      source: {
        name: 'Lineup stints reconstructed from NBA.com play-by-play by Ramiro Bentes',
        url: 'https://github.com/ramirobentes/nba_pbp_data',
        licence: 'No licence stated',
        licenceUrl: null,
        version: null,
      },
      counts: [
        { label: 'Stints', value: sumBy(rows, (r) => r.stints?.stints ?? 0) },
        { label: 'Games', value: verified },
      ],
      fields: [],
      unavailable: [early],
      bySeason: bySeason((r) => [r.stints?.verified ?? 0, r.stints?.eligible ?? 0]),
      bySeasonLabel: 'Games with verified lineups',
      tools: [{ label: 'Lineups', to: `/lab/lineups/nba?season=${to}` }],
    },
    ...(study
      ? [
          {
            id: 'shots-2018' as const,
            title: '2018 playoff shot study',
            season: STUDY_SEASON,
            seasonFrom: null,
            scope: 'playoffs' as const,
            completeness: 'complete-scope' as const,
            completenessNote: `The studio’s original study: all ${study.withShots} games, 14 April to 8 June 2018. Its rows equal NBA.com’s shot by shot.`,
            storage: 'committed-with-app' as const,
            source: {
              name: `${studySource.title} by ${studySource.creator} (Kaggle), with Finals Games 3 and 4 from NBA.com`,
              url: studySource.url,
              licence: 'CC0 for the first 80 games',
              licenceUrl: studySource.licenceUrl,
              version: `version 1, sha256 ${studySource.sha256.slice(0, 12)}…`,
            },
            ...span(studySource.files.map((f) => f.retrievedAt)),
            sourceUpdatedAt: '2018-06-06T22:04:48.633Z',
            counts: [
              { label: 'Field-goal attempts', value: study.attempts },
              { label: 'Games', value: study.withShots },
            ],
            fields: [
              {
                field: 'coordinates',
                label: 'Measured court spot',
                available: study.located,
                total: study.attempts,
                note: null,
              },
            ],
            unavailable: ['Free throws have no location', 'Defender and shot clock'],
            bySeason: [],
            bySeasonLabel: null,
            tools: [
              { label: 'Shot studio', to: '/lab/shots?season=2017-18&scope=playoffs' },
            ],
          },
        ]
      : []),
  ];
}

/**
 * Coverage of every committed dataset, measured from the data the tools read: counts, the share
 * of records with each field, revisions and retrieval times. A dataset whose provider is
 * disabled on this server is simply absent.
 */
export function buildCoverage(inputs: CoverageInputs): CoverageResponse {
  const datasets: z.input<typeof CoverageDatasetSchema>[] = [];
  if (inputs.recorded) {
    const data = inputs.recorded.dataset;
    const regular = data.snapshots.flatMap((s) => s.statistics['regular-season']);
    const playoffRows = data.snapshots.flatMap((s) => s.statistics.playoffs);
    const unknownScope = data.snapshots.flatMap((s) => s.statistics['source-unspecified']);
    const roster = data.snapshots.flatMap((s) => s.roster);
    const games = inputs.recorded.reconciliationSummary();
    const revisions = data.snapshots.map((s) => s.attribution.revision);
    const rawTeams = data.snapshots.filter((s) =>
      s.statistics['regular-season'].some((r) => r.rawTotals !== null),
    ).length;
    datasets.push({
      id: 'recorded-2023-24',
      title: '2023–24 team pages (30 teams, recorded and reconciled)',
      season: '2023-24',
      scope: 'regular-season',
      completeness: 'partial-scope',
      completenessNote: `${games.agreed} of ${data.snapshots.length * 41} regular-season games are agreed by both teams' pages; ${games.conflicting + games.unpaired} are quarantined and never scored. Player rows come from each team's published table, not an official league feed.`,
      storage: 'committed-with-app',
      source: {
        name: 'Wikipedia "2023–24 <team> season" articles, with Wikidata player identities',
        url: 'https://en.wikipedia.org/wiki/2023%E2%80%9324_NBA_season',
        ...WIKIPEDIA,
        version: `${revisions.length} page revisions, ${Math.min(...revisions)}–${Math.max(...revisions)}`,
      },
      ...span(data.snapshots.map((s) => s.retrievedAt)),
      sourceUpdatedAt: null,
      counts: [
        { label: 'Teams', value: data.snapshots.length },
        { label: 'Schedule rows', value: data.snapshots.reduce((n, s) => n + s.results.length, 0) },
        { label: 'Games agreed by both teams', value: games.agreed },
        { label: 'Games quarantined', value: games.conflicting + games.unpaired },
        { label: 'Regular-season player rows', value: regular.length },
        { label: 'Playoff player rows', value: playoffRows.length },
        { label: 'Rows of unstated scope', value: unknownScope.length },
        { label: 'Roster entries', value: roster.length },
      ],
      fields: [
        field('nbaPlayerId', 'NBA player identity (Wikidata)', regular, (r: { nbaPlayerId: string | null }) => r.nbaPlayerId !== null),
        field('gamesStarted', 'Games started', regular, (r: { gamesStarted: number | null }) => r.gamesStarted !== null),
        ...(
          [
            ['minutesPerGame', 'Minutes per game'],
            ['pointsPerGame', 'Points per game'],
            ['reboundsPerGame', 'Rebounds per game'],
            ['assistsPerGame', 'Assists per game'],
            ['stealsPerGame', 'Steals per game'],
            ['blocksPerGame', 'Blocks per game'],
            ['fieldGoalPercentage', 'Field-goal %'],
            ['threePointPercentage', '3-point %'],
            ['freeThrowPercentage', 'Free-throw %'],
          ] as const
        ).map(([key, label]) =>
          field(key, label, regular, (r: Record<string, unknown>) => r[key] !== null),
        ),
        field('rawTotals', 'Raw season totals (traded players)', regular, (r: { rawTotals: unknown }) => r.rawTotals !== null, `Published by ${rawTeams} of ${data.snapshots.length} team pages (those with totals tables); used to combine a traded player's rows only when every team page has them.`),
        field('position', 'Roster position (as listed)', roster, (r: { position: string }) => Boolean(r.position)),
        field('ageOnOctober1', 'Age on October 1, 2023', roster, (r: { ageOnOctober1: number | null }) => r.ageOnOctober1 !== null),
      ],
      unavailable: [
        'Shot attempts and makes (FGA, 3PA, FTA): the tables publish percentages only',
        'Turnovers, offensive/defensive rebounds, plus-minus',
        'Years of NBA experience',
        'Possessions, ratings or play-by-play',
      ],
      tools: [
        { label: 'Research workbench', to: '/lab/workbench' },
        { label: 'Recorded leaders', to: '/leaders/recorded' },
        { label: 'Standings race', to: '/standings/race' },
        { label: 'Team seasons', to: '/teams' },
      ],
    });
  }
  const snapshot = archiveSnapshot();
  const league = snapshot.league;
  datasets.push({
    id: 'league-2023-24',
    title: '2023–24 published standings and category leaders',
    season: '2023-24',
    scope: 'season-tables',
    completeness: 'complete-scope',
    completenessNote: 'All 30 teams in the published final standings; category winners as printed.',
    storage: 'committed-with-app',
    source: {
      name: 'Wikipedia "2023–24 NBA season" article (structured tables only)',
      url: `https://en.wikipedia.org/w/index.php?oldid=${league.page.revision}`,
      ...WIKIPEDIA,
      version: `revision ${league.page.revision}`,
    },
    retrievedFrom: league.page.retrievedAt,
    retrievedTo: league.page.retrievedAt,
    sourceUpdatedAt: null,
    counts: [
      { label: 'Standings rows', value: league.standings.length },
      { label: 'Published category leaders', value: league.leaders.length },
    ],
    fields: [
      field('gamesBehind', 'Games behind (as published)', league.standings, (r: { gamesBehind: number | null }) => r.gamesBehind !== null, null),
    ],
    unavailable: ['Division standings', 'Official tie-breaker detail'],
    tools: [
      { label: 'Wikipedia standings', to: '/standings/wikipedia' },
      { label: 'Wikipedia leaders', to: '/leaders/wikipedia' },
    ],
  });
  const playoffs = snapshot.playoffs;
  const bracket = buildPlayoffBracket(
    playoffs.games,
    playoffs.seeds ? new Map(Object.entries(playoffs.seeds)) : null,
  );
  const leaderLabels = playoffs.games.flatMap((g) =>
    g.leaders.flatMap((l) => [l.points, l.rebounds, l.assists]),
  );
  datasets.push({
    id: 'playoffs-2024',
    title: '2024 playoffs: every game with period scores',
    season: '2023-24',
    scope: 'playoffs',
    completeness: bracket.complete ? 'complete-scope' : 'partial-scope',
    completenessNote: bracket.complete
      ? `All ${bracket.series.length} series form a complete bracket; play-in games are not in this table.`
      : 'The recorded games do not form a complete bracket.',
    storage: 'committed-with-app',
    source: {
      name: 'Wikipedia "2024 NBA playoffs" article (structured tables only)',
      url: `https://en.wikipedia.org/w/index.php?oldid=${playoffs.page.revision}`,
      ...WIKIPEDIA,
      version: `revision ${playoffs.page.revision}`,
    },
    retrievedFrom: playoffs.page.retrievedAt,
    retrievedTo: playoffs.page.retrievedAt,
    sourceUpdatedAt: null,
    counts: [
      { label: 'Games', value: playoffs.games.length },
      { label: 'Series', value: bracket.series.length },
      { label: 'Published seeds', value: playoffs.seeds ? Object.keys(playoffs.seeds).length : 0 },
      { label: 'Overtime games', value: playoffs.games.filter((g) => g.quarters.length > 4).length },
    ],
    fields: [
      field('quarters', 'Period scores', playoffs.games, (g: { quarters: unknown[] }) => g.quarters.length >= 4),
      field('venue', 'Venue', playoffs.games, (g: { venue: string | null }) => g.venue !== null),
      field('reportedTime', 'Reported local time', playoffs.games, (g: { reportedTime: string | null }) => g.reportedTime !== null, 'No verified time zone, so no UTC tip-off is derived.'),
      field('leaders', 'Published leader labels (points/rebounds/assists)', leaderLabels, (l: string | null) => l !== null),
    ],
    unavailable: [
      'Full box scores and player minutes',
      'Play-by-play, scoring runs and lead changes',
      'UTC tip-off times',
    ],
    tools: [
      { label: 'Bracket', to: '/games/bracket?season=2023-24' },
      { label: 'Finals film room', to: '/games/series/r4-BOS-DAL' },
      { label: 'Recorded playoff games', to: '/games/recorded' },
    ],
  });
  if (inputs.shots) datasets.push(...eventDatasets(inputs.shots));
  if (inputs.lineups) {
    const d = inputs.lineups.data;
    datasets.push({
      id: 'lineups-2017-18',
      title: '2017–18 researcher-reconstructed five-player units',
      season: '2017-18',
      scope: 'regular-season',
      completeness: 'partial-scope',
      completenessNote: `${d.games.length} games; ${d.quarantinedGames.length} quarantined for missing source periods. Units are reconstructed by a researcher, not officially replayed events.`,
      storage: 'committed-with-app',
      source: {
        name: `${d.source.title} (${d.source.creator})`,
        url: `https://doi.org/${d.source.doi}`,
        licence: d.source.licence,
        licenceUrl: d.source.licenceUrl,
        version: `dataset ${d.source.datasetVersion}`,
      },
      retrievedFrom: d.source.retrievedAt,
      retrievedTo: d.source.retrievedAt,
      sourceUpdatedAt: d.source.sourceUpdatedAt,
      counts: [
        { label: 'Games', value: d.games.length },
        { label: 'Five-player units', value: d.lineups.length },
        { label: 'People', value: d.people.length },
        { label: 'Games quarantined', value: d.quarantinedGames.length },
      ],
      fields: [
        field('seconds', 'Shared playing time', d.lineups, (l: { seconds: number }) => l.seconds > 0),
        field('plusMinus', 'Signed plus-minus', d.lineups, (l: { plusMinus: number }) => Number.isFinite(l.plusMinus)),
      ],
      unavailable: ['Possessions', 'Offensive, defensive and net ratings', 'On/off splits'],
      tools: [{ label: 'Lineup research', to: '/lab/lineups' }],
    });
  }
  return CoverageResponseSchema.parse({
    generatedAt: new Date().toISOString(),
    datasets,
    liveSources: [
      {
        id: 'nba-stats',
        name: 'NBA.com Stats',
        use: 'Player search, profiles, seasons, game logs and careers, fetched by the server when a page asks.',
        mode: inputs.playerSource === 'nba-stats' ? 'on-request' : 'fixtures',
        note:
          inputs.playerSource === 'nba-stats'
            ? 'Undocumented service; may be slow or unreachable from some hosts. Pages say so and show nothing in its place.'
            : 'This server is configured with labelled synthetic fixtures for player pages, not NBA results.',
      },
      {
        id: 'wikipedia',
        name: 'Wikipedia',
        use: '2023–24 awards and 2023 draft read on request; season, playoff and team tables have committed copies.',
        mode: inputs.archiveMode === 'bundled' ? 'not-contacted' : 'fallback-to-committed',
        note:
          inputs.archiveMode === 'bundled'
            ? 'Bundled mode: the committed copies are served and Wikipedia is never contacted, so awards and draft are unavailable.'
            : 'Fetched live and cached; when unreachable the committed copies are served and labelled.',
      },
      {
        id: 'wikidata',
        name: 'Wikidata',
        use: 'Champions by season for the history navigator, fetched on request (identities for the recorded season are committed).',
        mode: 'on-request',
        note: 'CC0 statements; modern franchise labels may differ from historical names.',
      },
    ],
  });
}
