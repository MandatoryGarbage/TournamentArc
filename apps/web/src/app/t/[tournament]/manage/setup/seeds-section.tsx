"use client";

import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, ShuffleIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { cn } from "@/lib/utils";
import type { SetupPage } from "@/server/setup-page";
import type { SetupSectionProps } from "./section-props";
import { saveSeedsAction, shuffleSeedsAction, type SaveSeedsInput } from "./seeds-actions";
import { moveToSeed } from "./seeds/order";
import { poolsForOrder } from "./seeds/pools";
import { SetupSection } from "./setup-section";

type Saved = ActionResult<{ participantIds: string[] }>;
type SaveSeeds = (input: SaveSeedsInput) => Promise<Saved>;
type ShuffleSeeds = (input: { tournamentId: string; slug: string }) => Promise<Saved>;

/** Seeds (spec §5.6): the Seed order, with the Stage 1 Pool each Participant lands in. */
export function SeedsSection({
  setup,
  save = saveSeedsAction,
  shuffle = shuffleSeedsAction,
}: SetupSectionProps & { save?: SaveSeeds; shuffle?: ShuffleSeeds }) {
  // Remount when the saved order changes, so the list always starts from what the server has.
  const saved = setup.participants.map((p) => `${p.participantId}:${p.seed ?? ""}`).join(",");
  return <SeedsEditor key={saved} setup={setup} save={save} shuffle={shuffle} />;
}

function SeedsEditor({ setup, save, shuffle }: { setup: SetupPage; save: SaveSeeds; shuffle: ShuffleSeeds }) {
  const savedIds = useMemo(() => setup.participants.map((p) => p.participantId), [setup.participants]);
  const [order, setOrder] = useState(savedIds);
  const [dragging, setDragging] = useState<string | null>(null);
  const editable = setup.status === "DRAFT";
  const byId = new Map(setup.participants.map((p) => [p.participantId, p]));
  const pools = useMemo(() => poolsForOrder(setup, order), [setup, order]);
  const unseeded = setup.participants.some((p) => p.seed === null);
  const gapped = !unseeded && setup.participants.some((p, i) => p.seed !== i + 1);
  const dirty = unseeded || gapped || order.some((id, i) => id !== savedIds[i]);

  const saving = useOperation(save);
  const shuffling = useOperation(shuffle);
  const busy = saving.saving || shuffling.saving;

  const move = (id: string, seed: number) => setOrder((o) => moveToSeed(o, id, seed));

  if (setup.participants.length === 0) {
    return (
      <SetupSection id="seeds" title="Seeds" description="The Seed order, which decides who plays whom.">
        <p className="text-sm text-muted-foreground">Add Participants first, then set their Seeds here.</p>
      </SetupSection>
    );
  }

  return (
    <SetupSection
      id="seeds"
      title="Seeds"
      description={
        editable
          ? "Drag Participants, use the arrows, or type a Seed number. The Pool is where they start Stage 1."
          : "Seeds are locked once the Tournament has started."
      }
    >
      <div className="flex flex-col gap-4">
        {pools === null && (
          <p className="text-sm text-muted-foreground">
            Pools show once the Stages are valid. Fix the Stages first.
          </p>
        )}
        {unseeded && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Some Participants have no Seed yet. Save to give everyone one.
          </p>
        )}
        {gapped && editable && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            The Seeds have a gap. Save to number them 1 to {order.length}.
          </p>
        )}
        <ol className="flex flex-col gap-1.5">
          {order.map((id, index) => {
            const name = byId.get(id)!.entryName;
            const pool = pools?.get(id);
            return (
              <li
                key={id}
                draggable={editable && !busy}
                onDragStart={() => setDragging(id)}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => {
                  if (editable && dragging) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging && dragging !== id) move(dragging, index + 1);
                  setDragging(null);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-md border bg-card px-2 py-1.5",
                  dragging === id && "opacity-50",
                )}
              >
                <GripVerticalIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <Input
                  key={`${id}-${index}`}
                  aria-label={`Seed for ${name}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={order.length}
                  defaultValue={index + 1}
                  disabled={!editable || busy}
                  className="w-16 shrink-0"
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (e.target.value !== "" && Number.isFinite(n) && n !== index + 1) move(id, n);
                    else e.target.value = String(index + 1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
                <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {pool ? `Pool ${pool}` : "No Pool yet"}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${name} up`}
                  disabled={!editable || busy || index === 0}
                  onClick={() => move(id, index)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${name} down`}
                  disabled={!editable || busy || index === order.length - 1}
                  onClick={() => move(id, index + 2)}
                >
                  <ArrowDownIcon />
                </Button>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={!editable || !dirty || busy}
            onClick={() =>
              void saving.run({ tournamentId: setup.tournamentId, slug: setup.slug, participantIds: order })
            }
          >
            Save Seeds
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!editable || busy}
            onClick={() => void shuffling.run({ tournamentId: setup.tournamentId, slug: setup.slug })}
          >
            <ShuffleIcon /> Shuffle
          </Button>
          {dirty && editable && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
          <SaveStatus state={saving.state} onRetry={saving.retry} savedLabel="Seeds saved" />
          <SaveStatus state={shuffling.state} onRetry={shuffling.retry} savedLabel="Shuffled and saved" />
        </div>
      </div>
    </SetupSection>
  );
}
