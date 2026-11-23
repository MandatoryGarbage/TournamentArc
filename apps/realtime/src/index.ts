import { startRealtimeServer } from "./server";

const server = await startRealtimeServer({
  port: Number(process.env.REALTIME_PORT ?? 4000),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
});

console.log(`realtime listening on http://localhost:${server.port}`);
