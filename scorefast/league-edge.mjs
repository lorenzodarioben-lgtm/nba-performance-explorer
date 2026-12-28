// Pure edge compute engines for NBA league leaders, team rankings, era-adjusted players,
// single-game shot charts (with dynamic team/player/minAttempts filtering), and cohort analytics.
// Zero dependencies, <1.5ms CPU per request on Cloudflare Workers Free.

const LINE_FIELDS = [
  'min',
  'fgm',
  'fga',
  'fg3m',
  'fg3a',
  'ftm',
  'fta',
  'oreb',
  'dreb',
  'reb',
  'ast',
  'stl',
  'blk',
  'tov',
  'pf',
  'pts',
  'pm',
];
const FIELD_IDX = Object.fromEntries(LINE_FIELDS.map((f, i) => [f, i]));
const lineVal = (line, f) => line?.[FIELD_IDX[f]] ?? null;
const sumLines = (lines) =>
  LINE_FIELDS.map((_, i) =>
    lines.length && lines.every((l) => l[i] !== null)
      ? Math.round(lines.reduce((t, l) => t + l[i], 0) * 1000) / 1000
      : null,
  );

export const LEADER_METRICS = {
  points: {
    label: 'Points',
    kind: 'count',
    field: 'pts',
    definition: 'Points scored.',
  },
  rebounds: {
    label: 'Rebounds',
    kind: 'count',
    field: 'reb',
    definition: 'Total rebounds.',
  },
  assists: { label: 'Assists', kind: 'count', field: 'ast', definition: 'Assists.' },
  steals: { label: 'Steals', kind: 'count', field: 'stl', definition: 'Steals.' },
  blocks: {
    label: 'Blocks',
    kind: 'count',
    field: 'blk',
    definition: 'Blocked shots.',
  },
  threesMade: {
    label: '3-pointers made',
    kind: 'count',
    field: 'fg3m',
    definition: 'Three-point field goals made.',
  },
  offensiveRebounds: {
    label: 'Offensive rebounds',
    kind: 'count',
    field: 'oreb',
    definition: 'Offensive rebounds.',
  },
  defensiveRebounds: {
    label: 'Defensive rebounds',
    kind: 'count',
    field: 'dreb',
    definition: 'Defensive rebounds.',
  },
  turnovers: {
    label: 'Turnovers',
    kind: 'count',
    field: 'tov',
    definition: 'Turnovers committed.',
  },
  minutes: {
    label: 'Minutes',
    kind: 'count',
    field: 'min',
    definition: 'Minutes played, summed from box scores.',
  },
  plusMinus: {
    label: 'Plus-minus',
    kind: 'count',
    field: 'pm',
    definition: 'Team point margin while on the floor, summed from box scores.',
  },
  gamesPlayed: {
    label: 'Games played',
    kind: 'games',
    definition: 'Games with a box-score line.',
  },
  fieldGoalPercentage: {
    label: 'FG%',
    kind: 'percent',
    definition: 'Field goals made ÷ field goals attempted, from season totals.',
  },
  threePointPercentage: {
    label: '3P%',
    kind: 'percent',
    definition: 'Three-pointers made ÷ three-pointers attempted, from season totals.',
  },
  freeThrowPercentage: {
    label: 'FT%',
    kind: 'percent',
    definition: 'Free throws made ÷ free throws attempted, from season totals.',
  },
  trueShootingPercentage: {
    label: 'TS%',
    kind: 'percent',
    definition: 'Points ÷ (2 × (FGA + 0.44 × FTA)), from season totals.',
  },
  effectiveFieldGoalPercentage: {
    label: 'eFG%',
    kind: 'percent',
    definition: '(FGM + 0.5 × 3PM) ÷ FGA, from season totals.',
  },
};

const ATTEMPT_BASE = {
  fieldGoalPercentage: { regular: 300, playoffs: 40 },
  threePointPercentage: { regular: 82, playoffs: 15 },
  freeThrowPercentage: { regular: 125, playoffs: 20 },
  trueShootingPercentage: { regular: 300, playoffs: 40 },
  effectiveFieldGoalPercentage: { regular: 300, playoffs: 40 },
};

const PERCENT_FIELDS = {
  fieldGoalPercentage: ['fgm', 'fga'],
  threePointPercentage: ['fg3m', 'fg3a'],
  freeThrowPercentage: ['ftm', 'fta'],
  trueShootingPercentage: ['pts', 'fga', 'fta'],
  effectiveFieldGoalPercentage: ['fgm', 'fg3m', 'fga'],
};

