import {
  LeagueBracketResponseSchema,
  LeaguePlayerSearchResponseSchema,
  PlayoffBracketResponseSchema,
  RecordedDirectorySchema,
  TeamDirectoryResponseSchema,
} from '@nba-performance-explorer/contracts';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';

import { fetchLeague, seasonDisplay } from '../features/league/league-api';
import { fetchResearch } from '../features/research/api';
import { playoffOptions } from './playoff-search';
import { useDebouncedSearchTerm } from '../features/player-search/useDebouncedSearchTerm';
import { usePlayerSearchQuery } from '../features/player-search/usePlayerSearchQuery';
import { useMotionAllowed } from '../motion/MotionPreference';
import { easings } from '../motion/tokens';
import { Icon } from '../ui/Icon';
import { TeamLogo } from '../ui/TeamLogo';
import { localTime } from '../features/current/current-format';
import { useCurrentOverview } from '../features/current/current-queries';
import { useCurrentPhotos } from '../features/current/current-updates';
import { longDate } from '../features/league/game-format';
import { playerFace } from '../features/players/current-image';
import { fold } from './fold';
import { SECTIONS } from './sections';

interface Option {
  key: string;
  group:
    | 'Players'
    | 'Next games'
    | 'Archive players'
    | 'Teams'
    | 'Playoff series'
    | 'Sections and tools';
  /** Extra words a reader might type for this destination. */
  keywords?: string;
  /** A verified face for a player result (by NBA person id). */
  face?: string | undefined;
  /** The team a team result opens, for its current mark. */
  team?: { id: string; name: string; abbreviation: string };
  title: string;
  meta: string;
  badge: string;
  to: string;
}

// Words people use for a tool that its title and blurb do not contain.
const KEYWORDS: Record<string, string> = {
  '/games/bracket': 'playoffs postseason series finals champion bracket tree',
  '/games/series/r4-BOS-DAL':
    'film room series game by game quarters margins finals celtics mavericks clinch',
  '/standings/race': 'standings race replay timeline ladder date season animation',
  '/history/record-book':
    'record book most points game career high single season record progression tied',
  '/lab/lineups/nba':
    'lineups five man units on off net rating offensive defensive rating possessions',
  '/history/champions':
    'champions titles finals mvp rookie of the year defensive player sixth man most improved clutch awards',
  '/history/eras':
    'era adjusted cross era compare decades pace three point revolution league average normalized',
  '/leaders/movement':
    'rank movement leaderboard by date who led race scoring title trend',
  '/leaders/teams': 'team rankings offense defense net rating pace best team',
  '/predictions/games': 'tonight game forecasts odds scores probabilities',
  '/predictions/what-if': 'what if scenarios trades injuries availability streak',
  '/predictions/playoffs': 'bracket championship simulations',
  '/standings': 'standings table east west conference season history clinch',
  '/leaders':
    'leaders leaderboard scoring champion per game per 36 per 100 totals season playoffs',
  '/lab/shots': 'shot chart heatmap hex zones court shooting map distance',
  '/games/shooting': 'box score shooting splits team field goals',
  '/lab/profiles': 'percentile radar profile cohort',
  '/lab/compare': 'compare versus vs head to head',
  '/lab/careers': 'career curve age experience aging',
  '/lab/lineups': 'lineup five-man units plus minus',
  '/history/records': 'records highs single game',
  '/history/progression': 'progression records over time trend',
  '/standings/recorded': 'rankings splits home away streak last ten',
  '/discover/recorded': 'similar players discover filter outliers',
  '/discover/similar':
    'similar players like comparable lookalike nearest neighbours closest match',
  '/my-nba/stories':
    'story stories report write up narrative notes print pdf share builder',
  '/my-nba': 'saved bookmarks favourites favorites notes collections',
  '/compare/recorded':
    'compare players side by side versus vs gap who leads difference studio',
  '/lab/workbench':
    'workbench research question custom ranking leaderboard distribution histogram scatter correlation outliers',
  '/lab/formulas':
    'glossary formula definition how calculated methodology percentile efg ts',
};

