import { Router } from 'express';
import { calibration, championships, readContext } from './prediction-context.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import {
  PredictionBundleSchema,
  ScenarioRequestSchema,
  ScenarioResultSchema,
  type PredictionBundle,
} from '@nba-performance-explorer/contracts';

type Bundle = PredictionBundle & {
  mode: string;
  seconds: number;
  rules: unknown;
  seed: number;
  worstSEpp: number;
  assumptions: string[];
  reconciliation: { issues: string[]; schedule: { checkedAt: string } };
};
type Pointer = {
  checked: string;
  snapshot: string;
  history: string[];
  hashes: Record<string, string>;
  coherent: string | null;
  nextTip: string | null;
};
type Job = {
  id: string;
  status: string;
  expires: string;
  result?: unknown;
  error?: string;
};
const hash = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

export function predictionRouter() {
  const router = Router();
  const root = process.env.NBA_PREDICTIONS_DIR;
  const local =
    process.env.NBA_SCENARIOS === 'true' && !!process.env.NBA_PREDICTIONS_PYTHON;
  const jobs = new Map<string, Job>();
  const origin = process.env.NBA_PUBLIC_ORIGIN;
  let submissions: number[] = [];
  let busy = false;
  let cached: Bundle | undefined;
  let context: { snapshot: string; data: ReturnType<typeof readContext> } | undefined;
  let bins: Awaited<ReturnType<typeof calibration>> | undefined;
  const precise = local && process.env.NBA_SCENARIOS_FULL === 'true';
  router.use(async (req, res) => {
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { code: 'PREDICTIONS', status, message } });
    const path = req.path;
    const publicHost =
      origin &&
      /^https:\/\/[a-z0-9.-]+$/.test(origin) &&
      origin === 'https://' + req.headers.host;
    const disabled = () =>
      path === '/status'
        ? res.json({ available: false, reason: 'No verified prediction revision' })
        : fail(503, 'Predictions unavailable');
    if (
      path.startsWith('/scenarios') &&
      (!local ||
        !root ||
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
          req.socket.remoteAddress ?? '',
        ) ||
        (publicHost
          ? (req.method !== 'GET' || !!req.headers.origin) &&
            req.headers.origin !== origin
          : !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') ||
            (req.headers.origin &&
              req.headers.origin !== 'http://' + req.headers.host)))
    )
      return fail(403, 'Local scenarios disabled');
    if (!root) return disabled();
    try {
      const pointer = async (): Promise<Pointer> => json(join(root, 'latest.json'));
      const ptr = await pointer();
      const rev = req.query.snapshot ?? ptr.snapshot;
      if (
        typeof rev !== 'string' ||
        !/^[a-f0-9]{20}$/.test(rev) ||
        !ptr.history.includes(rev)
      )
        return fail(404, 'Unknown snapshot');
      let b = cached;
      if (!b || b.snapshot !== rev) {
        const raw = await readFile(join(root, rev, 'bundle.json'));
        if (hash(raw) !== ptr.hashes[rev]) return disabled();
        const candidate = JSON.parse(raw.toString());
        if (
          candidate.snapshot !== rev ||
          !PredictionBundleSchema.safeParse(candidate).success
        )
          return disabled();
        b = candidate as Bundle;
        if (rev === ptr.snapshot) cached = b;
      }
      const failure = await json(join(root, 'failure.json')).catch(() => null);
      const warnings = [...b.reconciliation.issues];
      if (failure) warnings.push(failure.reason);
      const checked =
        rev === ptr.snapshot ? ptr.checked : b.reconciliation.schedule.checkedAt;
      const age = Date.now() - Date.parse(checked);
      if (!Number.isFinite(age) || age < 0 || age >= 7200000)
        warnings.push('Schedule check older than two hours');
      if (rev !== ptr.snapshot) warnings.push('Historical revision');
      if (b.games.length && Date.parse(b.games[0]!.tip) <= Date.now())
        warnings.push('Slate includes started games');
      const meta = {
        snapshot: rev,
        season: b.season,
        model: b.model,
        generated: b.generated,
        cutoff: b.cutoff,
        through: b.through,
        mode: b.mode,
        paths: b.paths,
        seed: b.seed,
        worstSEpp: b.worstSEpp,
        warnings,
      };
      const send = (data: object) => res.json({ ...meta, ...data });
      if (path.startsWith('/scenarios')) {
        res.set('Cache-Control', 'no-store');
        for (const [k, v] of jobs)
          if (Date.parse(v.expires) <= Date.now()) jobs.delete(k);
        if (req.method === 'GET') {
          const job = jobs.get(path.slice('/scenarios/'.length));
          return job ? res.json(job) : fail(404, 'Unknown or expired job');
        }
        if (req.method !== 'POST' || path !== '/scenarios')
          return fail(405, 'Use POST /scenarios');
        const request = ScenarioRequestSchema.safeParse(req.body);
        if (!request.success) return fail(400, 'Invalid scenario request');
        if (
          request.data.snapshot !== ptr.snapshot ||
          rev !== ptr.snapshot ||
          warnings.length ||
          !b.paths
        )
          return fail(409, 'Refresh base revision');
        const full = req.query.depth === 'full';
        if (full && !precise) return fail(403, 'Full scenarios disabled');
        const id = hash(JSON.stringify(request.data) + (full ? ':full' : '')).slice(
          0,
          24,
        );
        if (jobs.has(id)) return res.status(202).json(jobs.get(id));
        if (busy) return fail(429, 'One simulation already running');
        submissions = submissions.filter((t) => Date.now() - t < 60000);
        if (submissions.length >= 6) return fail(429, 'Simulation limit reached');
        submissions.push(Date.now());
        if (jobs.size >= 16) jobs.delete(jobs.keys().next().value!);
        const job: Job = {
          id,
          status: 'running',
          expires: new Date(Date.now() + 600000).toISOString(),
        };
        jobs.set(id, job);
        busy = true;
        const child = execFile(
          process.env.NBA_PREDICTIONS_PYTHON!,
          full ? ['ml/b_scenario.py', '--full'] : ['ml/b_scenario.py'],
          {
            windowsHide: true,
            timeout: 60000,
            killSignal: 'SIGKILL',
            maxBuffer: 524288,
          },
          async (err, out) => {
            try {
              if ((await pointer()).snapshot !== rev) throw Error();
              const value = JSON.parse(out);
              if (
                err ||
                value.snapshot !== rev ||
                !ScenarioResultSchema.safeParse(value).success
              ) {
                job.status = 'rejected';
                job.error =
                  typeof value.error === 'string' &&
                  /^[a-zA-Z ]{1,70}$/.test(value.error)
                    ? value.error
                    : 'Unsupported scenario';
              } else {
                job.status = 'complete';
                job.result = value;
              }
            } catch {
              job.status = 'failed';
              job.error = 'Worker unavailable or revision changed';
            } finally {
              busy = false;
            }
          },
        );
        child.stdin?.on('error', () => {}).end(JSON.stringify(request.data));
        return res.status(202).json(job);
      }
      if (req.method !== 'GET') return fail(405, 'GET required');
      res.set('Cache-Control', 'private, no-cache');
      if (path === '/status') {
        const feed =
          process.env.NBA_5D && process.env.NBA_CURRENT_DIR
            ? (
                await json(join(process.env.NBA_CURRENT_DIR, 'state.json')).catch(
                  () => null,
                )
              )?.feeds.schedule
            : null;
        return send({
          available: true,
          ...(process.env.NBA_WORK_DIR
            ? { producer: await json(join(root, 'producer.json')).catch(() => null) }
            : {}),
          lastSuccess: b.generated,
          scheduleChecked: checked,
          ...(feed
            ? {
                refresh: {
                  mode: process.env.NBA_D_MODE,
                  published: feed.publishedAt,
                  changed: feed.changedAt,
                  attempted: [feed.failedAt, feed.checkedAt]
                    .filter(Boolean)
                    .sort()
                    .at(-1),
                  validated: feed.checkedAt,
                  failure: feed.failure,
                },
                shadow: (b as Bundle & { shadow?: unknown }).shadow,
              }
            : {}),
          coherent: ptr.coherent,
          stale: !!warnings.length,
          scenarios: local,
          precise,
          seconds: b.seconds,
          reconciliation: b.reconciliation,
          assumptions: b.assumptions,
        });
      }
      if (path === '/snapshots')
        return send({ history: ptr.history, coherent: ptr.coherent });
      if (path === '/context') {
        if (context?.snapshot !== rev) {
          const data = readContext(root, rev, ptr.hashes[rev]!);
          context = { snapshot: rev, data };
          data.catch(() => {
            if (context?.data === data) context = undefined;
          });
        }
        const info = await context.data;
        const game = req.query.game;
        if (typeof game === 'string')
          return send({
            found:
              b.games.some((g) => g.id === game) ||
              info.graded.some((g) => g.id === game),
          });
        const player = req.query.player;
        if (typeof player === 'string')
          return send({ player: info.players.find((p) => p.id === player) ?? null });
        return send({
          ...info,
          schedule: b.games.map(({ id, home, away, date, tip }) => ({
            id,
            home,
            away,
            date,
            tip,
          })),
        });
      }
      if (path === '/performance') {
        const dir = process.env.NBA_FROZEN_DIR;
        if (dir && !bins) bins = await calibration(dir).catch(() => undefined);
        return send({ performance: b.performance, calibration: bins });
      }
      if (path === '/slate') {
        const date =
          req.query.date ?? b.games.find((g) => Date.parse(g.tip) > Date.now())?.date;
        if (!date) return send({ games: [] });
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
          return fail(400, 'Invalid date');
        return send({ date, games: b.games.filter((g) => g.date === date) });
      }
      if (/^\/games\/(nba:)?\d{10}$/.test(path)) {
        const game = b.games.find((g) => g.id === path.slice(-10));
        return game
          ? send({ game, assumptions: b.assumptions })
          : fail(404, 'No forecast on this revision');
      }
      if (!b.paths)
        return fail(503, 'Season held. Check status for last coherent revision');
      if (path === '/season')
        return send({
          titles: championships(b),
          teams: Object.fromEntries(
            Object.entries(b.teams).map(([t, v]) => [
              t,
              { ...v, route: undefined, opponents: undefined },
            ]),
          ),
          assumptions: b.assumptions,
        });
      if (/^\/teams\/[A-Z]{3}$/.test(path)) {
        const team = b.teams[path.slice(-3)];
        return team ? send({ team }) : fail(404, 'Unknown team');
      }
      if (path === '/postseason')
        return send({
          rules: b.rules,
          bracket: b.bracket,
          series: b.series.filter(
            (s) => !req.query.team || s.teams.includes(String(req.query.team)),
          ),
        });
      return fail(404, 'Unknown prediction route');
    } catch {
      return disabled();
    }
  });
  return router;
}
