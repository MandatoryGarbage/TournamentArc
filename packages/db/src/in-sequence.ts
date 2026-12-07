/**
 * Runs the given queries one after another and returns their results in the same order, like
 * `Promise.all` but without overlapping them.
 *
 * Use this, not `Promise.all`, for queries on a transaction client (`tx` inside
 * `db.$transaction(async (tx) => ...)`, or a `Tx` parameter). A transaction holds a single pg
 * connection, and node-postgres deprecates (and in pg 9 will drop) sending a second query on a
 * connection that's still running one. `Promise.all` is fine on the top-level client, which
 * hands each query its own pooled connection.
 */
export async function inSequence<const T extends readonly (() => PromiseLike<unknown>)[]>(
  ...queries: T
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query());
  return results as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
