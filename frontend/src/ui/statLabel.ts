// Plain names for the statistic keys the data contracts use. A key that needs no special
// wording is split at its capitals: "pointsPerGame" reads "Points per game".
const NAMES: Record<string, string> = {
  plusMinus: 'Plus/minus',
  threesMade: '3-pointers made',
  threesAttempted: '3-pointers attempted',
  threePointersMade: '3-pointers made',
  threePointersAttempted: '3-pointers attempted',
  threePointPercentage: '3-point percentage',
  threePercentage: '3-point percentage',
  threeAttemptRate: '3-point attempt rate',
  threePointAttemptRate: '3-point attempt rate',
  trueShooting: 'True shooting',
  effectiveFieldGoal: 'Effective field goal',
  personalFouls: 'Fouls',
};
const CODES: Record<string, string> = {
  PTS: 'Points',
  REB: 'Rebounds',
  AST: 'Assists',
};

export const statLabel = (key: string) => {
  const known = NAMES[key] ?? CODES[key];
  if (known) return known;
  const words = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A whole count stays whole ("27,068"); anything else keeps two decimals. */
export const statValue = (value: number) =>
  Number.isInteger(value)
    ? value.toLocaleString('en-US')
    : value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

/** "13 October 2026", from a machine timestamp. */
export const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
