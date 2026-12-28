import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { errorHandler } from './errors.js';
import { takeTurns } from './turns.js';

const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

describe('takeTurns', () => {
  let close = () => {};
  afterEach(() => close());

  const start = async () => {
    const order: string[] = [];
    const app = express();
    app.get('/health', (_q, r) => {
      order.push('health');
      r.end();
    });
    app.use(takeTurns());
    app.get('/heavy', (_q, r) => {
      order.push('heavy');
      busy(60);
      r.end();
    });
    app.get('/broken', () => {
      throw new Error('broken');
    });
    app.use(errorHandler);
    const server = app.listen(0);
    close = () => server.close();
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { base, order };
  };

  it('lets a health check through between heavy requests, and answers them all', async () => {
    const { base, order } = await start();
    const heavy = Array.from({ length: 8 }, () => fetch(`${base}/heavy`));
    await heavy[0];
    await Promise.all([fetch(`${base}/health`), ...heavy]);
    expect(order.filter((x) => x === 'heavy')).toHaveLength(8);
    expect(order.indexOf('health')).toBeLessThan(order.length - 1);
  });

  it('keeps going after a request fails', async () => {
    const { base } = await start();
    const answers = await Promise.all(
      ['broken', 'heavy', 'broken', 'heavy'].map((p) => fetch(`${base}/${p}`)),
    );
    expect(answers.map((r) => r.status)).toEqual([500, 200, 500, 200]);
  });
});
