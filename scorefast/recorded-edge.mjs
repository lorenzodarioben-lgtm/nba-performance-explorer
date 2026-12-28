// Pure edge compute engine for ALL 2023-24 Recorded Archive lab, comparison,
// similarity, workbench, profile, discovery, ranking, calendar & progression endpoints.
// Zero dependencies, <1.5ms CPU per request on Cloudflare Workers Free.

export const ARCHIVE_METRICS = new Set([
  'gamesPlayed',
  'minutesPerGame',
  'pointsPerGame',
  'reboundsPerGame',
  'assistsPerGame',
  'stealsPerGame',
  'blocksPerGame',
  'fieldGoalPercentage',
  'threePointPercentage',
  'freeThrowPercentage',
  'points',
  'rebounds',
  'assists',
  'steals',
  'blocks',
]);
export const PROFILE_METRICS = [
  'pointsPerGame',
  'reboundsPerGame',
  'assistsPerGame',
  'stealsPerGame',
  'blocksPerGame',
  'minutesPerGame',
];
export const PROFILE_METRIC_SET = new Set(PROFILE_METRICS);
export const SIMILARITY_METRICS = new Set([
  'minutesPerGame',
  'pointsPerGame',
  'reboundsPerGame',
  'assistsPerGame',
  'stealsPerGame',
  'blocksPerGame',
  'fieldGoalPercentage',
  'threePointPercentage',
  'freeThrowPercentage',
]);
export const TEAM_WB_METRICS = new Set([
  'winPercentage',
  'pointsFor',
  'pointsAgainst',
  'marginPerGame',
  'homeWinPercentage',
  'awayWinPercentage',
  'vsWinningWinPercentage',
  'vsLosingWinPercentage',
  'closeWinPercentage',
  'decisiveWinPercentage',
  'backToBackWinPercentage',
  'longestWinStreak',
  'longestLosingStreak',
]);

const RAW_INDEX = {
  minutes: 0,
  points: 1,
  rebounds: 2,
  assists: 3,
  steals: 4,
  blocks: 5,
};
const PER_GAME_TO_RAW = {
  minutesPerGame: 0,
  pointsPerGame: 1,
  reboundsPerGame: 2,
  assistsPerGame: 3,
  stealsPerGame: 4,
  blocksPerGame: 5,
};
const SINGLE_KEY = {
  minutesPerGame: 'mpg',
  pointsPerGame: 'ppg',
  reboundsPerGame: 'rpg',
  assistsPerGame: 'apg',
  stealsPerGame: 'spg',
  blocksPerGame: 'bpg',
  fieldGoalPercentage: 'fg',
  threePointPercentage: 'tp',
  freeThrowPercentage: 'ft',
};

function metricValue(rows, metric) {
  if (Object.hasOwn(RAW_INDEX, metric)) {
    const idx = RAW_INDEX[metric];
    return rows.every((r) => r.raw !== null)
      ? rows.reduce((s, r) => s + r.raw[idx], 0)
      : null;
  }
  if (metric === 'gamesPlayed') return rows.reduce((s, r) => s + r.gp, 0);
  if (rows.length === 1) return rows[0][SINGLE_KEY[metric]] ?? null;
  const rawIdx = PER_GAME_TO_RAW[metric];
  const gp = rows.reduce((s, r) => s + r.gp, 0);
  return rawIdx !== undefined && gp > 0 && rows.every((r) => r.raw !== null)
    ? rows.reduce((s, r) => s + r.raw[rawIdx], 0) / gp
    : null;
}

function groupScope(sc) {
  const grouped = new Map();
  for (const row of sc.rows) {
    let arr = grouped.get(row.pid);
    if (!arr) grouped.set(row.pid, (arr = []));
    arr.push(row);
  }
  return grouped;
}

function rankStatsMap(values, order = 'desc') {
  const n = values.length;
  const map = new Map();
  if (!n) return map;
  const asc = [...values].sort((a, b) => a - b);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && asc[j] === asc[i]) j++;
    const lower = i;
    const equal = j - i;
    const higher = n - j;
    map.set(asc[i], {
      rank: order === 'desc' ? higher + 1 : lower + 1,
      percentile: (100 * (lower + equal * 0.5)) / n,
    });
    i = j;
  }
  return map;
}

function rankScope(cp, q, preGrouped) {
  const sc = cp.scopes[q.scope];
  const grouped = preGrouped ?? groupScope(sc);
  let missingMetricPlayers = 0;
  let belowMinimumPlayers = 0;
  const familyScope = {
    missingMetricPlayers: 0,
    belowMinimumPlayers: 0,
    missingIdentityRows: q.position ? (sc.missingIdentityByPos[q.position] ?? 0) : 0,
  };
  const inFamily = (entries) =>
    Boolean(q.position) && entries.some((r) => r.pos && r.pos.includes(q.position));

  const qualified = [];
  for (const [playerId, entries] of grouped) {
    const gamesPlayed = entries.reduce((s, r) => s + r.gp, 0);
    if (gamesPlayed < q.minGames || gamesPlayed === 0) {
      belowMinimumPlayers++;
      if (inFamily(entries)) familyScope.belowMinimumPlayers++;
      continue;
    }
    const value = metricValue(entries, q.metric);
    if (value === null) {
      missingMetricPlayers++;
      if (inFamily(entries)) familyScope.missingMetricPlayers++;
      continue;
    }
    const positions = [...new Set(entries.flatMap((r) => (r.pos ? [r.pos] : [])))];
    qualified.push({
      playerId,
      name: entries[0].n,
      teams: entries.map((r) => cp.teams[r.ti]),
      gamesPlayed,
      value,
      positions,
      sources: entries.map((r) => cp.attributions[r.ti]),
    });
  }
  qualified.sort((a, b) => b.value - a.value || a.playerId.localeCompare(b.playerId));
  const freq = new Map();
  for (const row of qualified) freq.set(row.value, (freq.get(row.value) ?? 0) + 1);
  let prev;
  let rank = 0;
  const ranked = qualified.map((r, i) => {
    if (prev !== r.value) rank = i + 1;
    prev = r.value;
    const equal = freq.get(r.value);
    const lower = qualified.length - (rank - 1) - equal;
    return { ...r, rank, percentile: ((lower + equal * 0.5) / qualified.length) * 100 };
  });
  const search = q.search ? q.search.toLowerCase() : null;
  const filtered = ranked.filter(
    (r) =>
      (!q.team || r.teams.some((t) => t.id === q.team)) &&
      (!q.position || r.positions.some((p) => p.includes(q.position))) &&
      (!search ||
        `${r.name} ${r.teams.map((t) => t.abbreviation).join(' ')}`
          .toLowerCase()
          .includes(search)),
  );
  return {
    sc,
    ranked,
    filtered,
    missingMetricPlayers,
    belowMinimumPlayers,
    positionUnlistedPlayers: qualified.filter((r) => !r.positions.length).length,
    familyScope,
  };
}

