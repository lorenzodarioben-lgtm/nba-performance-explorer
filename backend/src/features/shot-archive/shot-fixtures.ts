// The archive the shot tests read: the same files the site serves, opened once per test file.
import { readFileSync } from 'node:fs';
import { EventArchive } from '../event-archive/event-archive.js';
import { LeagueArchive } from '../league/league-archive.js';
import { staticTeamDirectoryProvider } from '../teams/team-directory-provider.js';
import { parseShotCsv } from './shot-parser.js';
import { ShotArchiveProvider } from './shot-provider.js';

export const testShotProvider = () =>
  new ShotArchiveProvider(new EventArchive(), new LeagueArchive());

const file = (name: string) =>
  readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
/** The original 2018 playoff study, parsed from its own CSV files. */
export async function studyRows() {
  const teams = await staticTeamDirectoryProvider.listTeams();
  return [
    ...parseShotCsv(file('shot-events.csv'), teams),
    ...parseShotCsv(file('finals-2018.csv'), teams),
  ];
}
