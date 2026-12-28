/** A copy of a record without some of its fields. */
export function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]) {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}
