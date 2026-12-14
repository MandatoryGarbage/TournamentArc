# 0002: Pools are sections of one Bracket

- **Status:** Accepted. Revised by [ADR-0007](0007-round-robin-pools-come-before-the-bracket.md): Format is per Stage, and a Round robin first Stage comes before the Bracket, whose size is its Cut
- **Date:** 2026-11-17

A Tournament is modelled as **one** elimination Bracket that holds every Participant (for example, 244 Participants in 256 slots). Stages and Pools are slices of that Bracket, not separate brackets joined together by advancement rules. A Pool is a section of the Bracket's early Rounds, played on its own. It's complete as soon as its Qualifiers are known, so its later Rounds and Grand Finals are deliberately never played inside the Pool. A Qualifier's slot in the next Stage is simply the slot they hold in the Bracket. Nothing is re-seeded or re-mapped between Stages.

We chose this because it's how the events TournamentArc is built for actually work (start.gg models pools the same way), and it makes placement in the next Stage, Tournament Placements and the Winners/Losers split at a Cut fall out of one structure without separate rules.

## Consequences

- **A Cut must be a point the Bracket naturally passes through.** In Double Elimination, Top 32 is 16 Winners + 16 Losers, and Top 48 is 16 Winners + 32 Losers. Qualifiers per Pool aren't always split evenly between the two sides.
- **The number of Pools is a power of two**, and Pool sizes differ wherever Byes land.
- **Losers must stay inside their Pool before the Cut.** The Losers Bracket layout has to keep every drop inside its own Pool, so Pools can be run independently and at the same time.
- **The Format is fixed for the whole Bracket.** Changing Format between elimination Stages would mean there's no single Bracket, so it isn't supported. (ADR-0007 allows a Round robin first Stage before the Bracket.)
- **Only the last Stage reaches Grand Finals**, so Grand Finals Reset is a Tournament setting.
- An unfinished-looking Pool is intentional and shouldn't be "fixed" by playing it out.