function percentage(metric, t) {
  const v = (f) => lineVal(t, f);
  const ratio = (made, att, ml, al) =>
    made === null || att === null || att === 0
      ? null
      : {
          value: made / att,
          attempts: att,
          inputs: [
            { label: ml, value: made },
            { label: al, value: att },
          ],
        };
  if (metric === 'fieldGoalPercentage') return ratio(v('fgm'), v('fga'), 'FGM', 'FGA');
  if (metric === 'threePointPercentage')
    return ratio(v('fg3m'), v('fg3a'), '3PM', '3PA');
  if (metric === 'freeThrowPercentage') return ratio(v('ftm'), v('fta'), 'FTM', 'FTA');
  if (metric === 'effectiveFieldGoalPercentage') {
    const fgm = v('fgm'),
      fg3m = v('fg3m'),
      fga = v('fga');
    if (fgm === null || fg3m === null || fga === null || fga === 0) return null;
    return {
      value: (fgm + 0.5 * fg3m) / fga,
      attempts: fga,
      inputs: [
        { label: 'FGM', value: fgm },
        { label: '3PM', value: fg3m },
        { label: 'FGA', value: fga },
      ],
    };
  }
  if (metric === 'trueShootingPercentage') {
    const pts = v('pts'),
      fga = v('fga'),
      fta = v('fta');
    if (pts === null || fga === null || fta === null || fga + fta === 0) return null;
    return {
      value: pts / (2 * (fga + 0.44 * fta)),
      attempts: fga,
      inputs: [
        { label: 'PTS', value: pts },
        { label: 'FGA', value: fga },
        { label: 'FTA', value: fta },
      ],
    };
  }
  return null;
}

function midrankPercentiles(values) {
  const n = values.length;
  if (!n) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const score = new Map();
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && sorted[j] === sorted[i]) j++;
    score.set(sorted[i], (100 * (i + 0.5 * (j - i))) / n);
    i = j;
  }
  return values.map((x) => score.get(x));
}

function makeProv(pool, coverage, warnings, servedAt) {
  return {
    source: 'nba-stats',
    mode: 'committed-snapshot',
    servedAt,
    retrievedAt: pool.ret,
    sourceUpdatedAt: null,
    coverage: (pool.bref
      ? 'Includes Basketball Reference game logs reconciled to NBA.com team boxes. ' +
        coverage
      : coverage
    ).slice(0, 600),
    warnings: warnings.map((w) => w.slice(0, 600)).slice(0, 20),
  };
}

