# Spec: Stage sequences

- **Status:** Draft
- **Date:** 2026-12-15
- **Vocabulary:** every capitalised term is defined in [`CONTEXT.md`](../../CONTEXT.md).
- **Builds on:** [Round robin](round-robin.md), [Tournament core](tournament-core.md), [UI core](ui-core.md)
- **Related:** [ADR-0008 Stages in any order](../decisions/0008-stages-in-any-order.md) (revises ADR-0007 and ADR-0002)

The round robin spec allowed two shapes: round robin only, and round robin Pools into one Bracket. This spec lets a Tournament be **any sequence of Stages**, such as:

- Round robin Pools → a final round robin Pool
- Single Elimination Pools down to Top 16 → Double Elimination
- Round robin Pools → round robin Pools → Double Elimination
- Single Elimination Pools → a final round robin Pool
- Round robin → Double Elimination down to Top 8 → a final round robin Pool

It also lets an Admin **add a Stage** to a Tournament in the Stages editor, which changes the Tournament's Format with it. Where this spec and the round robin spec disagree, this one wins. Everything else in the round robin spec still holds, with "Bracket Seed" read as "Entry Seed" (§3).

## 1. Decisions

Settled with the user on 2026-12-15:

| #   | Question                                   | Decision                                                                                                                                                                  |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Adding a Stage to a round robin Tournament | An **Add Stage** button in the Stages editor, choosing the new Stage's Format. Adding it converts the Tournament. Changing the Format preset in Settings still works too. |
| 2   | Which sequences                            | Any sequence of round robin and elimination Stages. A run of consecutive elimination Stages with the same Format is one Bracket.                                          |
| 3   | Qualifiers from a Bracket into round robin | Winners-side Qualifiers first, then Losers-side, each ordered by Seed.                                                                                                    |
| 4   | Release                                    | All of it in v0.4.0.                                                                                                                                                      |

Worked out from those (for review in the PR that adds this spec):

| #   | Question                                               | Decision                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5   | Qualifiers from round robin into round robin           | As into a Bracket: by Finish, then Seed, snaked into the next Stage's Pools, with Participants from the same Pool spread into different Pools where possible.                                                                                |
| 6   | What "Seed" means after a hand-over                    | The **Entry Seed** the Participant got entering that Stage. It's what that Stage's Tie-breaker Seed, its projection and its pages use. It generalizes the round robin spec's Bracket Seed.                                                   |
| 7   | Single Elimination into Double Elimination             | Allowed (added by the user on 2026-12-15): a change of elimination Format is a hand-over that starts a new Bracket, and every Qualifier starts in the Winners Bracket. Double Elimination into Single Elimination is allowed the same way.   |
| 8   | The last Stage                                         | Has exactly 1 Pool and no Cut, whatever its Format. A round robin last Stage is one Pool of 3 to 8.                                                                                                                                          |
| 9   | Placements                                             | Worked from the last Stage back. Everyone who reaches a later Stage places above everyone who left an earlier one. Within a Stage, each Format's own rule applies (core §4.6, round robin §5).                                               |
| 10  | Corrections across a hand-over                         | Once the next Stage has started, refused if they'd change who leaves at the hand-over or their Entry Seed. Within a Bracket, as today.                                                                                                       |
| 11  | A Participant DQ'd after surviving a Bracket's Cut     | Decided by the user on 2026-12-15. If they are DQ'd from the Tournament before the next Stage starts, their Entry Seed stays empty and they place 1 + the Cut, like round robin decision 19. The Cut doesn't shrink, so a place goes unused. |
| 12  | Winners Bracket losers waiting to drop at a W + 2W Cut | They count as Losers side Qualifiers for Entry Seeds.                                                                                                                                                                                        |
| 13  | First To overrides in a later Bracket                  | Top N means the Top N of that Bracket.                                                                                                                                                                                                       |
| 14  | A Pool that loses a place to a vacant Entry Seed       | It plays with fewer Participants, even below 3. Vacancies are only known from results, so the setup checks don't see them.                                                                                                                   |

## 2. The model

### 2.1 Stages and Brackets

