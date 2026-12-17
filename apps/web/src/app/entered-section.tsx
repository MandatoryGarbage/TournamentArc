"use client";

import type { EnteredItem, EntryRowData } from "@tournamentarc/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { eventHref } from "@/lib/manage/event-sections";
import { tournamentHref } from "@/lib/tournament-paths";
import { entryRowActions, setAllEntryNamesAction } from "./entry-actions";
import { EntryRow, type EntryRowActions } from "./entry-row";
import { RenameAllEntries, type RenameAllAction } from "./rename-all-entries";

export interface EnteredActions extends EntryRowActions {
  renameAll: RenameAllAction;
}

const defaultActions: EnteredActions = { ...entryRowActions, renameAll: setAllEntryNamesAction };

/**
 * The Entered section of My Tournaments (registration spec §7): every Tournament the User's Player is
 * entered in that hasn't Completed, grouped by Event. Each row is the shared entry row (§5.2), with the
 * same actions and confirmations as on the Event and Tournament pages, and an Event's group header offers
 * "Use this name for all my entries". The overview across Events: it enters nothing itself.
 */
export function EnteredSection({
  entries,
  actions = defaultActions,
}: {
  entries: EnteredItem[];
  actions?: EnteredActions;
}) {
  const router = useRouter();
  // The page is read again from the server after every action.
  const onChanged = () => router.refresh();

  return (
    <section id="entered" aria-labelledby="entered-heading" className="flex scroll-mt-4 flex-col gap-3">
      <h3 id="entered-heading" className="text-base font-semibold">
        Entered
      </h3>
      {groupByEvent(entries).map((group) => (
        <div key={group.eventSlug ?? "standalone"} className="flex flex-col gap-2">
          {group.eventSlug !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-medium">
                <Link href={eventHref(group.eventSlug)} className="hover:underline">
                  {group.eventName}
                </Link>
              </h4>
              {group.eventId !== null && group.entries.length >= 2 && (
                <RenameAllEntries
                  eventId={group.eventId}
                  initialName={group.entries[0]!.entryName}
                  action={actions.renameAll}
                  onChanged={onChanged}
                />
              )}
            </div>
          )}
          <ul className="divide-y rounded-lg border">
            {group.entries.map((entry) => (
              <li key={entry.participantId} className="px-3 py-3">
                <EntryRow
                  row={toRow(entry)}
                  defaultEntryName={entry.entryName}
                  actions={actions}
                  onChanged={onChanged}
                  href={entry.published ? tournamentHref(entry) : undefined}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function toRow(entry: EnteredItem): EntryRowData {
  return {
    tournamentId: entry.tournamentId,
    name: entry.name,
    slug: entry.slug,
    eventSlug: entry.eventSlug,
    status: entry.status,
    registrationOpen: entry.registrationOpen,
    checkInOpen: entry.checkInOpen,
    unavailableReason: null,
    entry: {
      participantId: entry.participantId,
      entryName: entry.entryName,
      checkedIn: entry.checkedIn,
      placement: null,
    },
  };
}

/**
 * Standalone Tournaments first, then one group per Event, each in the order given (so an Event sits
 * where its first entry did).
 */
function groupByEvent(entries: EnteredItem[]) {
  const groups = new Map<
    string | null,
    { eventSlug: string | null; eventName: string | null; eventId: string | null; entries: EnteredItem[] }
  >();
  for (const entry of entries) {
    const group = groups.get(entry.eventSlug) ?? {
      eventSlug: entry.eventSlug,
      eventName: entry.eventName,
      eventId: entry.eventId,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(entry.eventSlug, group);
  }
  return [...groups.values()].toSorted((a, b) => Number(a.eventSlug !== null) - Number(b.eventSlug !== null));
}
