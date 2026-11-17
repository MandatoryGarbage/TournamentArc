import { bracketSize, standardSeedOrder } from "@tournamentarc/bracket-engine";

export default function HomePage() {
  // Placeholder that proves the web app can use the bracket engine package.
  const order = standardSeedOrder(bracketSize(8));
  const firstRound = Array.from({ length: order.length / 2 }, (_, i) => [order[2 * i], order[2 * i + 1]]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-4xl font-bold tracking-tight">TournamentArc</h1>
      <p className="mt-3 text-zinc-600">Run bracketed competitions with live-updating brackets.</p>

      <h2 className="mt-10 text-sm font-semibold uppercase tracking-wide text-zinc-500">
        Sample first round (8 seeds)
      </h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {firstRound.map(([a, b]) => (
          <li key={`${a}-${b}`} className="rounded-md border border-zinc-200 bg-white px-4 py-2">
            Seed {a} vs Seed {b}
          </li>
        ))}
      </ul>
    </main>
  );
}