export function computeLeagueLeaders(pool, q, servedAt) {
  const { season, scope } = pool;
  if (pool.inc / Math.max(1, pool.gc) > 0.005) {
    return {
      status: 422,
      body: {
        error: {
          code: 'LEAGUE_PLAYER_STATS_INCOMPLETE',
          status: 422,
          message: `More than 0.5% of ${season} box scores do not add up to the team totals, so player totals for that season would be understated. Team results remain available.`,
        },
      },
    };
  }
  const def = LEADER_METRICS[q.metric];
  const teamRefMap = new Map(
    pool.teamRefs.map((t) => [
      t.id,
      { id: `nba:${t.id}`, abbreviation: t.a, name: t.n },
    ]),
  );
  const teamRef = (tid) =>
    teamRefMap.get(tid) ?? {
      id: `nba:${tid}`,
      abbreviation: 'UNK',
      name: `Team ${tid}`,
    };
  const teamId = q.team ? Number(q.team.slice(4)) : null;
  if (teamId !== null && !teamRefMap.has(teamId)) {
    return {
      status: 404,
      body: {
        error: {
          code: 'LEAGUE_TEAM_NOT_IN_SEASON',
          status: 404,
          message: `That team did not play in ${season}.`,
        },
      },
    };
  }

  const modeReason = (mode) => {
    if (def.kind === 'percent')
      return mode === 'totals'
        ? null
        : 'A percentage is computed once from season makes and attempts.';
    if (def.kind === 'games')
      return mode === 'totals' ? null : 'Games played is a count.';
    if (q.metric === 'minutes' && (mode === 'per-36' || mode === 'per-100'))
      return 'Minutes cannot be expressed per minute or per possession.';
    if (mode === 'per-100') {
      if (!pool.poss)
        return `NBA.com publishes no player possession counts for ${season}.`;
      if (teamId !== null)
        return 'NBA.com possession counts cover a player’s whole season, not one team stint.';
    }
    return null;
  };
  const modes = ['totals', 'per-game', 'per-36', 'per-100'].map((mode) => ({
    mode,
    available: modeReason(mode) === null,
    reason: modeReason(mode),
  }));
  const unavailable = modeReason(q.mode);
  if (unavailable) {
    return {
      status: 422,
      body: {
        error: { code: 'LEAGUE_MODE_UNAVAILABLE', status: 422, message: unavailable },
      },
    };
  }

  const possessions = new Map(pool.poss ?? []);
  const disputes = pool.disputes ?? {};
  const needs = [
    ...(def.field ? [def.field] : (PERCENT_FIELDS[q.metric] ?? [])),
    ...(q.mode === 'per-36' ? ['min'] : []),
  ];
  const rateMode = q.mode !== 'totals';
  const minGames =
    q.minGames !== undefined
      ? q.minGames
      : def.kind === 'percent' || !rateMode
        ? 0
        : scope === 'playoffs'
          ? 4
          : Math.ceil(0.7 * pool.maxGp);
  const base = ATTEMPT_BASE[q.metric];
  const minAttempts =
    def.kind === 'percent'
      ? q.minAttempts !== undefined
        ? q.minAttempts
        : scope === 'playoffs'
          ? base.playoffs
          : Math.round((base.regular * pool.maxGp) / 82)
      : null;

  const byPlayer = new Map();
  for (const [playerId, name, stTeamId, gp, firstGame, totals] of pool.stints) {
    if (teamId !== null && stTeamId !== teamId) continue;
    let row = byPlayer.get(playerId);
    if (!row) {
      row = { name, gp: 0, lines: [], teams: [] };
      byPlayer.set(playerId, row);
    }
    row.gp += gp;
    row.lines.push(totals);
    row.teams.push({ id: stTeamId, first: firstGame });
  }

  const counts = {
    players: byPlayer.size,
    qualified: 0,
    belowGames: 0,
    belowAttempts: 0,
    missingInputs: 0,
  };
  const held = [];
  const candidates = [];

  for (const [playerId, r] of byPlayer) {
    const total = sumLines(r.lines);
    const teams = r.teams
      .sort((a, b) => a.first.localeCompare(b.first))
      .map((t) => t.id);
    const dispute = disputes[String(playerId)];
    if (
      dispute &&
      ((q.mode === 'per-100' && dispute.table) ||
        needs.some((f) => dispute.held.includes(f)))
    ) {
      held.push({ playerId: String(playerId), name: r.name, reason: dispute.note });
      continue;
    }
    let v;
    let inputs = [];
    if (def.kind === 'games') {
      v = r.gp;
      inputs = [{ label: 'GP', value: r.gp }];
    } else if (def.kind === 'percent') {
      const p = percentage(q.metric, total);
      if (!p) {
        counts.missingInputs++;
        continue;
      }
      if (r.gp < minGames) {
        counts.belowGames++;
        continue;
      }
      if (p.attempts < minAttempts) {
        counts.belowAttempts++;
        continue;
      }
      v = p.value;
      inputs = p.inputs;
    } else {
      const sum = lineVal(total, def.field);
      const mins = lineVal(total, 'min');
      if (sum === null) {
        counts.missingInputs++;
        continue;
      }
      if (q.mode === 'totals') v = sum;
      else if (q.mode === 'per-game') v = sum / r.gp;
      else if (q.mode === 'per-36') {
        if (mins === null || mins <= 0) {
          counts.missingInputs++;
          continue;
        }
        v = (sum / mins) * 36;
      } else {
        const poss = possessions.get(playerId);
        if (!poss) {
          counts.missingInputs++;
          continue;
        }
        v = (sum / poss) * 100;
        inputs = [{ label: 'POSS', value: poss }];
      }
      inputs = [
        { label: def.label, value: sum },
        ...(q.mode === 'per-36' && mins !== null
          ? [{ label: 'MIN', value: mins }]
          : []),
        ...inputs,
      ];
      if (r.gp < minGames) {
        counts.belowGames++;
        continue;
      }
    }
    candidates.push({
      playerId,
      name: r.name,
      gp: r.gp,
      total,
      teams,
      value: v,
      inputs,
    });
  }

  counts.qualified = candidates.length;
  const pct = midrankPercentiles(candidates.map((c) => c.value));
  const ranked = candidates
    .map((c, i) => ({ ...c, percentile: pct[i] }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));

  let lastVal;
  let currentRank = 1;
  const allRows = ranked.map((c, idx) => {
    if (lastVal !== c.value) {
      currentRank = idx + 1;
      lastVal = c.value;
    }
    const disp = disputes[String(c.playerId)];
    return {
      rank: currentRank,
      playerId: String(c.playerId),
      name: c.name,
      teams: c.teams.map(teamRef),
      gamesPlayed: c.gp,
      minutes: disp?.held?.includes('min') ? null : lineVal(c.total, 'min'),
      ...(disp ? { note: disp.note } : {}),
      value: Math.round(c.value * 10000) / 10000,
      inputs: c.inputs.map((x) => ({
        label: x.label,
        value: Math.round(x.value * 1000) / 1000,
      })),
      percentile: Math.round(c.percentile * 100) / 100,
    };
  });

  const pageRows = allRows.slice((q.page - 1) * 25, q.page * 25);
  const modeText =
    def.kind !== 'count'
      ? ''
      : q.mode === 'totals'
        ? ' Season total.'
        : q.mode === 'per-game'
          ? ' Total ÷ games played.'
          : q.mode === 'per-36'
            ? ' Total ÷ minutes × 36.'
            : ' Total ÷ NBA.com possession count × 100.';
  const gamesText = minGames
    ? `At least ${minGames} games${q.minGames !== undefined ? ' (chosen here)' : scope === 'playoffs' ? ' (this app’s default for playoff rates)' : ' (this app’s default: 70% of the most games any team played)'}`
    : def.kind === 'percent'
      ? 'No games minimum'
      : 'No games minimum for season totals';
  const attText =
    minAttempts === null
      ? ''
      : `; at least ${minAttempts} attempts${q.minAttempts !== undefined ? ' (chosen here)' : scope === 'playoffs' ? ' (this app’s playoff default)' : ' (this app’s default, scaled to the schedule length)'}`;
  const warnings = [...(pool.notes ?? [])];
  if (pool.inc)
    warnings.push(
      `${pool.inc} ${scope} box scores in ${season} do not add up to the team totals; player totals from those games may be understated.`,
    );

  return {
    status: 200,
    body: {
      query: {
        season,
        scope,
        metric: q.metric,
        mode: q.mode,
        team: q.team ?? null,
        minGames,
        minAttempts,
        page: q.page,
      },
      definition: `${def.definition}${modeText}`.slice(0, 400),
      qualification:
        `${gamesText}${attText}. Not the NBA’s official qualification rule.`.slice(
          0,
          400,
        ),
      rows: pageRows,
      total: allRows.length,
      population: counts,
      held,
      modes,
      provenance: makeProv(
        pool,
        `${season} ${scope === 'playoffs' ? 'playoffs' : 'regular season'}: ${counts.players} players with box-score lines${teamId !== null ? ` for ${teamRef(teamId).name}` : ''}, summed from NBA.com game logs. Ranks and percentiles are among the ${counts.qualified} qualified players.`,
        warnings,
        servedAt,
      ),
    },
  };
}

