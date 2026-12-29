-- The seeded Titles usually played to three Games (docs/research/title-first-to.md). The seed only
-- adds missing Titles, so existing databases need this; a new one gets the values from the seed.
-- Tournaments already created keep their Stages' First To.
UPDATE "Title" SET "defaultFirstTo" = 3 WHERE "name" IN (
    'Avatar Legends: The Fighting Game',
    'BlazBlue: Cross Tag Battle',
    'Bushido Blade',
    'Divekick',
    'DNF Duel',
    'Garou: Mark of the Wolves',
    'Guilty Gear -Strive-',
    'Injustice 2',
    'Killer Instinct',
    'Marvel vs. Capcom 2',
    'Marvel vs. Capcom 3: Fate of Two Worlds',
    'Mortal Kombat 1',
    'Mortal Kombat 11',
    'Mortal Kombat X',
    'Power Rangers: Battle for the Grid',
    'Skullgirls 2nd Encore',
    'Super Street Fighter II Turbo',
    'Ultimate Marvel vs. Capcom 3',
    'Vampire Savior'
);
