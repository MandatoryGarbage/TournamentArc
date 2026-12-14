import {
  bracketSize,
  checkStages,
  overrideCoverage,
  roundName,
  tournamentLayout,
  validCuts,
  type Format,
  type StageDefinition,
  type StageLayout,
  type StageProblem,
  type ValidCut,
} from "@tournamentarc/bracket-engine";
import type { SetupPage } from "@/server/setup-page";

// The Stages editor's draft: what the Admin has typed, the live checks on it, and the text shown
// next to each field. Everything here is pure, so it's tested without rendering.

export interface OverrideDraft {
  key: string;
  top: string;
  firstTo: string;
}

export interface StageDraft {
  key: string;
  name: string;
  /** A number, or empty on the last Stage. */
  cut: string;
  pools: string;
  firstTo: string;
  overrides: OverrideDraft[];
}

export const engineFormat = (format: NonNullable<SetupPage["bracketFormat"]>): Format =>
  format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";

// Keys end up in DOM ids, so what the server renders must equal what the client hydrates: saved
// Stages and overrides get keys from their position, and only ones added in the browser afterwards
// draw from this counter (its "n" prefix can't clash with the saved "s" keys).
let counter = 0;
export const newKey = () => `n${++counter}`;

export function draftFromSaved(stages: SetupPage["stages"]): StageDraft[] {
  return stages.map((s, i) => ({
    key: `s${i}`,
    name: s.name,
    cut: s.cut === null ? "" : String(s.cut),
    pools: String(s.poolCount),
    firstTo: String(s.defaultFirstTo),
    overrides: s.firstToOverrides.map((o, j) => ({
      key: `s${i}o${j}`,
      top: String(o.top),
      firstTo: String(o.firstTo),
    })),
  }));
}

const WHOLE = /^-?\d+$/;
export const whole = (text: string): number | null => (WHOLE.test(text.trim()) ? Number(text.trim()) : null);

export interface StageInput {
  name: string;
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  firstToOverrides: { top: number; firstTo: number }[];
}

/** What Save sends, or `null` while a field isn't a whole number. */
export function toInput(draft: readonly StageDraft[]): StageInput[] | null {
  const out: StageInput[] = [];
  for (const [i, s] of draft.entries()) {
    const last = i === draft.length - 1;
    const cut = last ? null : whole(s.cut);
    const poolCount = whole(s.pools);
    const defaultFirstTo = whole(s.firstTo);
    const overrides: { top: number; firstTo: number }[] = [];
    for (const o of s.overrides) {
      const top = whole(o.top);
      const firstTo = whole(o.firstTo);
      if (top === null || firstTo === null) return null;
      overrides.push({ top, firstTo });
    }
    if ((!last && cut === null) || poolCount === null || defaultFirstTo === null) return null;
    out.push({ name: s.name.trim(), cut, poolCount, defaultFirstTo, firstToOverrides: overrides });
  }
  return out;
}

/** The fields that aren't whole numbers: `stageKey:cut|pools|firstTo`, or `stageKey:override:key:top|firstTo`. */
export function notWhole(draft: readonly StageDraft[]): Set<string> {
  const bad = new Set<string>();
  draft.forEach((s, i) => {
    if (i < draft.length - 1 && whole(s.cut) === null) bad.add(`${s.key}:cut`);
    if (whole(s.pools) === null) bad.add(`${s.key}:pools`);
    if (whole(s.firstTo) === null) bad.add(`${s.key}:firstTo`);
    for (const o of s.overrides) {
      if (whole(o.top) === null) bad.add(`${s.key}:override:${o.key}:top`);
      if (whole(o.firstTo) === null) bad.add(`${s.key}:override:${o.key}:firstTo`);
    }
  });
  return bad;
}

function definitions(input: readonly StageInput[]): StageDefinition[] {
  return input.map((s) => ({
    cut: s.cut,
    pools: s.poolCount,
    firstTo: s.defaultFirstTo,
    firstToOverrides: s.firstToOverrides,
  }));
}