export function computeRecordedLeaders(cp, q, servedAt) {
  const {
    sc,
    ranked,
    filtered,
    missingMetricPlayers,
    belowMinimumPlayers,
    positionUnlistedPlayers,
    familyScope,
  } = rankScope(cp, q);
  return {
    query: {
      season: '2023-24',
      scope: q.scope,
      metric: q.metric,
      minGames: q.minGames,
      ...(q.team ? { team: q.team } : {}),
      ...(q.position ? { position: q.position } : {}),
      ...(q.search !== undefined ? { search: q.search } : {}),
      page: q.page,
      pageSize: q.pageSize,
    },
    rows: filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
    total: filtered.length,
    qualifiedPopulation: ranked.length,
    sourceRows: sc.sourceRows,
    sourceTeams: sc.sourceTeams,
    missingIdentityRows: sc.missingIdentityRows,
    missingMetricPlayers,
    belowMinimumPlayers,
    positionUnlistedPlayers,
    ...(q.position ? { positionScope: familyScope } : {}),
    unknownScopeRows: cp.unknownScopeRows,
    snapshotCreatedAt: cp.createdAt,
    sourceFetchedFrom: cp.sourceFetchedFrom,
    sourceFetchedTo: cp.sourceFetchedTo,
    attributions: cp.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: q.scope,
      coverage:
        'Explicit recorded 2023-24 source cohort, not complete/current NBA league rankings. Static genuine licensed data, not fixtures or a live fallback.',
      warnings: [
        'Ranks and midrank percentiles describe only the qualified, identifiable, supported-metric snapshot cohort. Search, team and position filters do not recompute the ranking population.',
        'Positions are those the player’s own 2023-24 team page roster lists (G, F, C, G/F, F/C); a hybrid label counts for both families. Players their team page roster does not list have no listed position and appear only without a position filter.',
        'Unknown-scope, missing-ID, low-GP and unsupported trade/metric rows are excluded and counted. Raw counts are never reconstructed from rounded averages.',
        'Publication time unknown; source fetch range and dataset assembly time shown separately. No league qualification rules, era adjustment, possessions or shot locations inferred.',
      ],
    },
  };
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = values.length;
  if (!n)
    return {
      sample: 0,
      min: null,
      max: null,
      mean: null,
      standardDeviation: null,
      q25: null,
      median: null,
      q75: null,
      bins: [],
    };
  const min = sorted[0],
    max = sorted[n - 1],
    mean = values.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
  const q = (p) => {
    const idx = (n - 1) * p;
    const lo = Math.floor(idx);
    return sorted[lo] + (sorted[Math.min(lo + 1, n - 1)] - sorted[lo]) * (idx - lo);
  };
  const count = max === min ? 1 : Math.min(12, Math.max(1, Math.ceil(Math.sqrt(n))));
  const width = (max - min) / count;
  const bins = Array.from({ length: count }, (_, i) => ({
    from: min + i * width,
    to: i === count - 1 ? max : min + (i + 1) * width,
    count: 0,
  }));
  for (const v of values)
    bins[max === min ? 0 : Math.min(count - 1, Math.floor((v - min) / width))].count++;
  return {
    sample: n,
    min,
    max,
    mean,
    standardDeviation: sd,
    q25: q(0.25),
    median: q(0.5),
    q75: q(0.75),
    bins,
  };
}

function normalizeProfiles(columns, players) {
  const maps = columns.map((c) => new Map(c.rows.map((r) => [r.playerId, r])));
  const common = (columns[0]?.rows ?? []).filter((r) =>
    maps.every((m) => m.has(r.playerId)),
  );
  const commonById = new Map(common.map((r) => [r.playerId, r]));
  const values = columns.map((_, i) =>
    common.map((r) => maps[i].get(r.playerId).value),
  );
  const stats = values.map(distribution);
  const rankMaps = values.map((axis) => rankStatsMap(axis, 'desc'));
  const population = common.length;
  return {
    population,
    metricPopulations: columns.map((c, i) => ({
      metric: c.metric,
      qualified: c.rows.length,
      mean: stats[i].mean,
      standardDeviation: stats[i].standardDeviation,
    })),
    profiles: players.map((playerId) => {
      const row = commonById.get(playerId);
      if (!row)
        return {
          playerId,
          name: null,
          gamesPlayed: null,
          available: false,
          categories: [],
        };
      return {
        playerId,
        name: row.name,
        gamesPlayed: row.gamesPlayed,
        available: true,
        categories: columns.map((c, i) => {
          const val = maps[i].get(playerId).value;
          const d = stats[i];
          const rp = rankMaps[i].get(val);
          return {
            metric: c.metric,
            value: val,
            rank: rp.rank,
            percentile: rp.percentile,
            zScore: d.standardDeviation ? (val - d.mean) / d.standardDeviation : 0,
          };
        }),
      };
    }),
  };
}

function metricRows(cp, grouped, metric, minGames) {
  const out = [];
  for (const [playerId, entries] of grouped) {
    const gamesPlayed = entries.reduce((s, r) => s + r.gp, 0);
    if (gamesPlayed < minGames || gamesPlayed === 0) continue;
    const value = metricValue(entries, metric);
    if (value === null) continue;
    out.push({
      playerId,
      name: entries[0].n,
      teams: entries.map((r) => cp.teams[r.ti]),
      gamesPlayed,
      value,
    });
  }
  return out;
}

export function computeRecordedProfiles(cp, q, servedAt) {
  const sc = cp.scopes[q.scope];
  const grouped = groupScope(sc);
  const columns = q.metrics.map((metric) => ({
    metric,
    rows: metricRows(cp, grouped, metric, q.minGames),
    sc,
  }));
  return {
    season: '2023-24',
    scope: q.scope,
    minGames: q.minGames,
    metrics: q.metrics,
    ...normalizeProfiles(columns, q.players),
    sourceRows: columns[0].sc.sourceRows,
    unknownScopeRows: cp.unknownScopeRows,
    snapshotCreatedAt: cp.createdAt,
    attributions: cp.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: q.scope,
      coverage:
        'Recorded 2023-24 common supported-metric cohort; every category uses the same GP-qualified identity intersection. Incomplete historical source coverage.',
      warnings: [
        'Midrank percentile = 100 × (strictly lower values + half tied values) / common population. Competition rank counts strictly higher values plus one.',
        'Population z-scores use the same common cohort and population SD; constant categories have z=0 and percentile=50. Missing or excluded players have no categories or plotted zeros.',
        'Higher means numerically higher, not better. Steals/blocks are reported event counts, not defensive quality; radar area is not a player quality score.',
        'Changing selected players does not change the cohort. Changing GP, scope or categories can change eligibility. No complete league, era-adjusted or official qualification claim.',
      ],
    },
  };
}

