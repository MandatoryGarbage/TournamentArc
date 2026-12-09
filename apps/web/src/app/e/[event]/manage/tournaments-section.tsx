"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { tournamentManageHref } from "@/lib/tournament-paths";
import type { EventTournamentRow, EventTournamentsSection } from "@/server/event-tournaments-section";
import { EventSection } from "./event-section";

const statusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

export interface TournamentsSectionActions {
  remove: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
}

/**
 * The Tournaments section of the Event dashboard (events spec §6.3): create one in the Event, delete
 * one, and each one's status linking to its `/manage`. The actions are passed in so tests can fake them.
 */
export function TournamentsSection({
  section,
  eventSlug,
  actions,
}: {
  section: EventTournamentsSection;
  eventSlug: string;
  actions: TournamentsSectionActions;
}) {
  return (
    <EventSection
      id="tournaments"
      title="Tournaments"
      description="Create this Event's Tournaments here. They can be deleted from any state."
    >
      <div className="flex flex-col gap-5">
        {section.tournaments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Tournaments in this Event yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {section.tournaments.map((t) => (
              <TournamentRow key={t.tournamentId} t={t} eventSlug={eventSlug} actions={actions} />
            ))}
          </ul>
        )}
        <div>
          <Link href={`/e/${eventSlug}/manage/new`} className={buttonVariants({ size: "sm" })}>
            Create Tournament
          </Link>
        </div>
      </div>
    </EventSection>
  );
}

function TournamentRow({
  t,
  eventSlug,
  actions,
}: {
  t: EventTournamentRow;
  eventSlug: string;
  actions: TournamentsSectionActions;
}) {
  return (
    <li className="flex flex-col gap-2 px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={tournamentManageHref({ slug: t.slug, eventSlug })}
          className="font-medium hover:underline"
        >
          {t.name}
        </Link>
        <Badge variant={t.status === "STARTED" ? "default" : "secondary"}>
          <span className="sr-only">Status: </span>
          {statusNames[t.status]}
        </Badge>
        <Badge variant="outline">{t.published ? "Published" : "Unpublished"}</Badge>
        <span className="text-sm text-muted-foreground">
          {t.title} · {t.participantCount} {t.participantCount === 1 ? "Participant" : "Participants"}
        </span>
      </div>
      <DeleteTournament t={t} action={actions.remove} />
    </li>
  );
}

function DeleteTournament({
  t,
  action,
}: {
  t: EventTournamentRow;
  action: TournamentsSectionActions["remove"];
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => {
      setConfirming(false);
      router.refresh();
    },
  });
  // Draft is a simple confirm. Started or Completed needs the name typed, and says what's lost.
  const strong = t.status !== "DRAFT";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`Delete ${t.name}`}
        onClick={() => setConfirming(true)}
      >
        Delete
      </Button>
      <SaveStatus state={confirming ? { status: "idle" } : state} onRetry={retry} savedLabel="Deleted" />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${t.name}?`}
        description={
          strong ? (
            <>
              <p>
                {t.status === "STARTED"
                  ? "This Tournament is in progress. "
                  : "This Tournament is Completed. "}
                Deleting it removes its Matches, results and Participants from the app for everyone, staff
                included.
              </p>
              <p>
                Its slug stays reserved in this Event, and there&rsquo;s no way to undo this from the app.
              </p>
            </>
          ) : (
            <p>Its slug stays reserved in this Event, and there&rsquo;s no way to undo this here.</p>
          )
        }
        confirmLabel="Delete Tournament"
        destructive
        typeToConfirm={strong ? { value: t.name, label: "Type the Tournament’s name to confirm" } : undefined}
        busy={saving}
        status={<SaveStatus state={state} onRetry={retry} savedLabel="Deleted" />}
        onConfirm={() => void run({ tournamentId: t.tournamentId })}
      />
    </div>
  );
}