export const TEAM_RANKING_METRICS = {
  winPercentage: 'Wins ÷ games.',
  pointsPerGame: 'Points scored ÷ games.',
  opponentPointsPerGame: 'Points allowed ÷ games.',
  pointDifferential: '(Points scored − points allowed) ÷ games.',
  offensiveRating: 'NBA.com: points scored per 100 possessions.',
  defensiveRating: 'NBA.com: points allowed per 100 possessions.',
  netRating: 'NBA.com: offensive minus defensive rating.',
  pace: 'NBA.com: possessions per 48 minutes.',
  fieldGoalPercentage: 'Field goals made ÷ attempted, from season totals.',
  threePointPercentage: '3-pointers made ÷ attempted, from season totals.',
  freeThrowPercentage: 'Free throws made ÷ attempted, from season totals.',
  trueShootingPercentage: 'Points ÷ (2 × (FGA + 0.44 × FTA)), from season totals.',
  reboundsPerGame: 'Rebounds ÷ games.',
  assistsPerGame: 'Assists ÷ games.',
  turnoversPerGame: 'Turnovers ÷ games.',
};

const RATING_INDEX = {
  offensiveRating: 0,
  defensiveRating: 1,
  netRating: 2,
  pace: 3,
};

export function computeLeagueTeamRankings(pool, metric, servedAt) {
  const { season, scope } = pool;
  const lower =
    metric === 'opponentPointsPerGame' ||
    metric === 'defensiveRating' ||
    metric === 'turnoversPerGame';
  const teamRefMap = new Map(
    pool.teamRefs.map((t) => [
      t.id,
      { id: `nba:${t.id}`, abbreviation: t.a, name: t.n },
    ]),
  );
  const teamRef = (tid) =>
    teamRefMap.get(tid) ?? {
      id: `nba:${tid}`,
      abbreviation: 'UNK',
      name: `Team ${tid}`,
    };
  const ratio = (a, b) => (a === null || b === null || b === 0 ? null : a / b);
  const rows = [];
  for (const t of pool.teams) {
    const per = (f) => {
      const v = lineVal(t.tot, f);
      return v === null ? null : v / t.gp;
    };
    const fgm = lineVal(t.tot, 'fgm'),
      fga = lineVal(t.tot, 'fga'),
      fg3m = lineVal(t.tot, 'fg3m'),
      fg3a = lineVal(t.tot, 'fg3a'),
      ftm = lineVal(t.tot, 'ftm'),
      fta = lineVal(t.tot, 'fta'),
      pts = lineVal(t.tot, 'pts');
    let v;
    if (RATING_INDEX[metric] !== undefined) {
      v = t.r ? t.r[RATING_INDEX[metric]] : null;
    } else if (metric === 'winPercentage') v = t.w / t.gp;
    else if (metric === 'pointsPerGame') v = per('pts');
    else if (metric === 'opponentPointsPerGame')
      v = t.oppPts === null ? null : t.oppPts / t.gp;
    else if (metric === 'pointDifferential') {
      const p = per('pts');
      v = p === null || t.oppPts === null ? null : p - t.oppPts / t.gp;
    } else if (metric === 'fieldGoalPercentage') v = ratio(fgm, fga);
    else if (metric === 'threePointPercentage') v = ratio(fg3m, fg3a);
    else if (metric === 'freeThrowPercentage') v = ratio(ftm, fta);
    else if (metric === 'trueShootingPercentage')
      v =
        pts === null || fga === null || fta === null || fga + fta === 0
          ? null
          : pts / (2 * (fga + 0.44 * fta));
    else if (metric === 'reboundsPerGame') v = per('reb');
    else if (metric === 'assistsPerGame') v = per('ast');
    else v = per('tov');

    if (v !== null) rows.push({ t, v });
  }
  let unavailable = null;
  if (RATING_INDEX[metric] !== undefined && !pool.hasRatings) {
    unavailable = `NBA.com publishes no team ratings or pace for ${season} ${scope === 'playoffs' ? 'playoffs' : 'regular season'} (they start in 1996–97), and this app does not estimate possessions.`;
  } else if (!rows.length) {
    unavailable = `The source did not record the inputs for this measure in ${season}.`;
  }
  rows.sort((a, b) => (lower ? a.v - b.v : b.v - a.v));
  return {
    query: { season, scope, metric },
    definition: TEAM_RANKING_METRICS[metric],
    direction: lower ? 'lower-is-better' : 'higher-is-better',
    rows: rows.map(({ t, v }) => ({
      rank: rows.findIndex((x) => x.v === v) + 1,
      team: teamRef(t.id),
      gamesPlayed: t.gp,
      wins: t.w,
      losses: t.l,
      value: Math.round(v * 10000) / 10000,
    })),
    unavailable,
    provenance: makeProv(
      pool,
      `${season} ${scope === 'playoffs' ? 'playoffs' : 'regular season'}: ${pool.teams.length} teams, totals summed from NBA.com team game logs; ratings and pace are NBA.com's own.`,
      pool.notes ?? [],
      servedAt,
    ),
  };
}

