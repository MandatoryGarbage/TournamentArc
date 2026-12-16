"use client";

import { useFlashing } from "@/components/live/live-context";
import { cn } from "@/lib/utils";
import {
  flashKey,
  matchBetween,
  matchKey,
  sideResult,
  type PoolModel,
  type RoundRobinMatch,
  type RoundRobinParticipant,
  isStored,
} from "./model";
import { DqTag } from "./standings";

/** What the grid and By Round say about a Match, from one Participant's side. Plain text, so both views and their tests agree. */
export interface SideText {
  /** The Score from this side ("2–1"), "DQ" for the DQ'd Participant, "W by DQ" for their opponent, "on now", or "". */
  text: string;
  /** For screen readers, in words. */
  description: string;
  tone: "won" | "lost" | "onNow" | "projectedWon" | "projectedLost" | "empty";
}

/**
 * How a Match reads from `seed`'s side (round-robin spec §7.1): the Score (or "DQ"), "on now" while In
 * Progress, empty while Ready. With `projected` an undecided Match shows who the higher Seed's win
 * gives it to, as "W" or "L" in the projected style, and never a Score.
 */
export function sideText(
  match: RoundRobinMatch,
  seed: number,
  names: ReadonlyMap<number, RoundRobinParticipant>,
  projectedWinner: number | undefined,
): SideText {
  const opponent = match.participantA === seed ? match.participantB : match.participantA;
  const them = names.get(opponent)?.entryName ?? `Seed ${opponent}`;
  const result = sideResult(match, seed);
  if (result?.kind === "played") {
    const score = `${result.games}–${result.opponentGames}`;
    return {
      text: score,
      description: `${result.won ? "won" : "lost"} ${score} against ${them}`,
      tone: result.won ? "won" : "lost",
    };
  }
  if (result?.kind === "dq") {
    return result.dq
      ? { text: "DQ", description: `DQ'd in the Match against ${them}`, tone: "lost" }
      : { text: "W by DQ", description: `won against ${them} by DQ`, tone: "won" };
  }
  if (match.status === "inProgress") {
    return { text: "on now", description: `on now against ${them}`, tone: "onNow" };
  }
  if (projectedWinner !== undefined) {
    const won = projectedWinner === seed;
    return {
      text: won ? "W" : "L",
      description: `projected to ${won ? "win" : "lose"} against ${them}`,
      tone: won ? "projectedWon" : "projectedLost",
    };
  }
  return { text: "", description: `not played yet against ${them}`, tone: "empty" };
}

export const toneClass: Record<SideText["tone"], string> = {
  won: "font-semibold text-foreground",
  lost: "text-muted-foreground",
  onNow: "font-semibold text-primary",
  projectedWon: "border-dashed text-muted-foreground italic",
  projectedLost: "border-dashed text-muted-foreground/70 italic",
  empty: "",
};

/**
 * A round robin Pool's Match grid (round-robin spec §7.1): every Participant is a row and a column,
 * and each cell is their Match from the row's side. With `onMatchSelect` (staff screens) a cell
 * opens that Match's panel, Completed Matches included, which is how a result is corrected. A cell
 * whose Match changed on a live page flashes, and a Match decided by a Queued report is drawn
 * Provisional.
 */