- A Tournament has one or more Stages in order. Each has its own Format: **Round robin**, **Single Elimination** or **Double Elimination**.
- A **Bracket** is a run of one or more consecutive elimination Stages with the same Format. Inside a Bracket, ADR-0002 holds: its Stages and Pools are slices of it, Qualifiers keep their slots, Cuts are points it passes through, and nothing is re-seeded.
- A Tournament may have no Bracket, one, or several. Two Brackets next to each other have different Formats (an elimination Stage with the Bracket's own Format just extends it); otherwise a round robin Stage stands between them.
- Every Stage except the last has a Cut. The last Stage has exactly 1 Pool and no Cut. Only an elimination last Stage plays to Grand Finals, so Grand Finals Reset only shows then, and it applies to the last Bracket only, never to an earlier one, even a Double Elimination one (decided by the user on 2026-12-15).
- **The Tournament's Format** is read from its Stages: each round robin Stage and each Bracket, in order, joined by "→". For example _Round robin → Round robin → Double Elimination_, or _Single Elimination → Round robin_. The five names from round robin §2.1 are the simple cases of this.

### 2.2 Hand-overs

A **hand-over** is where Qualifiers leave a Stage for one that isn't part of the same Bracket: out of a round robin Stage, out of a Bracket into a round robin Stage, or out of a Bracket into an elimination Stage of the other Format. At every hand-over:

- The Qualifiers get an **Entry Seed** in the Stage they enter (§3).
- The Stage they enter is laid out from the Entry Seeds when it starts: a Bracket with the usual Seed order and Byes, or round robin Pools by snaking (round robin §2.3).
- A Participant DQ'd from the Tournament never qualifies at a hand-over. Their Entry Seed stays empty, nobody is promoted, and the Cut doesn't change (round robin decision 19). In a Bracket the empty place plays as a Bye. In a round robin Pool it's simply left out, so that Pool plays with one fewer Participant.

Between two Stages of the same Bracket there's no hand-over. Qualifiers keep their slots, as today.

## 3. Entry Seeds

The engine works out Entry Seeds when the next Stage starts. Nobody sets them by hand, and they aren't stored: once the next Stage has started, nothing that decides them can change (§5).

**Out of a round robin Stage** (round robin §2.6, now for either kind of next Stage):

1. All 1st Finishes, ordered by Seed, then all 2nd Finishes by Seed, and so on.
2. Spread: within the same Finish, Qualifiers swap places so Participants from the same Pool are apart where possible: in opposite halves (and different quarters) of a Bracket, or in different Pools of a round robin Stage. A swap only ever happens within one Finish.

**Out of a Bracket** (into a round robin Stage, or into a Bracket of the other Format):

1. Winners-side Qualifiers first, then Losers-side ones (Single Elimination has only one side), each ordered by Seed.
2. Placed in that order: snaked into round robin Pools, or placed in the new Bracket with the usual Seed order and Byes. There's no spreading step: the old Bracket's Pools aren't kept apart.

**"Seed" in both lists** is the Participant's Seed in the Stage they're leaving: their Tournament Seed in a Stage before any hand-over, otherwise the Entry Seed they got when entering it.

**Shown as** the Seed next to the Entry Name in the Stage they entered and every later Stage of the same Bracket. The Tournament Seed is unchanged and still shown on the Participants list.

**Side:** a Qualifier entering a Double Elimination Bracket at a hand-over starts in the Winners Bracket, as round robin decision 7 says.

## 4. Setup

### 4.1 The Stages editor

- **Add Stage** sits under the last Stage, and between Stages. It asks for the new Stage's Format (Round robin, Single Elimination, Double Elimination) and adds it with that Format's defaults: a round robin Stage with 1 Pool, its Stage's default Tie-breakers and First To; an elimination Stage with 1 Pool. An elimination Stage with the same Format as the elimination Stage before it joins that Bracket; one with the other Format starts a new Bracket at a hand-over, and the editor says which.
- A Stage that's no longer last gets a Cut: a round robin Stage gets 2 Qualifiers per Pool (round robin decision 21), and an elimination Stage gets the first valid Cut from the suggestions (ui-core §5.5).
- **Remove Stage** is on every Stage while there's more than one.
- Each Stage's card shows its Format. Changing the Format of an existing Stage is done by removing it and adding another.
- The Tournament's Format (§2.1) updates as Stages are added and removed, and the checks (§4.3) run inline as today.

### 4.2 Creating a Tournament, and Settings

- The create form keeps the five Format presets from round robin §2.1. They're starting points: after creating, the Admin can add and remove Stages freely.
- Settings shows the Tournament's Format. Its dropdown keeps the five presets, and choosing one replaces the Stages with that preset's, after a confirmation if they had been edited. When the Stages match no preset, the dropdown shows **Custom: [the Format chain]**, which isn't a choice of its own.
- The Stages editor no longer says "Change its Format to add a Bracket". Add Stage does that.

### 4.3 Checks

These replace round robin §3.3.1 and run with the rest of round robin §3.3 and core §4.1:

1. There's at least one Stage. The last has 1 Pool and no Cut. Every other Stage has a Cut (for round robin, Qualifiers per Pool of at least 1).
2. Each Bracket passes core §4.1 with the number of Participants entering it: all of them for a Bracket that starts the Tournament, otherwise the Cut of the Stage before it.
3. Each round robin Stage passes round robin §3.3.2–§3.3.5 with the number of Participants entering it. Its Pool sizes come from snaking that number into its Pools.
4. Cuts get strictly smaller from Stage to Stage.

## 5. Running

- **Starting a Stage after a hand-over** works out the Entry Seeds (§3) and lays the Stage out from them: a Bracket's first Stage as round robin §2.6, or a round robin Stage's Pools by snaking. Its Matches are created as each Format says. A Stage within a Bracket starts as today.
- **A Participant DQ'd from the Tournament** who still enters a later Stage (because they were DQ'd after the hand-over) has every Match there complete as a DQ loss as soon as their opponent is known, as today. In a round robin Stage, all of them complete when it starts.
- **Corrections:** before the next Stage starts, as each Format allows. Once it has started, a correction in the Stage before a hand-over is refused if it would change who qualifies or any Entry Seed, and the panel says why. Inside a Bracket, the Stage boundary rule is as today (core §4.4).
- **Offline reporting** (ADR-0003): the chain still ends at the end of the current Stage.
- **Match queue, reporting and live events** are unchanged: each Stage's Matches behave as their Format says.

