import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The repo keeps a single .env at the root (see .env.example), and Next only reads apps/web/.env.
// Variables already set in the environment win.
const rootEnv = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// Other addresses the dev server is opened at, such as a phone on the LAN (see "Testing on a phone"
// in README.md). Next blocks its dev resources from any host it isn't told about, and the page then
// never hydrates.
const devHosts = (process.env.DEV_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => new URL(origin).hostname);

const nextConfig: NextConfig = {
  // The end-to-end run builds into its own directory (see playwright.config.ts), so it can run next
  // to `pnpm dev`.
  // A self-contained server for the Docker image (apps/web/Dockerfile). The tracing root is the repo
  // root so the workspace packages and the Prisma client are included.
  output: "standalone",
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  distDir: process.env.NEXT_DIST_DIR || ".next",
  allowedDevOrigins: devHosts,
  // Workspace packages ship TypeScript source, so Next compiles them.
  transpilePackages: ["@tournamentarc/bracket-engine", "@tournamentarc/shared"],
  experimental: {
    // Set by `next upgrade --agent=security`: the kind of upgrade this app takes.
    agentUpgrade: "security",
  },
};

export default nextConfig;
