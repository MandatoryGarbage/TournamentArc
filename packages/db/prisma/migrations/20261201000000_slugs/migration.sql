-- Tournament and Stage slugs (ui-core spec §4). A Tournament's slug is unique among standalone
-- Tournaments, which is every Tournament until Events arrive (spec §9). A Stage's is unique within
-- its Tournament.
--
-- Existing rows get slugs made from their names much as the app makes them: lowercase ASCII
-- letters and digits, everything else a single hyphen, at most 60 characters. A name that leaves
-- nothing becomes "tournament" or "stage", and a slug already taken gets "-2", "-3"… Oldest
-- Tournaments and earliest Stages pick first. A Stage can't take a slug a route under
-- /t/{tournament}/ uses ("manage"), the same list as RESERVED_STAGE_SLUGS in @tournamentarc/shared.

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN "slug" TEXT;
ALTER TABLE "Stage" ADD COLUMN "slug" TEXT;

CREATE FUNCTION pg_temp.slug_base(name TEXT, fallback TEXT) RETURNS TEXT AS $$
  SELECT COALESCE(
    NULLIF(trim(BOTH '-' FROM left(trim(BOTH '-' FROM regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')), 60)), ''),
    fallback)
$$ LANGUAGE SQL IMMUTABLE;

-- `base` with suffix `n` ("-2" and up), shortening `base` so the slug stays within 60 characters.
CREATE FUNCTION pg_temp.slug_candidate(base TEXT, n INT) RETURNS TEXT AS $$
  SELECT CASE WHEN n = 1 THEN base
    ELSE trim(BOTH '-' FROM left(base, 60 - length('-' || n))) || '-' || n
  END
$$ LANGUAGE SQL IMMUTABLE;

DO $$
DECLARE
  r RECORD;
  base TEXT;
  candidate TEXT;
  n INT;
BEGIN
  FOR r IN SELECT id, name FROM "Tournament" ORDER BY "createdAt", id LOOP
    base := pg_temp.slug_base(r.name, 'tournament');
    n := 1;
    LOOP
      candidate := pg_temp.slug_candidate(base, n);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "Tournament" WHERE slug = candidate);
      n := n + 1;
    END LOOP;
    UPDATE "Tournament" SET slug = candidate WHERE id = r.id;
  END LOOP;

  FOR r IN SELECT id, "tournamentId", name FROM "Stage" ORDER BY "tournamentId", position LOOP
    base := pg_temp.slug_base(r.name, 'stage');
    n := 1;
    LOOP
      candidate := pg_temp.slug_candidate(base, n);
      EXIT WHEN candidate <> ALL (ARRAY['manage']) AND NOT EXISTS (
        SELECT 1 FROM "Stage" WHERE "tournamentId" = r."tournamentId" AND slug = candidate);
      n := n + 1;
    END LOOP;
    UPDATE "Stage" SET slug = candidate WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE "Tournament" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "Stage" ALTER COLUMN "slug" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Tournament_slug_key" ON "Tournament"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Stage_tournamentId_slug_key" ON "Stage"("tournamentId", "slug");
