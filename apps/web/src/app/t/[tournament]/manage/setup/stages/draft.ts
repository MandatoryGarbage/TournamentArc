import {
  bracketSize,
  checkStageSequence,
  overrideCoverage,
  roundName,
  sequenceLayout,
  validCuts,
  type Format,
  type SequenceStageDefinition,
  type StageCheck,
  type StageLayout,
  type StageProblem,
  type ValidCut,
} from "@tournamentarc/bracket-engine";
import {
  formatChainName,
  formatChainOf,
  STAGE_FORMAT_NAMES,
  type StageFormat,
  type TieBreakerChoice,
} from "@tournamentarc/shared";
import type { SetupPage } from "@/server/setup-page";

// The Stages editor's draft: what the Admin has typed, the live checks on it, and the text shown
// next to each field. Everything here is pure, so it's tested without rendering. A draft is any
// sequence of Stages (docs/specs/stage-sequences.md §4): each has its own Format.

export interface OverrideDraft {
  key: string;
  top: string;
  firstTo: string;
}

export const DEFAULT_TIE_BREAKER_CHOICES: readonly TieBreakerChoice[] = [
  "HEAD_TO_HEAD",
  "GAME_DIFFERENCE",
  "GAMES_WON",
];

export interface StageDraft {
  key: string;
  name: string;
  format: StageFormat;
  /** Elimination Stages: a number, or empty on the last Stage. Round robin Stages work theirs out. */
  cut: string;
  pools: string;
  firstTo: string;
  /** Elimination Stages only. */
  overrides: OverrideDraft[];
  /** Round robin Stages only: Qualifiers per Pool, empty on the last Stage. */
  qualifiers: string;
  /** Round robin Stages only, in the Admin's order. Seed is implied last. */
  tieBreakers: TieBreakerChoice[];
}

/** An elimination Format as the engine names it. */
export const engineFormat = (format: Exclude<StageFormat, "ROUND_ROBIN">): Format =>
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
    format: s.format,
    cut: s.format === "ROUND_ROBIN" || s.cut === null ? "" : String(s.cut),
    pools: String(s.poolCount),
    firstTo: String(s.defaultFirstTo),
    overrides: s.firstToOverrides.map((o, j) => ({
      key: `s${i}o${j}`,
      top: String(o.top),
      firstTo: String(o.firstTo),
    })),
    qualifiers: s.qualifiersPerPool === null ? "" : String(s.qualifiersPerPool),
    tieBreakers: s.format === "ROUND_ROBIN" ? [...s.tieBreakers] : [],
  }));
}

const WHOLE = /^-?\d+$/;
export const whole = (text: string): number | null => (WHOLE.test(text.trim()) ? Number(text.trim()) : null);

export interface StageInput {
  name: string;
  format: StageFormat;
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  firstToOverrides: { top: number; firstTo: number }[];
  /** Round robin Stage only: `null` on the last Stage. */
  qualifiersPerPool?: number | null;
  /** Round robin Stage only, in order. */
  tieBreakers?: TieBreakerChoice[];
}

const isRoundRobin = (s: Pick<StageDraft, "format">) => s.format === "ROUND_ROBIN";

/** What Save sends, or `null` while a field isn't a whole number. */
export function toInput(draft: readonly StageDraft[]): StageInput[] | null {
  const out: StageInput[] = [];
  for (const [i, s] of draft.entries()) {
    const last = i === draft.length - 1;
    const poolCount = whole(s.pools);
    const defaultFirstTo = whole(s.firstTo);
    if (poolCount === null || defaultFirstTo === null) return null;
    if (isRoundRobin(s)) {
      const qualifiers = last ? null : whole(s.qualifiers);
      if (!last && qualifiers === null) return null;
      out.push({
        name: s.name.trim(),
        format: s.format,
        // Worked out, as the server does: Pools × Qualifiers per Pool.
        cut: qualifiers === null ? null : poolCount * qualifiers,
        poolCount,
        defaultFirstTo,
        firstToOverrides: [],
        qualifiersPerPool: qualifiers,
        tieBreakers: [...s.tieBreakers],
      });
      continue;
    }
    const cut = last ? null : whole(s.cut);
    const overrides: { top: number; firstTo: number }[] = [];
    for (const o of s.overrides) {
      const top = whole(o.top);
      const firstTo = whole(o.firstTo);
      if (top === null || firstTo === null) return null;
      overrides.push({ top, firstTo });
    }
    if (!last && cut === null) return null;
    out.push({
      name: s.name.trim(),
      format: s.format,
      cut,
      poolCount,
      defaultFirstTo,
      firstToOverrides: overrides,
    });
  }
  return out;
}