## 6. Placements

Worked from the last Stage back:

- Participants in the last Stage take the top Placements by its Format's rule: Finish in a round robin Pool, the elimination Placements in a Bracket.
- Each earlier Stage's non-Qualifiers place below everyone who qualified from it, by that Stage's rule: shared by Finish across Pools for round robin (round robin §5), shared by the Round they were knocked out in for a Bracket (core §4.6).
- So the Placement number is always 1 + the number of Participants who finished above them, counting everyone who reached a later Stage as above.
- When the shared Placements appear follows round robin decisions 16 and 17: a round robin Stage's non-Qualifier Placements appear once all its Pools complete. A round robin last Stage has no Placements until it completes.
- The DQ rules are unchanged: never played a Match, no Placement. A Participant who survives a Bracket's Cut and is DQ'd before the next Stage starts places 1 + the Cut, and everyone knocked out in that Bracket starts at 1 + the Cut + the number of such Participants.

## 7. Projection

The rule stays "the higher Seed wins", with Seed meaning the Seed in that Stage: the Tournament Seed before any hand-over, the Entry Seed after one. Projected Qualifiers at a hand-over get projected Entry Seeds by §3, and the projection carries on through every later Stage, as round robin §6 does into a Bracket. A round robin last Stage shows its projected Standings, and the projected Tournament winner is its projected 1st.

## 8. Pages

- **Stage tabs** follow the Stages, whatever their Formats. Each Stage page is drawn by its Format: Pools, Standings and the match grid for round robin, the Bracket section for elimination.
- **Qualifier markers** say "→ Top {Cut}", as round robin decision 22, for a round robin Stage and for a Bracket's Qualifier slots at a hand-over.
- **The Tournament page header, Home and the Event page** show the Format chain (§2.1). Their progress line uses the current Stage's own form (round robin decision 20 for round robin).
- **Link preview cards** use each Stage's own card. The Tournament card's Placements follow §6.

## 9. Data

- **Bracket Matches** need the Bracket in their identity: two Brackets in one Tournament can have Matches at the same side, Round and position. The key is (Bracket, side, Round, position), where the Bracket is its first Stage. Round robin Matches keep (Pool, Round, position).
- **Custom Round names** are keyed by Bracket as well as side and Round.
- **The Tournament's Format** is derived from its Stages (§2.1). The stored `Tournament.format` column is still written until #273 drops it: write the Format of the first Bracket, or Single Elimination when there's none (the previous release only reads it for Tournaments it can run).
- **Stages** need nothing new: Format, Cut, Pools, Qualifiers per Pool and Tie-breakers already cover every Stage.

## 10. Engine

The engine stays pure (ADR-0003). It gains:

- checks for any sequence (§4.3);
- Entry Seeds at every hand-over (§3), replacing the round robin-into-Bracket special case;
- a layout of every Bracket in the Tournament, each from its own entering Participants;
- the correction check across a hand-over (§5);
- Placements (§6) and projection (§7) over any sequence.

## 11. Out of scope

- Qualifiers entering a Double Elimination Bracket in the Losers Bracket.
- Setting Entry Seeds by hand.
- Moving a Stage up or down in the editor (remove and add instead).
