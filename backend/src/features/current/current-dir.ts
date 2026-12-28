import { join, resolve } from 'node:path';

/** Where current information is kept: its own setting, or a folder beside the season refresh. */
export function currentDirectory(env: NodeJS.ProcessEnv = process.env): string | null {
  const own = env.NBA_CURRENT_DIR?.trim();
  if (own) return resolve(own);
  const refresh = env.NBA_REFRESH_DIR?.trim();
  return refresh ? resolve(join(refresh, 'current')) : null;
}
