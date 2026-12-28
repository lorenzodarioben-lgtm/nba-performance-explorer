// Which refreshed seasons are in use. On its own so that the refresh worker can read it without
// loading the archive code while its builders run.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SLOT_RE = /^season-[a-zA-Z0-9]{6}$/;

export function readSlots(root: string): string[] {
  const path = join(root, 'active.json');
  if (!existsSync(path)) return [];
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !Array.isArray(value) ||
    value.length > 2 ||
    value.some((v) => typeof v !== 'string' || !SLOT_RE.test(v))
  )
    throw Error('Invalid snapshot history');
  return value as string[];
}