const TOOLS: Option[] = [
  ...SECTIONS.flatMap((section) => [
    {
      key: `section:${section.id}`,
      group: 'Sections and tools' as const,
      title: section.label,
      meta: section.blurb,
      badge: section.label.slice(0, 2).toUpperCase(),
      to: section.to,
    },
    ...section.pages
      .filter((page) => page.to !== section.to)
      .map((page) => ({
        key: `page:${page.to}`,
        group: 'Sections and tools' as const,
        title: page.label,
        meta: `${section.label} · ${page.blurb}`,
        badge: section.label.slice(0, 2).toUpperCase(),
        to: page.to,
        keywords: KEYWORDS[page.to],
      })),
  ]),
  {
    key: 'page:/my-nba',
    group: 'Sections and tools',
    title: 'My NBA',
    meta: 'Saved players, comparisons, links and recent history on this device.',
    badge: '★',
    to: '/my-nba',
    keywords: KEYWORDS['/my-nba'],
  },
  {
    key: 'page:/my-nba/stories',
    group: 'Sections and tools',
    title: 'Statistical stories',
    meta: 'Write up your research with live charts from the tools; print or share.',
    badge: '★',
    to: '/my-nba/stories',
    keywords: KEYWORDS['/my-nba/stories'],
  },
  {
    key: 'page:/explore/coverage',
    group: 'Sections and tools',
    title: 'Data coverage',
    meta: 'Which seasons, games and fields every dataset covers, counted from the data.',
    badge: 'DC',
    to: '/explore/coverage',
    keywords:
      'coverage sources provenance licence missing fields seasons available unavailable freshness retrieved',
  },
  {
    key: 'page:/explore',
    group: 'Sections and tools',
    title: 'What’s on tape',
    meta: 'Every data source, what it covers and what it does not.',
    badge: 'SR',
    to: '/explore',
  },
];

function matches(option: Option, term: string) {
  const needle = fold(term);
  return [option.title, option.meta, option.keywords ?? ''].some((field) =>
    fold(field).includes(needle),
  );
}

/**
 * The broadcast search overlay (`/` or Ctrl/Cmd+K): players from the player search API, teams
 * from the directory and every section and tool. One combobox drives a grouped listbox, so the
 * whole thing is operable from the keyboard.
 */
