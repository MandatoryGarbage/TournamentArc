"use client";

import { type EntryRowData } from "@tournamentarc/shared";
import { usePathname } from "next/navigation";
import { SignInAgreement } from "@/components/site-footer";
import { buttonVariants } from "@/components/ui/button";
import { signInHref } from "@/lib/auth/return-path";
import { tournamentHref } from "@/lib/tournament-paths";
import { entryRowActions, myEntriesAction, setAllEntryNamesAction } from "../../entry-actions";
import { EntryRow, type EntryRowActions } from "../../entry-row";
import { RenameAllEntries, type RenameAllAction } from "../../rename-all-entries";
import { useMyEntries, type EntriesLoader } from "../../use-my-entries";

export interface EventRegisterActions extends EntryRowActions {
  load: EntriesLoader;
  renameAll: RenameAllAction;
}

const defaultActions: EventRegisterActions = {
  ...entryRowActions,
  load: myEntriesAction,
  renameAll: setAllEntryNamesAction,
};

/** The Event's maximum Tournaments per Player, and how many the Player holds (registration spec §3.3). */
function LimitNote({ max, used }: { max: number; used: number }) {
  const tournaments = (n: number) => `${n} Tournament${n === 1 ? "" : "s"}`;
  return (
    <p data-slot="tournament-limit" className="text-sm font-medium">
      Enter up to {tournaments(max)}.{" "}
      {used > max ? (
        <>You hold {used}, over the limit: you can still rename or drop them.</>
      ) : (
        <>
          You&rsquo;ve entered {used} of {max}.
        </>
      )}
    </p>
  );
}

/**
 * The Register section of the Event page (registration spec §4.2, §5; events spec §6.2): one entry row
 * per Tournament of the Event, each with its own Enter, Rename, Drop and Check in, for a signed-in
 * Player. It's where the Player manages every entry they have in the Event, so it shows whenever the
 * Event's registration is open, and afterwards to a Player who has entries: an entered row never
 * disappears. It's a client component because the page renders the same for everyone: who's looking is
 * asked after load, and again whenever the page's live updates say something changed.
 */
export function EventRegisterSection({
  eventId,
  registrationOpen,
  actions = defaultActions,
}: {
  eventId: string;
  /** The Event's registration is open: all a signed-out visitor is told, and offered. */
  registrationOpen: boolean;
  actions?: EventRegisterActions;
}) {
  const pathname = usePathname();
  const { viewer, reload } = useMyEntries(actions.load, { eventId });

  // Nothing to show: a visitor who isn't signed in has nothing to manage once registration has closed.
  if ((viewer === "signed-out" || viewer === "loading") && !registrationOpen) return null;
  if (viewer !== "signed-out" && viewer !== "loading" && viewer.rows.length === 0 && !registrationOpen) {
    return null;
  }

  return (
    <section aria-labelledby="event-register-heading" className="flex flex-col gap-3">
      <h2 id="event-register-heading" className="text-lg font-semibold text-event-accent">
        Register
      </h2>
      {viewer === "signed-out" ? (
        // A plain link: /sign-in is a route handler that redirects to Discord.
        <>
          <a href={signInHref(pathname)} className={buttonVariants({ size: "sm" }) + " self-start"}>
            Sign in to register
          </a>
          <SignInAgreement />
        </>
      ) : viewer === "loading" ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : viewer.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Tournaments are open for registration.</p>
      ) : (
        <div className="flex max-w-xl flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Enter each Tournament you want to play. The Entry Name is the name you appear under there, and you
            can change it until the Tournament starts.
          </p>
          {viewer.limit && <LimitNote max={viewer.limit.max} used={viewer.limit.used} />}
          <ul className="divide-y rounded-lg border">
            {viewer.rows.map((row: EntryRowData) => (
              <li key={row.tournamentId} className="px-3 py-3">
                <EntryRow
                  row={row}
                  defaultEntryName={viewer.defaultEntryName}
                  actions={actions}
                  onChanged={reload}
                  href={tournamentHref(row)}
                />
              </li>
            ))}
          </ul>
          {viewer.rows.filter((r) => r.entry !== null).length >= 2 && (
            <RenameAllEntries
              eventId={eventId}
              initialName={viewer.defaultEntryName}
              action={actions.renameAll}
              onChanged={reload}
            />
          )}
        </div>
      )}
    </section>
  );
}
