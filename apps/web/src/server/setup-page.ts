import { checkStages, type StageProblem } from "@tournamentarc/bracket-engine";
import type { Format, NameRoundsFrom, Role, TournamentStatus } from "@tournamentarc/db";
import { setupPageInput, type SetupPageInput } from "@tournamentarc/shared";
import { lockTournament, parseInput, type Db } from "./operation";
import { storedStages, toEngineFormat } from "./stage-checks";

// The setup dashboard's read (ui-core spec §5.2): the Tournament's settings, its Participants, Stages
// and Staff as stored, and the readiness checklist worked out from them.

export interface SetupStage {
  stageId: string;
  /** From 1, in play order. */
  number: number;
  name: string;
  slug: string;
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  firstToOverrides: { top: number; firstTo: number }[];
}

export interface SetupParticipant {
  participantId: string;
  playerId: string;
  entryName: string;
  seed: number | null;
}

export interface SetupStaff {
  userId: string;
  name: string;
  role: Role;
}

/** What the always-visible readiness checklist shows. Re-derived from stored state on every read. */
export interface ReadinessChecklist {
  participantCount: number;
  /** How many Participants have a Seed. Seeds are complete when this equals `participantCount`. */
  seededCount: number;
  stageCount: number;
  /** Blocking problems from the Stage checks (core spec §4.1). With no Stages, `noStages`. Disable Start. */
  blocked: StageProblem[];
  /** Warnings from the Stage checks, accepted at Start. */
  warnings: StageProblem[];
  /** At least 2 Participants, the engine's own minimum. */
  hasEnoughParticipants: boolean;
  /** Stages are defined and have no blocking problem. */
  stagesValid: boolean;
  /** Every Participant has a Seed, and there's at least one. */
  seedsComplete: boolean;
  /** Everything blocking is clear: Start Stage 1 may be offered. Warnings don't count. */
  ready: boolean;
}

export interface SetupPage {
  tournamentId: string;
  name: string;
  slug: string;
  title: { titleId: string; name: string };
  /** The fixed list of Titles, for the Settings picker. */
  titles: { titleId: string; name: string }[];
  format: Format;
  grandFinalsReset: boolean;
  nameRoundsFrom: NameRoundsFrom;
  status: TournamentStatus;
  published: boolean;
  participants: SetupParticipant[];
  stages: SetupStage[];
  staff: SetupStaff[];
  checklist: ReadinessChecklist;
}

/**
 * Admin only, read-only. Everything the setup dashboard shows, from one transaction so the
 * checklist always matches the sections. Reruns the Stage checks (core spec §4.1) against what's
 * stored, so it reflects the latest saved Participants, Stages, Seeds and Format.
 */
export async function setupPage(db: Db, actingUserId: string, input: SetupPageInput): Promise<SetupPage> {
  const { tournamentId } = parseInput(setupPageInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const [tournament, titles, participants, stages, roles, stored] = await Promise.all([
      tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, include: { title: true } }),
      tx.title.findMany({ select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
      tx.participant.findMany({
        where: { tournamentId },
        select: { id: true, playerId: true, entryName: true, seed: true },
      }),
      tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        include: { firstToOverrides: { select: { top: true, firstTo: true }, orderBy: { top: "asc" } } },
      }),
      tx.tournamentRole.findMany({
        where: { tournamentId },
        select: { userId: true, role: true, user: { select: { name: true } } },
        orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
      }),
      storedStages(tx, tournamentId),
    ]);

    const participantCount = participants.length;
    const seededCount = participants.filter((p) => p.seed !== null).length;
    const check =
      stored.input.stages.length === 0
        ? null
        : checkStages({
            seeds: stored.input.seeds,
            stages: stored.input.stages,
            format: toEngineFormat(tournament.format),
          });
    const blocked: StageProblem[] = check
      ? check.blocked
      : [{ code: "noStages", message: "Define at least one Stage" }];
    const stagesValid = check !== null && check.blocked.length === 0;
    const seedsComplete = participantCount > 0 && seededCount === participantCount;
    const hasEnoughParticipants = participantCount >= 2;

    return {
      tournamentId,
      name: tournament.name,
      slug: tournament.slug,
      title: { titleId: tournament.title.id, name: tournament.title.name },
      titles: titles.map((t) => ({ titleId: t.id, name: t.name })),
      format: tournament.format,
      grandFinalsReset: tournament.grandFinalsReset,
      nameRoundsFrom: tournament.nameRoundsFrom,
      status: tournament.status,
      published: tournament.published,
      participants: participants
        .map((p) => ({ participantId: p.id, playerId: p.playerId, entryName: p.entryName, seed: p.seed }))
        .sort(
          (a, b) => (a.seed ?? Infinity) - (b.seed ?? Infinity) || a.entryName.localeCompare(b.entryName),
        ),
      stages: stages.map((s, i) => ({
        stageId: s.id,
        number: i + 1,
        name: s.name,
        slug: s.slug,
        cut: s.cut,
        poolCount: s.poolCount,
        defaultFirstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
      })),
      staff: roles.map((r) => ({ userId: r.userId, name: r.user.name, role: r.role })),
      checklist: {
        participantCount,
        seededCount,
        stageCount: stages.length,
        blocked,
        warnings: check?.warnings ?? [],
        hasEnoughParticipants,
        stagesValid,
        seedsComplete,
        ready: hasEnoughParticipants && stagesValid && seedsComplete,
      },
    };
  });
}