export function computeEraPlayers(meta, playerEntries, missing, minMinutes, servedAt) {
  const keys = [
    'points',
    'rebounds',
    'assists',
    'steals',
    'blocks',
    'threesMade',
    'trueShooting',
  ];
  const round2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
  const players = playerEntries.map((entry) => {
    const seasons = entry.seasons.map((r) => ({
      ...r,
      inSummary: (r.minutes ?? 0) >= minMinutes,
    }));
    const inSum = seasons.filter((r) => r.inSummary);
    const totalMin = inSum.reduce((n, r) => n + (r.minutes ?? 0), 0);
    const mean = (pick) => {
      const usable = inSum.filter((r) => pick(r) !== null && r.minutes);
      const m = usable.reduce((n, r) => n + r.minutes, 0);
      return m ? round2(usable.reduce((n, r) => n + pick(r) * r.minutes, 0) / m) : null;
    };
    return {
      playerId: entry.playerId,
      name: entry.name,
      mayPredateArchive: entry.mayPredateArchive,
      seasons,
      summary: {
        seasons: inSum.length,
        minutes: totalMin,
        raw: Object.fromEntries(keys.map((k) => [k, mean((r) => r.raw[k])])),
        index: Object.fromEntries(keys.map((k) => [k, mean((r) => r.index[k])])),
      },
    };
  });
  return {
    minMinutes,
    players,
    missing,
    model: meta.model,
    provenance: {
      ...meta.provenance,
      servedAt,
      coverage: `${players.length} players’ archived regular seasons, against each season’s league rates. It does not adjust for teammates, role, opponents, rules, roster size, expansion or how minutes are shared, so it describes a season against its league; it does not rank players across eras.`,
    },
  };
}

