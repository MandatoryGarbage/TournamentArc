// `pnpm db:seed:demo [--user <id>]`: demo Tournaments for looking at the app by hand. Development only.
// See "Demo data" in README.md, and src/server/demo-seed.ts for what it creates.
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { createPrismaClient } from "@tournamentarc/db";
import { seedDemo } from "../server/demo-seed";

if (process.env.NODE_ENV === "production") {
  console.error(
    "The demo seed is for local development only, and NODE_ENV is production. Nothing was changed.",
  );
  process.exit(1);
}

const { values } = parseArgs({ options: { user: { type: "string" } } });

const rootEnv = path.resolve(import.meta.dirname, "../../../../.env");
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL (see .env.example)");

const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const db = createPrismaClient(process.env.DATABASE_URL);
try {
  const result = await seedDemo(db, { userId: values.user });

  if (result.removed > 0) console.log(`Removed ${result.removed} previous demo Tournament(s).`);
  console.log("Created the demo Tournaments:");
  for (const t of result.tournaments) console.log(`  ${t.name.padEnd(28)} ${baseUrl}/t/${t.slug}`);
  console.log("Created the demo Events:");
  for (const e of result.events) console.log(`  ${e.name.padEnd(28)} ${baseUrl}/e/${e.slug}`);
  console.log(`Organizer of each Tournament: ${result.organizer.name} (placeholder, can't sign in).`);
  if (result.adminIsRealUser) {
    console.log(`Admin of each: ${result.admin.name} (${result.admin.id}).`);
  } else {
    console.log(
      `Admin of each: ${result.admin.name} (placeholder, can't sign in). No User has signed in yet: ` +
        `sign in once with Discord at ${baseUrl}/sign-in, then run this again to become their Admin.`,
    );
  }
} catch (error) {
  console.error(`The demo seed failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
