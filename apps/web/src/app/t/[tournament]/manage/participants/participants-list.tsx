"use client";

import type { ParticipantRow } from "@tournamentarc/shared";
import { useState } from "react";
import { ParticipantPanel } from "@/components/participant-panel";
import { Badge } from "@/components/ui/badge";

/** The Participants with their Seed and DQ state. Tapping one opens the Participant panel. */
export function ParticipantsList({
  rows,
  tournamentId,
  slug,
}: {
  rows: ParticipantRow[];
  tournamentId: string;
  slug: string;
}) {
  const [participantId, setParticipantId] = useState<string | null>(null);
  return (
    <>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No Participants yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((row) => (
            <li key={row.participantId}>
              <button
                type="button"
                aria-label={`Open ${row.entryName}`}
                onClick={() => setParticipantId(row.participantId)}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="w-16 shrink-0 text-sm text-muted-foreground">
                  {row.seed !== null ? `Seed ${row.seed}` : "No Seed"}
                </span>
                <span
                  className={`min-w-0 flex-1 truncate font-medium ${row.dqFromTournament ? "text-muted-foreground line-through" : ""}`}
                >
                  {row.entryName}
                </span>
                {row.dqFromTournament && <Badge variant="destructive">DQ&apos;d</Badge>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ParticipantPanel
        tournamentId={tournamentId}
        slug={slug}
        participantId={participantId}
        onClose={() => setParticipantId(null)}
      />
    </>
  );
}