/** The fields that aren't whole numbers: `stageKey:cut|pools|firstTo|qualifiers`, or `stageKey:override:key:top|firstTo`. */
export function notWhole(draft: readonly StageDraft[]): Set<string> {
  const bad = new Set<string>();
  draft.forEach((s, i) => {
    const last = i === draft.length - 1;
    if (!last && !isRoundRobin(s) && whole(s.cut) === null) bad.add(`${s.key}:cut`);
    if (!last && isRoundRobin(s) && whole(s.qualifiers) === null) bad.add(`${s.key}:qualifiers`);
    if (whole(s.pools) === null) bad.add(`${s.key}:pools`);
    if (whole(s.firstTo) === null) bad.add(`${s.key}:firstTo`);
    for (const o of s.overrides) {
      if (whole(o.top) === null) bad.add(`${s.key}:override:${o.key}:top`);
      if (whole(o.firstTo) === null) bad.add(`${s.key}:override:${o.key}:firstTo`);
    }
  });
  return bad;
}

const engineTieBreaker = (t: TieBreakerChoice) =>
  ({ HEAD_TO_HEAD: "headToHead", GAME_DIFFERENCE: "gameDifference", GAMES_WON: "gamesWon" })[t] as
    "headToHead" | "gameDifference" | "gamesWon";

function definitions(input: readonly StageInput[]): SequenceStageDefinition[] {
  return input.map((s): SequenceStageDefinition => {
    if (s.format === "ROUND_ROBIN") {
      return {
        format: "roundRobin",
        pools: s.poolCount,
        qualifiersPerPool: s.qualifiersPerPool ?? null,
        firstTo: s.defaultFirstTo,
        tieBreakers: [...(s.tieBreakers ?? []).map(engineTieBreaker), "seed"],
      };
    }
    return {
      format: engineFormat(s.format),
      cut: s.cut,
      pools: s.poolCount,
      firstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides,
    };
  });
}

const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** The engine's Stage checks on the draft (stage-sequences spec §4.3), for the Participants entered so far. `null` while a field isn't a number. */
export function liveCheck(participants: number, draft: readonly StageDraft[]): StageCheck | null {
  const input = toInput(draft);
  if (!input) return null;
  return checkStageSequence({ seeds: seedsUpTo(participants), stages: definitions(input) });
}

/** The Format chain the draft makes up, as it's shown: "Round robin → Double Elimination". */
export const draftChainName = (draft: readonly StageDraft[]) => formatChainName(formatChainOf(draft));

// ---------------------------------------------------------------- Cuts

/** "Top 16", or in Double Elimination "Top 48 (16 + 32)". */
export function cutLabel(format: Format, cut: ValidCut): string {
  return format === "singleElimination"
    ? `Top ${cut.cut}`
    : `Top ${cut.cut} (${cut.winners} + ${cut.losers})`;
}

/** How many Participants a Stage sends on: Pools × Qualifiers per Pool for round robin, otherwise its Cut. `null` when it isn't a usable number. */
function cutOf(stage: StageDraft): number | null {
  if (isRoundRobin(stage)) {
    const pools = whole(stage.pools);
    const q = whole(stage.qualifiers);
    return pools !== null && q !== null && pools >= 1 && q >= 1 ? pools * q : null;
  }
  return whole(stage.cut);
}

/** How many Participants enter each Stage: the Participants for the first, the previous Cut after. */
export function enteringCounts(participants: number, draft: readonly StageDraft[]): number[] {
  const out: number[] = [];
  let entering = participants;
  for (const [i, s] of draft.entries()) {
    out.push(entering);
    const cut = i < draft.length - 1 ? cutOf(s) : null;
    if (cut !== null && cut > 0 && cut < entering) entering = cut;
  }
  return out;
}

/** What a Stage is, next to the Stage before it (spec §2.1, §2.2). */
export type Link = "first" | "joins" | "newBracket" | "afterRoundRobin" | "roundRobin";

export interface StageContext {
  /** How many Participants enter the Stage. */
  entering: number;
  /** How many enter the Bracket it is part of (the first Stage of its run), for an elimination Stage. */
  bracketEntering: number;
  link: Link;
}

/** For each Stage: who enters it and its Bracket, and how it follows the Stage before it. */
export function stageContexts(participants: number, draft: readonly StageDraft[]): StageContext[] {
  const entering = enteringCounts(participants, draft);
  let bracketEntering = participants;
  return draft.map((s, i): StageContext => {
    const before = draft[i - 1];
    let link: Link;
    if (!before) link = "first";
    else if (isRoundRobin(s)) link = "roundRobin";
    else if (isRoundRobin(before)) link = "afterRoundRobin";
    else link = before.format === s.format ? "joins" : "newBracket";
    if (link !== "joins") bracketEntering = entering[i]!;
    return { entering: entering[i]!, bracketEntering, link };
  });
}

