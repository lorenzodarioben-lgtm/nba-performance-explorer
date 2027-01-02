import type { TapeSpec } from '../../ui/Tape';
export const playerTape = (demo: boolean): TapeSpec =>
  demo
    ? { code: 'Demo', source: 'Fixtures', variant: 'demo' }
    : { code: 'NBA.com', source: 'Queried', variant: 'queried' };
