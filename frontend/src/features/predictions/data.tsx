import { teamId, url, useBase, pct, name, number, color } from './forecast';
import { useState, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { TeamLogo } from '../../ui/TeamLogo';
import { useSearchParams } from '../../routing/useSearchParams';

export function Logo({ t, size = 28 }: { t: string; size?: number }) {
  return <TeamLogo team={{ id: teamId(t), abbreviation: t }} size={size} />;
}
export function Jump({
  view,
  children,
  fields = {},
  className = '',
  toTeam,
}: {
  view: string;
  children: ReactNode;
  fields?: Record<string, string>;
  className?: string;
  toTeam?: string;
}) {
  const { s, team } = useBase();
  return (
    <Link className={className} to={url(view, toTeam ?? team, s.snapshot, fields)}>
      {children}
    </Link>
  );
}
export function Retry({
  query,
  label,
}: {
  query: { refetch: () => unknown; isError: boolean; isPending: boolean };
  label: string;
}) {
  return query.isError ? (
    <div className="pr-note" role="alert">
      {label} unavailable. <button onClick={() => query.refetch()}>Try again</button>
    </div>
  ) : query.isPending ? (
    <p role="status">Loading {label.toLowerCase()}…</p>
  ) : null;
}
export function TeamPicker({ children }: { children?: ReactNode }) {
  const { s, team, order, season } = useBase();
  const dialog = useRef<HTMLDialogElement>(null);
  const [filter, set] = useState('');
  const [open, toggle] = useState(false);
  const [, update] = useSearchParams();
  const teams = order.filter((t) =>
    (name(t) + ' ' + t).toLowerCase().includes(filter.toLowerCase().trim()),
  );
  function select(t: string) {
    dialog.current?.close();
    update((q) => {
      q.set('team', t);
      for (const key of [
        'player',
        'other',
        'target',
        'game',
        'job',
        'games',
        'round',
        'series',
      ])
        q.delete(key);
      return q;
    });
  }
  return (
    <>
      <button
        className="pr-picker"
        onClick={() => {
          set('');
          toggle(true);
          dialog.current?.showModal();
        }}
      >
        {children ?? (
          <>
            <Logo t={team} />
            {name(team)} <span>⌄</span>
          </>
        )}
      </button>
      <dialog
        className="pr-dialog"
        ref={dialog}
        onClose={(e) => {
          if (!e.currentTarget.open) toggle(false);
        }}
        aria-label="Choose team"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {open && (
          <div>
            <div className="pr-flex">
              <h2>Title chances</h2>
              <button aria-label="Close" onClick={() => dialog.current?.close()}>
                ×
              </button>
            </div>
            <input
              autoFocus
              type="search"
              placeholder="Find a team"
              aria-label="Find a team"
              value={filter}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  teams.length === 1
                ) {
                  // Focus returns to the opener. Avoid activating it again on Enter.
                  e.preventDefault();
                  select(teams[0]!);
                }
              }}
            />
            <div className="pr-micro">Titles in {number(s.paths)} paths</div>
            <div className="pr-list">
              {teams.map((t) => (
                <button key={t} aria-pressed={team === t} onClick={() => select(t)}>
                  <Logo t={t} />
                  <b>{name(t)}</b>
                  <small>{season?.titles ? number(season.titles[t]!) : '–'}</small>
                  <strong style={{ color: color(t) }}>
                    {season ? pct(season.teams[t]!.title) : '–'}
                  </strong>
                </button>
              ))}
              {!teams.length && <p>No matching teams.</p>}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
