// The league dates its games and stamps its files in US Eastern time.
const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** An instant as Eastern wall time, `YYYY-MM-DDTHH:mm:ss`. */
export function easternWall(ms: number) {
  const p = Object.fromEntries(PARTS.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
export const easternDate = (ms: number) => easternWall(ms).slice(0, 10);

/** Eastern wall time (`YYYY-MM-DDTHH:mm[:ss]`) as an instant, across daylight saving. */
export function easternInstant(wall: string): number {
  const asUtc = Date.parse(`${wall.length === 16 ? `${wall}:00` : wall}Z`);
  if (!Number.isFinite(asUtc)) return Number.NaN;
  let guess = asUtc;
  for (let i = 0; i < 2; i++) guess += asUtc - Date.parse(`${easternWall(guess)}Z`);
  return guess;
}
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
