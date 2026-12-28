import { Router, type Request, type Response } from 'express';
import {
  ResearchPlayerIdSchema,
  ShotBoxQuerySchema,
  ShotDirectoryQuerySchema,
  ShotPlayerSeasonsSchema,
  ShotQuerySchema,
  shotGameCohort,
} from '@nba-performance-explorer/contracts';
import { methodNotAllowedHandler, sendApiError } from '../../middleware/errors.js';
import { shotCsvHeader, shotCsvRow } from './shot-csv.js';
import { ShotRequestError, type ShotArchiveProvider } from './shot-provider.js';

/** A link that names a game but no season means that game's own season. */
function withGameSeason(query: Request['query']) {
  const cohort = typeof query.game === 'string' ? shotGameCohort(query.game) : null;
  return cohort ? { ...cohort, ...query } : query;
}

export function createShotRouter(source: () => ShotArchiveProvider | undefined) {
  const router = Router();
  const handle = async (
    res: Response,
    work: (provider: ShotArchiveProvider) => unknown,
  ) => {
    const provider = source();
    if (!provider)
      return sendApiError(
        res,
        503,
        'SHOT_ARCHIVE_DISABLED',
        'Recorded shot archive disabled.',
      );
    try {
      return await work(provider);
    } catch (error) {
      if (error instanceof ShotRequestError)
        return sendApiError(res, error.status, error.code, error.message);
      throw error;
    }
  };
  router.get('/directory', (req, res) => {
    const q = ShotDirectoryQuerySchema.safeParse(req.query);
    if (!q.success)
      return sendApiError(
        res,
        400,
        'INVALID_SHOT_DIRECTORY',
        'Choose a season and competition, and optionally one player or team.',
      );
    return handle(res, (p) =>
      res.json(
        p.directory(q.data.season, q.data.scope, undefined, {
          ...(q.data.player ? { player: q.data.player } : {}),
          ...(q.data.team ? { team: q.data.team } : {}),
        }),
      ),
    );
  });
  router.all('/directory', methodNotAllowedHandler);
  router.get('/players/:playerId', (req, res) => {
    const id = ResearchPlayerIdSchema.safeParse(req.params.playerId);
    if (!id.success || Object.keys(req.query).length)
      return sendApiError(res, 400, 'INVALID_SHOT_PLAYER', 'Choose one NBA player.');
    return handle(res, (p) =>
      res.json(
        ShotPlayerSeasonsSchema.parse({
          playerId: id.data,
          seasons: p.events.playerSeasons(id.data),
        }),
      ),
    );
  });
  router.all('/players/:playerId', methodNotAllowedHandler);
  router.get('/box', (req, res) => {
    const q = ShotBoxQuerySchema.safeParse(req.query);
    if (!q.success)
      return sendApiError(
        res,
        400,
        'INVALID_SHOOTING_BOX',
        'Choose one recorded game and a minimum number of attempts.',
      );
    return handle(res, async (p) =>
      res.json(await p.shootingBox(q.data.game, q.data.minAttempts)),
    );
  });
  router.all('/box', methodNotAllowedHandler);
  router.get('/export', (req, res) => {
    const q = ShotQuerySchema.safeParse(withGameSeason(req.query));
    if (!q.success)
      return sendApiError(res, 400, 'INVALID_SHOT_QUERY', 'Check the shot filters.');
    return handle(res, async (p) => {
      const out = await p.exportRows(q.data);
      res.type('text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="shots.csv"');
      let chunk = shotCsvHeader(q.data, out);
      let n = 0;
      for (const row of out.rows) {
        chunk += shotCsvRow(row);
        // Long files go out in pieces so other requests are answered in between.
        if (++n % 1000 === 0) {
          if (res.destroyed) return;
          res.write(chunk);
          chunk = '';
          await new Promise((resolve) => setImmediate(resolve));
        }
      }
      res.end(chunk);
    });
  });
  router.all('/export', methodNotAllowedHandler);
  router.get('/', (req, res) => {
    const q = ShotQuerySchema.safeParse(withGameSeason(req.query));
    if (!q.success)
      return sendApiError(
        res,
        400,
        'INVALID_SHOT_QUERY',
        'Choose a season from 1996–97 on, a competition and valid shot filters.',
      );
    return handle(res, async (p) => res.json(await p.analyze(q.data)));
  });
  router.all('/', methodNotAllowedHandler);
  return router;
}
