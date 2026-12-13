-- Description images (#238): when the purge job last found a saved description that refers to the Image,
-- so one nothing has referred to for 7 days can be marked removed. A new nullable column and nothing
-- existing is touched, so it is safe to run against the code already deployed (ADR-0004).

-- AlterTable
ALTER TABLE "Image" ADD COLUMN "lastReferencedAt" TIMESTAMP(3);