const SHOT_ZONES = [
  'Restricted Area',
  'In The Paint (Non-RA)',
  'Mid-Range',
  'Left Corner 3',
  'Right Corner 3',
  'Above the Break 3',
  'Backcourt',
];

function shotRates(t, minAttempts) {
  const enough = t.a > 0 && t.a >= minAttempts;
  return {
    attempts: t.a,
    makes: t.m,
    fgPercentage: enough ? t.m / t.a : null,
    efgPercentage: enough ? (t.m + 0.5 * t.tm) / t.a : null,
    pointsPerAttempt: enough ? (2 * t.m + t.tm) / t.a : null,
  };
}

export function computeGameShots(meta, entry, gameId, params, servedAt) {
  const page = params.has('page') ? Number(params.get('page')) : 1;
  const pageSize = params.has('pageSize') ? Number(params.get('pageSize')) : 100;
  const minAttempts = params.has('minAttempts')
    ? Number(params.get('minAttempts'))
    : 10;
  const team = params.get('team') || null;
  const playersParam = params.get('players') || null;
  const period = params.has('period') ? Number(params.get('period')) : null;
  const result = params.get('result') || null;
  const type = params.get('type') || null;
  const zone = params.get('zone') || null;

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 500 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 200 ||
    !Number.isInteger(minAttempts) ||
    minAttempts < 1 ||
    minAttempts > 1000
  )
    return null;

  const { home, away, date } = entry;
  const posName = (c) => (c === 0 ? 'located' : c === 1 ? 'rim' : 'unknown');
  const expand = (st) => ({
    id: `${gameId}:${st[0]}`,
    gameId,
    eventId: st[0],
    playerId: st[1],
    playerName: st[2],
    team: st[3] ? home : away,
    home,
    away,
    date,
    period: st[4],
    minutesRemaining: st[5],
    secondsRemaining: st[6],
    type: st[7] ? '3PT' : '2PT',
    made: Boolean(st[8]),
    zone: st[9],
    area: st[10],
    range: st[11],
    action: st[12],
    distanceFeet: st[13],
    x: st[14],
    y: st[15],
    position: posName(st[16]),
    recovered: Boolean(st[17]),
  });

  const hasSubFilter = Boolean(
    team || playersParam || period || result || type || zone,
  );
  const baseObj = {
    season: meta.season,
    scope: meta.scope,
    coverage: meta.coverage,
    source: meta.source,
    provenance: { ...meta.provenance, servedAt },
    sourceAttempts: meta.sourceAttempts,
    sourceGames: meta.sourceGames,
    sourcePlayers: meta.sourcePlayers,
    sourceTeams: meta.sourceTeams,
    sourceFrom: meta.sourceFrom,
    sourceTo: meta.sourceTo,
    inProgress: meta.inProgress,
    minAttempts,
    page,
    pageSize,
    region: null,
    coordinateSystem: meta.coordinateSystem,
    coordinateEvidence: meta.coordinateEvidence,
  };

  if (!hasSubFilter && minAttempts === 1) {
    const sliced = entry.shots
      .slice((page - 1) * pageSize, page * pageSize)
      .map(expand);
    return {
      ...baseObj,
      filteredAttempts: entry.filteredAttempts,
      filteredGames: entry.filteredGames,
      shots: sliced,
      groups: [{ ...entry.group, baseline: meta.baseline }],
    };
  }

  const playerIds = playersParam ? playersParam.split(',').filter(Boolean) : [null];
  const filterFor = (pid) =>
    entry.shots.filter((st) => {
      if (pid && st[1] !== pid) return false;
      if (team && (st[3] ? home?.id : away?.id) !== team) return false;
      if (period && st[4] !== period) return false;
      if (result === 'made' && !st[8]) return false;
      if (result === 'missed' && st[8]) return false;
      if (type === '3PT' && !st[7]) return false;
      if (type === '2PT' && st[7]) return false;
      if (zone && st[9] !== zone) return false;
      return true;
    });

  const selections = playerIds.map((pid) => ({ pid, rows: filterFor(pid) }));
  const allFiltered = selections.flatMap((s) => s.rows);
  const sliced = allFiltered.slice((page - 1) * pageSize, page * pageSize).map(expand);

  const buildGroup = (pid, rows) => {
    const tally = () => ({ a: 0, m: 0, t: 0, tm: 0 });
    const add = (o, is3, made) => {
      o.a++;
      if (is3) o.t++;
      if (made) {
        o.m++;
        if (is3) o.tm++;
      }
    };
    const all = tally();
    const zones = SHOT_ZONES.map(tally);
    const bins = Array.from({ length: 11 }, tally);
    const cells = new Map();
    const rim = { attempts: 0, makes: 0 };
    const markShots = [];
    const teamCounts = new Map();
    let missingCoordinates = 0,
      missingDistance = 0,
      feet = 0;

    for (const st of rows) {
      const tRef = st[3] ? home : away;
      if (tRef) teamCounts.set(tRef.id, (teamCounts.get(tRef.id) ?? 0) + 1);
      add(all, st[7], st[8]);
      const zi = SHOT_ZONES.indexOf(st[9]);
      if (zi >= 0) add(zones[zi], st[7], st[8]);
      if (st[13] === null) missingDistance++;
      else {
        feet += st[13];
        add(bins[Math.min(10, Math.floor(st[13] / 3))], st[7], st[8]);
      }
      if (st[16] === 2) missingCoordinates++;
      else if (st[16] === 1) {
        rim.attempts++;
        if (st[8]) rim.makes++;
      } else if (st[14] !== null && st[15] !== null) {
        const cx = Math.floor(st[14] / 50) + 100;
        const cy = Math.floor(st[15] / 50) + 100;
        const key = cx * 1000 + cy;
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = tally()));
        add(cell, st[7], st[8]);
        markShots.push([
          0,
          st[0],
          Math.round(st[14]),
          Math.round(st[15]),
          st[8],
          st[7],
          st[4],
          st[5] * 60 + st[6],
        ]);
      }
    }
    const teamsList = [...teamCounts]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => (id === home?.id ? home : away))
      .filter(Boolean);
    const grpLabel = pid
      ? (rows[0]?.[2] ?? entry.shots.find((s) => s[1] === pid)?.[2] ?? `Player ${pid}`)
      : team
        ? ((team === home?.id ? home?.name : away?.name) ?? 'Team')
        : 'Both teams';
    return {
      playerId: pid,
      label: grpLabel,
      season: meta.season,
      scope: meta.scope,
      teams: teamsList,
      ...shotRates(all, minAttempts),
      missingCoordinates,
      rim,
      missingDistance,
      baseline: meta.baseline,
      marks: {
        games: [
          {
            id: gameId,
            date,
            home: home?.abbreviation ?? 'UNK',
            away: away?.abbreviation ?? 'UNK',
          },
        ],
        shots: markShots,
      },
      zones: SHOT_ZONES.map((z, i) => ({
        zone: z,
        ...shotRates(zones[i], minAttempts),
      })),
      meanDistanceFeet:
        rows.length > missingDistance ? feet / (rows.length - missingDistance) : null,
      distances: bins.map((b, i) => ({
        fromFeet: i * 3,
        toFeet: i === 10 ? null : i * 3 + 2,
        ...shotRates(b, minAttempts),
        threePointAttempts: b.t,
      })),
      cells: [...cells].map(([key, cell]) => {
        const r = shotRates(cell, minAttempts);
        return {
          x: (Math.floor(key / 1000) - 100) * 5,
          y: ((key % 1000) - 100) * 5,
          attempts: r.attempts,
          makes: r.makes,
          fgPercentage: r.fgPercentage,
          pointsPerAttempt: r.pointsPerAttempt,
        };
      }),
    };
  };

  return {
    ...baseObj,
    filteredAttempts: allFiltered.length,
    filteredGames: allFiltered.length ? 1 : 0,
    shots: sliced,
    groups: selections.map((s) => buildGroup(s.pid, s.rows)),
  };
}

