import { Badge } from "@/components/ui/badge";
import { ordinal } from "@/lib/ordinal";
import type { EventPlayer } from "@/server/event-players";

/**
 * One row per Registration (events spec §6.2 item 3, §7): the Player, by their first Entry Name, then
 * each Tournament they entered with their Placement in it once it's known, like "Alex: 3rd in SF6, 9th
 * in Tekken". Only Entry Names are shown, never the Player's own name. On the dashboard (`staff`) it
 * also marks Unpublished Tournaments and Players with no account.
 */
export function PlayersList({ players, staff = false }: { players: EventPlayer[]; staff?: boolean }) {
  return (
    <ul className="divide-y rounded-lg border">
      {players.map((player) => (
        <li key={player.playerId} className="px-3 py-2 leading-7">
          <span className="font-medium">{player.label}</span>
          <span aria-hidden>: </span>
          <ul className="inline">
            {player.entries.map((entry, i) => (
              <li key={entry.tournamentId} className="inline">
                {entry.placement !== null && (
                  <>
                    <span className="font-medium tabular-nums">{ordinal(entry.placement)}</span> in{" "}
                  </>
                )}
                {entry.tournamentName}
                {entry.entryName !== player.label && (
                  <span className="text-muted-foreground"> (as {entry.entryName})</span>
                )}
                {staff && !entry.published && (
                  <Badge variant="outline" className="ml-1.5">
                    Unpublished
                  </Badge>
                )}
                {i < player.entries.length - 1 && <span aria-hidden>, </span>}
              </li>
            ))}
          </ul>
          {staff && player.hasAccount === false && (
            <Badge variant="secondary" className="ml-2">
              No account
            </Badge>
          )}
        </li>
      ))}
    </ul>
  );
}
