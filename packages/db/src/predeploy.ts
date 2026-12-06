// The web image's pre-deploy step, built into /app/migrate/predeploy.mjs (`pnpm --filter
// @tournamentarc/db build:predeploy`). Railway runs it as `node /app/migrate/predeploy.mjs`, with no
// shell, so the two steps are chained here: `prisma migrate deploy`, then the idempotent Titles seed.
// Either failing exits non-zero, which stops the deploy. Running it again changes nothing.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { createPrismaClient, seedTitles } from "./index";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("predeploy: DATABASE_URL is not set");
  process.exit(1);
}

// Next to the built script in the image: Prisma's CLI and prisma.config.ts, installed by the web
// Dockerfile's `migrate` stage.
const here = import.meta.dirname;

console.log("predeploy: prisma migrate deploy");
const migrate = spawnSync(
  process.execPath,
  [
    path.join(here, "node_modules/prisma/build/index.js"),
    "migrate",
    "deploy",
    "--config",
    path.join(here, "prisma.config.ts"),
  ],
  { stdio: "inherit" },
);
if (migrate.status !== 0) {
  console.error(
    `predeploy: prisma migrate deploy failed (${migrate.error?.message ?? `exit ${migrate.status}`})`,
  );
  process.exit(1);
}

console.log("predeploy: seeding Titles");
const db = createPrismaClient(databaseUrl);
try {
  await seedTitles(db);
} catch (error) {
  console.error("predeploy: seeding Titles failed", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
if (!process.exitCode) console.log("predeploy: done");