const COMP_LABEL = {
  pointsPerGame: 'points per game',
  reboundsPerGame: 'rebounds per game',
  assistsPerGame: 'assists per game',
  stealsPerGame: 'steals per game',
  blocksPerGame: 'blocks per game',
  minutesPerGame: 'minutes per game',
};
const one = (n) => n.toFixed(1);
const joinNames = (names) =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export function computeRecordedPlayerComparison(cp, q, servedAt) {
  const metrics = PROFILE_METRICS;
  const grouped = groupScope(cp.scopes['regular-season']);
  const columns = metrics.map((metric) => ({
    metric,
    rows: metricRows(cp, grouped, metric, q.minGames),
  }));
  const all = normalizeProfiles(columns, q.players);
  const profileMap = new Map(
    all.profiles.filter((p) => p.available).map((p) => [p.playerId, p]),
  );
  const population = all.population;

  const players = q.players.map((id) => {
    const stints = grouped.get(id) ?? [];
    const self = profileMap.get(id);
    const gamesPlayed = stints.reduce((s, r) => s + r.gp, 0);
    const exclusion = self
      ? null
      : !stints.length
        ? 'No 2023-24 team page in the archive lists this NBA identity.'
        : gamesPlayed < q.minGames
          ? `Played ${gamesPlayed} recorded games, below the ${q.minGames}-game minimum.`
          : 'A category cannot be computed: rows from more than one team combine only from raw totals, and at least one of this player’s team rows lacks them.';
    const byMetric = new Map((self?.categories ?? []).map((c) => [c.metric, c]));
    const single = stints.length === 1 ? stints[0] : null;
    return {
      playerId: id,
      name: stints[0]?.n ?? null,
      teams: stints.map((s) => cp.teams[s.ti].abbreviation),
      gamesPlayed,
      qualified: Boolean(self),
      exclusion,
      values: metrics.map((m) => byMetric.get(m)?.value ?? null),
      percentiles: metrics.map((m) => byMetric.get(m)?.percentile ?? null),
      zScores: metrics.map((m) => byMetric.get(m)?.zScore ?? null),
      shooting: single
        ? { fieldGoal: single.fg, threePoint: single.tp, freeThrow: single.ft }
        : null,
    };
  });

  const pname = (p) => p.name ?? `NBA player ${p.playerId}`;
  const qualified = players.filter((p) => p.qualified);
  const gaps = metrics
    .map((metric, i) => {
      if (qualified.length < 2)
        return { metric, leaders: [], rawSpread: null, zSpread: null };
      const raw = qualified.map((p) => p.values[i]);
      const z = qualified.map((p) => p.zScores[i]);
      const top = Math.max(...raw);
      return {
        metric,
        leaders: qualified.filter((p) => p.values[i] === top).map((p) => p.playerId),
        rawSpread: top - Math.min(...raw),
        zSpread: Math.max(...z) - Math.min(...z),
      };
    })
    .sort(
      (a, b) =>
        (b.zSpread ?? -1) - (a.zSpread ?? -1) || a.metric.localeCompare(b.metric),
    );

  const statements = [];
  const outside = players.filter((p) => !p.qualified);
  statements.push({
    kind: 'scope',
    text: `${qualified.length === players.length ? 'All' : `${qualified.length} of`} ${players.length} players are compared inside one cohort: recorded 2023-24 regular season, ${q.minGames}+ games, ${population} players.`,
  });
  for (const p of outside)
    statements.push({
      kind: 'missing',
      text: `${pname(p)} is outside the cohort: ${p.exclusion} Published team rows are still shown; no cohort comparison is made for this player.`,
    });
  if (qualified.length >= 2) {
    for (const gap of [...gaps].sort(
      (a, b) => metrics.indexOf(a.metric) - metrics.indexOf(b.metric),
    )) {
      const i = metrics.indexOf(gap.metric);
      const leaders = qualified.filter((p) => gap.leaders.includes(p.playerId));
      const others = qualified.filter((p) => !gap.leaders.includes(p.playerId));
      statements.push({
        kind: 'leader',
        text:
          leaders.length === qualified.length
            ? `All are level in ${COMP_LABEL[gap.metric]} at ${one(qualified[0].values[i])}.`
            : `${joinNames(leaders.map(pname))} ${leaders.length > 1 ? 'share the lead' : 'leads'} in ${COMP_LABEL[gap.metric]}: ${one(leaders[0].values[i])} against ${joinNames(others.map((p) => `${one(p.values[i])} (${pname(p)})`))}.`,
      });
    }
    const widest = gaps[0];
    const closest = gaps[gaps.length - 1];
    if (widest.zSpread !== null && widest.zSpread > 0) {
      statements.push({
        kind: 'gap',
        text: `The widest gap is in ${COMP_LABEL[widest.metric]}: ${one(widest.zSpread)} standard deviations of the cohort separate the highest and lowest of these players (${one(widest.rawSpread)} ${COMP_LABEL[widest.metric]}).`,
      });
      if (closest.metric !== widest.metric)
        statements.push({
          kind: 'gap',
          text: `They are closest in ${COMP_LABEL[closest.metric]}: ${one(closest.zSpread)} standard deviations apart (${one(closest.rawSpread)}).`,
        });
    }
  }
  const games = players.map((p) => p.gamesPlayed);
  const most = Math.max(...games);
  if (most > 0 && (most - Math.min(...games)) / most >= 0.2)
    statements.push({
      kind: 'sample',
      text: `Samples differ: ${joinNames(players.map((p) => `${pname(p)} ${p.gamesPlayed} games`))}. Per-game values from fewer games are less settled.`,
    });
  for (const p of players)
    if (!p.shooting && p.teams.length > 1)
      statements.push({
        kind: 'missing',
        text: `Shooting percentages for ${pname(p)} are unavailable: traded, and the source gives no combined attempts across ${joinNames(p.teams)}.`,
      });

  return {
    season: '2023-24',
    minGames: q.minGames,
    population,
    metrics,
    players,
    gaps,
    statements,
    snapshotCreatedAt: cp.createdAt,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Recorded 2023-24 regular-season player rows compared inside one games-qualified cohort. Not a complete or official league population.',
      warnings: [
        'Values, percentiles and z-scores are the same as on each player room. Statements only restate these numbers: who leads, by how much, and where samples or inputs differ.',
        'A standardised gap is the difference in cohort z-scores (population SD). Higher is numerically higher, not better; no overall ranking of players is made.',
      ],
    },
  };
}

function zScores(values) {
  const n = values.length;
  if (!n) return [];
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
  return values.map((v) => (sd ? (v - mean) / sd : 0));
}

