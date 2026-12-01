/** Moves `id` to Seed number `seed` (from 1, clamped to the list), shifting the others. */
export function moveToSeed(ids: readonly string[], id: string, seed: number): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return [...ids];
  const to = Math.min(Math.max(Math.trunc(seed), 1), ids.length) - 1;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
