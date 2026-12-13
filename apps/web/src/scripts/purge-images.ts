// The scheduled purge job (ADR-0006, Cleanup): deletes the bucket objects, then the row, of every Image
// removed more than 7 days ago. Built into /app/migrate/purge-images.mjs in the web image (see its
// Dockerfile) and run on a Railway cron schedule as `node /app/migrate/purge-images.mjs`. Locally:
// `pnpm --filter @tournamentarc/web purge-images`. Needs DATABASE_URL and the bucket's variables.
import { createPrismaClient } from "@tournamentarc/db";
import { purgeRemovedImages } from "../server/image-cleanup";
import { createObjectStore, storageConfigFromEnv } from "../server/storage";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("purge-images: DATABASE_URL is not set");
  process.exit(1);
}

const db = createPrismaClient(databaseUrl);
try {
  const result = await purgeRemovedImages(db, createObjectStore(storageConfigFromEnv()));
  console.log(`purge-images: purged ${result.purged}, failed ${result.failed}`);
  if (result.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error("purge-images:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