/** What the editor says about how a Stage follows the one before it: Brackets join or hand over. */
export function linkText(link: Link, before: StageDraft | undefined, stage: StageDraft): string | null {
  if (!before) return null;
  const format = STAGE_FORMAT_NAMES[stage.format];
  switch (link) {
    case "joins":
      return `Same Format as ${before.name.trim() || "the Stage before"}, so it joins that ${format} Bracket.`;
    case "newBracket":
      return `A different elimination Format from ${before.name.trim() || "the Stage before"}, so it starts a new ${format} Bracket at a hand-over.`;
    case "afterRoundRobin":
      return `Starts a ${format} Bracket at a hand-over: the Qualifiers from ${before.name.trim() || "the Stage before"} enter it.`;
    case "roundRobin":
      return `Round robin Pools at a hand-over: the Qualifiers from ${before.name.trim() || "the Stage before"} enter them.`;
    default:
      return null;
  }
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

/** The Qualifiers per Pool a round robin Stage gets when it stops being last (round robin spec decision 21). */
export const DEFAULT_QUALIFIERS = "2";

/** The first valid Cut the editor suggests for an elimination Stage, or `""` while none fits (ui-core §5.5). */
export function suggestedCut(format: Format, bracketEntering: number, entering: number): string {
  const first = validCuts(format, bracketEntering, entering)[0];
  return first ? String(first.cut) : "";
}

/** "Pools" or "Bracket", numbered if the name is taken: "Pools 2". */
function freshName(format: StageFormat, draft: readonly StageDraft[]): string {
  const base = format === "ROUND_ROBIN" ? "Pools" : "Bracket";
  const taken = new Set(draft.map((s) => s.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** A Stage with its Format's defaults (spec §4.1): 1 Pool, the Title's First To, and for round robin the default Tie-breakers. */
export function newStage(format: StageFormat, draft: readonly StageDraft[], firstTo: number): StageDraft {
  return {
    key: newKey(),
    name: freshName(format, draft),
    format,
    cut: "",
    pools: "1",
    firstTo: String(firstTo),
    overrides: [],
    qualifiers: "",
    tieBreakers: format === "ROUND_ROBIN" ? [...DEFAULT_TIE_BREAKER_CHOICES] : [],
  };
}

/**
 * After adding or removing a Stage: the last has 1 Pool and no Cut (and no Qualifiers per Pool), and every
 * other Stage has one (spec §4.1): 2 Qualifiers per Pool for round robin, the first suggested Cut for elimination.
 */
export function normalize(participants: number, draft: readonly StageDraft[]): StageDraft[] {
  const contexts = stageContexts(participants, draft);
  return draft.map((s, i) => {
    if (i === draft.length - 1) return { ...s, cut: "", pools: "1", qualifiers: "" };
    if (isRoundRobin(s)) return s.qualifiers.trim() === "" ? { ...s, qualifiers: DEFAULT_QUALIFIERS } : s;
    if (s.cut.trim() !== "") return s;
    const { entering, bracketEntering } = contexts[i]!;
    return {
      ...s,
      cut: suggestedCut(
        engineFormat(s.format as Exclude<StageFormat, "ROUND_ROBIN">),
        bracketEntering,
        entering,
      ),
    };
  });
}

/** Adds a Stage of `format` after Stage `index` (from 0), or first when `index` is -1. */
export function addStageAfter(
  draft: readonly StageDraft[],
  index: number,
  format: StageFormat,
  participants: number,
  firstTo: number,
): StageDraft[] {
  const next = [...draft];
  next.splice(index + 1, 0, newStage(format, draft, firstTo));
  return normalize(participants, next);
}

/** Removes Stage `index` (from 0). */
export function removeStage(draft: readonly StageDraft[], index: number, participants: number): StageDraft[] {
  return normalize(
    participants,
    draft.filter((_, i) => i !== index),
  );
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

/**
 * The Rounds each elimination Stage plays, by Stage (from 0), from the engine's layout of every Bracket.
 * `null` while the Stages are blocked.
 */
export function stageRoundsOf(
  participants: number,
  draft: readonly StageDraft[],
): (StageLayout | undefined)[] | null {
  // The Rounds don't depend on First To, so an override still being typed doesn't hide them.
  const input = toInput(draft.map((s) => ({ ...s, overrides: [] })));
  if (!input || participants < 2 || input.length === 0) return null;
  const result = sequenceLayout({ seeds: seedsUpTo(participants), stages: definitions(input) });
  if (result.status !== "ok") return null;
  const rounds: (StageLayout | undefined)[] = draft.map(() => undefined);
  for (const segment of result.layout.segments) {
    if (segment.kind !== "bracket") continue;
    segment.stages.forEach((number, i) => {
      rounds[number - 1] = segment.layout.stages[i];
    });
  }
  return rounds;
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