export function SearchOverlay({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const allowed = useMotionAllowed();
  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            key="scrim"
            className="search-scrim"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            key="panel"
            className="search"
            role="dialog"
            aria-modal="true"
            aria-label="Search"
            initial={allowed ? { opacity: 0, y: -14, scale: 0.985 } : { opacity: 0 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={allowed ? { opacity: 0, y: -8, scale: 0.99 } : { opacity: 0 }}
            transition={{ duration: 0.26, ease: easings.arena }}
          >
            <SearchPanel onClose={onClose} />
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  );
}

function SearchPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const photos = useCurrentPhotos();
  const overview = useCurrentOverview();
  const [term, setTerm] = useState('');
  const [highlight, setHighlight] = useState<string | null>(null);
  const { debouncedTerm, normalizedTerm } = useDebouncedSearchTerm(term);
  const playerQuery = usePlayerSearchQuery(debouncedTerm);
  const teamsQuery = useQuery({
    queryKey: ['research', 'teams', ''],
    queryFn: ({ signal }) =>
      fetchResearch('/api/teams?', signal, (value) =>
        TeamDirectoryResponseSchema.parse(value),
      ),
    staleTime: 24 * 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const archiveQuery = useQuery({
    queryKey: ['research', 'recorded-directory'],
    queryFn: ({ signal }) =>
      fetchResearch('/api/recorded/directory', signal, RecordedDirectorySchema.parse),
    enabled: normalizedTerm.length >= 3,
    staleTime: 24 * 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const leaguePlayersQuery = useQuery({
    queryKey: ['league', 'player-search', debouncedTerm],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/player-search?q=${encodeURIComponent(debouncedTerm)}`,
        signal,
        LeaguePlayerSearchResponseSchema.parse,
      ),
    enabled: debouncedTerm.length >= 2,
    staleTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Extract a mentioned playoff year (e.g. "1998" -> "1997-98" or "2015-16") to search that season's bracket.
  const yearMatch = normalizedTerm.match(/\b(19[89]\d|20[0-2]\d)(?:-(\d{2}))?\b/);
  const targetBracketSeason = yearMatch
    ? yearMatch[2]
      ? `${yearMatch[1]}-${yearMatch[2]}`
      : Number(yearMatch[1]) >= 1984
        ? `${Number(yearMatch[1]) - 1}-${String(Number(yearMatch[1]) % 100).padStart(2, '0')}`
        : null
    : null;

  const leagueBracketQuery = useQuery({
    queryKey: ['league', 'bracket', targetBracketSeason ?? 'latest'],
    queryFn: ({ signal }) =>
      fetchLeague(
        `/api/league/bracket${targetBracketSeason ? `?season=${targetBracketSeason}` : ''}`,
        signal,
        LeagueBracketResponseSchema.parse,
      ),
    enabled: normalizedTerm.length >= 2,
    staleTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const bracketQuery = useQuery({
    queryKey: ['research', 'playoff-bracket'],
    queryFn: ({ signal }) =>
      fetchResearch('/api/games/bracket', signal, PlayoffBracketResponseSchema.parse),
    enabled: normalizedTerm.length >= 2 && !targetBracketSeason,
    staleTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Focus the field on open. Closing without a choice gives focus back to whatever opened the
  // overlay; choosing a result leaves focus to the destination page (its heading takes it).
  const leaving = useRef(false);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = '';
      if (!leaving.current) previous?.focus?.();
    };
  }, []);

  // Escape closes the dialog wherever focus is, such as after a tap beside the field.
  useLayoutEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [onClose]);

  const trimmed = normalizedTerm;
  const players: Option[] =
    debouncedTerm && debouncedTerm === trimmed
      ? (playerQuery.data?.players ?? []).slice(0, 6).map((player) => ({
          key: `player:${player.id}`,
          group: 'Players',
          title: player.fullName,
          meta: [player.team?.abbreviation ?? 'No current team', player.position]
            .filter(Boolean)
            .join(' · '),
          badge: player.fullName
            .split(/\s+/)
            .map((part) => part[0])
            .join('')
            .slice(0, 2)
            .toUpperCase(),
          face: playerFace(player.id, photos)?.src,
          to: `/players/${player.id}`,
        }))
      : [];
  const matchedTeams =
    trimmed.length >= 2
      ? (teamsQuery.data?.teams ?? [])
          .filter(
            (team) =>
              fold(team.name).includes(fold(trimmed)) ||
              team.abbreviation.toLowerCase() === trimmed.toLowerCase(),
          )
          .slice(0, 4)
      : [];
  const teams: Option[] = matchedTeams.flatMap((team, index) => [
    {
      key: `team:${team.id}`,
      group: 'Teams' as const,
      title: team.name,
      meta: `${team.abbreviation} · Team hub`,
      badge: team.abbreviation,
      team,
      to: `/teams/${team.id}`,
    },
    // The closest matches also offer the multi-season intelligence room directly.
    ...(index < 2
      ? [
          {
            key: `team-season:${team.id}`,
            group: 'Teams' as const,
            title: `${team.name} · season intelligence`,
            meta: 'All archived seasons: games, streaks, splits and season series',
            badge: team.abbreviation,
            team,
            to: `/teams/${team.id}/season`,
          },
        ]
      : []),
  ]);
  // Archived players across every NBA.com season (1983-84 on), plus 2023-24 Wikipedia fallback.
  const playerIds = new Set(players.map((p) => p.key.slice('player:'.length)));
  const leagueArchivePlayers: Option[] =
    debouncedTerm && debouncedTerm === trimmed
      ? (leaguePlayersQuery.data?.results ?? [])
          .filter((p) => !playerIds.has(p.playerId))
          .slice(0, 6)
          .map((p) => ({
            key: `archive-player:${p.playerId}`,
            group: 'Archive players' as const,
            title: p.name,
            meta: `${seasonDisplay(p.firstSeason)} to ${seasonDisplay(p.lastSeason)} · NBA.com archive`,
            badge: p.name
              .split(/\s+/)
              .map((part) => part[0])
              .join('')
              .slice(0, 2)
              .toUpperCase(),
            face: playerFace(p.playerId, photos)?.src,
            to: `/players/${p.playerId}/records`,
          }))
      : [];
  const seenArchiveIds = new Set([
    ...playerIds,
    ...leagueArchivePlayers.map((p) => p.key.slice('archive-player:'.length)),
  ]);
  const recordedArchivePlayers: Option[] =
    trimmed.length >= 3 && leagueArchivePlayers.length < 5
      ? (archiveQuery.data?.players ?? [])
          .filter(
            (p) =>
              !seenArchiveIds.has(p.playerId) && fold(p.name).includes(fold(trimmed)),
          )
          .slice(0, 5 - leagueArchivePlayers.length)
          .map((p) => ({
            key: `archive-player:${p.playerId}`,
            group: 'Archive players' as const,
            title: p.name,
            meta: `${p.teams.map((t) => t.abbreviation).join(' / ')} · 2023–24 recorded season`,
            badge: p.name
              .split(/\s+/)
              .map((part) => part[0])
              .join('')
              .slice(0, 2)
              .toUpperCase(),
            face: playerFace(p.playerId, photos)?.src,
            to: `/players/${p.playerId}/archive`,
          }))
      : [];
  // The next slate: every game before anything is typed, then the matched teams' own.
  const nextGames: Option[] = (overview.data?.games ?? [])
    .filter((g) =>
      trimmed
        ? matchedTeams.some((t) => t.id === g.home.id || t.id === g.away.id)
        : g.startTimeUtc,
    )
    .map((g) => ({
      key: `game:${g.gameId}`,
      group: 'Next games' as const,
      title: `${g.away.name} at ${g.home.name}`,
      meta: g.startTimeUtc ? localTime(g.startTimeUtc) : longDate(g.date),
      badge: g.home.abbreviation,
      team: g.home,
      to: `/games/${g.gameId}`,
    }));
  const archivePlayers = [...leagueArchivePlayers, ...recordedArchivePlayers];
  const combinedSeries = [
    ...(leagueBracketQuery.data?.series ?? []),
    ...(bracketQuery.data?.series ?? []).filter(
      (s) =>
        !(leagueBracketQuery.data?.series ?? []).some((ls) => ls.legacyId === s.id),
    ),
  ];
  const series: Option[] =
    trimmed.length >= 2 ? playoffOptions(combinedSeries, trimmed) : [];
  const tools = trimmed
    ? TOOLS.filter((option) => matches(option, trimmed)).slice(0, 8)
    : TOOLS.filter(
        (option) => option.key.startsWith('section:') || option.key === 'page:/my-nba',
      );
  const options = [
    ...players,
    ...archivePlayers,
    ...teams,
    ...nextGames,
    ...series,
    ...tools,
  ];
  const groups = (
    [
      'Players',
      'Archive players',
      'Teams',
      'Next games',
      'Playoff series',
      'Sections and tools',
    ] as const
  )
    .map((group) => ({
      group,
      items: options.filter((option) => option.group === group),
    }))
    .filter((entry) => entry.items.length > 0);

  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.key === highlight),
  );
  const active = options[activeIndex];
  const optionId = (option: Option) =>
    `${listId}-${option.key.replace(/[^a-z0-9-]/gi, '_')}`;

  const go = (option: Option | undefined) => {
    if (!option) return;
    leaving.current = true;
    onClose();
    void navigate(option.to);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!options.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = options[(activeIndex + delta + options.length) % options.length];
      if (next) setHighlight(next.key);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(active);
    } else if (event.key === 'Tab') {
      // The field is the dialog's only stop; results are reached with the arrow keys.
      event.preventDefault();
    }
  };

  const searching =
    trimmed.length >= 2 && (debouncedTerm !== trimmed || playerQuery.isFetching);

  return (
    <>
      <div className="search__head">
        <Icon name="search" size={20} />
        <input
          ref={inputRef}
          className="search__input"
          type="search"
          role="combobox"
          aria-label="Search players, teams and tools"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active ? optionId(active) : undefined}
          placeholder="Player, team or tool"
          autoComplete="off"
          spellCheck={false}
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setHighlight(null);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="btn btn--sm btn--quiet" onClick={onClose}>
          Esc
          <span className="sr-only">: close search</span>
        </button>
      </div>
      <div className="search__body">
        <div id={listId} role="listbox" aria-label="Search results">
          {groups.map(({ group, items }) => (
            <div key={group} role="group" aria-label={group} className="search__group">
              <div className="search__label" aria-hidden="true">
                {trimmed ? group : 'Jump to'}
              </div>
              {items.map((option) => (
                <div
                  key={option.key}
                  id={optionId(option)}
                  role="option"
                  aria-selected={option === active}
                  className="search__opt"
                  onPointerMove={() => {
                    if (highlight !== option.key) setHighlight(option.key);
                  }}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => go(option)}
                >
                  {option.face ? (
                    <img
                      className="search__badge search__badge--photo"
                      src={option.face}
                      alt=""
                      width={34}
                      height={34}
                      decoding="async"
                    />
                  ) : option.team ? (
                    <span
                      className="search__badge search__badge--logo"
                      aria-hidden="true"
                    >
                      <TeamLogo team={option.team} size={26} fallback="abbr" />
                    </span>
                  ) : (
                    <span className="search__badge" aria-hidden="true">
                      {option.badge}
                    </span>
                  )}
                  <span>
                    <span className="search__title">{option.title}</span>
                    <span className="search__meta">{option.meta}</span>
                  </span>
                  <span className="search__go" aria-hidden="true">
                    Open ↵
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="search__status" role="status" aria-live="polite">
          {searching
            ? 'Searching players…'
            : playerQuery.isError && debouncedTerm
              ? 'Player search is unavailable right now; teams and tools still work.'
              : trimmed.length >= 2 && !options.length
                ? `Nothing matches “${trimmed}”.`
                : trimmed.length === 1
                  ? 'Type at least 2 characters to search players.'
                  : ''}
        </p>
      </div>
      <div className="search__foot" aria-hidden="true">
        <span>↑ ↓ move</span>
        <span>↵ open</span>
        <span>Esc close</span>
      </div>
    </>
  );
}
