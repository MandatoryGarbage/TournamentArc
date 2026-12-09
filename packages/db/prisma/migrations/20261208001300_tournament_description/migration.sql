-- A Tournament can have a Markdown description. Nullable, so existing Tournaments are unchanged.
ALTER TABLE "Tournament" ADD COLUMN "description" TEXT;
