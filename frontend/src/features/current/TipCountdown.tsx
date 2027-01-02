import { useEffect, useState } from 'react';
import { localTime, untilTip } from './current-format';

/** The tip-off time where the score will be, in the reader's own zone. */
export function TipCountdown({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
    .formatToParts(new Date(at))
    .find((p) => p.type === 'timeZoneName')?.value;
  return (
    <p className="matchup__tip">
      <time dateTime={at}>{localTime(at, Date.parse(at))}</time>
      <span>
        {zone} · {untilTip(at, now) ?? 'Status unconfirmed'}
      </span>
    </p>
  );
}
