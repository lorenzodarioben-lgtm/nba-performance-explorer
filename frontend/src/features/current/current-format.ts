import type { CurrentChange, CurrentFeed } from '@nba-performance-explorer/contracts';

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, options);
const HOUR = 3600_000;

/** A time in the reader's zone, with the day once it is not today. */
export function localTime(iso: string, now = Date.now()) {
  const date = new Date(iso);
  const time = format({ hour: 'numeric', minute: '2-digit' }).format(date);
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${format({ weekday: 'short' }).format(date)} ${time}`;
}
export const localDay = (iso: string) =>
  format({ weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(iso));
/** The same day written out, in pieces that should each stay on one line. */
export const slateDay = (iso: string) =>
  format({ weekday: 'long', month: 'long', day: 'numeric' })
    .format(new Date(iso))
    .split(/(?<=,) /);

/** How long until tip-off, in the two largest units; null once it has passed. */
export function untilTip(iso: string, now = Date.now()) {
  const minutes = Math.ceil((Date.parse(iso) - now) / 60_000);
  if (minutes <= 0) return null;
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  const days = Math.floor(hours / 24);
  return `in ${days} day${days > 1 ? 's' : ''}${hours % 24 ? ` ${hours % 24} h` : ''}`;
}

/** The age of an answer in words, only when it is old enough to matter. */
export function feedAge(feed: CurrentFeed, now = Date.now()) {
  if (feed.state === 'off') return 'Not collected here';
  if (!feed.checkedAt) return 'Not received yet';
  if (feed.state !== 'stale') return null;
  const hours = (now - Date.parse(feed.checkedAt)) / HOUR;
  return hours < 2
    ? `Last checked ${Math.round(hours * 60)} min ago`
    : hours < 48
      ? `Last checked ${Math.round(hours)} h ago`
      : `Last checked ${Math.round(hours / 24)} days ago`;
}

/** A schedule change carries dates or instants; show either in the reader's terms. */
const when = (value: string) =>
  /T/.test(value)
    ? format({
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(value))
    : /^\d{4}-/.test(value)
      ? format({ weekday: 'short', month: 'short', day: 'numeric' }).format(
          new Date(`${value}T12:00:00`),
        )
      : value;

/** One change as a headline and what it was before. */
export function changeText(c: CurrentChange): { main: string; was: string | null } {
  if (c.kind === 'schedule')
    return /^\d{4}-/.test(c.to)
      ? { main: `Moved to ${when(c.to)}`, was: c.from ? `was ${when(c.from)}` : null }
      : { main: c.to, was: c.from ? `was ${when(c.from)}` : null };
  if (c.kind === 'starters')
    return c.player
      ? {
          main: `${c.player.name} ${c.to.startsWith('Confirmed') ? 'starts' : 'projected to start'}`,
          was: c.from ? c.from.replace('Replaces', 'for') : null,
        }
      : {
          main: `${c.team?.abbreviation ?? ''} ${c.to.toLowerCase()}`.trim(),
          was: null,
        };
  const name = c.player?.name ?? 'A player';
  const to: Record<string, string> = {
    Out: 'is out',
    Doubtful: 'is doubtful',
    Questionable: 'is questionable',
    Probable: 'is probable',
    Available: 'is available',
    'Off the report': 'is off the injury report',
  };
  return {
    main: `${name} ${to[c.to] ?? c.to.toLowerCase()}`,
    was: c.from ? `was ${c.from.toLowerCase()}` : null,
  };
}
export const changeTime = (c: CurrentChange) => c.publishedAt ?? c.observedAt;

/** The league writes "Injury/Illness - Left Ankle; Soreness"; the first half is always the same. */
export const plainReason = (reason: string | null) =>
  reason
    ?.replace(/^Injury\/Illness\s*-\s*/i, '')
    .replace(/\s*;\s*/g, ', ')
    .replace(/^N\/A,?\s*/i, '') || null;
/** The last part of a name, keeping a suffix: "Jaren Jackson Jr." gives "Jackson Jr.". */
export function surname(name: string) {
  const parts = name.trim().split(/\s+/);
  const suffix = /^(jr\.?|sr\.?|i{1,3}|iv|v)$/i.test(parts.at(-1)!) ? 2 : 1;
  return parts.length > suffix ? parts.slice(-suffix).join(' ') : name;
}
