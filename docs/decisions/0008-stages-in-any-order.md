# 0008: Stages in any order

- **Status:** Proposed
- **Date:** 2026-12-15
- **Revises:** [ADR-0007 Round robin Pools come before the Bracket](0007-round-robin-pools-come-before-the-bracket.md), and with it [ADR-0002](0002-pools-are-sections-of-one-bracket.md)
- **Spec:** [Stage sequences](../specs/stage-sequences.md)

ADR-0007 allowed round robin only as the first Stage, followed by at most one elimination Bracket. Running it showed two gaps. An Admin who set a Tournament up as round robin and then got 12 to 15 entries had no visible way to add a Bracket after it (the only route was changing the Format in Settings, which replaced the Stages). And common shapes weren't possible at all: round robin Pools into a final round robin Pool, round robin into round robin into Double Elimination, or elimination Pools into a final round robin.

Nothing in the model needs that restriction. What ADR-0002 relies on is that a run of elimination Stages is one Bracket, so Qualifiers keep their slots and nothing is re-seeded inside it. Every boundary into or out of a round robin Stage already has to pass Qualifiers on in a derived order, as Pools → Bracket does.

## Decision

- **A Tournament is any sequence of Stages**, each Round robin, Single Elimination or Double Elimination.
- **A run of consecutive elimination Stages is one Bracket**, with one Format, and ADR-0002 holds inside it unchanged. Two Brackets in a Tournament are separate, and may have different Formats, but they're never next to each other: a round robin Stage always stands between them. (Single Elimination straight into Double Elimination is still not supported.)
- **A hand-over** is where a Stage's Qualifiers enter a Stage that isn't part of the same Bracket: out of a round robin Stage, or out of a Bracket into a round robin Stage. At a hand-over, the Qualifiers get an **Entry Seed** in the Stage they enter, worked out by the engine and never set by hand. From round robin: by Finish, then Seed, with same-Pool Participants spread apart. From a Bracket: Winners-side Qualifiers first, then Losers-side, each by Seed. The Entry Seed replaces ADR-0007's Bracket Seed, which is the special case of round robin into a Bracket.
- **Adding a Stage converts the Tournament.** The Admin adds Stages of any Format in the Stages editor, and the Tournament's Format is read from its Stages. The Format presets in the create form and Settings stay as a quick way to start.

## Alternatives considered

- **Keep ADR-0007's two shapes and just make the Format change easier to find.** Fixes the reported problem, but not the three-Stage shapes the user asked for.
- **Allow several round robin Stages, but only before the Bracket.** Covers RR → RR → DE, but not elimination Pools into a final round robin, and the hand-over out of a Bracket is no harder than the one into it.
- **Let elimination Stages with different Formats follow each other directly**, re-seeding between them. That would split one Bracket into two with no round robin between, losing ADR-0002's "your slot is your slot" for elimination-to-elimination Cuts, which is the shape most events use. Not asked for.

## Consequences

- A Tournament may have no Bracket, one, or several. Matches, Round names and pages that assumed one Bracket per Tournament need a Bracket key (the Bracket's first Stage).
- "Seed" in a Stage after a hand-over means the Entry Seed: it's what the Tie-breaker Seed, projection ("the higher Seed wins") and the pages use there. The Tournament Seed still decides Stage 1, and nobody sets Seeds after Stage 1 starts.
- Placements are worked from the last Stage back: everyone who reached a later Stage places above everyone who left at an earlier one.
- The Stage boundary rule for corrections becomes: once the next Stage has started, a correction is refused if it would change who leaves a Stage at a hand-over or their Entry Seed. Inside a Bracket it stays as today.
- Grand Finals is reached only when the last Stage is elimination, so Grand Finals Reset only shows then.
- The Tournament's Format is a derived chain such as "Round robin → Round robin → Double Elimination", not one of five fixed names.
