import { OutlookLink } from '../predictions/Entry';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useSearchParams } from '../../routing/useSearchParams';
import {
  CanonicalTeamIdSchema,
  LeagueSeasonLabelSchema,
  LeagueStandingsResponseSchema,
  TeamDetailResponseSchema,
  TeamDirectoryResponseSchema,
} from '@nba-performance-explorer/contracts';
import { fetchResearch, ResearchRequestError } from '../research/api';
import {
  QueryFeedback,
  ResearchShell,
  ResearchTable,
  SourceNote,
} from '../research/ResearchShell';
import styles from '../research/research.module.css';
import { SaveResearchButton } from '../my-nba/SaveResearchButton';
import { TeamArchivePanel } from '../wiki-archive/TeamArchivePanel';
import { LeagueTeamSections } from '../league/LeagueTeamSections';
import { TeamSeasonArchivePanel } from '../wiki-archive/TeamSeasonArchivePanel';
import { TeamSeasonGlance } from '../team-season/TeamSeasonGlance';
import { TeamLogo } from '../../ui/TeamLogo';
import { TeamNow } from '../current/TeamNow';
// The hosted build captures the identity-only API at build time. Records
// remain a separate dated snapshot and refresh independently.
const snapshot = import.meta.env.VITE_DIRECTORY
  ? JSON.parse(import.meta.env.VITE_DIRECTORY)
  : null;
const directory = snapshot
  ? TeamDirectoryResponseSchema.parse({
      teams: snapshot.teams,
      provenance: snapshot.provenance,
    })
  : undefined;
const savedRecords = import.meta.env.VITE_SAVED_RECORDS
  ? LeagueStandingsResponseSchema.parse(JSON.parse(import.meta.env.VITE_SAVED_RECORDS))
  : undefined;