export function computeRecordedSimilarity(cp, q, servedAt) {
  const grouped = groupScope(cp.scopes['regular-season']);
  const everyone = metricRows(cp, grouped, 'gamesPlayed', 1);
  const self = everyone.find((r) => r.playerId === q.player);
  if (!self) return null;
  const byMetric = q.metrics.map((metric) => {
    const m = new Map();
    for (const [pid, entries] of grouped) {
      const v = metricValue(entries, metric);
      if (v !== null) m.set(pid, v);
    }
    return m;
  });
  const enough = everyone.filter((r) => r.gamesPlayed >= q.minGames);
  const members = enough.filter((r) => byMetric.every((m) => m.has(r.playerId)));
  const z = byMetric.map((m) => zScores(members.map((r) => m.get(r.playerId))));
  const profile = (r, i) => ({
    playerId: r.playerId,
    name: r.name,
    teams: r.teams.map((t) => t.abbreviation),
    gamesPlayed: r.gamesPlayed,
    values: byMetric.map((m) => m.get(r.playerId)),
    zScores: z.map((col) => col[i]),
  });
  const at = members.findIndex((r) => r.playerId === q.player);
  const base = {
    season: '2023-24',
    minGames: q.minGames,
    metrics: q.metrics,
    cohort: members.length,
    excluded: {
      belowMinimum: everyone.length - enough.length,
      missingMetric: enough.length - members.length,
    },
    targetName: self.name,
    targetGames: self.gamesPlayed,
    snapshotCreatedAt: cp.createdAt,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Recorded 2023-24 regular-season player rows: every player with the games minimum and a published value for each chosen metric. Not a complete or official league population.',
      warnings: [
        'Each metric is standardised inside this cohort (population SD), so the cohort changes with the metrics and the games minimum. Every chosen metric weighs the same.',
        'Distance is the root-mean-square of the z-score differences: 0 is identical on every chosen metric, 1 is one cohort SD apart on average. A descriptive resemblance, not a role or quality judgement.',
        'Players without a value for a metric leave the cohort rather than being given an invented value. Traded players have no combined shooting percentages in the source, so choosing a percentage drops them.',
      ],
    },
  };
  if (at < 0) {
    return {
      ...base,
      target: null,
      targetStatus: self.gamesPlayed < q.minGames ? 'below-minimum' : 'missing-metric',
      neighbours: [],
    };
  }
  const target = profile(members[at], at);
  const neighbours = members
    .flatMap((r, i) => {
      if (i === at) return [];
      const p = profile(r, i);
      const differences = p.zScores.map((v, k) => v - target.zScores[k]);
      const distance = Math.sqrt(
        differences.reduce((s, d) => s + d * d, 0) / differences.length,
      );
      const order = differences
        .map((d, k) => [Math.abs(d), k])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return [
        {
          ...p,
          distance,
          differences,
          closest: q.metrics[order[0][1]],
          furthest: q.metrics[order[order.length - 1][1]],
        },
      ];
    })
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.name.localeCompare(b.name) ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, q.limit)
    .map((n, i) => ({ ...n, rank: i + 1 }));
  return { ...base, target, targetStatus: 'in-cohort', neighbours };
}

export function computeRecordedAnalytics(cp, q, servedAt) {
  const sc = cp.scopes[q.scope];
  const grouped = groupScope(sc);
  const xRows = metricRows(cp, grouped, q.x, q.minGames);
  const yRows = metricRows(cp, grouped, q.y, q.minGames);
  const byId = new Map(yRows.map((r) => [r.playerId, r]));
  const values = [];
  for (const r of xRows) {
    const other = byId.get(r.playerId);
    if (other)
      values.push({
        playerId: r.playerId,
        name: r.name,
        gamesPlayed: r.gamesPlayed,
        x: r.value,
        y: other.value,
      });
  }
  const xVals = values.map((r) => r.x);
  const yVals = values.map((r) => r.y);
  const xDist = distribution(xVals);
  const yDist = distribution(yVals);
  const xRankMap = rankStatsMap(xVals, 'desc');
  const yRankMap = rankStatsMap(yVals, 'desc');
  const ranked = values
    .map((r) => {
      const zX = xDist.standardDeviation
        ? (r.x - xDist.mean) / xDist.standardDeviation
        : 0;
      const zY = yDist.standardDeviation
        ? (r.y - yDist.mean) / yDist.standardDeviation
        : 0;
      return {
        ...r,
        zX,
        zY,
        score: Math.round((q.weightX * zX + q.weightY * zY) * 1e6) / 1e6,
        xPercentile: xRankMap.get(r.x).percentile,
        yPercentile: yRankMap.get(r.y).percentile,
      };
    })
    .sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
  let prev;
  let rank = 0;
  const rows = ranked.map((r, i) => {
    if (prev !== r.score) rank = i + 1;
    prev = r.score;
    return { ...r, rank };
  });
  const correlation =
    values.length >= 3 && xDist.standardDeviation && yDist.standardDeviation
      ? Math.max(
          -1,
          Math.min(
            1,
            values.reduce((s, r) => s + (r.x - xDist.mean) * (r.y - yDist.mean), 0) /
              (values.length * xDist.standardDeviation * yDist.standardDeviation),
          ),
        )
      : null;
  return {
    season: '2023-24',
    scope: q.scope,
    x: q.x,
    y: q.y,
    minGames: q.minGames,
    weightX: q.weightX,
    weightY: q.weightY,
    rows,
    xDistribution: xDist,
    yDistribution: yDist,
    correlation,
    target: q.target ?? null,
    targetAvailable: Boolean(q.target && values.some((r) => r.playerId === q.target)),
    singleMetricQualifiedX: xRows.length,
    singleMetricQualifiedY: yRows.length,
    sourceRows: sc.sourceRows,
    unknownScopeRows: cp.unknownScopeRows,
    snapshotCreatedAt: cp.createdAt,
    attributions: cp.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: q.scope,
      coverage:
        'Recorded 2023-24 jointly qualified supported-metric source cohort. Not complete/official/current league distributions.',
      warnings: [
        'Both metric values must be available after explicit GP/identity/trade qualification. Intersection is the common ranking/distribution denominator.',
        'Population z-scores use this common cohort; constant axes have z=0. Custom six-decimal scores define competition ties. Negative weights favor lower values.',
        'Quantiles use linear interpolation at (n-1)*p; histogram bins are equal-width, last bin includes maximum. Percentiles use midrank within common cohort.',
        'Correlation is descriptive, not causal; unavailable for fewer than 3 pairs or constant axes. Missing/excluded targets are not plotted at 0.',
      ],
    },
  };
}

