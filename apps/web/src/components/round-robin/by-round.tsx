"use client";

import { useFlashing } from "@/components/live/live-context";
import { cn } from "@/lib/utils";
import {
  flashKey,
  matchKey,
  poolRounds,
  sideResult,
  type PoolModel,
  type RoundRobinMatch,
  type RoundRobinParticipant,
  isStored,
} from "./model";
import { DqTag } from "./standings";

/**
 * A round robin Pool's Matches Round by Round (round-robin spec §7.1), the alternative to the grid
 * and the easier view on a phone. Each Match is a line: both Entry Names, the Score (or "DQ", or "on
 * now"). An odd-sized Pool says who sits out each Round. With `onMatchSelect` (staff screens) a
 * Match opens its panel. With `projected`, a Match not decided yet shows its projected winner in the
 * projected style.
 */
export function ByRound({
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
  label: string;
  projected?: boolean;
  provisional?: ReadonlySet<string>;
  onMatchSelect?: (match: RoundRobinMatch) => void;
  canSelect?: (match: RoundRobinMatch) => boolean;
}) {
  const flashing = useFlashing();
  const name = (seed: number) => participants.get(seed)?.entryName ?? `Seed ${seed}`;
  return (
    <ol aria-label={`${label} by Round`} className="flex flex-col gap-4" data-testid="by-round">
      {poolRounds(pool).map((round) => (
        <li key={round.round} className="flex flex-col gap-1.5">
          <h4 className="text-sm font-semibold">Round {round.round}</h4>
          <ul className="flex flex-col gap-1.5">
            {round.matches.map((match) => {
              const key = matchKey(match.position);
              const winner = projected ? pool.projectedWinners.get(key) : undefined;
              const isProvisional = provisional?.has(key) ?? false;
              const select = onMatchSelect && canSelect(match) ? () => onMatchSelect(match) : undefined;
              return (
                <li key={key}>
                  <MatchLine
                    match={match}
                    participants={participants}
                    projectedWinner={winner}
                    provisional={isProvisional}
                    flash={flashing.has(flashKey(match.position))}
                    onSelect={select}
                    label={`${name(match.participantA)} vs ${name(match.participantB)}`}
                  />
                </li>
              );
            })}
          </ul>
          {round.sitsOut !== null && (
            <p className="text-xs text-muted-foreground">{name(round.sitsOut)} sits out</p>
          )}
        </li>
      ))}
    </ol>
  );
}

function MatchLine({
  match,
  participants,
  projectedWinner,
  provisional,
  flash,
  onSelect,
  label,
}: {
  match: RoundRobinMatch;
  participants: ReadonlyMap<number, RoundRobinParticipant>;
  projectedWinner: number | undefined;
  provisional: boolean;
  flash: boolean;
  onSelect?: () => void;
  label: string;
}) {
  const sides = [match.participantA, match.participantB] as const;
  const onNow = match.status === "inProgress";
  const decided = match.status === "completed";
  const projectedLine = !decided && !onNow && projectedWinner !== undefined;
  const status = onNow
    ? "on now"
    : decided
      ? provisional
        ? "decided, not sent"
        : "completed"
      : projectedLine
        ? "projected"
        : "not played yet";
  const className = cn(
    "relative flex w-full flex-col rounded-md border bg-card text-left text-card-foreground shadow-xs",
    provisional && "provisional-surface",
    projectedLine && "border-dashed border-muted-foreground/60 shadow-none",
    onNow && "border-primary ring-1 ring-primary",
    flash && "match-flash",
  );
  const content = (
    <>
      {sides.map((seed) => {
        const p = participants.get(seed);
        const result = sideResult(match, seed);
        const winner = result?.won === true;
        const projectedWin = projectedLine && projectedWinner === seed;
        const score =
          result?.kind === "played" ? String(result.games) : result?.kind === "dq" && result.dq ? "DQ" : null;
        return (
          <span
            key={seed}
            data-slot="entry"
            data-winner={winner || undefined}
            className={cn(
              "flex min-h-8 min-w-0 items-center gap-1.5 px-2 text-sm",
              decided && !winner && "text-muted-foreground",
              winner && "font-semibold",
              projectedLine && "text-muted-foreground italic",
            )}
          >
            <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{seed}</span>
            <span className="truncate">{p?.entryName ?? `Seed ${seed}`}</span>
            {p?.dqFromTournament && <DqTag />}
            {winner && <span className="sr-only">winner</span>}
            {projectedWin && <span className="sr-only">projected winner</span>}
            {projectedWin && (
              <span aria-hidden className="shrink-0 text-xs not-italic">
                W
              </span>
            )}
            <span
              className={cn(
                "ml-auto w-6 shrink-0 text-right tabular-nums",
                score === "DQ" && "text-xs font-semibold text-destructive",
              )}
            >
              {score}
            </span>
          </span>
        );
      })}
      {onNow && (
        <span className="absolute -top-2 right-2 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground uppercase">
          on now
        </span>
      )}
      {provisional && (
        <span className="absolute -top-2 left-2 rounded-full border border-dashed bg-background px-1.5 text-[10px] leading-4 font-semibold text-foreground uppercase">
          not sent
        </span>
      )}
    </>
  );
  const accessible = `Round ${match.position.round}: ${label}, ${status}`;
  return onSelect ? (
    <button
      type="button"
      aria-label={accessible}
      data-provisional={provisional || undefined}
      className={cn(
        className,
        "cursor-pointer outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
      )}
      onClick={onSelect}
    >
      {content}
    </button>
  ) : (
    <div
      role="group"
      aria-label={accessible}
      data-provisional={provisional || undefined}
      className={className}
    >
      {content}
    </div>
  );
}
