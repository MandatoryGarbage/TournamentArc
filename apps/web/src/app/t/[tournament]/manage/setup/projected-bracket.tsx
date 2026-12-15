import { Bracket } from "@/components/bracket";
import type { BracketPreview, RoundRobinPoolPreview } from "@/server/preview";

type RoundRobinPreviewData = Extract<BracketPreview, { status: "roundRobin" }>;

/**
 * The Projected Bracket (spec §5.8): the previewed layout drawn with the Bracket component, one
 * drawing per Pool (a Stage with one Pool is one drawing), with each first-Stage Pool's Byes noted.
 * Pure: it only shows `preview`. No Match exists yet, so `matches` is empty.
 */
export function ProjectedBracketView({
  preview,
  reset,
  nameRoundsFrom,
  roundNames,
}: {
  preview: BracketPreview;
  reset: boolean;
  /** The setting as bracket-engine takes it (`roundNamingThreshold`). */
  nameRoundsFrom: number;
  /** Custom Round names in force (`activeRoundNames`). */
  roundNames: Readonly<Record<string, string>>;
}) {
  if (preview.status === "roundRobin") {
    return (
      <RoundRobinPreview
        preview={preview}
        reset={reset}
        nameRoundsFrom={nameRoundsFrom}
        roundNames={roundNames}
      />
    );
  }
  if (preview.status === "sequence") {
    return <SequencePreview preview={preview} nameRoundsFrom={nameRoundsFrom} roundNames={roundNames} />;
  }
  if (preview.status === "blocked") {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <p className="text-muted-foreground">The Bracket can&apos;t be projected yet:</p>
        <ul className="text-destructive">
          {preview.blocked.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      </div>
    );
  }

  const { layout, stages, participants } = preview;
  if (participants.length === 0) {
    return <p className="text-sm text-muted-foreground">Add Participants to see the Bracket.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">Projected, may change.</p>
      <BracketDrawings
        layout={layout}
        stages={stages}
        participants={participants}
        reset={reset}
        nameRoundsFrom={nameRoundsFrom}
        roundNames={roundNames}
      />
    </div>
  );
}

/** Each Stage's Pools of a previewed Bracket, one Bracket drawing per Pool, with its Byes noted. */
function BracketDrawings({
  layout,
  stages,
  participants,
  reset,
  nameRoundsFrom,
  roundNames,
}: {
  layout: Extract<BracketPreview, { status: "ok" }>["layout"];
  stages: Extract<BracketPreview, { status: "ok" }>["stages"];
  /** By the Seed the layout uses: Seeds, or with Pools before it, Entry Seeds. */
  participants: readonly { seed: number; entryName: string }[];
  reset: boolean;
  nameRoundsFrom: number;
  roundNames: Readonly<Record<string, string>>;
}) {
  const stageNames = stages.map((s) => s.name);
  const bracketParticipants = participants.map((p) => ({ seed: p.seed, entryName: p.entryName }));
  return (
    <>
      {stages.map((stage, i) =>
        stage.pools.map((pool, p) => {
          const label = stage.pools.length > 1 ? `${stage.name}, Pool ${p + 1}` : stage.name;
          return (
            <section key={pool.poolId} aria-label={label} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">
                {label}
                {pool.byes ? (
                  <span className="ml-2 font-normal text-muted-foreground">
                    {pool.byes} {pool.byes === 1 ? "Bye" : "Byes"}
                  </span>
                ) : null}
              </h3>
              <Bracket
                layout={layout}
                matches={[]}
                participants={bracketParticipants}
                reset={reset}
                nameRoundsFrom={nameRoundsFrom}
                roundNames={roundNames}
                stageNames={stageNames}
                section={{ kind: "pool", stage: i + 1, pool: p + 1 }}
                label={label}
              />
            </section>
          );
        }),
      )}
    </>
  );
}

