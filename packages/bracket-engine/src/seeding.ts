/**
 * Smallest power of two that fits `participantCount`. Empty slots become byes.
 */
export function bracketSize(participantCount: number): number {
  if (!Number.isInteger(participantCount) || participantCount < 2) {
    throw new RangeError(`A bracket needs at least 2 participants, got ${participantCount}`);
  }
  return 2 ** Math.ceil(Math.log2(participantCount));
}

/**
 * Seed numbers in bracket-slot order for a bracket of `size` slots, so that
 * top seeds can only meet in later rounds. Consecutive pairs are first-round matches.
 *
 * Example for 8: [1, 8, 4, 5, 2, 7, 3, 6] means 1v8, 4v5, 2v7, 3v6.
 */
export function standardSeedOrder(size: number): number[] {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
    throw new RangeError(`Bracket size must be a power of two >= 2, got ${size}`);
  }

  let order = [1, 2];
  while (order.length < size) {
    const sum = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, sum - seed]);
  }
  return order;
}
