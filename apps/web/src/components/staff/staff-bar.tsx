import type { Role } from "@tournamentarc/db";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { manageSections } from "@/lib/manage/sections";
import type { TournamentRef } from "@/lib/tournament-paths";

/**
 * The staff bar on a public Tournament page: one link per staff area section the viewer's role can
 * use (the same list the manage area's nav shows), so staff reach management in a click. The caller
 * only renders it for staff, from a role the server worked out; it wraps on a phone.
 */
export function StaffBar({ tournament, role }: { tournament: TournamentRef; role: Role }) {
  return (
    <nav aria-label="Staff" className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2">
      <span className="px-1 text-sm font-medium text-muted-foreground">
        {role === "ADMIN" ? "Admin" : "Organizer"}
      </span>
      {manageSections(tournament, role).map(({ section, label, href }) => (
        <Link
          key={section}
          href={href}
          className={buttonVariants({ size: "sm", variant: "outline", className: "min-h-10 sm:min-h-8" })}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