const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** The engine's Stage checks on the draft, for the Participants entered so far. `null` while a field isn't a number. */
export function liveCheck(format: Format, participants: number, draft: readonly StageDraft[]) {
  const input = toInput(draft);
  if (!input) return null;
  return checkStages({ format, seeds: seedsUpTo(participants), stages: definitions(input) });
}

// ---------------------------------------------------------------- Cuts

/** "Top 16", or in Double Elimination "Top 48 (16 + 32)". */
export function cutLabel(format: Format, cut: ValidCut): string {
  return format === "singleElimination"
    ? `Top ${cut.cut}`
    : `Top ${cut.cut} (${cut.winners} + ${cut.losers})`;
}

/** How many Participants enter each Stage: the Participants for the first, the previous Cut after. */
export function enteringCounts(participants: number, draft: readonly StageDraft[]): number[] {
  const out: number[] = [];
  let entering = participants;
  for (const [i, s] of draft.entries()) {
    out.push(entering);
    const cut = i < draft.length - 1 ? whole(s.cut) : null;
    if (cut !== null && cut > 0 && cut < entering) entering = cut;
  }
  return out;
}

/** Qualifiers per Pool on each side, or `null` when the Cut or Pools aren't usable. */
export function qualifiersPerPool(
  format: Format,
  participants: number,
  cut: number,
  pools: number,
): { winners: number; losers: number } | null {
  if (!Number.isInteger(pools) || pools < 1) return null;
  const found = validCuts(format, participants, participants + 1).find((c) => c.cut === cut);
  if (!found || found.winners % pools !== 0 || found.losers % pools !== 0) return null;
  return { winners: found.winners / pools, losers: found.losers / pools };
}

export function qualifiersText(format: Format, q: { winners: number; losers: number }): string {
  return format === "singleElimination"
    ? `${q.winners} Qualifiers per Pool`
    : `${q.winners} from the Winners Bracket and ${q.losers} from the Losers Bracket per Pool`;
}

// ---------------------------------------------------------------- Stage edits

/** A Cut to start a Stage with: the largest at most half of those entering, else the largest. */
export function defaultCut(format: Format, participants: number, entering: number): string {
  const cuts = validCuts(format, participants, entering);
  const pick = cuts.find((c) => c.cut <= entering / 2) ?? cuts[0];
  return pick ? String(pick.cut) : "";
}

export function newStage(name: string): StageDraft {
  return { key: newKey(), name, cut: "", pools: "1", firstTo: "3", overrides: [] };
}

/**
 * After adding, removing or moving a Stage: the last has no Cut and one Pool, and every other Stage
 * has a Cut (a suggested one if it had none).
 */
export function normalize(format: Format, participants: number, draft: readonly StageDraft[]): StageDraft[] {
  let entering = participants;
  return draft.map((s, i) => {
    const last = i === draft.length - 1;
    let next = s;
    if (last) next = { ...s, cut: "", pools: "1" };
    else if (s.cut.trim() === "") next = { ...s, cut: defaultCut(format, participants, entering) };
    const cut = whole(next.cut);
    if (!last && cut !== null && cut > 0 && cut < entering) entering = cut;
    return next;
  });
}

export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return [...list];
  const copy = [...list];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item!);
  return copy;
}

// ---------------------------------------------------------------- Override coverage

/**
 * Before there are 2 Participants: the smallest Bracket big enough to fill the Top `top`, where more
 * Participants wouldn't change how many Rounds of each side it covers.
 */
function sizeToFill(format: Format, top: number): number {
  const shape = (size: number) => {
    const c = overrideCoverage(format, size, top);
    return `${c.winnersRounds.length}/${c.losersRounds.length}`;
  };
  let size = 2;
  while (size < 2 ** 20 && shape(size) !== shape(size * 2)) size *= 2;
  return size;
}

/**
 * The Rounds a First To override for the Stage's Top `top` Matches covers, for example
 * "Top 3: Winners Finals, Losers Finals, Grand Finals", named by bracket-engine's `roundName` with
 * the Tournament's "Name Rounds from" (`nameRoundsFrom`, as `roundNamingThreshold` gives it).
 * `stageRounds` limits it to the Rounds this Stage plays; without it, the whole Bracket is described.
 *
 * With fewer than 2 Participants (Stages are usually set up before anyone registers) it describes a
 * Bracket big enough to fill the Top `top`, not a 2-Participant one.
 */
