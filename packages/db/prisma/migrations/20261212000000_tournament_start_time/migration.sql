-- A Tournament's optional start date and time, and an Event's time zone (docs/specs/ui-core.md §5.1,
-- docs/specs/events.md §2.1). Expand-only: three nullable columns, so existing rows are unaffected.
ALTER TABLE "Tournament" ADD COLUMN "startsAt" TIMESTAMPTZ(3),
ADD COLUMN "timeZone" TEXT;

ALTER TABLE "Event" ADD COLUMN "timeZone" TEXT;