export function computeRecordedDiscovery(cp, q, servedAt) {
  const data = computeRecordedAnalytics(
    cp,
    {
      scope: q.scope,
      x: q.x,
      y: q.y,
      minGames: q.minGames,
      weightX: 1,
      weightY: 1,
      target: q.target,
    },
    servedAt,
  );
  const target = data.rows.find((r) => r.playerId === q.target);
  const base = (r) => ({
    playerId: r.playerId,
    name: r.name,
    gamesPlayed: r.gamesPlayed,
    x: r.x,
    y: r.y,
    zX: r.zX,
    zY: r.zY,
  });
  const rows =
    q.mode === 'neighbors'
      ? target
        ? data.rows
            .filter((r) => r.playerId !== target.playerId)
            .map((r) => {
              const xSq = (r.zX - target.zX) ** 2;
              const ySq = (r.zY - target.zY) ** 2;
              return {
                ...base(r),
                distance: Math.round(Math.sqrt(xSq + ySq) * 1e6) / 1e6,
                xSquaredDifference: xSq,
                ySquaredDifference: ySq,
              };
            })
            .sort(
              (a, b) => a.distance - b.distance || a.playerId.localeCompare(b.playerId),
            )
        : []
      : data.rows
          .filter((r) => r.x <= q.maxX && r.y >= q.minY)
          .map((r) => ({
            ...base(r),
            distance: null,
            xSquaredDifference: null,
            ySquaredDifference: null,
          }))
          .sort(
            (a, b) => b.y - a.y || a.x - b.x || a.playerId.localeCompare(b.playerId),
          );
  let rank = 0;
  let prev;
  const ranked = rows.map((r, i) => {
    const key = q.mode === 'neighbors' ? String(r.distance) : `${r.y}:${r.x}`;
    if (key !== prev) rank = i + 1;
    prev = key;
    return { ...r, rank };
  });
  return {
    season: '2023-24',
    scope: q.scope,
    mode: q.mode,
    x: q.x,
    y: q.y,
    minGames: q.minGames,
    maxX: q.maxX,
    minY: q.minY,
    limit: q.limit,
    target: q.target ?? null,
    targetAvailable: Boolean(target),
    targetRow: target ? base(target) : null,
    rows: ranked.slice(0, q.limit),
    totalMatches: ranked.length,
    eligiblePool: data.rows
      .map((r) => ({ playerId: r.playerId, name: r.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    xDistribution: data.xDistribution,
    yDistribution: data.yDistribution,
    sourceRows: data.sourceRows,
    unknownScopeRows: data.unknownScopeRows,
    snapshotCreatedAt: cp.createdAt,
    attributions: cp.attributions,
    provenance: {
      ...data.provenance,
      coverage:
        'Recorded 2023-24 common qualified source cohort only. Transparent two-axis similarity or exact threshold queries; no league-wide/era/player-quality claim.',
      warnings: [
        'Both metrics must be available after explicit GP/identity/trade qualification; missing metrics and unknown scope are excluded without imputation.',
        'Population z-scores use the same common cohort, with constant-axis z=0. No era normalization or player-quality score.',
        'Similarity uses equal-weight Euclidean standardized axes; thresholds use raw units and retain the same qualification denominator.',
      ],
    },
  };
}

const WB_PLAYER_DEFS = {
  gamesPlayed: [
    'Games played',
    'games',
    'Games played as listed on the team pages; traded players summed across teams.',
  ],
  minutesPerGame: [
    'Minutes per game',
    'per-game',
    'Published minutes per game; traded players combined only from raw totals.',
  ],
  pointsPerGame: [
    'Points per game',
    'per-game',
    'Published points per game; traded players combined only from raw totals.',
  ],
  reboundsPerGame: [
    'Rebounds per game',
    'per-game',
    'Published rebounds per game; traded players combined only from raw totals.',
  ],
  assistsPerGame: [
    'Assists per game',
    'per-game',
    'Published assists per game; traded players combined only from raw totals.',
  ],
  stealsPerGame: [
    'Steals per game',
    'per-game',
    'Published steals per game; event counts, not a defensive rating.',
  ],
  blocksPerGame: [
    'Blocks per game',
    'per-game',
    'Published blocks per game; event counts, not a defensive rating.',
  ],
  fieldGoalPercentage: [
    'Field-goal %',
    'percent',
    'Published FG%; unavailable for traded players (no combined attempts in the source).',
  ],
  threePointPercentage: [
    'Three-point %',
    'percent',
    'Published 3P%; unavailable for traded players and where the source lists none.',
  ],
  freeThrowPercentage: [
    'Free-throw %',
    'percent',
    'Published FT%; unavailable for traded players and where the source lists none.',
  ],
  points: [
    'Total points',
    'count',
    'Raw season points from source totals; never rebuilt from rounded averages.',
  ],
  rebounds: ['Total rebounds', 'count', 'Raw season rebounds from source totals.'],
  assists: ['Total assists', 'count', 'Raw season assists from source totals.'],
  steals: ['Total steals', 'count', 'Raw season steals from source totals.'],
  blocks: ['Total blocks', 'count', 'Raw season blocks from source totals.'],
};
const WB_TEAM_DEFS = {
  winPercentage: [
    'Win %',
    'percent',
    'Wins / verified games (finals both team pages agree on).',
  ],
  pointsFor: [
    'Points scored per game',
    'points',
    'Mean final team score over verified games.',
  ],
  pointsAgainst: [
    'Points allowed per game',
    'points',
    'Mean final opponent score over verified games; not a defensive rating.',
  ],
  marginPerGame: [
    'Margin per game',
    'points',
    'Mean final margin over verified games; not net rating (no possessions).',
  ],
  homeWinPercentage: ['Home win %', 'percent', 'Win % in verified home games.'],
  awayWinPercentage: ['Away win %', 'percent', 'Win % in verified away games.'],
  vsWinningWinPercentage: [
    'Win % vs winning teams',
    'percent',
    'Win % against opponents above .500 in their own verified games.',
  ],
  vsLosingWinPercentage: [
    'Win % vs losing teams',
    'percent',
    'Win % against opponents below .500 in their own verified games.',
  ],
  closeWinPercentage: [
    'Close-game win %',
    'percent',
    'Win % in games decided by 5 or fewer points, overtime included.',
  ],
  decisiveWinPercentage: [
    'Decisive-game win %',
    'percent',
    'Win % in games decided by 15 or more points.',
  ],
  backToBackWinPercentage: [
    'Back-to-back win %',
    'percent',
    'Win % in the second game of back-to-backs (0 rest days).',
  ],
  longestWinStreak: [
    'Longest win streak',
    'games',
    'Longest run of wins; never bridged across an unverified game.',
  ],
  longestLosingStreak: [
    'Longest losing streak',
    'games',
    'Longest run of losses; never bridged across an unverified game.',
  ],
};
const POS_COHORT = {
  G: 'guards (listed G or G/F)',
  F: 'forwards (listed F, G/F or F/C)',
  C: 'centers (listed C or F/C)',
};

function wbSummarize(values) {
  const n = values.length;
  if (!n)
    return {
      n: 0,
      mean: null,
      sd: null,
      min: null,
      q1: null,
      median: null,
      q3: null,
      max: null,
    };
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
  const q = (p) => {
    const at = (n - 1) * p;
    const lo = Math.floor(at),
      hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
  };
  return {
    n,
    mean,
    sd,
    min: sorted[0],
    q1: q(0.25),
    median: q(0.5),
    q3: q(0.75),
    max: sorted[n - 1],
  };
}

function wbHistogram(values) {
  if (!values.length) return [];
  const min = Math.min(...values),
    max = Math.max(...values);
  if (min === max) return [{ from: min, to: max, count: values.length }];
  const bins = 12,
    width = (max - min) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({
    from: min + i * width,
    to: i === bins - 1 ? max : min + (i + 1) * width,
    count: 0,
  }));
  for (const v of values)
    out[Math.min(bins - 1, Math.floor((v - min) / width))].count++;
  return out;
}

export function computeRecordedWorkbench(cp, ct, q, servedAt) {
  const isPlayers = q.entity === 'players';
  const minGames = q.minGames ?? (isPlayers ? 20 : 5);
  const defOf = (entity, key) => {
    const [label, unit, definition] = (
      entity === 'players' ? WB_PLAYER_DEFS : WB_TEAM_DEFS
    )[key];
    return { key, label, unit, definition };
  };

  let xs, ys, extra, cohort;
  if (isPlayers) {
    const toEv = (rows) =>
      rows.map((r) => ({
        id: r.playerId,
        label: r.name,
        teams: r.teams.map((t) => t.abbreviation),
        href: `/players/${r.playerId}/archive`,
        sample: r.gamesPlayed,
        value: r.value,
      }));
    const rx = rankScope(cp, {
      scope: 'regular-season',
      metric: q.metric,
      minGames: 1,
      team: q.team,
      position: q.position,
    });
    xs = toEv(rx.filtered);
    ys = q.y
      ? toEv(
          rankScope(cp, {
            scope: 'regular-season',
            metric: q.y,
            minGames: 1,
            team: q.team,
            position: q.position,
          }).filtered,
        )
      : null;
    if (q.team) {
      const ti = cp.teams.findIndex((t) => t.id === q.team);
      const listed = cp.scopes['regular-season'].rows.filter((r) => r.ti === ti);
      const valued = new Set(xs.map((e) => e.id));
      extra = [
        {
          reason: 'No value for this metric in the source',
          count: new Set(listed.filter((r) => !valued.has(r.pid)).map((r) => r.pid))
            .size,
        },
      ];
    } else {
      extra = [
        {
          reason: 'No value for this metric in the source',
          count: q.position
            ? rx.familyScope.missingMetricPlayers
            : rx.missingMetricPlayers,
        },
        {
          reason: 'Source rows without an NBA identity',
          count: q.position
            ? rx.familyScope.missingIdentityRows
            : rx.sc.missingIdentityRows,
        },
      ];
    }
    if (q.position)
      extra.push({
        reason: 'No roster position listed on the team page',
        count: rx.positionUnlistedPlayers,
      });
    const teamName = q.team ? cp.teams.find((t) => t.id === q.team)?.name : null;
    const family = q.position ? POS_COHORT[q.position] : 'players';
    cohort = `${teamName ? `${teamName} ${family}` : `Recorded ${family}`} with ${minGames}+ games, 2023-24 regular season`;
  } else {
    const filtered = ct.wbTeams.filter((t) => !q.conference || t.conf === q.conference);
    const toEv = (t, key) => {
      const tm = ct.teams[t.ti];
      const [sample, value] = t.metrics[key];
      return {
        id: tm.id,
        label: tm.name,
        teams: [tm.abbreviation],
        href: `/teams/${tm.id}/season`,
        sample,
        value,
      };
    };
    xs = filtered.map((t) => toEv(t, q.metric));
    ys = q.y ? filtered.map((t) => toEv(t, q.y)) : null;
    extra = [];
    cohort = `${q.conference ? `${q.conference}ern Conference teams` : 'All 30 teams'} with ${minGames}+ verified games behind the value, 2023-24 regular season`;
  }

  const excl = new Map();
  const addExcl = (r) => excl.set(r, (excl.get(r) ?? 0) + 1);
  const yById = ys ? new Map(ys.map((e) => [e.id, e])) : null;
  const kept = [];
  for (const e of xs) {
    if (e.value === null) {
      addExcl('No value for this metric in the source');
      continue;
    }
    if (e.sample < minGames) {
      addExcl(`Fewer than ${minGames} games behind the value`);
      continue;
    }
    const y = yById ? (yById.get(e.id)?.value ?? null) : null;
    if (yById && y === null) {
      addExcl('No value for the second metric');
      continue;
    }
    kept.push({ ...e, y });
  }
  const xValues = kept.map((e) => e.value);
  const xRankMap = rankStatsMap(xValues, q.order);
  const zx = zScores(xValues);
  const yValues = yById ? kept.map((e) => e.y) : [];
  const zy = yById ? zScores(yValues) : [];
  const rows = kept
    .map((e, i) => {
      const v = e.value;
      const rp = xRankMap.get(v);
      return {
        id: e.id,
        label: e.label,
        teams: e.teams,
        href: e.href,
        sample: e.sample,
        x: v,
        y: e.y,
        rank: rp.rank,
        percentile: rp.percentile,
        zX: zx[i],
        zY: yById ? zy[i] : null,
      };
    })
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));

  let rel = null;
  if (yById && kept.length >= 3) {
    const n = kept.length;
    const mx = xValues.reduce((s, v) => s + v, 0) / n;
    const my = yValues.reduce((s, v) => s + v, 0) / n;
    let sxx = 0,
      syy = 0,
      sxy = 0;
    for (let i = 0; i < n; i++) {
      sxx += (xValues[i] - mx) ** 2;
      syy += (yValues[i] - my) ** 2;
      sxy += (xValues[i] - mx) * (yValues[i] - my);
    }
    const slope = sxx ? sxy / sxx : null;
    rel = {
      n,
      pearson:
        sxx && syy ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : null,
      slope,
      intercept: slope === null ? null : my - slope * mx,
    };
  }

  const excluded = [
    ...extra,
    ...[...excl].map(([reason, count]) => ({ reason, count })),
  ].reduce((list, e) => {
    if (!e.count) return list;
    const found = list.find((l) => l.reason === e.reason);
    if (found) found.count += e.count;
    else list.push({ ...e });
    return list;
  }, []);

  return {
    season: '2023-24',
    entity: q.entity,
    view: q.view,
    order: q.order,
    minGames,
    cohort,
    metric: defOf(q.entity, q.metric),
    y: q.y ? defOf(q.entity, q.y) : null,
    rows,
    excluded,
    summary: wbSummarize(xValues),
    ySummary: yById ? wbSummarize(yValues) : null,
    bins: wbHistogram(xValues),
    relationship: rel,
    snapshotCreatedAt: cp.createdAt,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage: `${cohort}. Recorded archive, not a complete or official league population.`,
      warnings: [
        'Ranks are competition ranks (ties share a place); percentiles are mid-rank within the stated cohort; z-scores use the cohort mean and population SD.',
        'Quartiles use linear interpolation. Histogram bins are equal-width between the cohort minimum and maximum.',
        'Correlation is Pearson r with the least-squares line of the second metric on the first: a description of this cohort, not a cause or a prediction.',
        'Excluded entities are counted by reason; nothing is filled in or estimated.',
      ],
    },
  };
}

