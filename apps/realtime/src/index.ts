import { existsSync } from "node:fs";
import path from "node:path";
import { startRealtimeServer } from "./server";
import { startSentry } from "./sentry";

// The repo keeps a single .env at the root (see .env.example). Variables already set in the
// environment win.
const rootEnv = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

startSentry();

// The web app's origin, plus any other address it's opened at in development (DEV_ALLOWED_ORIGINS),
// such as a phone on the LAN. Browsers on any other origin can't connect.
const webOrigins = [
  process.env.WEB_ORIGIN ?? "http://localhost:3000",
  ...(process.env.DEV_ALLOWED_ORIGINS ?? "").split(","),
]
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => new URL(origin).origin);

const server = await startRealtimeServer({
  // Hosts such as Railway and Fly set PORT.
  port: Number(process.env.PORT ?? process.env.REALTIME_PORT ?? 4000),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  webOrigins,
});

console.log(`realtime listening on http://localhost:${server.port}`);
