import type { AvailabilityStatus } from '@nba-performance-explorer/contracts';

const LABEL: Record<AvailabilityStatus, string> = {
  out: 'Out',
  doubtful: 'Doubtful',
  questionable: 'Questionable',
  probable: 'Probable',
  available: 'Available',
};
/** How much of the ring is filled: the more, the likelier the player is to play. */
const FILL: Record<AvailabilityStatus, number> = {
  out: 0,
  doubtful: 0.25,
  questionable: 0.5,
  probable: 0.75,
  available: 1,
};

/** The report's own word, with a ring that fills from out to available. */
export function StatusMark({ status }: { status: AvailabilityStatus }) {
  const r = 3;
  const around = 2 * Math.PI * r;
  return (
    <span className={`status status--${status}`}>
      <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
        <circle
          cx="7"
          cy="7"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        {status === 'out' ? (
          <path d="M3 11 11 3" stroke="currentColor" strokeWidth="1.5" />
        ) : (
          <circle
            cx="7"
            cy="7"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={2 * r}
            strokeDasharray={`${around * FILL[status]} ${around}`}
            transform="rotate(-90 7 7)"
          />
        )}
      </svg>
      {LABEL[status]}
    </span>
  );
}
