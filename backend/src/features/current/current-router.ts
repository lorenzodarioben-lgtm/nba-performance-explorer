import {
  CanonicalTeamIdSchema,
  CurrentPhotosResponseSchema,
  CurrentVersionResponseSchema,
  KnownAtQuerySchema,
  LeagueGameIdSchema,
  PlayerIdSchema,
} from '@nba-performance-explorer/contracts';
import { Router, type Response } from 'express';
import { methodNotAllowedHandler, sendApiError } from '../../middleware/errors.js';
import type { CurrentStore } from './current-store.js';
import type { CurrentView } from './current-view.js';
import { knownAt } from './known-at.js';
import type { PhotoStore } from './photos.js';
import { isTeam } from './team-names.js';

export interface CurrentParts {
  store: CurrentStore;
  view: CurrentView;
  photos: PhotoStore;
}

/** Without parts, `/version` says so and pages ask for nothing more. */
export function createCurrentRouter(parts?: CurrentParts) {
  const router = Router();
  // Counters start again with the process, so the process is part of the version.
  const boot = Date.now().toString(36);
  router.get('/version', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!parts) return res.json({ games: 'off', rosters: 'off', photos: 'off' });
    const { store, photos } = parts;
    store.sync();
    return res.json(
      CurrentVersionResponseSchema.parse({
        games: `${boot}.${store.versions.games}`,
        rosters: `${boot}.${store.versions.rosters}`,
        photos: photos.version(),
      }),
    );
  });
  router.all('/version', methodNotAllowedHandler);
  if (!parts) {
    router.use((_req, res) => {
      sendApiError(
        res,
        404,
        'CURRENT_NOT_KEPT',
        'This server does not collect current rosters and reports.',
      );
    });
    return router;
  }
  const { store, view, photos } = parts;
  const invalid = (res: Response, what: string) =>
    sendApiError(res, 400, 'INVALID_CURRENT_REQUEST', `That is not a valid ${what}.`);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-cache');
    next();
  });

  router.get('/overview', (_req, res) => res.json(view.overview()));
  router.get('/games/:gameId', (req, res) => {
    const id = LeagueGameIdSchema.safeParse(req.params.gameId);
    return id.success ? res.json(view.game(id.data)) : invalid(res, 'game ID');
  });
  router.get('/games/:gameId/known-at', (req, res) => {
    const id = LeagueGameIdSchema.safeParse(req.params.gameId);
    const query = KnownAtQuerySchema.safeParse(req.query);
    if (!id.success) return invalid(res, 'game ID');
    if (!query.success) return invalid(res, 'time: use ISO 8601 with an offset');
    // An answer about a moment still to come could change.
    if (Date.parse(query.data.at) > Date.now())
      return invalid(res, 'time: it has not come yet');
    const answer = knownAt(store, id.data, query.data.at, query.data.basis);
    return answer
      ? res.json(answer)
      : sendApiError(
          res,
          404,
          'NOTHING_KNOWN',
          'Nothing about that game had been recorded by then.',
        );
  });
  router.get('/teams/:teamId', (req, res) => {
    const id = CanonicalTeamIdSchema.safeParse(req.params.teamId);
    if (!id.success) return invalid(res, 'team ID');
    if (!isTeam(Number(id.data.slice(4))))
      return sendApiError(res, 404, 'TEAM_NOT_FOUND', 'Current team not found.');
    return res.json(view.team(id.data));
  });
  router.get('/players/:playerId', (req, res) => {
    const id = PlayerIdSchema.safeParse(req.params.playerId);
    return id.success && id.data.length <= 10
      ? res.json(view.playerNow(id.data))
      : invalid(res, 'player ID');
  });
  router.get('/photos', (_req, res) =>
    res.json(
      CurrentPhotosResponseSchema.parse({
        photos: Object.fromEntries(
          Object.entries(photos.all()).map(([id, p]) => [
            id,
            { v: p.v, modified: p.modified?.slice(0, 10) ?? null },
          ]),
        ),
      }),
    ),
  );
  const picture = async (
    req: { params: Record<string, string>; query: unknown },
    res: Response,
    large: boolean,
  ) => {
    const id = PlayerIdSchema.safeParse(req.params.playerId);
    if (!id.success || id.data.length > 10) return invalid(res, 'player ID');
    const n = Number(id.data);
    const file = large ? await photos.large(n) : photos.small(n);
    if (!file) return sendApiError(res, 404, 'NO_PORTRAIT', 'No portrait is held.');
    const asked = (req.query as { v?: unknown }).v;
    res.set({
      'Content-Type': 'image/png',
      // A version names one exact picture, so a browser never needs to ask for it twice.
      'Cache-Control':
        asked === file.v ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.sendFile(file.path, { cacheControl: false }, (error) => {
      if (error && !res.headersSent)
        sendApiError(res, 404, 'NO_PORTRAIT', 'No portrait is held.');
    });
  };
  router.get('/photos/:playerId', (req, res) => picture(req, res, false));
  router.get('/photos/:playerId/large', (req, res) => picture(req, res, true));
  router.use((req, res, next) =>
    req.method === 'GET' || req.method === 'HEAD'
      ? next()
      : methodNotAllowedHandler(req, res, next),
  );
  return router;
}