export function computeRecordedHypothetical(cp, ids, scope, servedAt) {
  const dirMap = new Map(cp.dirPlayers.map((p) => [p.pid, p]));
  const scRows = cp.scopes[scope].rows;
  const members = ids.map((playerId) => {
    const identity = dirMap.get(playerId);
    const entries = scRows.filter((r) => r.pid === playerId);
    return {
      playerId,
      name: identity?.n ?? null,
      status: !identity
        ? 'identity-unavailable'
        : entries.length
          ? 'available'
          : 'scope-records-unavailable',
      teams: identity ? identity.tis.map((ti) => cp.teams[ti]) : [],
      gamesPlayed: entries.length ? entries.reduce((s, r) => s + r.gp, 0) : null,
      pointsPerGame: entries.length ? metricValue(entries, 'pointsPerGame') : null,
      reboundsPerGame: entries.length ? metricValue(entries, 'reboundsPerGame') : null,
      assistsPerGame: entries.length ? metricValue(entries, 'assistsPerGame') : null,
      individualRecordedPoints: entries.length ? metricValue(entries, 'points') : null,
      sources: entries.map((r) => cp.attributions[r.ti]),
    };
  });
  return {
    kind: 'hypothetical',
    season: '2023-24',
    scope,
    observedLineup: false,
    jointPerformance: null,
    members,
    availableMembers: members.filter((m) => m.status === 'available').length,
    sumOfIndividualRecordedPoints: members.every(
      (m) => m.individualRecordedPoints !== null,
    )
      ? members.reduce((s, m) => s + m.individualRecordedPoints, 0)
      : null,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope,
      coverage:
        'Hypothetical five identities; independent recorded 2023-24 individual summaries only.',
      warnings: [
        'No joint games/minutes/possessions/on-off/ratings supplied or inferred, even if members share a source-listed team.',
        'Any sum is a sum of independent individual season counts across separate games, not performance together. Missing raw counts remain unavailable.',
        'Unknown scope/missing identities/unsupported trade metrics remain unavailable; no average-to-total multiplication.',
      ],
    },
  };
}

