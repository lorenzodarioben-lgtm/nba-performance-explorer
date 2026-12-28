import type { ShotScope, ShotSource } from '@nba-performance-explorer/contracts';
import type { EventArchive } from '../event-archive/event-archive.js';

/** The studio's original study, kept with its own attribution and committed source files. */
export const STUDY_SEASON = '2017-18';
export const STUDY_SCOPE: ShotScope = 'playoffs';
export const STUDY_FILES = {
  events: {
    name: 'shot-events.csv',
    sha256: '1e97afe9574d133e3f2e5db20130604605c10a6763b0516a58051aab78274cf6',
  },
  finals: {
    name: 'finals-2018.csv',
    sha256: '086d3abf6779d4b953a28176e311827c1bdb043834fad9a123a6b13cdf550629',
  },
} as const;
export const studySource: ShotSource = {
  title: 'NBA Playoff Shots 2018',
  creator: 'Boon P',
  url: 'https://www.kaggle.com/datasets/boonpalipatana/nba-playoff-shots-2018',
  licence: 'CC0: Public Domain (first 80 games)',
  licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  retrievedAt: '2026-10-14T07:43:50.166Z',
  sha256: STUDY_FILES.events.sha256,
  originalSource:
    'stats.nba.com, through a public Kaggle dataset. NBA.com supplied Finals Games 3 and 4 directly.',
  files: [
    {
      name: 'First 80 games (Kaggle)',
      url: 'https://www.kaggle.com/datasets/boonpalipatana/nba-playoff-shots-2018',
      sha256: STUDY_FILES.events.sha256,
      retrievedAt: '2026-10-14T07:43:50.166Z',
    },
    {
      name: 'Finals Games 3 and 4 (NBA.com)',
      url: 'https://stats.nba.com/stats/shotchartdetail',
      sha256: STUDY_FILES.finals.sha256,
      retrievedAt: '2026-12-22T12:35:35Z',
    },
  ],
};

export function sourceOf(
  events: EventArchive,
  season: string,
  scope: ShotScope,
  live: { retrievedAt: string } | null,
): ShotSource {
  if (season === STUDY_SEASON && scope === STUDY_SCOPE) return studySource;
  const entry = events.entry(season);
  const text = season.replace('-', '–');
  if (live || !entry)
    return {
      title: `NBA.com play-by-play, ${text}`,
      creator: 'NBA.com',
      url: 'https://www.nba.com/games',
      licence: null,
      licenceUrl: null,
      retrievedAt: live?.retrievedAt ?? new Date(0).toISOString(),
      sha256: '0'.repeat(64),
      originalSource: 'NBA.com play-by-play, read when this page was opened.',
      files: [],
    };
  // Compiled season files were used for finished seasons; the active season is NBA.com's own.
  const compiled = entry.sources.find((s) => /shufinskiy/.test(s.url));
  return {
    title: `NBA.com shot charts, ${text}`,
    creator: compiled ? 'NBA.com; compiled by Vladislav Shufinskiy' : 'NBA.com',
    url: compiled
      ? 'https://github.com/shufinskiy/nba_data'
      : 'https://www.nba.com/stats',
    licence: compiled
      ? 'Apache-2.0 for the compiled files; none claimed for NBA.com data'
      : null,
    licenceUrl: compiled
      ? 'https://github.com/shufinskiy/nba_data/blob/main/LICENSE'
      : null,
    retrievedAt: entry.sources
      .map((s) => s.retrievedAt)
      .sort()
      .at(-1)!,
    sha256: entry.shots.sha256,
    originalSource:
      'NBA.com shot charts, checked against NBA.com box scores and play-by-play.',
    files: entry.sources,
  };
}
