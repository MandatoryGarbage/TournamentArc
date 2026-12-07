import type { HomeEntry, MyEntry, TournamentListItem } from "@tournamentarc/shared";

// Flattens Home and My Tournaments entries to their Tournaments, Events' nested ones included, for
// tests that only care which Tournaments are listed.

export const homeTournaments = (entries: HomeEntry[]): TournamentListItem[] =>
  entries.flatMap((e) => (e.kind === "tournament" ? [e] : e.tournaments));

export const myTournamentItems = (entries: MyEntry[]): TournamentListItem[] =>
  entries.flatMap((e) => (e.kind === "tournament" ? [e] : e.tournaments));
