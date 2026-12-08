"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { tournamentManageHref } from "@/lib/tournament-paths";
import type { EventTournamentRow, EventTournamentsSection } from "@/server/event-tournaments-section";
import { EventSection } from "./event-section";
import type { MoveInInput, MoveOutInput } from "./tournaments-actions";

const statusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

export interface TournamentsSectionActions {
  moveIn: (input: MoveInInput) => Promise<ActionResult<{ slug: string }>>;
  moveOut: (input: MoveOutInput) => Promise<ActionResult<{ slug: string }>>;
  remove: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
}

/**
 * The Tournaments section of the Event dashboard (events spec §6.3): create one in the Event, move a
 * standalone Unpublished one in, move one out, delete one, and each one's status linking to its
 * `/manage`. The actions are passed in so tests can fake them.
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
      description="Create Tournaments here, or move in a standalone Unpublished one. Tournaments move out only while Unpublished, and can be deleted from any state."
    >
      <div className="flex flex-col gap-5">
        {section.tournaments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Tournaments in this Event yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {section.tournaments.map((t) => (
              <TournamentRow
                key={t.tournamentId}
                t={t}
                eventSlug={eventSlug}
                section={section}
                actions={actions}
              />
            ))}
          </ul>
        )}
        <div>
          <Link href={`/e/${eventSlug}/manage/new`} className={buttonVariants({ size: "sm" })}>
            Create Tournament
          </Link>
        </div>
        <MoveIn section={section} action={actions.moveIn} />
      </div>
    </EventSection>
  );
}

function TournamentRow({
  t,
  eventSlug,
  section,
  actions,
}: {
  t: EventTournamentRow;
  eventSlug: string;
  section: EventTournamentsSection;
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
      <div className="flex flex-col gap-3">
        {t.published ? (
          <p className="text-sm text-muted-foreground">Published Tournaments can&rsquo;t be moved out.</p>
        ) : (
          <MoveOut t={t} section={section} action={actions.moveOut} />
        )}
        <DeleteTournament t={t} action={actions.remove} />
      </div>
    </li>
  );
}

function MoveIn({
  section,
  action,
}: {
  section: EventTournamentsSection;
  action: TournamentsSectionActions["moveIn"];
}) {
  const router = useRouter();
  const [tournamentId, setTournamentId] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => {
      setTournamentId("");
      setSlug(null);
      router.refresh();
    },
  });
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;
  const chosen = section.movableIn.find((m) => m.tournamentId === tournamentId);

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!chosen || saving) return;
        void run({ eventId: section.eventId, tournamentId, ...(slug !== null && { slug }) });
      }}
    >
      <Label htmlFor="move-in-tournament">Move a Tournament in</Label>
      {section.movableIn.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          You have no standalone Unpublished Tournament you&rsquo;re an Admin of.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            id="move-in-tournament"
            className={selectClass}
            value={tournamentId}
            onChange={(e) => {
              setTournamentId(e.target.value);
              setSlug(null);
            }}
          >
            <option value="">Choose a Tournament…</option>
            {section.movableIn.map((m) => (
              <option key={m.tournamentId} value={m.tournamentId}>
                {m.name} ({m.slug})
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" disabled={!chosen || saving}>
            Move in
          </Button>
        </div>
      )}
      {taken && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="move-in-slug">New slug in this Event</Label>
          <Input
            id="move-in-slug"
            value={slug ?? taken.suggestion}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setSlug(e.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            disabled={saving}
            onClick={() =>
              chosen && void run({ eventId: section.eventId, tournamentId, slug: slug ?? taken.suggestion })
            }
          >
            Move in with this slug
          </Button>
        </div>
      )}
      <SaveStatus state={state} onRetry={retry} savedLabel="Moved in" />
    </form>
  );
}

function MoveOut({
  t,
  section,
  action,
}: {
  t: EventTournamentRow;
  section: EventTournamentsSection;
  action: TournamentsSectionActions["moveOut"];
}) {
  const router = useRouter();
  const [adminUserId, setAdminUserId] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => router.refresh() });
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;
  const input = (newSlug?: string): MoveOutInput => ({
    tournamentId: t.tournamentId,
    ...(newSlug !== undefined && { slug: newSlug }),
    ...(!t.hasOwnAdmin && adminUserId !== "" && { adminUserId }),
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!t.hasOwnAdmin && (
          <>
            <Label htmlFor={`stay-admin-${t.tournamentId}`} className="text-sm">
              Admin who stays on
            </Label>
            <select
              id={`stay-admin-${t.tournamentId}`}
              className={selectClass}
              value={adminUserId}
              onChange={(e) => setAdminUserId(e.target.value)}
            >
              {section.eventAdmins.map((a) => (
                // The acting User is the default, so they're the empty value; each Admin is listed once.
                <option key={a.userId} value={a.you ? "" : a.userId}>
                  {a.you ? `${a.name} (you)` : a.name}
                </option>
              ))}
            </select>
          </>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          aria-label={`Move ${t.name} out`}
          onClick={() => void run(input())}
        >
          Move out
        </Button>
      </div>
      {taken && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`out-slug-${t.tournamentId}`}>New slug among standalone Tournaments</Label>
          <Input
            id={`out-slug-${t.tournamentId}`}
            value={slug ?? taken.suggestion}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setSlug(e.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            disabled={saving}
            onClick={() => void run(input(slug ?? taken.suggestion))}
          >
            Move out with this slug
          </Button>
        </div>
      )}
      <SaveStatus state={state} onRetry={retry} savedLabel="Moved out" />
    </div>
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