export function TeamsPage() {
  const [params, setParams] = useSearchParams();
  const invalid =
    params.getAll('search').length > 1 ||
    [...params.keys()].some((k) => k !== 'search') ||
    (params.get('search')?.length ?? 0) > 80;
  const query = useQuery({
    queryKey: ['research', 'teams', params.toString()],
    queryFn: ({ signal }) =>
      fetchResearch(`/api/teams?${params}`, signal, (v) =>
        TeamDirectoryResponseSchema.parse(v),
      ),
    initialData: () => {
      if (invalid || !directory) return undefined;
      const term = (params.get('search') ?? '').trim().toLowerCase();
      return {
        ...directory,
        teams: directory.teams.filter((team) =>
          (team.name + ' ' + team.abbreviation).toLowerCase().includes(term),
        ),
      };
    },
    enabled: !invalid && !directory,
    retry: false,
    staleTime: 24 * 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  // Current records for the plates: optional decoration, the directory works without it.
  const records = useQuery({
    queryKey: ['league', 'standings', 'current'],
    initialData: () => savedRecords,
    initialDataUpdatedAt: 1,
    queryFn: ({ signal }) =>
      fetchResearch(
        '/api/league/standings/current',
        signal,
        LeagueStandingsResponseSchema.parse,
      ),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
  });
  const recordOf = new Map(
    records.data?.conferences.flatMap((c) => c.rows).map((r) => [r.team.id, r]),
  );
  return (
    <ResearchShell title="NBA teams">
      <p>
        Every current NBA team.{' '}
        {records.data
          ? `${records.data.provenance.mode === 'committed-snapshot' ? 'Archived standings · ' : ''}${records.data.season} regular season - ${records.data.provenance.coverage} ${records.data.provenance.retrievedAt ? 'Retrieved ' + new Date(records.data.provenance.retrievedAt).toLocaleString() : ''}${records.isError ? ' · Live update unavailable.' : ''}`
          : records.isError
            ? 'Current records unavailable. Open a team for season history.'
            : ''}
      </p>
      <form
        className={styles.controls}
        onSubmit={(e) => {
          e.preventDefault();
          const search = String(
            new FormData(e.currentTarget).get('search') ?? '',
          ).trim();
          setParams(search ? { search } : {});
        }}
      >
        <label>
          Team name or abbreviation
          <input
            name="search"
            defaultValue={params.get('search') ?? ''}
            maxLength={80}
          />
        </label>
        <button type="submit">Find teams</button>
        <button type="button" onClick={() => setParams({})}>
          Show all teams
        </button>
      </form>
      {invalid ? (
        <p role="alert">Invalid directory URL. Choose Show all teams to reset.</p>
      ) : (
        <QueryFeedback pending={query.isPending} failed={query.isError} />
      )}
      {query.data && (
        <>
          <SourceNote provenance={query.data.provenance} />
          {query.data.teams.length === 0 ? (
            <p role="status">No current teams match this search.</p>
          ) : (
            <ul className="teamwall">
              {query.data.teams.map((team, index) => (
                <li key={team.id}>
                  <Link
                    to={`/teams/${team.id}`}
                    className="teamwall__plate"
                    aria-label={`${team.name} team hub${
                      recordOf.get(team.id)
                        ? `, ${records.data?.season} record ${recordOf.get(team.id)!.wins}–${recordOf.get(team.id)!.losses}`
                        : ''
                    }`}
                  >
                    <TeamLogo
                      team={team}
                      size={62}
                      fallback="none"
                      priority={index < 15}
                      className="teamwall__logo"
                    />
                    <b>{team.abbreviation}</b>
                    <span>{team.name}</span>
                    {recordOf.get(team.id) ? (
                      <span className="teamwall__rec">
                        <i
                          aria-hidden="true"
                          style={{
                            transform: `scaleX(${recordOf.get(team.id)!.winPercentage ?? 0})`,
                          }}
                        />
                        {recordOf.get(team.id)!.wins}–{recordOf.get(team.id)!.losses}
                        <small> {records.data?.season}</small>
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {query.data.teams.length === 0 ? null : (
            <ResearchTable label="Team directory">
              <table>
                <caption>{query.data.teams.length} matching current teams</caption>
                <thead>
                  <tr>
                    <th scope="col">Team</th>
                    <th scope="col">Abbreviation</th>
                    <th scope="col">NBA team ID</th>
                  </tr>
                </thead>
                <tbody>
                  {query.data.teams.map((team) => (
                    <tr key={team.id}>
                      <th scope="row">
                        <Link to={`/teams/${team.id}`} className="withlogo">
                          <TeamLogo team={team} size={20} />
                          {team.name}
                        </Link>
                      </th>
                      <td>{team.abbreviation}</td>
                      <td>{team.sourceId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResearchTable>
          )}
        </>
      )}
    </ResearchShell>
  );
}
export function TeamDetailPage() {
  const { teamId } = useParams();
  const [params] = useSearchParams();
  const rawSeason = params.get('season');
  const selectedSeason =
    rawSeason && LeagueSeasonLabelSchema.safeParse(rawSeason).success
      ? rawSeason
      : null;
  const valid = CanonicalTeamIdSchema.safeParse(teamId).success;
  const query = useQuery({
    queryKey: ['research', 'team', teamId],
    initialData: () => {
      const team = directory?.teams.find((item) => item.id === teamId);
      return team && directory
        ? TeamDetailResponseSchema.parse({
            team,
            provenance: directory.provenance,
            availability: snapshot.availability,
          })
        : undefined;
    },
    queryFn: ({ signal }) =>
      fetchResearch(`/api/teams/${encodeURIComponent(teamId ?? '')}`, signal, (v) =>
        TeamDetailResponseSchema.parse(v),
      ),
    enabled: valid && !directory,
    retry: false,
    staleTime: 24 * 60 * 60_000,
    refetchOnWindowFocus: false,
  });
  return (
    <ResearchShell
      title={query.data?.team.name ?? 'Team identity'}
      backdrop={
        query.data ? (
          <span className="teamhead">
            <span className="teamghost">{query.data.team.abbreviation}</span>
            <TeamLogo
              team={query.data.team}
              size={136}
              fallback="none"
              priority
              className="teamhead__logo"
            />
          </span>
        ) : null
      }
    >
      <p>
        <Link to="/teams">Back to team directory</Link>
      </p>
      {!valid ? (
        <p role="alert">There is no NBA team at this address.</p>
      ) : query.error instanceof ResearchRequestError && query.error.status === 404 ? (
        <p role="alert">There is no NBA team at this address.</p>
      ) : (
        <QueryFeedback pending={query.isPending} failed={query.isError} />
      )}
      {query.data && (
        <>
          {/* A page opened on an earlier season stays in that season. */}
          <TeamNow teamId={query.data.team.id} season={selectedSeason} />
          <p>
            Short name: {query.data.team.abbreviation}
            <OutlookLink season={selectedSeason} team={query.data.team.abbreviation} />
          </p>
          <SourceNote provenance={query.data.provenance} />
          <SaveResearchButton
            kind="team"
            label={
              selectedSeason
                ? `${query.data.team.name} (${selectedSeason})`
                : query.data.team.name
            }
            path={`/teams/${query.data.team.id}${selectedSeason ? `?season=${selectedSeason}` : ''}`}
          />
          <Link
            to={`/teams/${query.data.team.id}/season${selectedSeason ? `?season=${selectedSeason}` : ''}`}
            className="intel-cta"
          >
            <span className="intel-cta__kicker">
              {selectedSeason
                ? `${selectedSeason.replace('-', '–')} season · all archived seasons`
                : 'All archived seasons since 1983–84'}
            </span>
            <b>Season intelligence</b>
            <TeamSeasonGlance
              team={query.data.team.id}
              {...(selectedSeason ? { season: selectedSeason } : {})}
            />
            <span className="intel-cta__blurb">
              Game-by-game timeline, streaks, rest and margin splits, and the season
              series against every opponent.
            </span>
          </Link>
          <LeagueTeamSections teamId={query.data.team.id} />
          <TeamArchivePanel team={query.data.team} />
          <TeamSeasonArchivePanel team={query.data.team} />
        </>
      )}
    </ResearchShell>
  );
}
