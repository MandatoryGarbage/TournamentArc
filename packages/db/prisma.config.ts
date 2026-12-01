import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// The repo keeps a single .env at the root.
config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    // `pnpm db:seed`: adds the fixed list of Titles. Safe to run more than once.
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Not required for `prisma generate`, so CI can generate the client without a database.
    url: process.env.DATABASE_URL ?? "",
  },
});
