import type { EventPlayer } from "@/server/event-players";
import { PlayersList } from "../players-list";
import { EventSection } from "./event-section";

/**
 * The Players section of the Event dashboard (events spec §6.3): one row per Registration, with every
 * Tournament of the Event the Player entered, Published or not. Read-only for Event Admins and Event
 * Organizers alike: Registrations follow the Participants of each Tournament, which are changed in that
 * Tournament's own setup.
 */
export function PlayersSection({ players }: { players: EventPlayer[] }) {
  return (
    <EventSection
      id="players"
      title="Players"
      description="Registrations follow each Tournament's Participants. To add or remove a Player, change the Participants of that Tournament."
    >
      {players.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Players have entered this Event yet.</p>
      ) : (
        <PlayersList players={players} staff />
      )}
    </EventSection>
  );
}
