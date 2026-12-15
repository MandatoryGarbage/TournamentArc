"use client";

import { validCuts, type StageProblem } from "@tournamentarc/bracket-engine";
import { roundNamingThreshold } from "@tournamentarc/shared";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import type { SetupPage } from "@/server/setup-page";
import type { SaveStagesInput } from "../stages-actions";
import {
  coverageText,
  cutLabel,
  draftFromSaved,
  engineFormat,
  enteringCounts,
  groupProblems,
  liveCheck,
  mergeProblems,
  move,
  newKey,
  newStage,
  normalize,
  notWhole,
  qualifiersPerPool,
  qualifiersText,
  stageRoundsOf,
  toInput,
  whole,
  type Field,
  type GroupedProblems,
  type ProblemList,
  type StageDraft,
} from "./draft";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

export type SaveStages = (input: SaveStagesInput) => Promise<ActionResult<{ count: number }>>;

/**
 * The Bracket's Stages as they follow round robin Pools (round-robin spec §3.2, §3.3): the Stages after
 * the round robin Stage, checked against its Cut, which is how many Participants enter the Bracket.
 */
export interface BracketAfterPools {
  /** The round robin Stage as it's saved, which stays Stage 1 whenever these are saved. */
  roundRobin: SaveStagesInput["stages"][number];
  /** The Cut: the Participants entering the first Bracket Stage. */
  cut: number;
}

/**
 * The Stages section's editor (spec §5.5). Remounts on the saved Stages, so it always starts from the
 * server's. With `afterPools` it edits only the Stages after a round robin Stage, whose Participants are
 * the Qualifiers (the Cut).
 */
export function StagesEditor({
  setup,
  action,
  afterPools,
}: {
  setup: SetupPage;
  action: SaveStages;
  afterPools?: BracketAfterPools;
}) {
  return <Editor key={JSON.stringify(setup.stages)} setup={setup} action={action} afterPools={afterPools} />;
}

