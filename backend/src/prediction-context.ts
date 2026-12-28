import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PredictionBundle } from '@nba-performance-explorer/contracts';

// The published series histogram retains integer counts, even for very rare runs.
export function championships(bundle: PredictionBundle) {
  const counts: Record<string, number> = Object.fromEntries(
    Object.keys(bundle.teams).map((t) => [t, 0]),
  );
  for (const series of bundle.series) {
    if ('round' in series && series.round === 'finals')
      for (const { winner, count } of series.results) {
        if (!Number.isInteger(count) || count < 0 || !Object.hasOwn(counts, winner))
          return null;
        counts[winner] = counts[winner]! + count;
      }
  }
  return Object.values(counts).reduce((a, b) => a + b, 0) === bundle.paths
    ? counts
    : null;
}
type Capture = {
  snapshot: string;
  teams: Record<string, string>;
  games: {
    id: string;
    h: number;
    a: number;
    hp: number;
    ap: number;
    competition: string;
    date: string;
  }[];
  rotation: { roles: Record<string, number[]>; recent: Record<string, unknown[]> };
  facts: Record<
    string,
    {
      unmatched?: boolean | unknown[];
      teams: { teamId: string; roster: { playerId: string; name: string }[] }[];
    }
  >;
};
async function verified(path: string, digest: string) {
  const bytes = await readFile(path);
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error();
  return JSON.parse(bytes.toString());
}
// Return only public roster fields and aggregates. Never send the model or journals.
export async function readContext(root: string, rev: string, bundleHash: string) {
  const dir = join(root, rev);
  const hashes = JSON.parse(await readFile(join(dir, 'hashes.json'), 'utf8'));
  if (hashes['bundle.json'] !== bundleHash) throw Error();
  const s: Capture = await verified(join(dir, 'input.json'), hashes['input.json']);
  if (s.snapshot !== rev) throw Error();
  const records: Record<string, { id: string; w: number; l: number }> =
    Object.fromEntries(
      Object.entries(s.teams).map(([id, t]) => [t, { id: 'nba:' + id, w: 0, l: 0 }]),
    );
  const locked = [];
  for (const g of s.games) {
    const h = s.teams[g.h]!,
      a = s.teams[g.a]!;
    if (g.competition !== 'regular-season') {
      locked.push({ id: g.id, date: g.date, h, a, hp: g.hp, ap: g.ap });
      continue;
    }
    records[g.hp > g.ap ? h : a]!.w++;
    records[g.hp > g.ap ? a : h]!.l++;
  }
  const players = new Map<
    string,
    { id: string; name: string; team: string; minutes: number }
  >();
  const duplicate = new Set<string>(),
    seen = new Set<string>(),
    blocked: string[] = [];
  for (const [game, f] of Object.entries(s.facts)) {
    if (f.unmatched === true || (Array.isArray(f.unmatched) && f.unmatched.length))
      blocked.push(game);
    for (const side of f.teams) {
      const key = side.teamId.slice(4);
      if (seen.has(key)) continue;
      seen.add(key);
      for (const { playerId: id, name } of side.roster) {
        if (players.has(id)) duplicate.add(id);
        const role = s.rotation.roles[id];
        if (!role?.length || !/^\d{1,10}$/.test(id)) continue;
        players.set(id, {
          id,
          name,
          team: s.teams[key]!,
          minutes: role.reduce((a, b) => a + b, 0) / role.length,
        });
      }
    }
  }
  const grades: Record<
    string,
    {
      home: number;
      away: number;
      homeWin: number;
      issued: string;
      score: number[];
      tip: string;
    }
  > = await verified(join(dir, 'grades.json'), hashes['grades.json']);
  return {
    records,
    locked,
    blocked,
    players: [...players.values()]
      .filter(
        (p) =>
          !duplicate.has(p.id) &&
          (s.rotation.recent[records[p.team]!.id.slice(4)]?.length ?? 0) >= 8,
      )
      .sort((a, b) => b.minutes - a.minutes),
    graded: Object.entries(grades).map(([id, g]) => ({
      id,
      home: s.teams[g.home],
      away: s.teams[g.away],
      issued: g.issued,
      homeWin: g.homeWin,
      score: g.score,
      tip: g.tip,
    })),
  };
}

export async function calibration(dir: string) {
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  const frozen = await verified(
    join(dir, 'pred2025.json'),
    manifest.hashes['pred2025.json'],
  );
  const rows = (
    frozen.rows as { date: string; competition: string; decade: number; y: number }[]
  ).filter((g) => g.competition === 'regular-season');
  const bins = Array.from({ length: 10 }, (_, i) => {
    const group = rows.filter((g) => Math.min(9, Math.floor(g.decade * 10)) === i);
    return {
      band: i * 10,
      n: group.length,
      wins: group.reduce((s, g) => s + g.y, 0),
      mean: group.length
        ? group.reduce((s, g) => s + g.decade, 0) / group.length
        : null,
    };
  });
  const audit: Record<string, { counts: Record<string, number> }> = JSON.parse(
    await readFile(join(dir, 'audit.json'), 'utf8'),
  );
  return {
    bins,
    start: rows[0]?.date,
    end: rows.at(-1)?.date,
    fit: manifest.models['2025'].fitGames,
    archive: Object.values(audit)
      .flatMap((v) => Object.values(v.counts))
      .reduce((s, n) => s + n, 0),
  };
}