export function coverageText(
  format: Format,
  participants: number,
  top: number,
  nameRoundsFrom: number,
  stageRounds?: Pick<StageLayout, "winnersRounds" | "losersRounds" | "grandFinals">,
): string {
  const size = participants >= 2 ? bracketSize(participants) : sizeToFill(format, top);
  const covered = overrideCoverage(format, size, top);
  const naming = { format, size, nameRoundsFrom };
  const names = [
    ...covered.winnersRounds
      .filter((r) => !stageRounds || stageRounds.winnersRounds.includes(r))
      .map((round) => roundName(naming, { side: "winners", round })),
    ...covered.losersRounds
      .filter((r) => !stageRounds || stageRounds.losersRounds.includes(r))
      .map((round) => roundName(naming, { side: "losers", round })),
    ...(covered.grandFinals && (stageRounds?.grandFinals ?? true) ? ["Grand Finals"] : []),
  ];
  return names.length > 0 ? `Top ${top}: ${names.join(", ")}` : `Top ${top}: no Matches in this Stage`;
}

/** The Rounds each Stage plays, from the engine's layout. `null` while the Stages are blocked. */
export function stageRoundsOf(format: Format, participants: number, draft: readonly StageDraft[]) {
  // The Rounds don't depend on First To, so an override still being typed doesn't hide them.
  const input = toInput(draft.map((s) => ({ ...s, overrides: [] })));
  if (!input || participants < 2 || input.length === 0) return null;
  const result = tournamentLayout({ format, seeds: seedsUpTo(participants), stages: definitions(input) });
  return result.status === "ok" ? result.layout.stages : null;
}

// ---------------------------------------------------------------- Problems by field

export type Field = "cut" | "pools" | "firstTo" | "overrides";

const CUT_CODES = new Set(["lastStageHasCut", "missingCut", "cutTooLarge", "cutNotInBracket"]);
const POOL_CODES = new Set([
  "lastStagePools",
  "poolsNotPowerOfTwo",
  "unevenQualifiers",
  "poolsIncrease",
  "poolTooSmall",
  "poolUnderTwiceQualifiers",
]);

/** The field a problem concerns. */
export function fieldOf(problem: StageProblem): Field {
  if (CUT_CODES.has(problem.code)) return "cut";
  if (POOL_CODES.has(problem.code)) return "pools";
  if (problem.code === "invalidFirstTo" && !/^First To for Top/.test(problem.message)) return "firstTo";
  return "overrides";
}

export interface ProblemList {
  blocked: StageProblem[];
  warnings: StageProblem[];
}

export interface GroupedProblems {
  /** Not about any one Stage, such as "A Tournament needs at least one Stage". */
  general: ProblemList;
  /** By Stage number (from 1), then field. */
  byStage: Map<number, Map<Field, ProblemList>>;
}

export function groupProblems(
  blocked: readonly StageProblem[],
  warnings: readonly StageProblem[],
): GroupedProblems {
  const result: GroupedProblems = { general: { blocked: [], warnings: [] }, byStage: new Map() };
  const add = (problem: StageProblem, level: keyof ProblemList) => {
    if (problem.stage === undefined) {
      result.general[level].push(problem);
      return;
    }
    const fields = result.byStage.get(problem.stage) ?? new Map<Field, ProblemList>();
    result.byStage.set(problem.stage, fields);
    const field = fieldOf(problem);
    const entry = fields.get(field) ?? { blocked: [], warnings: [] };
    fields.set(field, entry);
    entry[level].push(problem);
  };
  blocked.forEach((p) => add(p, "blocked"));
  warnings.forEach((p) => add(p, "warnings"));
  return result;
}

/** Joins problem lists, dropping repeats (the same problem from the live check and from the server). */
export function mergeProblems(...lists: (readonly StageProblem[])[]): StageProblem[] {
  const seen = new Set<string>();
  return lists.flat().filter((p) => {
    const id = `${p.code}|${p.stage ?? ""}|${p.pool ?? ""}|${p.message}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
