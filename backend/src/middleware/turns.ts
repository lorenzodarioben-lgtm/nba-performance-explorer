import type { RequestHandler } from 'express';

/**
 * Starts one request per turn of the event loop. Archive answers are computed in one go, so
 * several arriving together would otherwise all run before a health check that is waiting.
 */
export function takeTurns(): RequestHandler {
  const waiting: (() => void)[] = [];
  const run = () => {
    const next = waiting.shift()!;
    if (waiting.length) setImmediate(run);
    next();
  };
  return (_request, _response, next) => {
    waiting.push(next);
    if (waiting.length === 1) setImmediate(run);
  };
}