export const COMPARISON_METRICS = new Set([
  'gamesPlayed',
  'minutesPerGame',
  'pointsPerGame',
  'reboundsPerGame',
  'assistsPerGame',
  'stealsPerGame',
  'blocksPerGame',
  'turnoversPerGame',
  'fieldGoalPercentage',
  'threePointPercentage',
  'freeThrowPercentage',
]);

export const ANALYTICS_METRICS = new Set([
  ...COMPARISON_METRICS,
  'trueShooting',
  'effectiveFieldGoal',
  'assistTurnover',
  'pointsPer36',
]);

export function computeCohortResponse(rows, totalsMap, q, efficiencyFn, servedAt) {
  const isRatio = (m) =>
    m === 'fieldGoalPercentage' ||
    m === 'threePointPercentage' ||
    m === 'freeThrowPercentage';
  const needsTotals =
    isRatio(q.x) ||
    isRatio(q.y) ||
    !COMPARISON_METRICS.has(q.x) ||
    !COMPARISON_METRICS.has(q.y);

  const values = [];
  const excluded = [];
  for (const row of rows) {
    if (
      !row.stats ||
      row.stats.gamesPlayed === 0 ||
      row.stats.gamesPlayed < q.minGames
    ) {
      excluded.push({
        playerId: row.playerId,
        reason: row.stats ? 'Below minimum games / no played games.' : row.status,
      });
      continue;
    }
    let derived = null;
    if (needsTotals) {
      const raw = totalsMap.get(`${row.playerId}:${row.season}`);
      if (raw && raw.gamesPlayed === row.stats.gamesPlayed) {
        derived = efficiencyFn(raw);
      }
    }
    const metricVal = (m) => {
      if (isRatio(m)) return derived?.[m] ?? null;
      if (COMPARISON_METRICS.has(m)) return row.stats[m];
      if (
        m === 'trueShooting' ||
        m === 'effectiveFieldGoal' ||
        m === 'assistTurnover' ||
        m === 'pointsPer36'
      )
        return derived?.[m] ?? null;
      return null;
    };
    const x = metricVal(q.x);
    const y = metricVal(q.y);
    if (x === null || y === null) {
      excluded.push({
        playerId: row.playerId,
        reason:
          'Required raw metric inputs unavailable or summaries disagree on sample/scope.',
      });
      continue;
    }
    values.push({ playerId: row.playerId, x, y });
  }

  const sample = values.length;
  const meanX = sample ? values.reduce((s, r) => s + r.x, 0) / sample : 0;
  const meanY = sample ? values.reduce((s, r) => s + r.y, 0) / sample : 0;
  const sdX = sample
    ? Math.sqrt(values.reduce((s, r) => s + (r.x - meanX) ** 2, 0) / sample)
    : 0;
  const sdY = sample
    ? Math.sqrt(values.reduce((s, r) => s + (r.y - meanY) ** 2, 0) / sample)
    : 0;
  const ranked = values
    .map((r) => {
      const zX = sdX ? (r.x - meanX) / sdX : 0;
      const zY = sdY ? (r.y - meanY) / sdY : 0;
      return {
        ...r,
        zX,
        zY,
        score: Math.round((q.weightX * zX + q.weightY * zY) * 1e6) / 1e6,
      };
    })
    .sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
  let prev;
  let rank = 0;
  const analysisRows = ranked.map((r, i) => {
    if (prev !== r.score) rank = i + 1;
    prev = r.score;
    return { ...r, rank };
  });
  const correlation =
    sample >= 3 && sdX > 0 && sdY > 0
      ? Math.max(
          -1,
          Math.min(
            1,
            values.reduce((s, r) => s + (r.x - meanX) * (r.y - meanY), 0) /
              (sample * sdX * sdY),
          ),
        )
      : null;

  return {
    rows,
    analysis: {
      x: q.x,
      y: q.y,
      weightX: q.weightX,
      weightY: q.weightY,
      minGames: q.minGames,
      rows: analysisRows,
      excluded,
      sample,
      correlation,
    },
    provenance: {
      source: 'nba-stats',
      servedAt,
      retrievedAt: servedAt,
      asOf: null,
      isLive: false,
      scope: 'regular-season',
      coverage:
        'User-selected 2–4 player-season cohort only. Not a league population, official ranking or era adjustment.',
      warnings: [
        'Score uses within-selected-cohort population z-scores. Positive weights favor larger values; negative weights favor smaller values. Scores round to six decimals for ties.',
        ...(sample < 3
          ? [
              'Small cohort: fewer than three qualifying seasons. Descriptive correlation is unavailable.',
            ]
          : [
              'Correlation describes this selected cohort only and does not establish causation.',
            ]),
        ...(needsTotals
          ? [
              'Raw derived values require matching NBA player/season and equal games-played counts. Missing or conflicting inputs are excluded.',
            ]
          : []),
      ],
    },
  };
}
