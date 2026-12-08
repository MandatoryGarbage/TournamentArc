"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export interface SetEventPublishedInput {
  eventId: string;
  slug: string;
  published: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The Publish toggle (events spec §2.3). Both directions cascade to the Event's Tournaments, so both
 * ask first, in one combined confirm: Publishing says its Tournaments are Published too, and
 * Unpublishing says they're all hidden and how many of them are in progress (their results pause until
 * the Event is Published again). `tournamentCount` and `inProgressCount` count its Tournaments that
 * still exist. `action` is the Server Action, passed in so tests can fake it.
 */
export function EventPublishControl({
  eventId,
  slug,
  published,
  tournamentCount,
  inProgressCount,
  action,
}: {
  eventId: string;
  slug: string;
  published: boolean;
  tournamentCount: number;
  inProgressCount: number;
  action: (input: SetEventPublishedInput) => Promise<ActionResult<{ published: boolean }>>;
}) {
  const [confirming, setConfirming] = useState(false);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => setConfirming(false) });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={published ? "default" : "secondary"}>{published ? "Published" : "Unpublished"}</Badge>
      <Button
        type="button"
        size="sm"
        variant={published ? "outline" : "default"}
        disabled={saving}
        onClick={() => setConfirming(true)}
      >
        {published ? "Unpublish" : "Publish"}
      </Button>
      <SaveStatus
        state={confirming ? { status: "idle" } : state}
        onRetry={retry}
        savedLabel={published ? "Published" : "Unpublished"}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={published ? "Unpublish this Event?" : "Publish this Event?"}
        description={
          published ? (
            <>
              <p>
                It disappears from the public pages and the homepage, and registration closes.{" "}
                {tournamentCount === 0
                  ? "It has no Tournaments."
                  : `Its ${plural(tournamentCount, "Tournament", "Tournaments")} ${tournamentCount === 1 ? "is" : "are"} Unpublished too.`}
              </p>
              {inProgressCount > 0 && (
                <p>
                  {plural(inProgressCount, "Tournament is", "Tournaments are")} in progress. Their results are
                  paused until you Publish the Event again: nobody can report or correct a Match, and reports
                  queued offline are held and sent after you republish.
                </p>
              )}
              <p>Publishing again restores everything as it was.</p>
            </>
          ) : (
            <p>
              Anyone can see it once it&rsquo;s Published.{" "}
              {tournamentCount === 0
                ? "It has no Tournaments yet."
                : `Its ${plural(tournamentCount, "Tournament", "Tournaments")} will be Published too.`}{" "}
              A Tournament you add later stays Unpublished until you Publish it.
            </p>
          )
        }
        confirmLabel={published ? "Unpublish Event" : "Publish Event"}
        destructive={published}
        busy={saving}
        status={
          <SaveStatus state={state} onRetry={retry} savedLabel={published ? "Unpublished" : "Published"} />
        }
        onConfirm={() => void run({ eventId, slug, published: !published })}
      />
    </div>
  );
}
