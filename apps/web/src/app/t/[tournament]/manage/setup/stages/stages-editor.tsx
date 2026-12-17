"use client";

import { validCuts, type StageProblem } from "@tournamentarc/bracket-engine";
import {
  defineStagesInput,
  formatChainName,
  formatChainOf,
  roundNamingThreshold,
  STAGE_FORMAT_NAMES,
  type StageFormat,
  type TieBreakerChoice,
} from "@tournamentarc/shared";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import type { SetupPage } from "@/server/setup-page";
import type { SaveStagesInput } from "../stages-actions";
import {
  addStageAfter,
  coverageText,
  cutLabel,
  draftFromSaved,
  engineFormat,
  groupProblems,
  linkText,
  liveCheck,
  mergeProblems,
  newKey,
  notWhole,
  qualifiersPerPool,
  qualifiersText,
  removeStage,
  stageContexts,
  stageRoundsOf,
  toInput,
  whole,
  type Field,
  type GroupedProblems,
  type ProblemList,
  type StageContext,
  type StageDraft,
} from "./draft";
import { ALL_TIE_BREAKERS, moveTieBreaker, poolFigures, TIE_BREAKER_NAMES } from "./round-robin-draft";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

export type SaveStages = (input: SaveStagesInput) => Promise<ActionResult<{ count: number }>>;

/** The Formats a Stage can be added with, in the order they're offered (stage-sequences spec §4.1). */
const FORMATS: readonly StageFormat[] = ["ROUND_ROBIN", "SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"];

/**
 * The Stages section's editor (stage-sequences spec §4.1): any sequence of Stages, each with its own Format.
 * Add Stage goes under the last Stage and between Stages, asking for the Format; Remove Stage is on every
 * Stage while there's more than one. The engine's checks show inline. Remounts on the saved Stages, so it
 * always starts from the server's.
 */
export function StagesEditor({ setup, action }: { setup: SetupPage; action: SaveStages }) {
  return <Editor key={JSON.stringify(setup.stages)} setup={setup} action={action} />;
}

function Editor({ setup, action }: { setup: SetupPage; action: SaveStages }) {
  const participants = setup.participants.length;
  const nameRoundsFrom = roundNamingThreshold(setup.nameRoundsFrom);
  const editable = setup.status === "DRAFT";
  const [initial] = useState(() => draftFromSaved(setup.stages));
  const [draft, setDraft] = useState<StageDraft[]>(initial);
  const { state, run, retry, saving } = useOperation(action);

  const input = toInput(draft);
  const savedJson = JSON.stringify(toInput(initial));
  const dirty = input === null || JSON.stringify(input) !== savedJson;
  const bad = useMemo(() => notWhole(draft), [draft]);
  const emptyName = draft.some((s) => s.name.trim() === "");
  const reasonId = useId();
  // The same rule the server enforces: the shared schema, once every field holds a whole number.
  const reason = !editable
    ? null
    : emptyName
      ? "Give every Stage a name to continue"
      : input === null
        ? "Fill in every marked field with a whole number to continue"
        : submitBlocker({
            schema: defineStagesInput,
            input: { tournamentId: setup.tournamentId, stages: input },
          });

  const live = useMemo(() => liveCheck(participants, draft), [participants, draft]);
  const rejected = useMemo(() => {
    if (state.status !== "failed" || state.error.kind !== "StagesBlockedError") return null;
    return { problems: state.error.problems, warnings: state.error.warnings };
  }, [state]);
  const problems = useMemo(
    () =>
      groupProblems(
        mergeProblems(live?.blocked ?? [], rejected?.problems ?? []),
        mergeProblems(live?.warnings ?? [], rejected?.warnings ?? []),
      ),
    [live, rejected],
  );
  const stageRounds = useMemo(() => stageRoundsOf(participants, draft), [participants, draft]);
  const contexts = useMemo(() => stageContexts(participants, draft), [participants, draft]);

  function update(index: number, patch: Partial<StageDraft>) {
    setDraft(draft.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editable || saving || !input || reason) return;
    void run({ tournamentId: setup.tournamentId, slug: setup.slug, stages: input });
  }

  const chain = formatChainName(formatChainOf(draft));

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {editable && <RequiredNote />}
      {!editable && (
        <p className="text-sm text-muted-foreground">
          The Stages are locked once the Tournament has started.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {participants} {participants === 1 ? "Participant" : "Participants"}.{" "}
        {draft.length > 0 && (
          <>
            Format:{" "}
            <span className="font-medium text-foreground" data-testid="format-chain">
              {chain}
            </span>
            .{" "}
          </>
        )}
        Problems that depend on the number of Participants don&apos;t stop you saving, but they have to be
        fixed before Stage 1 starts.
      </p>

      <ProblemMessages list={problems.general} />

      {draft.length === 0 && <p className="text-sm text-muted-foreground">No Stages yet.</p>}

      <ol className="flex flex-col gap-4">
        {draft.map((stage, i) => {
          const context = contexts[i]!;
          const add = (format: StageFormat) =>
            setDraft(addStageAfter(draft, i, format, participants, setup.title.defaultFirstTo));
          return (
            <li key={stage.key} className="flex flex-col gap-3">
              <StageCard
                index={i}
                count={draft.length}
                stage={stage}
                before={draft[i - 1]}
                context={context}
                nameRoundsFrom={nameRoundsFrom}
                editable={editable}
                bad={bad}
                problems={problems}
                stageRounds={stageRounds?.[i]}
                onChange={(patch) => update(i, patch)}
                onRemove={() => setDraft(removeStage(draft, i, participants))}
              />
              {editable && (
                <AddStageControl
                  after={stage.name.trim() || `Stage ${i + 1}`}
                  last={i === draft.length - 1}
                  onAdd={add}
                />
              )}
            </li>
          );
        })}
      </ol>

      {editable && draft.length === 0 && (
        <AddStageControl
          after="the start"
          last
          onAdd={(format) =>
            setDraft(addStageAfter(draft, -1, format, participants, setup.title.defaultFirstTo))
          }
        />
      )}

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!dirty || saving || reason !== null} aria-describedby={reasonId}>
            Save Stages
          </Button>
          <SubmitReason id={reasonId} reason={reason} />
          <SaveStatus state={state} onRetry={retry} savedLabel="Stages saved" />
        </div>
      )}
    </form>
  );
}

