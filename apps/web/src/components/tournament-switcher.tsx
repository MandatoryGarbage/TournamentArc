"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { TournamentStatus } from "@tournamentarc/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const statusNames = { DRAFT: "Draft", STARTED: "In Progress", COMPLETED: "Completed" } as const;

/** One Tournament in the switcher, with where picking it goes. */
export interface SwitcherTournament {
  slug: string;
  name: string;
  status: TournamentStatus;
  published: boolean;
  href: string;
}

/** The status of a Tournament, and "Unpublished" when it isn't Published (as the Event's manage lists do). */
function TournamentBadges({ tournament }: { tournament: SwitcherTournament }) {
  return (
    <>
      <Badge variant={tournament.status === "STARTED" ? "default" : "secondary"}>
        <span className="sr-only">Status: </span>
        {statusNames[tournament.status]}
      </Badge>
      {!tournament.published && <Badge variant="outline">Unpublished</Badge>}
    </>
  );
}

export type SwitcherLayout = "inline" | "stacked" | "compact";

/**
 * The switcher between an Event's Tournaments (events spec §6.4), on the public Tournament page and
 * in the staff area: a searchable dropdown of them, each with its status, the current one checked.
 * Picking one goes to its `href`; callers decide where that is. Without script, a plain list of links
 * stands in. Renders nothing when there's no other Tournament to switch to.
 *
 * `layout` is how the button shows the current Tournament: its name and badges on one line
 * (`inline`), the badges under the name for a narrow column (`stacked`), or the name alone for a
 * tight bar (`compact`; the list still shows every status).
 */
export function TournamentSwitcher({
  currentSlug,
  tournaments,
  layout = "inline",
  className,
}: {
  currentSlug: string;
  tournaments: SwitcherTournament[];
  layout?: SwitcherLayout;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!tournaments.some((t) => t.slug !== currentSlug)) return null;

  const current = tournaments.find((t) => t.slug === currentSlug);
  const needle = query.trim().toLowerCase();
  const shown = tournaments.filter((t) => t.name.toLowerCase().includes(needle));
  const active =
    shown.find((t) => t.slug === activeSlug) ?? shown.find((t) => t.slug === currentSlug) ?? shown[0];
  const optionId = (slug: string) => `${listId}-${slug}`;

  const select = (t: SwitcherTournament) => {
    setOpen(false);
    if (t.slug !== currentSlug) router.push(t.href);
  };

  const move = (to: number) => {
    if (shown.length === 0) return;
    const next = shown[(to + shown.length) % shown.length]!;
    setActiveSlug(next.slug);
    document.getElementById(optionId(next.slug))?.scrollIntoView?.({ block: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const index = active ? shown.indexOf(active) : -1;
    if (e.key === "ArrowDown") move(index + 1);
    else if (e.key === "ArrowUp") move(index - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(shown.length - 1);
    else if (e.key === "Escape") {
      setOpen(false);
      triggerRef.current?.focus();
      e.stopPropagation();
    } else if (e.key === "Enter") {
      if (active) select(active);
    } else return;
    e.preventDefault();
  };

  return (
    <div className={cn("min-w-0", className)}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setQuery("");
            setActiveSlug(null);
          }
        }}
      >
        <PopoverTrigger
          ref={triggerRef}
          title={current?.name}
          aria-haspopup="listbox"
          className={cn(
            "min-h-10 w-full max-w-sm items-center gap-x-2 gap-y-1 rounded-md border bg-background px-3 py-1.5 text-left text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-hidden sm:min-h-8",
            layout === "stacked" ? "grid grid-cols-[minmax(0,1fr)_auto]" : "inline-flex",
          )}
        >
          <span className="sr-only">Switch Tournament, current: </span>
          {/* A narrow column has height to spare, so the name wraps there rather than being cut. */}
          <span className={cn("min-w-0 flex-1", layout === "stacked" ? "break-words" : "truncate")}>
            {current?.name ?? "Switch Tournament"}
          </span>
          {layout === "stacked" && (
            <ChevronsUpDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          {current && layout !== "compact" && (
            <span className={cn("flex shrink-0 gap-1", layout === "stacked" && "col-span-2 flex-wrap")}>
              <TournamentBadges tournament={current} />
            </span>
          )}
          {layout !== "stacked" && (
            <ChevronsUpDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
        </PopoverTrigger>
        <PopoverContent className="w-[min(24rem,calc(100vw-1rem))]">
          <div className="border-b p-2">
            <input
              role="combobox"
              aria-label="Search Tournaments"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={active ? optionId(active.slug) : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              placeholder="Search Tournaments"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveSlug(null);
              }}
              onKeyDown={onKeyDown}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
            />
          </div>
          <ul id={listId} role="listbox" aria-label="Tournaments" className="max-h-72 overflow-y-auto p-1">
            {shown.map((t) => (
              <li
                key={t.slug}
                id={optionId(t.slug)}
                role="option"
                aria-selected={t.slug === currentSlug}
                onClick={() => select(t)}
                onMouseMove={() => setActiveSlug(t.slug)}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-sm px-2 py-2 text-sm",
                  t.slug === active?.slug && "bg-accent text-accent-foreground",
                  t.slug === currentSlug && "font-semibold",
                )}
              >
                <CheckIcon
                  aria-hidden
                  className={cn("mt-0.5 size-4 shrink-0", t.slug !== currentSlug && "invisible")}
                />
                <span className="min-w-0 flex-1 break-words">{t.name}</span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  <TournamentBadges tournament={t} />
                </span>
              </li>
            ))}
          </ul>
          {shown.length === 0 && (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">No Tournament matches.</p>
          )}
        </PopoverContent>
      </Popover>
      {/* The dropdown needs script; without it, the server HTML still lists every Tournament. */}
      <noscript>
        <nav aria-label="Tournaments in this Event" className="mt-2">
          <ul className="flex flex-col gap-1 text-sm">
            {tournaments.map((t) => (
              <li key={t.slug}>
                <Link
                  href={t.href}
                  aria-current={t.slug === currentSlug ? "page" : undefined}
                  className="break-words hover:underline"
                >
                  {t.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </noscript>
    </div>
  );
}
