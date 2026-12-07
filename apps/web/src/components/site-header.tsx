import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";

/**
 * The header on every page. Later screens add to it through its two slots instead of editing it:
 * `nav` for links next to the name, and `actions` on the right (sign-in goes there).
 */
export function SiteHeader({ nav, actions }: { nav?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-4 px-4">
        <div className="flex items-center gap-2">
          <Link href="/" className="font-semibold tracking-tight">
            TournamentArc
          </Link>
          {/* Testers should know what they're using (#145). Remove at 1.0. */}
          <Badge variant="secondary">Beta</Badge>
        </div>
        {nav && <nav className="flex items-center gap-4 text-sm text-muted-foreground">{nav}</nav>}
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
