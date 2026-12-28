const tau = 2 * Math.PI;
export type Seat = { x: number; y: number; angle: number; order: number; row: number };
const cache = new Map<number, Seat[]>();
// Nested, rounded grandstands. Split by polar sector before sorting so the
// fraction reads as a continuous bank of light right across all three decks.
export function seats(total: number) {
  const existing = cache.get(total);
  if (existing) return existing;
  const rows = Math.max(3, Math.round(32 * Math.sqrt(total / 10000)));
  const result: Seat[] = [];
  const perimeter = (r: number) => 4 * (232 + 74) + tau * r;
  const radii = Array.from(
    { length: rows },
    (_, i) =>
      78 +
      (i * 142) / (rows - 1) +
      (i >= rows * 0.31 ? 14 : 0) +
      (i >= rows * 0.66 ? 12 : 0),
  );
  const sum = radii.reduce((a, r) => a + perimeter(r), 0);
  let used = 0;
  radii.forEach((r, row) => {
    used += perimeter(r);
    const count = Math.round((total * used) / sum) - result.length;
    const quarter = perimeter(r) / 4;
    for (let j = 0; j < count; j++) {
      const index = ((j + 0.5) * 4) / count;
      const q = Math.floor(index),
        u = index - q;
      // Fan aisles and a double-width tunnel every fourth block.
      const slice = Math.min(7.99999, (q % 2 ? 1 - u : u) * 8);
      const block = Math.floor(slice),
        width = block % 4 === 0 ? 0.13 : 0.046;
      const d =
        ((block +
          width +
          (slice - block) * (1 - width - (block % 4 === 3 ? 0.13 : 0.046))) *
          quarter) /
        8;
      const a = Math.max(0, Math.min(Math.PI / 2, (d - 232) / r));
      const x = Math.min(d, 232) + r * Math.sin(a),
        y = 74 + r * Math.cos(a) - Math.max(0, d - 232 - (r * Math.PI) / 2);
      const sx = q < 2 ? 1 : -1,
        sy = q === 0 || q === 3 ? -1 : 1;
      result.push({
        x: x * sx,
        y: y * sy,
        angle: -sx * sy * a,
        order: Math.atan2(x * sx, -y * sy) + tau * (q > 1 ? 1 : 0),
        row,
      });
    }
  });
  result.sort((a, b) => a.order - b.order);
  if (cache.size > 2) cache.clear();
  cache.set(total, result);
  return result;
}
