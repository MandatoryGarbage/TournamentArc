# 0007: Round robin Pools come before the Bracket

- **Status:** Accepted. Revised by [ADR-0008](0008-stages-in-any-order.md): Stages can come in any order, and the Bracket Seed is now the Entry Seed
- **Date:** 2026-12-13
- **Revises:** [ADR-0002 Pools are sections of one Bracket](0002-pools-are-sections-of-one-bracket.md)
- **Spec:** [Round robin](../specs/round-robin.md), issue #258

ADR-0002 models a Tournament as one elimination Bracket holding every Participant, with Stages and Pools as slices of it. A Qualifier's slot in the next Stage is the slot they already hold, the Format is fixed for the whole Tournament, and nothing is re-seeded.

Round robin (#258) doesn't fit that. A round robin Pool isn't a slice of an elimination Bracket: everyone in it plays everyone, and who leaves it depends on its Standings, not on a slot. The Bracket that follows round robin Pools has to be built from their Qualifiers.

## Decision

- **Format belongs to each Stage.** Only Stage 1 can be round robin. Stages after it are all Single Elimination or all Double Elimination. A round robin-only Tournament has one Stage with one Pool.
- **The Bracket is the elimination Stages only.** After a round robin Stage, the Bracket holds its Qualifiers, and its size is that Stage's Cut. Inside the Bracket, ADR-0002 still holds in full: its Stages and Pools are slices of it, Qualifiers keep their slots, Cuts are points it passes through, and nothing in it is re-seeded.
- **Qualifiers from round robin get a Bracket Seed** from their Finish, then their Seed, spread so Participants from the same Pool are in opposite halves where possible. It's derived by the engine, never set by hand, so "seeding happens once" still holds for everything an Admin does.
- **Round robin Pools are made by snaking Seeds** into any number of Pools (not only powers of two). Moving someone to another Pool still means changing their Seed.
- **Ties in Standings are broken automatically** by Tie-breakers the Admin chooses on the Stage before it starts, with Seed always last. This replaces #258's original "an Organizer orders ties by hand": a Pool completes when its last Match does, and nobody has to step in.

## Alternatives considered

- **Keep one Bracket and treat round robin as a special kind of Pool inside it.** There's no slot for a round robin Qualifier to already hold, so it would need a re-mapping rule anyway, and the Losers Bracket layout rules for Pools would have to learn about round robin. Building the Bracket from Qualifiers is simpler and leaves the elimination code as it is.
- **Allow round robin at any Stage** (for example a round robin Top 8 after elimination Pools). More shapes, and a second kind of boundary inside the Bracket. Not asked for; left out.
- **Let the Admin seed the Bracket by hand once Pools finish.** Flexible, but it brings back a second seeding step and blocks Stage 2 on an Admin. The derived Bracket Seed covers the usual practice.
- **Organizers order tied Participants by hand** (#258's first decision). Blocks the Stage on a person at the busiest moment, and makes results depend on who was running the Pool. Configured Tie-breakers give the same control, decided in advance.

## Consequences

- The Tournament's Format becomes derived from its Stages. The stored column moves to the Stage with an expand-then-contract migration, and existing Tournaments keep working unchanged.
- A Tournament may have no Bracket at all (round robin only). Pages, link preview cards and Placements need a round robin path next to the Bracket one.
- Round robin Matches need an identity of their own (Pool, Round, position), since they have no Bracket position.
- "There are never tie-breaks" now applies to elimination Placements only. Round robin Placements follow the Standings.
- Corrections in a round robin Pool clear nothing else, but they can change who qualifies. So the Stage boundary rule becomes "refused once the next Stage has started if any Finish would change".
- The engine gains round robin scheduling, Standings, Tie-breakers and Bracket Seeds, and stays pure because offline reporting runs it on the client (ADR-0003).
