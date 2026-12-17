/**
 * Whether Players can enter the Tournament now (registration spec §3, §6.1): it's Published and in
 * Draft, registration is open (its own switch, or in an Event the Event's, which also has to be
 * Published) and its check-in isn't open. Says nothing of the limit on Tournaments per Player.
 */
export function takesRegistrations(
  tournament: {
    published: boolean;
    status: string;
    registrationOpen: boolean;
    checkInEnabled: boolean;
    checkInOpen: boolean;
  },
  event: { published: boolean; registrationOpen: boolean } | null,
): boolean {
  if (!tournament.published || tournament.status !== "DRAFT") return false;
  if (tournament.checkInEnabled && tournament.checkInOpen) return false;
  return event ? event.published && event.registrationOpen : tournament.registrationOpen;
}
