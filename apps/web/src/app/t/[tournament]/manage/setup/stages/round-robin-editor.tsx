"use client";

import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import type { SetupPage } from "@/server/setup-page";
import { mergeProblems } from "./draft";
import {
  ALL_TIE_BREAKERS,
  draftFromRoundRobinStage,
  liveRoundRobinCheck,
  moveTieBreaker,
  poolFigures,
  roundRobinInput,
  TIE_BREAKER_NAMES,
  type RoundRobinDraft,
} from "./round-robin-draft";
import type { SaveStages } from "./stages-editor";

/**
 * The Stage editor for a round robin Stage (round-robin spec §3.2): name, number of Pools, Qualifiers
 * per Pool when a Bracket follows, First To and the Tie-breakers. The Cut is shown, never edited, and
 * there are no First To overrides. Under it, the Pool sizes and the Matches and Rounds of the largest
 * Pool, then the engine's problems, which update as it's edited. Remounts on the saved Stages.
 */
export function RoundRobinStagesEditor({ setup, action }: { setup: SetupPage; action: SaveStages }) {
  return <Editor key={JSON.stringify(setup.stages)} setup={setup} action={action} />;
}

function Editor({ setup, action }: { setup: SetupPage; action: SaveStages }) {
  const [stage, ...later] = setup.stages;
  const participants = setup.participants.length;
  const bracketFormat = setup.bracketFormat;
  const hasBracket = bracketFormat !== null;
  const editable = setup.status === "DRAFT";
  const [initial] = useState(() => draftFromRoundRobinStage(stage!));
  const [draft, setDraft] = useState<RoundRobinDraft>(initial);
  const { state, run, retry, saving } = useOperation(action);

  const input = roundRobinInput(draft, hasBracket, later);
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(initial) ||
    // A new Stage's Tie-breakers etc. are all in the draft; nothing else on the Stage can differ.
    false;
  const emptyName = draft.name.trim() === "";
  const live = useMemo(
    () => liveRoundRobinCheck(draft, participants, later, bracketFormat),
    [draft, participants, later, bracketFormat],
  );
  const rejected =
    state.status === "failed" && state.error.kind === "StagesBlockedError" ? state.error : null;
  const blocked = mergeProblems(live?.blocked ?? [], rejected?.problems ?? []);
  const warnings = mergeProblems(live?.warnings ?? [], rejected?.warnings ?? []);
  const figures = poolFigures(participants, draft.pools);
  const pools = Number(draft.pools);
  const qualifiers = Number(draft.qualifiersPerPool);
  const cut =
    hasBracket && Number.isInteger(pools) && Number.isInteger(qualifiers) ? pools * qualifiers : null;
  const unused = ALL_TIE_BREAKERS.filter((t) => !draft.tieBreakers.includes(t));

  const update = (patch: Partial<RoundRobinDraft>) => setDraft({ ...draft, ...patch });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editable || saving || !input || emptyName || !dirty) return;
    void run({ tournamentId: setup.tournamentId, slug: setup.slug, stages: input });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {!editable && (
        <p className="text-sm text-muted-foreground">
          The Stages and Tie-breakers are locked once the Tournament has started.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {participants} {participants === 1 ? "Participant" : "Participants"},{" "}
        {hasBracket ? "Round robin, then a Bracket" : "Round robin only"}. Everyone in a Pool plays everyone
        else in it once. Problems that depend on the number of Participants don&apos;t stop you saving, but
        they have to be fixed before the Stage starts.
      </p>

      <div
        className="rounded-lg border p-4"
        role="group"
        aria-label={`Stage 1: ${draft.name.trim() || "Pools"}`}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rr-name">Stage 1 name</Label>
            <Input
              id="rr-name"
              value={draft.name}
              maxLength={100}
              disabled={!editable}
              autoComplete="off"
              aria-invalid={emptyName ? true : undefined}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rr-pools">Pools</Label>
            <Input
              id="rr-pools"
              type="number"
              inputMode="numeric"
              min={1}
              value={draft.pools}
              disabled={!editable || !hasBracket}
              onChange={(e) => update({ pools: e.target.value })}
            />
            {!hasBracket && (
              <p className="text-sm text-muted-foreground">A round robin-only Tournament has 1 Pool.</p>
            )}
          </div>

          {hasBracket && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rr-qualifiers">Qualifiers per Pool</Label>
              <Input
                id="rr-qualifiers"
                type="number"
                inputMode="numeric"
                min={1}
                value={draft.qualifiersPerPool}
                disabled={!editable}
                onChange={(e) => update({ qualifiersPerPool: e.target.value })}
              />
              <p className="text-sm text-muted-foreground" data-testid="rr-cut">
                Cut: {cut !== null ? `Top ${cut}` : "…"} (Pools × Qualifiers per Pool)
              </p>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rr-first-to">First To</Label>
            <Input
              id="rr-first-to"
              type="number"
              inputMode="numeric"
              min={1}
              value={draft.firstTo}
              disabled={!editable}
              onChange={(e) => update({ firstTo: e.target.value })}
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
          <ol className="flex flex-col gap-1.5" aria-label="Tie-breakers">
            {draft.tieBreakers.map((t, i) => (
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
                      onClick={() => update({ tieBreakers: moveTieBreaker(draft.tieBreakers, i, -1) })}
                    >
                      <ArrowUpIcon aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${TIE_BREAKER_NAMES[t]} down`}
                      disabled={i === draft.tieBreakers.length - 1}
                      onClick={() => update({ tieBreakers: moveTieBreaker(draft.tieBreakers, i, 1) })}
                    >
                      <ArrowDownIcon aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${TIE_BREAKER_NAMES[t]}`}
                      onClick={() => update({ tieBreakers: draft.tieBreakers.filter((x) => x !== t) })}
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
              <span className="w-6 shrink-0 text-sm">{draft.tieBreakers.length + 1}.</span>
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
                  onClick={() => update({ tieBreakers: [...draft.tieBreakers, t] })}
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
      </div>

      {hasBracket && later.length > 0 && (
        <p className="text-sm text-muted-foreground">
          After it, {later.map((s) => s.name).join(", ")} {later.length === 1 ? "is" : "are"} the Bracket,
          edited below. Saving here keeps {later.length === 1 ? "it" : "them"} as saved.
        </p>
      )}

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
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
