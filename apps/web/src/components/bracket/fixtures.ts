import {
  applyDqFromTournament,
  reportResult,
  startStage,
  tournamentLayout,
  type Format,
  type MatchPosition,
  type MatchState,
  type Progression,
  type ReportedResult,
  type RunningTournament,
  type StageDefinition,
  type TournamentLayout,
} from "@tournamentarc/bracket-engine";
import { positionKey } from "./section";
import type { BracketData, BracketParticipant } from "./types";

// Test fixtures: real engine layouts and Match states, built and played through the engine, so the
// Bracket's tests see exactly what a page read would hand it. No database.

const names = [
  "Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel",
  "Ironwood", "Juniper", "Kapok", "Larch", "Maple", "Nutmeg", "Oak", "Pine",
]; // prettier-ignore

/** The Entry Name fixtures give Seed `seed`. */
export const entryName = (seed: number) => names[seed - 1] ?? `Entry ${seed}`;

export function layoutFor(format: Format, participants: number, stages: StageDefinition[]): TournamentLayout {
  const result = tournamentLayout({
    format,
    seeds: Array.from({ length: participants }, (_, i) => i + 1),
    stages,
  });
  if (result.status !== "ok") throw new Error(result.blocked.map((p) => p.message).join(" "));
  return result.layout;
}

export const oneStage = (firstTo = 2): StageDefinition[] => [{ cut: null, pools: 1, firstTo }];

export const W = (round: number, position: number): MatchPosition => ({ side: "winners", round, position });
export const L = (round: number, position: number): MatchPosition => ({ side: "losers", round, position });
export const GF: MatchPosition = { side: "grandFinals", round: 1, position: 1 };
export const RESET: MatchPosition = { side: "grandFinals", round: 2, position: 1 };

/** A Tournament played through the engine, step by step. */
export class Played {
  matches: MatchState[] = [];
  private readonly t: RunningTournament;

  constructor(
    readonly layout: TournamentLayout,
    options: { reset?: boolean; dqFromTournament?: number[] } = {},
  ) {
    this.t = { layout, reset: options.reset ?? true, dqFromTournament: options.dqFromTournament ?? [] };
  }

  private apply(p: Progression): this {
    if (p.status !== "ok") throw new Error(p.message);
    this.matches = p.matches;
    return this;
  }

  private state(position: MatchPosition): MatchState {
    const m = this.matches.find((s) => positionKey(s.position) === positionKey(position));
    if (!m) throw new Error(`${positionKey(position)} doesn't exist`);
    return m;
  }

  start(stage = 1): this {
    return this.apply(startStage(this.t, this.matches, stage));
  }

  report(position: MatchPosition, reported: ReportedResult): this {
    return this.apply(reportResult(this.t, this.matches, position, reported));
  }

  /** Participant A or B wins with a Score of First To–`loserGames`. */
  win(position: MatchPosition, who: "A" | "B", loserGames = 0): this {
    const { firstTo } = this.state(position);
    return this.report(position, {
      outcome: "played",
      scoreA: who === "A" ? firstTo : loserGames,
      scoreB: who === "B" ? firstTo : loserGames,
    });
  }

  /** DQs Participant A or B from this Match. */
  dq(position: MatchPosition, who: "A" | "B"): this {
    const m = this.state(position);
    return this.report(position, { outcome: "dq", dq: (who === "A" ? m.participantA : m.participantB)! });
  }

  /** An Organizer calls the Match: it becomes In Progress. */
  call(position: MatchPosition): this {
    this.matches = this.matches.map((m) =>
      positionKey(m.position) === positionKey(position) ? { ...m, status: "inProgress" } : m,
    );
    return this;
  }

  /** DQs a Participant from the Tournament. */
  dqFromTournament(seed: number): this {
    this.t.dqFromTournament = [...this.t.dqFromTournament, seed];
    return this.apply(applyDqFromTournament(this.t, this.matches));
  }

  data(stageNames?: string[]): BracketData {
    return bracketData(this.layout, {
      matches: this.matches,
      reset: this.t.reset,
      dqFromTournament: this.t.dqFromTournament,
      stageNames,
    });
  }
}

export function bracketData(
  layout: TournamentLayout,
  options: {
    matches?: MatchState[];
    reset?: boolean;
    dqFromTournament?: readonly number[];
    stageNames?: string[];
    /**
     * 0 (Off) unless given, so tests find Matches by their numbered names ("Winners Bracket Round 2
     * Match 1") whatever the Bracket's size. Named Rounds have their own tests.
     */
    nameRoundsFrom?: number;
  } = {},
): BracketData {
  const dq = new Set(options.dqFromTournament ?? []);
  const participants: BracketParticipant[] = Array.from(
    { length: layout.bracket.participantCount },
    (_, i) => ({
      seed: i + 1,
      entryName: entryName(i + 1),
      dqFromTournament: dq.has(i + 1),
    }),
  );
  return {
    layout,
    matches: options.matches ?? [],
    participants,
    reset: options.reset ?? true,
    stageNames: options.stageNames,
    nameRoundsFrom: options.nameRoundsFrom ?? 0,
  };
}
