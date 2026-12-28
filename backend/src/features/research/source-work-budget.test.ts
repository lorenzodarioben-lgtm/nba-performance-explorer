import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fixturePlayerProvider } from '../players/fixture-player-provider.js';
import { SourceWorkBudget } from './source-work-budget.js';

describe('bounded research source work', () => {
  it('queues excess requests until a slot is free, never running more than the limit', async () => {
    let release!: () => void;
    let started!: () => void;
    let count = 0;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const allStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const provider = Object.create(
      fixturePlayerProvider,
    ) as typeof fixturePlayerProvider;
    provider.getPlayerById = vi.fn(async (id: string) => {
      count++;
      if (count === 3) started();
      await barrier;
      return fixturePlayerProvider.getPlayerById(id);
    });
    const app = createApp(provider);
    const pending = ['2544', '201939', '1641705'].map((id) =>
      request(app)
        .get(`/api/players/${id}/insights`)
        .then((r) => r),
    );
    await allStarted;
    const queued = request(app)
      .get('/api/players/2544/insights')
      .then((r) => r);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(provider.getPlayerById).toHaveBeenCalledTimes(3);
    release();
    expect((await queued).status).toBe(200);
    expect((await Promise.all(pending)).every((r) => r.status === 200)).toBe(true);
    expect((await request(app).get('/api/players/2544/insights')).status).toBe(200);
  });

  it('refuses when the queue is full or the wait runs out, then recovers', async () => {
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const budget = new SourceWorkBudget(1, 1, 150);
    const app = express();
    let running = 0;
    app.get(
      '/work',
      budget.wrap(async (_req, res) => {
        running++;
        await barrier;
        res.json({ ok: true });
      }),
    );
    const first = request(app)
      .get('/work')
      .then((r) => r);
    await vi.waitFor(() => expect(running).toBe(1));
    const [second, third] = await Promise.all([
      request(app).get('/work'),
      request(app).get('/work'),
    ]);
    // One waited out the limit and one found the queue full; neither ever ran.
    expect([second.status, third.status]).toEqual([503, 503]);
    expect(second.body.error.code).toBe('RESEARCH_BUSY');
    expect(running).toBe(1);
    release();
    expect((await first).status).toBe(200);
    expect((await request(app).get('/work')).status).toBe(200);
  });
});
