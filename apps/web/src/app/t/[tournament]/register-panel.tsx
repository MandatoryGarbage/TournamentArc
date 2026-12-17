"use client";

import { usePathname } from "next/navigation";
import { SignInAgreement } from "@/components/site-footer";
import { Button, buttonVariants } from "@/components/ui/button";
import { signInHref } from "@/lib/auth/return-path";
import { entryRowActions, myEntriesAction } from "../../entry-actions";
import { EntryRow, type EntryRowActions } from "../../entry-row";
import { useMyEntries, type EntriesLoader } from "../../use-my-entries";

export interface RegisterActions extends EntryRowActions {
  load: EntriesLoader;
}

const defaultActions: RegisterActions = { ...entryRowActions, load: myEntriesAction };

/**
 * The Player's entry on a Tournament's page, standalone or in an Event (registration spec §4.1, §5.1):
 * the same entry row as the Event page and the Entered section, with Enter, Rename, Drop and Check in
 * on the page itself. It's a client component because the page renders the same for everyone: who's
 * looking is asked after load, and again whenever the page's live updates say something changed.
 *
 * Signed out: a Register button through Discord sign-in (it returns here) while registration is open,
 * "Registration closed" otherwise, and nothing once the Tournament has started.
 */
export function RegisterPanel({
  tournamentId,
  started,
  registrationOpen,
  actions = defaultActions,
}: {
  tournamentId: string;
  /** Stage 1 has started: the page offers nothing to anyone but a Player who's entered. */
  started: boolean;
  /** Players can enter now (see `TournamentPage.registrationOpen`). */
  registrationOpen: boolean;
  actions?: RegisterActions;
}) {
  const pathname = usePathname();
  const { viewer, reload } = useMyEntries(actions.load, { tournamentId });

  if (viewer === "signed-out" || viewer === "loading") {
    if (started) return null;
    if (!registrationOpen) {
      return <p className="text-sm text-muted-foreground">Registration closed</p>;
    }
    if (viewer === "loading") {
      return (
        <Button type="button" size="sm" disabled className="self-start">
          Register
        </Button>
      );
    }
    // A plain link: /sign-in is a route handler that redirects to Discord.
    return (
      <div className="flex flex-col gap-2">
        <a href={signInHref(pathname)} className={buttonVariants({ size: "sm" }) + " self-start"}>
          Register
        </a>
        <SignInAgreement />
      </div>
    );
  }

  const row = viewer.rows.find((r) => r.tournamentId === tournamentId);
  // Not a Tournament this page can show a row for (it isn't Published and they haven't entered).
  if (!row) return null;
  // Started, and they never entered: nothing at all (registration spec §4.1).
  if (row.status !== "DRAFT" && !row.entry) return null;

  return (
    <EntryRow
      row={row}
      defaultEntryName={viewer.defaultEntryName}
      actions={actions}
      onChanged={reload}
      showTournament={false}
    />
  );
}