function Editor({
  setup,
  action,
  afterPools,
}: {
  setup: SetupPage;
  action: SaveStages;
  afterPools?: BracketAfterPools;
}) {
  // Only elimination Stages are edited here: a round robin Stage 1 has its own editor.
  const bracketFormat = setup.bracketFormat ?? "SINGLE_ELIMINATION";
  const format = engineFormat(bracketFormat);
  // The Stages after Pools number on from the round robin Stage, but the engine checks them as Stages 1…n.
  const stageOffset = afterPools ? 1 : 0;
  const stages = afterPools ? setup.stages.slice(1) : setup.stages;
  const participants = afterPools ? afterPools.cut : setup.participants.length;
  const nameRoundsFrom = roundNamingThreshold(setup.nameRoundsFrom);
  const editable = setup.status === "DRAFT";
  const [initial] = useState(() => draftFromSaved(stages));
  const [draft, setDraft] = useState<StageDraft[]>(initial);
  const { state, run, retry, saving } = useOperation(action);

  const input = toInput(draft);
  const savedJson = JSON.stringify(
    stages.map((s) => ({
      name: s.name,
      cut: s.cut,
      poolCount: s.poolCount,
      defaultFirstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides.map((o) => ({ top: o.top, firstTo: o.firstTo })),
    })),
  );
  const dirty = input === null || JSON.stringify(input) !== savedJson;
  const bad = useMemo(() => notWhole(draft), [draft]);
  const emptyName = draft.some((s) => s.name.trim() === "");

  const live = useMemo(() => liveCheck(format, participants, draft), [format, participants, draft]);
  // The server numbers Stages as the Tournament does: the round robin Stage is 1, and its problems are its editor's.
  const rejected = useMemo(() => {
    if (state.status !== "failed" || state.error.kind !== "StagesBlockedError") return null;
    const shift = (list: StageProblem[]) =>
      list.flatMap((p) =>
        p.stage === undefined
          ? [p]
          : p.stage - stageOffset >= 1
            ? [{ ...p, stage: p.stage - stageOffset }]
            : [],
      );
    return { problems: shift(state.error.problems), warnings: shift(state.error.warnings) };
  }, [state, stageOffset]);
  const problems = useMemo(
    () =>
      groupProblems(
        mergeProblems(live?.blocked ?? [], rejected?.problems ?? []),
        mergeProblems(live?.warnings ?? [], rejected?.warnings ?? []),
      ),
    [live, rejected],
  );
  const stageRounds = useMemo(
    () => stageRoundsOf(format, participants, draft),
    [format, participants, draft],
  );
  const entering = enteringCounts(participants, draft);

  function change(next: StageDraft[]) {
    setDraft(next);
  }
  function update(index: number, patch: Partial<StageDraft>) {
    change(draft.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }
  function restructure(next: StageDraft[]) {
    change(normalize(format, participants, next));
  }
  function addStage() {
    restructure([...draft, newStage(`Stage ${draft.length + 1}`)]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editable || saving || !input || emptyName) return;
    void run({
      tournamentId: setup.tournamentId,
      slug: setup.slug,
      stages: afterPools ? [afterPools.roundRobin, ...input] : input,
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {!editable && (
        <p className="text-sm text-muted-foreground">
          The Stages are locked once the Tournament has started.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {afterPools
          ? `The Bracket holds the Qualifiers: the Top ${participants} of the Pools, `
          : `${participants} Participants, `}
        {bracketFormat === "SINGLE_ELIMINATION" ? "Single" : "Double"} Elimination. Problems that depend on
        the number of Participants don&apos;t stop you saving, but they have to be fixed before Stage 1
        starts.
      </p>

      <ProblemMessages list={problems.general} />

      {draft.length === 0 && <p className="text-sm text-muted-foreground">No Stages yet.</p>}

      <ol className="flex flex-col gap-4">
        {draft.map((stage, i) => (
          <StageCard
            key={stage.key}
            index={i}
            number={i + 1 + stageOffset}
            count={draft.length}
            stage={stage}
            format={format}
            participants={participants}
            nameRoundsFrom={nameRoundsFrom}
            entering={entering[i]!}
            editable={editable}
            bad={bad}
            problems={problems}
            stageRounds={stageRounds?.[i]}
            onChange={(patch) => update(i, patch)}
            onMove={(by) => restructure(move(draft, i, i + by))}
            onRemove={() => restructure(draft.filter((_, j) => j !== i))}
          />
        ))}
      </ol>

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={addStage}>
            <PlusIcon aria-hidden /> Add Stage
          </Button>
          <Button type="submit" disabled={!dirty || saving || !input || emptyName}>
            Save Stages
          </Button>
          <SaveStatus state={state} onRetry={retry} savedLabel="Stages saved" />
        </div>
      )}
      {emptyName && editable && <p className="text-sm text-destructive">Every Stage needs a name.</p>}
    </form>
  );
}

function StageCard({
  index,
  number,
  count,
  stage,
  format,
  participants,
  nameRoundsFrom,
  entering,
  editable,
  bad,
  problems,
  stageRounds,
  onChange,
  onMove,
  onRemove,
}: {
  index: number;
  /** The Stage's number in the Tournament, which is more than `index + 1` after a round robin Stage. */
  number: number;
  count: number;
  stage: StageDraft;
  format: ReturnType<typeof engineFormat>;
  participants: number;
  nameRoundsFrom: number;
  entering: number;
  editable: boolean;
  bad: Set<string>;
  problems: GroupedProblems;
  stageRounds: Parameters<typeof coverageText>[4];
  onChange: (patch: Partial<StageDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const last = index === count - 1;
  const id = `stage-${stage.key}`;
  const fields = problems.byStage.get(index + 1);
  const cutNumber = whole(stage.cut);
  const poolsNumber = whole(stage.pools);
  const suggestions = validCuts(format, participants, entering);
  const cutIsSuggested = cutNumber !== null && suggestions.some((c) => c.cut === cutNumber);
  const qualifiers =
    !last && cutNumber !== null && poolsNumber !== null
      ? qualifiersPerPool(format, participants, cutNumber, poolsNumber)
      : null;
  const stageName = stage.name.trim() || `Stage ${number}`;

  const setOverride = (key: string, patch: Partial<StageDraft["overrides"][number]>) =>
    onChange({ overrides: stage.overrides.map((o) => (o.key === key ? { ...o, ...patch } : o)) });

  return (
    <li className="rounded-lg border p-4" aria-label={`Stage ${number}: ${stageName}`}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>Stage {number} name</Label>
          <Input
            id={`${id}-name`}
            value={stage.name}
            maxLength={100}
            disabled={!editable}
            autoComplete="off"
            aria-invalid={stage.name.trim() === "" ? true : undefined}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </div>
        {editable && (
          <div className="flex gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Move ${stageName} up`}
              disabled={index === 0}
              onClick={() => onMove(-1)}
            >
              <ArrowUpIcon aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Move ${stageName} down`}
              disabled={last}
              onClick={() => onMove(1)}
            >
              <ArrowDownIcon aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Remove ${stageName}`}
              onClick={onRemove}
            >
              <Trash2Icon aria-hidden />
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-cut`}>Cut</Label>
          {last ? (
            <p id={`${id}-cut`} className="flex h-9 items-center text-sm text-muted-foreground">
              Plays to the end of the Bracket
            </p>
          ) : (
            <select
              id={`${id}-cut`}
              className={selectClass}
              value={stage.cut}
              disabled={!editable}
              aria-invalid={hasBlocked(fields, "cut") ? true : undefined}
              onChange={(e) => onChange({ cut: e.target.value })}
            >
              {stage.cut.trim() === "" && <option value="">Choose a Cut…</option>}
              {!cutIsSuggested && stage.cut.trim() !== "" && (
                <option value={stage.cut}>{stage.cut} (not a valid Cut)</option>
              )}
              {suggestions.map((c) => (
                <option key={c.cut} value={String(c.cut)}>
                  {cutLabel(format, c)}
                </option>
              ))}
            </select>
          )}
          {suggestions.length === 0 && !last && (
            <p className="text-sm text-muted-foreground">No Cut fits {entering} Participants.</p>
          )}
          <ProblemMessages list={fields?.get("cut")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-pools`}>Pools</Label>
          <Input
            id={`${id}-pools`}
            type="number"
            inputMode="numeric"
            value={stage.pools}
            disabled={!editable || last}
            aria-invalid={hasBlocked(fields, "pools") || bad.has(`${stage.key}:pools`) ? true : undefined}
            onChange={(e) => onChange({ pools: e.target.value })}
          />
          {last && <p className="text-sm text-muted-foreground">The last Stage has 1 Pool.</p>}
          <ProblemMessages list={fields?.get("pools")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-first-to`}>Default First To</Label>
          <Input
            id={`${id}-first-to`}
            type="number"
            inputMode="numeric"
            min={1}
            value={stage.firstTo}
            disabled={!editable}
            aria-invalid={hasBlocked(fields, "firstTo") || bad.has(`${stage.key}:firstTo`) ? true : undefined}
            onChange={(e) => onChange({ firstTo: e.target.value })}
          />
          <ProblemMessages list={fields?.get("firstTo")} />
        </div>
      </div>

      {qualifiers && (
        <p className="mt-3 text-sm" data-testid={undefined}>
          <span className="font-medium">Qualifiers per Pool:</span> {qualifiersText(format, qualifiers)}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2">
        <h3 className="text-sm font-medium">First To overrides</h3>
        {stage.overrides.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None: every Match in this Stage is First To {stage.firstTo || "…"}.
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {stage.overrides.map((o) => {
            const top = whole(o.top);
            return (
              <li key={o.key} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">Top</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className="w-20"
                    aria-label={`Override Top, ${stageName}`}
                    value={o.top}
                    disabled={!editable}
                    aria-invalid={bad.has(`${stage.key}:override:${o.key}:top`) ? true : undefined}
                    onChange={(e) => setOverride(o.key, { top: e.target.value })}
                  />
                  <span aria-hidden>→</span>
                  <span className="text-sm">First To</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    className="w-20"
                    aria-label={`Override First To, ${stageName}`}
                    value={o.firstTo}
                    disabled={!editable}
                    aria-invalid={bad.has(`${stage.key}:override:${o.key}:firstTo`) ? true : undefined}
                    onChange={(e) => setOverride(o.key, { firstTo: e.target.value })}
                  />
                  {editable && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove override Top ${o.top}, ${stageName}`}
                      onClick={() => onChange({ overrides: stage.overrides.filter((x) => x.key !== o.key) })}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  )}
                </div>
                {top !== null && top >= 1 && (
                  <p className="text-sm text-muted-foreground">
                    {stageRounds || participants < 2
                      ? coverageText(format, participants, top, nameRoundsFrom, stageRounds)
                      : "Fix the problems above to see which Rounds this covers."}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <ProblemMessages list={fields?.get("overrides")} />
        {editable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              onChange({ overrides: [...stage.overrides, { key: newKey(), top: "", firstTo: "" }] })
            }
          >
            <PlusIcon aria-hidden /> Add override
          </Button>
        )}
      </div>
    </li>
  );
}

const hasBlocked = (fields: Map<Field, ProblemList> | undefined, field: Field) =>
  (fields?.get(field)?.blocked.length ?? 0) > 0;

/** Problems next to the field they concern: blocking in red, warnings in amber. */
function ProblemMessages({ list }: { list: ProblemList | undefined }) {
  if (!list || list.blocked.length + list.warnings.length === 0) return null;
  const item = (p: StageProblem, level: "blocked" | "warning") => (
    <li
      key={`${level}-${p.code}-${p.pool ?? ""}-${p.message}`}
      data-level={level}
      className={cn(
        "text-sm",
        level === "blocked" ? "text-destructive" : "text-amber-700 dark:text-amber-400",
      )}
    >
      <span className="sr-only">{level === "blocked" ? "Problem: " : "Warning: "}</span>
      {p.message}
    </li>
  );
  return (
    <ul className="flex flex-col gap-0.5">
      {list.blocked.map((p) => item(p, "blocked"))}
      {list.warnings.map((p) => item(p, "warning"))}
    </ul>
  );
}
