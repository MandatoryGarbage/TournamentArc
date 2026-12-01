import { describe, expect, it } from "vitest";
import { poolsForOrder } from "@/app/t/[tournament]/manage/setup/seeds/pools";
import { previewBracket } from "./preview";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { setupPage } from "./setup-page";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";

// The Seeds section shows each Participant's Stage 1 Pool from the engine layout before saving. After
// saving, it has to match Preview Bracket.
describe("Seeds section Pools", () => {
  it.each(["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"] as const)(
    "match Preview Bracket after saving (%s)",
    async (format) => {
      const { tournament, admin } = await setUpTournament({ format });
      const participants = await enterParticipants(tournament.id, 11);
      await defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [
          { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
          { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
        ],
      });
      const order = participants.map((p) => p.id).reverse();
      await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: order });

      const setup = await setupPage(db, admin.id, { tournamentId: tournament.id });
      const shown = poolsForOrder(
        setup,
        setup.participants.map((p) => p.participantId),
      );
      const preview = await previewBracket(db, admin.id, { tournamentId: tournament.id });
      if (preview.status !== "ok") throw new Error("blocked");

      const previewed = new Map<string, number>();
      preview.stages[0]!.pools.forEach((pool, i) => {
        for (const p of pool.participantsInPool!) previewed.set(p.participantId, i + 1);
      });
      expect(shown).toEqual(previewed);
      expect(shown?.size).toBe(11);
    },
  );
});
