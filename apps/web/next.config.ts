import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source, so Next compiles them.
  transpilePackages: ["@tournamentarc/bracket-engine", "@tournamentarc/shared"],
};

export default nextConfig;
