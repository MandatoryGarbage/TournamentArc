// The scheduled purge job (ADR-0006, Cleanup): first marks description images no description refers to for
// 7 days, and avatars, banners and logos nothing uses 7 days after upload, as removed, then deletes the bucket objects, then the row, of every Image
// removed more than 7 days ago. Built into /app/migrate/purge-images.mjs in the web image (see its
// Dockerfile) and run on a Railway cron schedule as `node /app/migrate/purge-images.mjs`. Locally:
// `pnpm --filter @tournamentarc/web purge-images`. Needs DATABASE_URL and the bucket's variables.
import { createPrismaClient } from "@tournamentarc/db";
import {
  purgeRemovedImages,
  retireUnreferencedDescriptionImages,
  retireUnusedUploads,
} from "../server/image-cleanup";
import { createObjectStore, storageConfigFromEnv } from "../server/storage";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("purge-images: DATABASE_URL is not set");
  process.exit(1);
}

const db = createPrismaClient(databaseUrl);
try {
  const retired = await retireUnreferencedDescriptionImages(db);
  console.log(`purge-images: marked ${retired.removed} unreferenced description images removed`);
  const unused = await retireUnusedUploads(db);
  console.log(
    `purge-images: marked ${unused.removed} unused avatars, banners and logos removed, failed ${unused.failed}`,
  );
  const result = await purgeRemovedImages(db, createObjectStore(storageConfigFromEnv()));
  console.log(`purge-images: purged ${result.purged}, failed ${result.failed}`);
  if (result.failed > 0 || unused.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error("purge-images:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
