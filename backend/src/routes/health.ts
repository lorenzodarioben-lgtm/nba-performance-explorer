import {
  HealthResponseSchema,
  type HealthResponse,
} from '@nba-performance-explorer/contracts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';

import { methodNotAllowedHandler } from '../middleware/errors.js';

export const healthRouter = Router();

healthRouter.get('/', (_request, response) => {
  const responseBody: HealthResponse = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'nba-performance-explorer-api',
  };

  response.status(200).json(HealthResponseSchema.parse(responseBody));
});

if (process.env.NBA_WORK_DIR) {
  healthRouter.get('/ready', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const dir = process.env.NBA_PREDICTIONS_DIR!;
      const producer = JSON.parse(await readFile(join(dir, 'producer.json'), 'utf8'));
      const age = Date.now() - Date.parse(producer.at);
      if (req.app.locals.releaseReady() && producer.ok && age >= 0 && age < 300000) {
        return res.json({ ready: true });
      }
    } catch {
      /* A starting worker has no heartbeat yet. */
    }
    return res.status(503).json({ ready: false });
  });
}

healthRouter.all('/', methodNotAllowedHandler);
