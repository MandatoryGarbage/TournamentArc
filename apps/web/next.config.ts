import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The repo keeps a single .env at the root (see .env.example), and Next only reads apps/web/.env.
// Variables already set in the environment win.
const rootEnv = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source, so Next compiles them.
  transpilePackages: ["@tournamentarc/bracket-engine", "@tournamentarc/shared"],
  experimental: {
    // Set by `next upgrade --agent=security`: the kind of upgrade this app takes.
    agentUpgrade: "security",
  },
};

export default nextConfig;
