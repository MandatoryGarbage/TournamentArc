import type { Role, TournamentStatus } from "@tournamentarc/db";
import { tournamentManageHref, type TournamentRef } from "../tournament-paths";

// The staff area's sections and where `/t/{tournament}/manage`, or `/e/{event}/{tournament}/manage`, opens (ui-core spec §4, Staff
// navigation). Pure, so the server layout, the client nav and the proxy share it.

export type ManageSection = "queue" | "bracket" | "participants" | "setup";

export interface ManageSectionLink {
  section: ManageSection;
  label: string;
  href: string;
}

const SECTIONS: { section: ManageSection; label: string }[] = [
  { section: "queue", label: "Queue" },
  { section: "bracket", label: "Bracket" },
  { section: "participants", label: "Participants" },
  { section: "setup", label: "Setup" },
];

/**
 * Asks `/manage` for Setup even once the Tournament has started. Without it a Started Tournament's
 * `/manage` opens on Queue, so the Setup tab links to `/manage?setup`.
 */
export const SETUP_PARAM = "setup";

/**
 * The request header the proxy (src/proxy.ts) puts the visited `/manage` path in, so the manage
 * layout can send a signed-out visitor to sign-in and back to the same page. Layouts aren't told
 * the path any other way.
 */
export const MANAGE_PATH_HEADER = "x-tournamentarc-manage-path";

/** The URL of a staff area section. Setup is `/manage` itself (spec §4). */
export function manageHref(tournament: TournamentRef, section?: ManageSection): string {
  const base = tournamentManageHref(tournament);
  if (section === undefined) return base;
  return section === "setup" ? `${base}?${SETUP_PARAM}` : `${base}/${section}`;
}

/** The sections `role` sees, in tab order: Setup is for Admins only. */
export function manageSections(tournament: TournamentRef, role: Role): ManageSectionLink[] {
  return SECTIONS.filter(({ section }) => section !== "setup" || role === "ADMIN").map((s) => ({
    ...s,
    href: manageHref(tournament, s.section),
  }));
}

/**
 * What `/manage` shows: Setup for an Admin while the Tournament is in Draft, or when they asked for
 * it with `?setup`; Queue otherwise, so a Started Tournament opens on Queue and Organizers, who
 * don't get Setup, always land there.
 */
export function manageLanding(
  status: TournamentStatus,
  role: Role,
  setupRequested: boolean,
): "setup" | "queue" {
  if (role !== "ADMIN") return "queue";
  return status === "DRAFT" || setupRequested ? "setup" : "queue";
}

/** Which section `pathname` is in, for highlighting the nav. `null` outside the staff area. */
export function sectionFromPath(pathname: string, tournament: TournamentRef): ManageSection | null {
  const base = manageHref(tournament);
  if (pathname === base || pathname === `${base}/`) return "setup";
  if (!pathname.startsWith(`${base}/`)) return null;
  const first = pathname.slice(base.length + 1).split("/")[0];
  return SECTIONS.find((s) => s.section === first && s.section !== "setup")?.section ?? null;
}