function expandGame(ct, g) {
  return {
    id: g[0],
    date: g[1],
    home: ct.teams[g[2]],
    away: ct.teams[g[3]],
    homeScore: g[4],
    awayScore: g[5],
    recapUrl: g[6],
    sources: [ct.attributions[g[2]], ct.attributions[g[3]]],
  };
}

export function computeRecordedTeamComparison(ct, ids, servedAt) {
  const tis = ids.map((id) => ct.teams.findIndex((t) => t.id === id));
  if (tis.some((i) => i < 0)) return null;
  const rows = tis.map((ti) => {
    const games = ct.games.filter((g) => g[2] === ti || g[3] === ti);
    const own = (g) => (g[2] === ti ? g[4] : g[5]);
    const opp = (g) => (g[2] === ti ? g[5] : g[4]);
    const wins = games.filter((g) => own(g) > opp(g)).length;
    const avg = (fn) =>
      games.length ? games.reduce((s, g) => s + fn(g), 0) / games.length : null;
    return {
      team: ct.teams[ti],
      observedGames: games.length,
      wins,
      losses: games.length - wins,
      winPercentage: games.length ? wins / games.length : null,
      pointsPerGame: avg(own),
      opponentPointsPerGame: avg(opp),
      finalMarginPerGame: avg((g) => own(g) - opp(g)),
      source: ct.attributions[ti],
    };
  });
  const headToHead = ct.games
    .filter((g) => tis.includes(g[2]) && tis.includes(g[3]))
    .map((g) => expandGame(ct, g))
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    season: '2023-24',
    scope: 'regular-season',
    rows,
    headToHead,
    quarantinedGameIds: [...ct.conflictingGameIds, ...ct.unpairedGameIds],
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Equal 2023-24 regular-season definitions; both-source-agreed game cohorts only. Observed GP can differ after quarantine.',
      warnings: [
        'W/L and scoring averages refer only to observed source-agreed games, not official complete-season standings. Sample counts retained.',
        'Final margin is not net rating; possession, shooting-attempt and in-game event metrics absent.',
        'Head-to-head games use actual source IDs and agreement on teams/date/final scores; conflicts are not corrected by guessing.',
      ],
    },
  };
}

export function computeRecordedTeamRankings(ct, q, servedAt) {
  const summaries = ct.summaries.map(({ ti, ...rest }) => ({
    ...rest,
    source: ct.attributions[ti],
  }));
  const eligible = summaries.filter(
    (r) => !q.conference || r.conference === q.conference,
  );
  const belowMinimumTeams = eligible.filter((r) => r.observedGames < q.minGames).length;
  const gp = eligible.filter((r) => r.observedGames >= q.minGames);
  const incompleteExcludedTeams = q.completeOnly
    ? gp.filter((r) => !r.completeSeason).length
    : 0;
  const covered = gp.filter((r) => !q.completeOnly || r.completeSeason);
  const valOf = (r) => (q.metric === 'lastTenWins' ? r.lastTen.wins : r[q.metric]);
  const valued = covered
    .flatMap((r) => {
      const v = valOf(r);
      return v === null ? [] : [{ ...r, value: v }];
    })
    .sort(
      (a, b) =>
        (q.order === 'desc' ? b.value - a.value : a.value - b.value) ||
        a.team.id.localeCompare(b.team.id),
    );
  let prev;
  let rank = 0;
  const ranked = valued.map((r, i) => {
    if (prev !== r.value) rank = i + 1;
    prev = r.value;
    return { ...r, rank };
  });
  const search = q.search ? q.search.toLowerCase() : null;
  const rows = search
    ? ranked.filter((r) =>
        `${r.team.name} ${r.team.abbreviation}`.toLowerCase().includes(search),
      )
    : ranked;
  return {
    season: '2023-24',
    scope: 'regular-season',
    officialStandings: false,
    conferenceSource: ct.conferenceSource,
    metric: q.metric,
    order: q.order,
    minGames: q.minGames,
    completeOnly: q.completeOnly,
    conference: q.conference ?? null,
    rows,
    rankingPopulation: ranked.length,
    belowMinimumTeams,
    incompleteExcludedTeams,
    missingMetricTeams: covered.length - valued.length,
    reconciledGames: ct.games.length,
    quarantinedGameIds: [...ct.conflictingGameIds, ...ct.unpairedGameIds],
    snapshotCreatedAt: ct.createdAt,
    attributions: ct.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Recorded 2023-24 source-agreed team samples and historical splits. These rankings are not official complete-season standings.',
      warnings: [
        'Conflicting or unpaired final scores are excluded globally. Observed GP and missing source game IDs are explicit; home/away splits use only the same verified games.',
        'Last-ten W/L requires all ten most recent source-schedule games to agree. Terminal streak requires the complete source-ordered suffix through its opposite-result boundary; missing boundaries withhold it.',
        'Source calendar dates must be unique per team to compute last-ten/streak order. No unknown within-day order is inferred.',
        'Competition ranks use the selected metric, GP, coverage and conference cohort. Search retains ranks and denominator. No official tiebreak rules or games-behind from incomplete samples.',
        'Points allowed is not defensive rating; final margin per game is not net rating. Possessions, pace and current availability are unavailable.',
      ],
    },
  };
}

