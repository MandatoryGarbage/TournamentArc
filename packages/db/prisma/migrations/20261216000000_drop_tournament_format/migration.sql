-- The contract half of the expand/contract migrations of v0.4.0 (docs/specs/round-robin.md §8,
-- docs/specs/stage-sequences.md §9, ADR-0005), run once v0.4.0 is live in every environment: nothing of
-- the release before it is serving any more, so what only it needed goes.
--
--   * `Tournament.format`: a Tournament's Format is derived from its Stages (`Stage.format`).
--   * `Tournament.roundNames`: custom Round names live on the Bracket's first Stage (`Stage.roundNames`).
--     A Round rename made on the release before during the cutover overlap isn't copied across, as
--     #299 noted.
--   * The `Stage_default_format` and `Match_default_bracket` triggers, which filled a Stage's Format and a
--     Match's Bracket for inserts by the release before. Everything now names them.
--
-- The `Format` enum stays: `Stage.format` uses it.

DROP TRIGGER "Stage_default_format" ON "Stage";
DROP FUNCTION "Stage_default_format"();

DROP TRIGGER "Match_default_bracket" ON "Match";
DROP FUNCTION "Match_default_bracket"();

ALTER TABLE "Tournament" DROP COLUMN "format";
ALTER TABLE "Tournament" DROP COLUMN "roundNames";
