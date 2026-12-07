import type { ReactNode } from "react";
import { getDb } from "@/server/db";
import { eventBrandingForTournament } from "@/server/event-branding";
import { EventBranding } from "./event-branding";

/**
 * Wraps a public Tournament page in its Event's Branding (events spec §2.2, §6.4), if the Tournament
 * is in an Event with colors; otherwise it renders `children` untouched. Server component: put it
 * around the public pages (the Tournament, Stage and Pool pages), never a `/manage` page.
 */
export async function TournamentEventBranding({
  tournamentId,
  children,
}: {
  tournamentId: string;
  children: ReactNode;
}) {
  const branding = await eventBrandingForTournament(getDb(), tournamentId);
  return <EventBranding branding={branding}>{children}</EventBranding>;
}