export function MatchGrid({
  pool,
  participants,
  label,
  projected = false,
  provisional,
  onMatchSelect,
  canSelect = isStored,
}: {
  pool: PoolModel;
  participants: ReadonlyMap<number, RoundRobinParticipant>;
  /** The accessible name of the grid, for example "Pool 2". */
  label: string;
  /** Fill undecided Matches with the higher Seed's win, in the projected style. */
  projected?: boolean;
  /** `matchKey`s of Matches that Queued reports decide. */
  provisional?: ReadonlySet<string>;
  /** Without it the grid is read-only. A Match that doesn't exist yet (Draft) can't be selected. */
  onMatchSelect?: (match: RoundRobinMatch) => void;
  canSelect?: (match: RoundRobinMatch) => boolean;
}) {
  const flashing = useFlashing();
  return (
    <div className="overflow-x-auto rounded-lg border" data-testid="match-grid">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{label} Match grid</caption>
        <thead>
          <tr className="border-b bg-muted/40">
            <td className="sticky left-0 z-10 bg-muted" />
            {pool.seeds.map((seed) => {
              const p = participants.get(seed);
              return (
                <th
                  key={seed}
                  scope="col"
                  title={p?.entryName}
                  className="max-w-24 min-w-16 px-1.5 py-1.5 text-center align-bottom text-xs font-medium"
                >
                  <span className="block text-muted-foreground tabular-nums">{seed}</span>
                  <span className="block truncate">{p?.entryName ?? `Seed ${seed}`}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {pool.seeds.map((row) => {
            const p = participants.get(row);
            return (
              <tr key={row} className="border-b last:border-b-0">
                <th
                  scope="row"
                  className="sticky left-0 z-10 max-w-40 min-w-28 border-r bg-card px-2 py-1.5 text-left font-medium"
                >
                  <span className="flex items-center gap-1.5">
                    <span className="w-4 shrink-0 text-right text-xs font-normal text-muted-foreground tabular-nums">
                      {row}
                    </span>
                    <span className="truncate">{p?.entryName ?? `Seed ${row}`}</span>
                    {p?.dqFromTournament && <DqTag />}
                  </span>
                </th>
                {pool.seeds.map((col) => {
                  if (col === row) {
                    return (
                      <td
                        key={col}
                        aria-hidden
                        className="bg-muted/60 bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--muted-foreground)_18%,transparent)_6px_7px)]"
                      />
                    );
                  }
                  const match = matchBetween(pool.matches, row, col);
                  if (!match) return <td key={col} />;
                  const key = matchKey(match.position);
                  // A decided or In Progress Match is never projected: the projection only fills the rest.
                  const text = sideText(
                    match,
                    row,
                    participants,
                    projected ? pool.projectedWinners.get(key) : undefined,
                  );
                  const isProvisional = provisional?.has(key) ?? false;
                  return (
                    <GridCell
                      key={col}
                      match={match}
                      row={row}
                      col={col}
                      participants={participants}
                      text={text}
                      provisional={isProvisional}
                      flash={flashing.has(flashKey(match.position))}
                      onSelect={onMatchSelect && canSelect(match) ? () => onMatchSelect(match) : undefined}
                    />
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function GridCell({
  match,
  row,
  col,
  participants,
  text,
  provisional,
  flash,
  onSelect,
}: {
  match: RoundRobinMatch;
  row: number;
  col: number;
  participants: ReadonlyMap<number, RoundRobinParticipant>;
  text: SideText;
  provisional: boolean;
  flash: boolean;
  onSelect?: () => void;
}) {
  const name = (seed: number) => participants.get(seed)?.entryName ?? `Seed ${seed}`;
  const label = `${name(row)} vs ${name(col)}, Round ${match.position.round}: ${text.description}${provisional ? " (not sent)" : ""}`;
  const projectedCell = text.tone === "projectedWon" || text.tone === "projectedLost";
  const inner = (
    <>
      {text.text}
      {provisional && (
        <span className="mt-0.5 block text-[9px] leading-3 font-semibold text-foreground uppercase not-italic">
          not sent
        </span>
      )}
    </>
  );
  const className = cn(
    "block size-full min-h-10 min-w-16 px-1.5 py-1.5 text-center tabular-nums",
    toneClass[text.tone],
    projectedCell && "border border-dashed border-muted-foreground/60",
    text.tone === "onNow" && "ring-1 ring-primary ring-inset",
    provisional && "provisional-surface",
    flash && "match-flash",
  );
  return (
    <td
      data-match-key={matchKey(match.position)}
      data-tone={text.tone}
      data-provisional={provisional || undefined}
      className="p-0 text-center align-middle"
    >
      {onSelect ? (
        <button
          type="button"
          aria-label={label}
          className={cn(
            className,
            "cursor-pointer outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          )}
          onClick={onSelect}
        >
          {inner}
        </button>
      ) : (
        <span className={className}>
          {inner}
          <span className="sr-only">{label}</span>
        </span>
      )}
    </td>
  );
}