/** Add Stage: asks for the new Stage's Format, then adds it after this Stage (spec §4.1). */
function AddStageControl({
  after,
  last,
  onAdd,
}: {
  after: string;
  last: boolean;
  onAdd: (format: StageFormat) => void;
}) {
  const [format, setFormat] = useState<StageFormat>("ROUND_ROBIN");
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Add a Stage after ${after}`}>
      <select
        className={cn(selectClass, "w-52")}
        aria-label={`Format of the Stage to add after ${after}`}
        value={format}
        onChange={(e) => setFormat(e.target.value as StageFormat)}
      >
        {FORMATS.map((f) => (
          <option key={f} value={f}>
            {STAGE_FORMAT_NAMES[f]}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant="outline"
        size={last ? "default" : "sm"}
        aria-label={`Add Stage after ${after}`}
        onClick={() => onAdd(format)}
      >
        <PlusIcon aria-hidden /> {last ? "Add Stage" : "Add Stage here"}
      </Button>
    </div>
  );
}

function StageCard({
  index,
  count,
  stage,
  before,
  context,
  nameRoundsFrom,
  editable,
  bad,
  problems,
  stageRounds,
  onChange,
  onRemove,
}: {
  index: number;
  count: number;
  stage: StageDraft;
  before: StageDraft | undefined;
  context: StageContext;
  nameRoundsFrom: number;
  editable: boolean;
  bad: Set<string>;
  problems: GroupedProblems;
  stageRounds: Parameters<typeof coverageText>[4];
  onChange: (patch: Partial<StageDraft>) => void;
  onRemove: () => void;
}) {
  const number = index + 1;
  const last = index === count - 1;
  const id = `stage-${stage.key}`;
  const stageName = stage.name.trim() || `Stage ${number}`;
  const note = linkText(context.link, before, stage);
  const roundRobin = stage.format === "ROUND_ROBIN";

  const header = (
    <>
      {note && <p className="mb-3 text-sm text-muted-foreground">{note}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-name`} required={editable}>
            Stage {number} name
          </Label>
          <Input
            id={`${id}-name`}
            required
            value={stage.name}
            maxLength={100}
            disabled={!editable}
            autoComplete="off"
            aria-invalid={stage.name.trim() === "" ? true : undefined}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </div>
        <p
          className="flex h-9 items-center rounded-md bg-muted px-2.5 text-sm font-medium"
          data-testid="stage-format"
        >
          {STAGE_FORMAT_NAMES[stage.format]}
        </p>
        {editable && count > 1 && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={`Remove ${stageName}`}
            onClick={onRemove}
          >
            <Trash2Icon aria-hidden />
          </Button>
        )}
      </div>
    </>
  );

  return (
    <div className="rounded-lg border p-4" role="group" aria-label={`Stage ${number}: ${stageName}`}>
      {header}
      {roundRobin ? (
        <RoundRobinFields
          id={id}
          stage={stage}
          last={last}
          entering={context.entering}
          editable={editable}
          bad={bad}
          problems={problems.byStage.get(number)}
          onChange={onChange}
        />
      ) : (
        <EliminationFields
          id={id}
          stage={stage}
          stageName={stageName}
          number={number}
          last={last}
          context={context}
          nameRoundsFrom={nameRoundsFrom}
          editable={editable}
          bad={bad}
          problems={problems.byStage.get(number)}
          stageRounds={stageRounds}
          onChange={onChange}
        />
      )}
    </div>
  );
}

