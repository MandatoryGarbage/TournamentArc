import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Integration tests need the Docker Compose Postgres and Redis: `pnpm db:up`.
    globalSetup: ["src/server/testing/global-setup.ts"],
  },
});
