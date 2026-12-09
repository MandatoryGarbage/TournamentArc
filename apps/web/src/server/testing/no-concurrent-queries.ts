// Fails the run if node-postgres warns that a query was sent on a connection that was still busy.
// That happens when queries overlap on a transaction client: a `Promise.all` on `tx` (use
// `inSequence` from @tournamentarc/db), or an `include`/`select` of several relations, which Prisma
// loads at once unless the query sets `relationLoadStrategy: "join"`. Without this the warning is only a line of output,
// and in pg 9 the same code stops working.
process.on("warning", (warning) => {
  if (
    warning.name === "DeprecationWarning" &&
    warning.message.includes("client is already executing a query")
  ) {
    throw new Error(`Concurrent queries on one pg client: ${warning.message}`, { cause: warning });
  }
});
