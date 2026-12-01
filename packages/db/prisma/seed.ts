// Run by `pnpm db:seed` (Prisma's `migrations.seed` in prisma.config.ts, which loads the root .env).
import { createPrismaClient, seedTitles } from "../src/index";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL (see .env.example)");

const db = createPrismaClient(process.env.DATABASE_URL);
try {
  await seedTitles(db);
} finally {
  await db.$disconnect();
}