function RoundRobinFields({
  id,
  stage,
  last,
  entering,
  editable,
  bad,
  problems,
  onChange,
}: {
  id: string;
  stage: StageDraft;
  last: boolean;
  entering: number;
  editable: boolean;
  bad: Set<string>;
  problems: Map<Field, ProblemList> | undefined;
  onChange: (patch: Partial<StageDraft>) => void;
}) {
  const figures = poolFigures(entering, stage.pools);
  const pools = whole(stage.pools);
  const qualifiers = whole(stage.qualifiers);
  const cut = !last && pools !== null && qualifiers !== null ? pools * qualifiers : null;
  const unused = ALL_TIE_BREAKERS.filter((t) => !stage.tieBreakers.includes(t));
  const all = [...(problems?.values() ?? [])];
  const blocked = all.flatMap((l) => l.blocked);
  const warnings = all.flatMap((l) => l.warnings);

  return (
    <>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-pools`} required={editable}>
            Pools
          </Label>
          <Input
            id={`${id}-pools`}
            required={editable}
            type="number"
            inputMode="numeric"
            min={1}
            value={stage.pools}
            disabled={!editable || last}
            aria-invalid={bad.has(`${stage.key}:pools`) ? true : undefined}
            onChange={(e) => onChange({ pools: e.target.value })}
          />
          {last && <p className="text-sm text-muted-foreground">The last Stage has 1 Pool.</p>}
        </div>

        {!last && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-qualifiers`} required={editable}>
              Qualifiers per Pool
            </Label>
            <Input
              id={`${id}-qualifiers`}
              required={editable}
              type="number"
              inputMode="numeric"
              min={1}
              value={stage.qualifiers}
              disabled={!editable}
              aria-invalid={bad.has(`${stage.key}:qualifiers`) ? true : undefined}
              onChange={(e) => onChange({ qualifiers: e.target.value })}
            />
            <p className="text-sm text-muted-foreground" data-testid="rr-cut">
              Cut: {cut !== null ? `Top ${cut}` : "…"} (Pools × Qualifiers per Pool)
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-first-to`} required={editable}>
            First To
          </Label>
          <Input
            id={`${id}-first-to`}
            required={editable}
            type="number"
            inputMode="numeric"
            min={1}
            value={stage.firstTo}
            disabled={!editable}
            aria-invalid={bad.has(`${stage.key}:firstTo`) ? true : undefined}
            onChange={(e) => onChange({ firstTo: e.target.value })}
          />
          <p className="text-sm text-muted-foreground">Every Match in the Stage is First To this.</p>
        </div>
      </div>

      <p className="mt-4 text-sm" aria-live="polite" data-testid="rr-figures">
        {figures ? (
          <>
            <span className="font-medium">Pool sizes:</span> {figures.sizes.join(", ")}.{" "}
            <span className="font-medium">Largest Pool:</span> {figures.matches}{" "}
            {figures.matches === 1 ? "Match" : "Matches"} in {figures.rounds}{" "}
            {figures.rounds === 1 ? "Round" : "Rounds"}.
          </>
        ) : (
          "Add Participants and set the number of Pools to see the Pool sizes."
        )}
      </p>

      <fieldset className="mt-4 flex flex-col gap-2">
        <legend className="text-sm font-medium">Tie-breakers</legend>
        <p className="text-sm text-muted-foreground">
          Participants level on Matches won are separated by these, in this order. Seed always comes last.
        </p>
        <ol className="flex flex-col gap-1.5" aria-label={`Tie-breakers, ${stage.name.trim() || "Pools"}`}>
          {stage.tieBreakers.map((t, i) => (
            <li key={t} className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5">
              <span className="w-6 shrink-0 text-sm text-muted-foreground">{i + 1}.</span>
              <span className="min-w-0 flex-1 font-medium">{TIE_BREAKER_NAMES[t]}</span>
              {editable && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${TIE_BREAKER_NAMES[t]} up`}
                    disabled={i === 0}
                    onClick={() => onChange({ tieBreakers: moveTieBreaker(stage.tieBreakers, i, -1) })}
                  >
                    <ArrowUpIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${TIE_BREAKER_NAMES[t]} down`}
                    disabled={i === stage.tieBreakers.length - 1}
                    onClick={() => onChange({ tieBreakers: moveTieBreaker(stage.tieBreakers, i, 1) })}
                  >
                    <ArrowDownIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${TIE_BREAKER_NAMES[t]}`}
                    onClick={() => onChange({ tieBreakers: stage.tieBreakers.filter((x) => x !== t) })}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
          <li
            className="flex items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-muted-foreground"
            data-testid="rr-seed"
          >
            <span className="w-6 shrink-0 text-sm">{stage.tieBreakers.length + 1}.</span>
            <span className="min-w-0 flex-1 font-medium">Seed</span>
            <span className="text-sm">always last</span>
          </li>
        </ol>
        {editable && unused.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {unused.map((t) => (
              <Button
                key={t}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onChange({ tieBreakers: [...stage.tieBreakers, t] as TieBreakerChoice[] })}
              >
                <PlusIcon aria-hidden /> Add {TIE_BREAKER_NAMES[t]}
              </Button>
            ))}
          </div>
        )}
      </fieldset>

      {(blocked.length > 0 || warnings.length > 0) && (
        <ul className="mt-4 flex flex-col gap-0.5" aria-label="Stage problems">
          {blocked.map((p) => (
            <Problem key={`b-${p.code}-${p.pool ?? ""}-${p.message}`} level="blocked" message={p.message} />
          ))}
          {warnings.map((p) => (
            <Problem key={`w-${p.code}-${p.pool ?? ""}-${p.message}`} level="warning" message={p.message} />
          ))}
        </ul>
      )}
    </>
  );
}

