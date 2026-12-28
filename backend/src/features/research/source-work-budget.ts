import type { RequestHandler } from 'express';
import { sendApiError } from '../../middleware/errors.js';

// Hold a slot until the handler's source work settles, including client disconnects.
// One page can ask for several of these at once, so a short, bounded queue waits for a slot. A full
// queue, or a wait past the limit, is refused; nothing is retried in the background.
export class SourceWorkBudget {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(
    private readonly limit = 3,
    private readonly queueLimit = 24,
    private readonly maxWaitMs = 10_000,
  ) {}
  /** Resolves true once a slot is held, or false when the queue is full or the wait too long. */
  private acquire(): Promise<boolean> {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve(true);
    }
    if (this.waiting.length >= this.queueLimit) return Promise.resolve(false);
    return new Promise((resolve) => {
      const start = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(start), 1);
        resolve(false);
      }, this.maxWaitMs);
      this.waiting.push(start);
    });
  }
  /** Hands the slot to the next waiter, or frees it. */
  private release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }
  wrap(handler: RequestHandler): RequestHandler {
    return async (req, res, next) => {
      if (!(await this.acquire())) {
        sendApiError(
          res,
          503,
          'RESEARCH_BUSY',
          'Research data is busy. Try again later.',
        );
        return;
      }
      try {
        // The visitor may have left while waiting.
        if (res.destroyed) return;
        await handler(req, res, next);
      } catch (error) {
        next(error);
      } finally {
        this.release();
      }
    };
  }
}
