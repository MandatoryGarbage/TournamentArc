import type { StandingsRow } from "@tournamentarc/bracket-engine";
import { cn } from "@/lib/utils";
import { tieBreakerNotes, type RoundRobinParticipant } from "./model";

/** Where a Pool's Qualifiers go: the Stage's Qualifiers per Pool, and the Cut they enter the Bracket at. */
export interface QualifierMarkers {
  perPool: number;
  cut: number;
}

/**
 * A round robin Pool's Standings (round-robin spec §2.4, §7.1): position, Entry Name, Seed, Matches
 * W–L, Games W–L and Game difference, with the Tie-breaker note, the Qualifier marker and the "DQ'd"
 * tag. "So far" until the Pool completes. With `projected` it's drawn in the projected style
 * (dashed, italic, muted) and says so: it assumes the higher Seed wins every Match not decided yet.
 * Presentational only.
 */
export function Standings({
  rows,
  participants,
  label,
  complete,
  started,
  anyPlayed,
  projected = false,
  qualifiers = null,
  className,
}: {
  rows: readonly StandingsRow[];
  participants: ReadonlyMap<number, RoundRobinParticipant>;
  /** The Pool's accessible name, for example "Pool 2". */
  label: string;
  /** Every Match of the Pool is Completed: the order is final, and a Qualifier is marked. */
  complete: boolean;
  /** The Stage has started: before that the order is by Seed, and there is nothing "so far". */
  started: boolean;
  /** Whether any Match is Completed. Until one is, nobody is "placed" by a Tie-breaker, so no note is shown. */
  anyPlayed: boolean;
  projected?: boolean;
  qualifiers?: QualifierMarkers | null;
  className?: string;
}) {
  const heading = projected
    ? "Projected standings"
    : !started
      ? "Standings"
      : complete
        ? "Standings"
        : "Standings so far";
  const qualifies = (row: StandingsRow) =>
    qualifiers !== null && row.position <= qualifiers.perPool && !row.dqFromTournament;
  // Qualifiers are known once the Pool completes (§2.5). A projection shows who would qualify.
  const marked = complete || projected;

  return (
    <section aria-label={`${label} Standings`} className={cn("flex flex-col gap-2", className)}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{heading}</h3>
        {qualifiers && (
          <p className="text-xs text-muted-foreground">
            Top {qualifiers.perPool} go on to the Top {qualifiers.cut}
          </p>
        )}
        {!started && <p className="text-xs text-muted-foreground">In Seed order until the Stage starts</p>}
      </div>
      <div className="overflow-x-auto rounded-lg border" data-projected={projected || undefined}>
        <table
          className={cn("w-full min-w-[26rem] border-collapse text-sm", projected && "text-muted-foreground")}
        >
          <caption className="sr-only">
            {heading} for {label}
          </caption>
          <thead>
            <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
              <th scope="col" className="w-9 px-2 py-1.5 text-right font-medium">
                <abbr title="Position" className="no-underline">
                  #
                </abbr>
              </th>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Entry Name
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Seed
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                <abbr title="Matches won–lost" className="no-underline">
                  Matches
                </abbr>
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                <abbr title="Games won–lost" className="no-underline">
                  Games
                </abbr>
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                <abbr title="Game difference" className="no-underline">
                  +/−
                </abbr>
              </th>
            </tr>
          </thead>
          <tbody className={cn(projected && "italic")}>
            {rows.map((row) => {
              const p = participants.get(row.seed);
              const note = row.tied && anyPlayed && row.decidedBy ? tieBreakerNotes[row.decidedBy] : null;
              const goesOn = marked && qualifies(row);
              return (
                <tr
                  key={row.seed}
                  data-seed={row.seed}
                  className={cn(
                    "border-b last:border-b-0",
                    row.dqFromTournament && "text-muted-foreground",
                    projected && "border-dashed",
                  )}
                >
                  <td className="px-2 py-1.5 text-right tabular-nums">{row.position}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-medium break-words">{p?.entryName ?? `Seed ${row.seed}`}</span>
                      {row.dqFromTournament && <DqTag />}
                      {goesOn && (
                        <span className="text-xs font-semibold whitespace-nowrap text-success not-italic">
                          → Top {qualifiers!.cut}
                          {projected && <span className="sr-only"> (projected)</span>}
                        </span>
                      )}
                    </div>
                    {note && <div className="text-xs text-muted-foreground">{note}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-right text-muted-foreground tabular-nums">{row.seed}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {row.matchesWon}–{row.matchesLost}
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {row.gamesWon}–{row.gamesLost}
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {row.gameDifference > 0 ? `+${row.gameDifference}` : row.gameDifference}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function DqTag() {
  return (
    <span className="shrink-0 rounded-sm border border-destructive/40 px-1 text-[10px] leading-4 font-semibold text-destructive not-italic">
      DQ&apos;d
    </span>
  );
}
