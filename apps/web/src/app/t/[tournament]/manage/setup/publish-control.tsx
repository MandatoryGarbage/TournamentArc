"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export interface SetPublishedInput {
  tournamentId: string;
  slug: string;
  published: boolean;
}

/**
 * The Publish toggle (spec §5.3). An Admin can Unpublish from any state. In Draft it just happens;
 * once the Tournament has Started or Completed, a warning dialog says what it does first: it's hidden
 * from the public, and for one in progress Match results are paused until it's Published again.
 * (The "results paused" notice for an Unpublished one in progress is on every manage screen: see the layout.)
 *
 * In an Unpublished Event there's no Publish button: the Tournament is Published with its Event
 * (events spec §2.3), so this says so instead.
 */
export function PublishControl({
  tournamentId,
  slug,
  published,
  status,
  event = null,
  action,
}: {
  tournamentId: string;
  slug: string;
  published: boolean;
  status: "DRAFT" | "STARTED" | "COMPLETED";
  /** The Event it's in, or `null` (the default) when standalone. */
  event?: { published: boolean } | null;
  action: (input: SetPublishedInput) => Promise<ActionResult<{ published: boolean }>>;
}) {
  const [confirming, setConfirming] = useState(false);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => setConfirming(false) });
  const warn = published && status !== "DRAFT";
  const publishedWithEvent = !published && event !== null && !event.published;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={published ? "default" : "secondary"}>{published ? "Published" : "Unpublished"}</Badge>
        {publishedWithEvent ? (
          <p className="text-sm text-muted-foreground">
            Its Event is Unpublished. It&rsquo;s Published when an Event Admin Publishes the Event.
          </p>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={published ? "outline" : "default"}
            disabled={saving}
            onClick={() =>
              warn ? setConfirming(true) : void run({ tournamentId, slug, published: !published })
            }
          >
            {published ? "Unpublish" : "Publish"}
          </Button>
        )}
        <SaveStatus
          state={confirming ? { status: "idle" } : state}
          onRetry={retry}
          savedLabel={published ? "Published" : "Unpublished"}
        />
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={status === "STARTED" ? "Unpublish a Tournament in progress?" : "Unpublish this Tournament?"}
        description={
          status === "STARTED" ? (
            <>
              <p>
                It disappears from the public pages, the homepage and its Event page, and registration closes.
              </p>
              <p>
                Results are paused until you Publish it again: nobody can report or correct a Match, including
                queued reports from offline devices, which are held and sent after you republish. Staff can
                still view everything and edit seating and Participants.
              </p>
              <p>Publishing it again restores everything as it was.</p>
            </>
          ) : (
            <>
              <p>
                It disappears from the public pages, the homepage and its Event page, and registration closes.
              </p>
              <p>Publishing it again restores everything as it was.</p>
            </>
          )
        }
        confirmLabel="Unpublish"
        destructive
        busy={saving}
        status={<SaveStatus state={state} onRetry={retry} savedLabel="Unpublished" />}
        onConfirm={() => void run({ tournamentId, slug, published: false })}
      />
    </div>
  );
}