export function computeRecordedRecords(ct, q, servedAt) {
  const ti = q.team ? ct.teams.findIndex((t) => t.id === q.team) : -1;
  if (q.team && ti < 0) return null;
  const filtered =
    ti >= 0 ? ct.games.filter((g) => g[2] === ti || g[3] === ti) : ct.games;
  const valOf = (g) =>
    q.metric === 'combinedPoints'
      ? g[4] + g[5]
      : q.metric === 'finalMargin'
        ? Math.abs(g[4] - g[5])
        : ti >= 0
          ? g[2] === ti
            ? g[4]
            : g[5]
          : Math.max(g[4], g[5]);
  const value = filtered.length ? Math.max(...filtered.map(valOf)) : null;
  return {
    season: '2023-24',
    metric: q.metric,
    team: q.team ?? null,
    value,
    games: filtered
      .filter((g) => valOf(g) === value)
      .map((g) => expandGame(ct, g))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    matchingSourceGames: filtered.length,
    reconciledGames: ct.games.length,
    conflictingGameIds: ct.conflictingGameIds,
    unpairedGameIds: ct.unpairedGameIds,
    snapshotCreatedAt: ct.createdAt,
    attributions: ct.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Recorded 2023-24 regular-season games agreed by both source team pages only. Not all-time/official/live records.',
      warnings: [
        'Conflicting or unpaired source game IDs are quarantined, not corrected by guessing. All maximum ties are retained.',
        'Final margin is the difference in final scores, not the largest in-game lead. Quarter/PBP/shot data unavailable.',
        'Adapted recorded Wikipedia data under CC BY-SA4.0, with exact revisions and contributor links. Publication time unknown.',
      ],
    },
  };
}

export function computeRecordedCalendar(ct, q, servedAt) {
  const ti = q.team ? ct.teams.findIndex((t) => t.id === q.team) : -1;
  if (q.team && ti < 0) return null;
  const games = ct.games
    .filter((g) => g[1].slice(5) === q.day && (ti < 0 || g[2] === ti || g[3] === ti))
    .map((g) => expandGame(ct, g))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return {
    season: '2023-24',
    day: q.day,
    team: q.team ?? null,
    games,
    reconciledGames: ct.games.length,
    quarantinedGameIds: [...ct.conflictingGameIds, ...ct.unpairedGameIds],
    snapshotCreatedAt: ct.createdAt,
    attributions: ct.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Calendar lookup within recorded 2023-24 regular-season source-agreed finals only. Not a complete all-time archive or daily/live scoreboard.',
      warnings: [
        'Month/day is a calendar label, not a converted UTC tipoff. Local today is resolved in browser and frozen in shared links.',
        'Globally quarantined conflicting/unpaired IDs do not enter these calendar matches.',
        'Source revisions/CC BY-SA4.0 attribution preserved; no missing scores or unknown games inferred.',
      ],
    },
  };
}

export function computeRecordedProgression(ct, q, servedAt) {
  const ti = q.team ? ct.teams.findIndex((t) => t.id === q.team) : -1;
  if (q.team && ti < 0) return null;
  const dates = ct.games.map((g) => g[1]).sort();
  const from = q.from ?? (q.to && q.to < dates[0] ? q.to : dates[0]);
  const to =
    q.to ??
    (q.from && q.from > dates[dates.length - 1] ? q.from : dates[dates.length - 1]);
  if (from > to) return null;
  const valOf = (g) =>
    q.metric === 'combinedPoints'
      ? g[4] + g[5]
      : q.metric === 'finalMargin'
        ? Math.abs(g[4] - g[5])
        : ti >= 0
          ? g[2] === ti
            ? g[4]
            : g[5]
          : Math.max(g[4], g[5]);
  const groups = new Map();
  let matchingGames = 0;
  for (const g of ct.games) {
    if (g[1] >= from && g[1] <= to && (ti < 0 || g[2] === ti || g[3] === ti)) {
      let arr = groups.get(g[1]);
      if (!arr) groups.set(g[1], (arr = []));
      arr.push(g);
      matchingGames++;
    }
  }
  const series = [];
  const progression = [];
  let high = null;
  for (
    let stamp = Date.parse(`${from}T12:00:00Z`);
    stamp <= Date.parse(`${to}T12:00:00Z`);
    stamp += 86400000
  ) {
    if (series.length >= 300) return null;
    const date = new Date(stamp).toISOString().slice(0, 10);
    const rows = groups.get(date) ?? [];
    const values = rows.map(valOf);
    const dayHigh = values.length ? Math.max(...values) : null;
    series.push({
      date,
      games: rows.length,
      meanValue:
        rows.length >= q.minDailyGames
          ? values.reduce((s, n) => s + n, 0) / rows.length
          : null,
      highValue: dayHigh,
    });
    if (dayHigh !== null && (high === null || dayHigh >= high)) {
      progression.push({
        date,
        previousHigh: high,
        value: dayHigh,
        kind: high === null || dayHigh > high ? 'new-high' : 'ties-current-high',
        games: rows
          .filter((g) => valOf(g) === dayHigh)
          .map((g) => expandGame(ct, g))
          .sort((a, b) => a.id.localeCompare(b.id)),
      });
      high = dayHigh;
    }
  }
  return {
    season: '2023-24',
    metric: q.metric,
    team: q.team ?? null,
    from,
    to,
    minDailyGames: q.minDailyGames,
    series,
    progression,
    matchingGames,
    reconciledGames: ct.games.length,
    quarantinedGameIds: [...ct.conflictingGameIds, ...ct.unpairedGameIds],
    snapshotCreatedAt: ct.createdAt,
    attributions: ct.attributions,
    provenance: {
      source: 'wikipedia',
      servedAt,
      retrievedAt: null,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'Calendar-date progression and daily means inside source-agreed 2023-24 regular-season finals/window only. Not complete/all-time/live/possession/era-adjusted league records.',
      warnings: [
        'Within-day tipoff ordering is unknown: report highest value through each date and all tied games at that value, not an invented intra-day sequence.',
        'Record maxima reset at the selected window start. Conflicting/unpaired IDs are excluded globally.',
        'Missing dates/low daily sample retain raw game counts and null means; chart gaps are not connected.',
        'teamPoints without a team means the higher final team score in each game; finalMargin is absolute final-score difference, not largest in-game lead.',
      ],
    },
  };
}
