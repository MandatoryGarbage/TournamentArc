import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Two projects, both run by `pnpm test`:
//   integration  the server operations, against the Docker Compose Postgres and Redis (`pnpm db:up`);
//   ui           components and other browser code in jsdom, with no database (`pnpm test:ui`).
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    projects: [
      {
        extends: true,
        // For the one integration test that renders a page (live-pages.test.tsx, in jsdom).
        plugins: [react()],
        test: {
          name: "integration",
          // Running a round robin or a Bracket to completion reads the whole Tournament for every report.
          testTimeout: 30_000,
          include: ["src/server/**/*.test.{ts,tsx}"],
          environment: "node",
          globalSetup: ["src/server/testing/global-setup.ts"],
          setupFiles: ["src/server/testing/no-concurrent-queries.ts"],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: "ui",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/server/**"],
          environment: "jsdom",
          setupFiles: ["src/test/setup.ts"],
        },
      },
    ],
  },
});