/** A sequence of Stages (stage-sequences spec §7): each Stage after the first with the Participants projected into it. */
function SequencePreview({
  preview,
  nameRoundsFrom,
  roundNames,
}: {
  preview: Extract<BracketPreview, { status: "sequence" }>;
  nameRoundsFrom: number;
  roundNames: Readonly<Record<string, string>>;
}) {
  if (preview.participants.length === 0) {
    return <p className="text-sm text-muted-foreground">Add Participants to see the Stages.</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Projected, may change. Every Stage after the first has the Qualifiers of the Stage before it, by Entry
        Seed, assuming the higher Seed wins every Match.
      </p>
      {preview.segments.map((segment, i) =>
        segment.kind === "roundRobin" ? (
          <section key={segment.stageId} aria-label={segment.stageName} className="flex flex-col gap-4">
            <h3 className="text-sm font-semibold">{segment.stageName}</h3>
            <PoolPreviews pools={segment.pools} stageName={segment.stageName} />
          </section>
        ) : (
          <section key={i} aria-label={`Bracket ${i + 1}`} className="flex flex-col gap-4">
            <h3 className="text-sm font-semibold">{segment.stages.map((s) => s.name).join(", ")}</h3>
            <BracketDrawings
              layout={segment.layout}
              stages={segment.stages}
              participants={segment.participants}
              reset={preview.reset && i === preview.segments.length - 1}
              nameRoundsFrom={nameRoundsFrom}
              roundNames={roundNames}
            />
          </section>
        ),
      )}
      <p className="text-sm" data-testid="projected-winner">
        Projected winner: <span className="font-medium">{preview.winner.entryName}</span>
      </p>
    </div>
  );
}

/** Each Pool of a round robin Stage with its Participants and Rounds. */
function PoolPreviews({ pools, stageName }: { pools: RoundRobinPoolPreview[]; stageName: string }) {
  return (
    <>
      {pools.map((pool) => {
        const label = pools.length > 1 ? `${stageName}, Pool ${pool.number}` : stageName;
        return (
          <section key={pool.poolId} aria-label={label} className="flex flex-col gap-2">
            <h4 className="text-sm font-semibold">{label}</h4>
            <p className="text-sm">{pool.participants.map((p) => `${p.seed}. ${p.entryName}`).join(", ")}</p>
            <ol className="flex flex-col gap-1 text-sm">
              {pool.rounds.map((round) => (
                <li key={round.round}>
                  <span className="font-medium">Round {round.round}:</span>{" "}
                  {round.matches.map((m) => `${m.a.entryName} vs ${m.b.entryName}`).join("; ")}
                  {round.sitsOut && (
                    <span className="text-muted-foreground"> ({round.sitsOut.entryName} sits out)</span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </>
  );
}

/**
 * A round robin Stage before it starts (round-robin spec §6): each Pool with the Participants snaked into
 * it, and its Rounds with the Match of each, as the schedule will be. The Pools can't be shown while the
 * checks block them (too few or too many Participants in a Pool): the problems are in the checklist.
 */
function RoundRobinPreview({
  preview,
  reset,
  nameRoundsFrom,
  roundNames,
}: {
  preview: RoundRobinPreviewData;
  reset: boolean;
  nameRoundsFrom: number;
  roundNames: Readonly<Record<string, string>>;
}) {
  if (preview.participants.length === 0) {
    return <p className="text-sm text-muted-foreground">Add Participants to see the Pools.</p>;
  }
  if (preview.blocked.length > 0 && preview.pools.length === 0) {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <p className="text-muted-foreground">The Pools can&apos;t be projected yet:</p>
        <ul className="text-destructive">
          {preview.blocked.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">Projected, may change.</p>
      {preview.pools.map((pool) => {
        const label =
          preview.pools.length > 1 ? `${preview.stageName}, Pool ${pool.number}` : preview.stageName;
        return (
          <section key={pool.poolId} aria-label={label} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{label}</h3>
            <p className="text-sm">{pool.participants.map((p) => `${p.seed}. ${p.entryName}`).join(", ")}</p>
            <ol className="flex flex-col gap-1 text-sm">
              {pool.rounds.map((round) => (
                <li key={round.round}>
                  <span className="font-medium">Round {round.round}:</span>{" "}
                  {round.matches.map((m) => `${m.a.entryName} vs ${m.b.entryName}`).join("; ")}
                  {round.sitsOut && (
                    <span className="text-muted-foreground"> ({round.sitsOut.entryName} sits out)</span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {preview.bracket && (
        <section aria-label="Bracket after the Pools" className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold">Then the Bracket</h3>
          <p className="text-sm text-muted-foreground">
            The Qualifiers (top {preview.bracket.layout.bracket.participantCount} of the Pools, by their Entry
            Seed) enter it, assuming the higher Seed wins every Match in the Pools.
          </p>
          <BracketDrawings
            layout={preview.bracket.layout}
            stages={preview.bracket.stages}
            participants={preview.bracket.participants}
            reset={reset}
            nameRoundsFrom={nameRoundsFrom}
            roundNames={roundNames}
          />
        </section>
      )}
    </div>
  );
}