function EliminationFields({
  id,
  stage,
  stageName,
  number,
  last,
  context,
  nameRoundsFrom,
  editable,
  bad,
  problems: fields,
  stageRounds,
  onChange,
}: {
  id: string;
  stage: StageDraft;
  stageName: string;
  number: number;
  last: boolean;
  context: StageContext;
  nameRoundsFrom: number;
  editable: boolean;
  bad: Set<string>;
  problems: Map<Field, ProblemList> | undefined;
  stageRounds: Parameters<typeof coverageText>[4];
  onChange: (patch: Partial<StageDraft>) => void;
}) {
  const format = engineFormat(stage.format as Exclude<StageFormat, "ROUND_ROBIN">);
  // The Cuts and Rounds are the Bracket's: it holds everyone who entered its first Stage.
  const participants = context.bracketEntering;
  const entering = context.entering;
  const cutNumber = whole(stage.cut);
  const poolsNumber = whole(stage.pools);
  const suggestions = validCuts(format, participants, entering);
  const cutIsSuggested = cutNumber !== null && suggestions.some((c) => c.cut === cutNumber);
  const qualifiers =
    !last && cutNumber !== null && poolsNumber !== null
      ? qualifiersPerPool(format, participants, cutNumber, poolsNumber)
      : null;

  const setOverride = (key: string, patch: Partial<StageDraft["overrides"][number]>) =>
    onChange({ overrides: stage.overrides.map((o) => (o.key === key ? { ...o, ...patch } : o)) });

  return (
    <>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-cut`} required={editable}>
            Cut
          </Label>
          {last ? (
            <p id={`${id}-cut`} className="flex h-9 items-center text-sm text-muted-foreground">
              Plays to the end of the Bracket
            </p>
          ) : (
            <select
              id={`${id}-cut`}
              required={editable}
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
          <Label htmlFor={`${id}-pools`} required={editable}>
            Pools
          </Label>
          <Input
            id={`${id}-pools`}
            required={editable}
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
          <Label htmlFor={`${id}-first-to`} required={editable}>
            Default First To
          </Label>
          <Input
            id={`${id}-first-to`}
            required={editable}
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
                    required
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
                    required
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
    </>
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

function Problem({ level, message }: { level: "blocked" | "warning"; message: string }) {
  return (
    <li
      data-level={level}
      className={cn(
        "text-sm",
        level === "blocked" ? "text-destructive" : "text-amber-700 dark:text-amber-400",
      )}
    >
      <span className="sr-only">{level === "blocked" ? "Problem: " : "Warning: "}</span>
      {message}
    </li>
  );
}
