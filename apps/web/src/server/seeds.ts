import type { Participant } from "@tournamentarc/db";
import {
  setSeedsInput,
  shuffleSeedsInput,
  type SetSeedsInput,
  type ShuffleSeedsInput,
} from "@tournamentarc/shared";
import { RuleViolationError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";

// Seeding happens once for the whole Tournament, while it's in Draft (spec §3.1). Which Pool a
// Participant lands in follows from their Seed, so moving someone to another Pool is a Seed change.
// Seeds don't change the Stage checks, which only depend on how many Participants there are.

/**
 * Admin only, while in Draft. Gives the full Seed order: every Participant in the Tournament, once
 * each, top Seed first. They get Seeds 1, 2, 3… in that order. Returns them in Seed order.
 */
export async function setSeeds(db: Db, actingUserId: string, input: SetSeedsInput): Promise<Participant[]> {
  const { tournamentId, participantIds } = parseInput(setSeedsInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    const participants = await tx.participant.findMany({ where: { tournamentId }, select: { id: true } });
    const given = new Set(participantIds);
    if (participants.length !== given.size || participants.some((p) => !given.has(p.id))) {
      throw new RuleViolationError(
        "SEEDS_INCOMPLETE",
        "The Seed order has to list every Participant in the Tournament exactly once",
      );
    }

    return writeSeeds(tx, tournamentId, participantIds);
  });
}

/**
 * Admin only, while in Draft. The shuffle helper: gives every Participant a Seed in a random order.
 * The Admin can adjust it afterwards with Set Seeds. `random` returns a number in [0, 1), like
 * Math.random, which is the default.
 */
export async function shuffleSeeds(
  db: Db,
  actingUserId: string,
  input: ShuffleSeedsInput,
  random: () => number = Math.random,
): Promise<Participant[]> {
  const { tournamentId } = parseInput(shuffleSeedsInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    const participants = await tx.participant.findMany({
      where: { tournamentId },
      select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return writeSeeds(
      tx,
      tournamentId,
      shuffle(
        participants.map((p) => p.id),
        random,
      ),
    );
  });
}

/** Fisher–Yates: every order is equally likely when `random` is uniform. */
function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/**
 * Renumbers the seeded Participants 1, 2, 3… in their current order, closing any gap left by ones
 * that were removed. Unseeded Participants stay unseeded. The caller has locked the Tournament and
 * checked it's in Draft.
 */
export async function closeSeedGaps(tx: Tx, tournamentId: string): Promise<void> {
  const seeded = await tx.participant.findMany({
    where: { tournamentId, seed: { not: null } },
    select: { id: true, seed: true },
    orderBy: [{ seed: "asc" }, { id: "asc" }],
  });
  if (seeded.every((p, i) => p.seed === i + 1)) return;
  await writeSeeds(
    tx,
    tournamentId,
    seeded.map((p) => p.id),
  );
}

/**
 * Gives `participantIds` Seeds 1, 2, 3… in order, and leaves any other Participant in the Tournament
 * without one.
 */
async function writeSeeds(tx: Tx, tournamentId: string, participantIds: string[]): Promise<Participant[]> {
  // The unique index on (Tournament, Seed) is checked row by row, so a reorder could collide with a
  // Seed that's about to move. Clearing them first avoids that.
  await tx.participant.updateMany({ where: { tournamentId }, data: { seed: null } });
  await tx.$executeRaw`
    UPDATE "Participant" AS p SET seed = s.seed, "updatedAt" = now()
    FROM unnest(${participantIds}::text[]) WITH ORDINALITY AS s(id, seed)
    WHERE p.id = s.id AND p."tournamentId" = ${tournamentId}`;

  return tx.participant.findMany({ where: { tournamentId }, orderBy: { seed: "asc" } });
}
