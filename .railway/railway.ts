// The Railway services for TournamentArc, one file for both environments (staging and production).
// See docs/deployment.md for how it is applied. Secrets never go in here: only `${{...}}` references,
// preserve() (keep whatever the owner set in Railway) and values that are public anyway.
import {
  bucket,
  defineRailway,
  github,
  postgres,
  preserve,
  project,
  redis,
  ref,
  service,
  volume,
} from "railway/iac";

export default defineRailway((ctx) => {
  const production = ctx.environment === "production";

  // The addresses from ADR-0004 ("Addresses"). Production is the bare domain.
  const webHost = production ? "tournament-arc.games" : "staging.tournament-arc.games";
  const realtimeHost = production ? "live.tournament-arc.games" : "live.staging.tournament-arc.games";

  const Postgres = postgres("Postgres", {
    region: "iad",
    volume: { allowOnlineResize: true, region: "iad", sizeMB: 500 },
  });
  Postgres.deploy = { multiRegionConfig: { iad: { numReplicas: 1 } } };
  Postgres.networking = { privateNetworkEndpoint: "postgres" };

  const Redis = redis("Redis", {
    region: "iad",
    volume: { allowOnlineResize: true, region: "iad", sizeMB: 500 },
  });
  Redis.deploy = {
    multiRegionConfig: { iad: { numReplicas: 1 } },
    startCommand:
      '/bin/sh -c "rm -rf $RAILWAY_VOLUME_MOUNT_PATH/lost+found/ && exec docker-entrypoint.sh redis-server --requirepass $REDIS_PASSWORD --save 60 1 --dir $RAILWAY_VOLUME_MOUNT_PATH"',
  };
  Redis.networking = { privateNetworkEndpoint: "redis" };

  // Uploaded images (ADR-0006): one private Storage Bucket per environment, with its own credentials. The
  // services that use it reference its variables (ENDPOINT, BUCKET, ACCESS_KEY_ID, SECRET_ACCESS_KEY,
  // REGION), which are the names apps/web/src/server/storage.ts reads. No backups or versioning.
  const images = bucket("images", { region: "iad" });
  const imageBucketEnv = {
    ENDPOINT: ref(images, "ENDPOINT"),
    BUCKET: ref(images, "BUCKET"),
    ACCESS_KEY_ID: ref(images, "ACCESS_KEY_ID"),
    SECRET_ACCESS_KEY: ref(images, "SECRET_ACCESS_KEY"),
    REGION: ref(images, "REGION"),
  };

  const alerts = { usage: { "80": {}, "95": {}, "100": {} } };
  const postgresVolume = volume("postgres-volume", {
    alerts,
    allowOnlineResize: true,
    region: "iad",
    sizeMB: 500,
  });
  const redisVolume = volume("redis-volume", {
    alerts,
    allowOnlineResize: true,
    region: "iad",
    sizeMB: 500,
  });

  // Where each app service's build comes from (docs/deployment.md). Staging builds GitHub `main` once CI passes
  // ("Wait for CI"). The CLI treats a missing `source` as "remove it", so staging has to say so here. Production
  // runs a GHCR image by SHA that promote.yml sets, so it gives no source here.
  const source = production
    ? {}
    : { source: github("MandatoryGarbage/TournamentArc", { branch: "main", checkSuites: true }) };

  const web = service("web", {
    ...source,
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // Runs without a shell, so it must stay one plain command. Written by #148 (docs/deployment.md).
    preDeploy: "node /app/migrate/predeploy.mjs",
    replicas: { iad: 1 },
    domains: [webHost],
    env: {
      NODE_ENV: "production",
      RAILWAY_DOCKERFILE_PATH: "apps/web/Dockerfile",
      DATABASE_URL: Postgres.env.DATABASE_URL,
      REDIS_URL: Redis.env.REDIS_URL,
      BETTER_AUTH_URL: `https://${webHost}`,
      REALTIME_URL: `https://${realtimeHost}`,
      ...imageBucketEnv,
      // Set by the owner in Railway, per environment.
      BETTER_AUTH_SECRET: preserve(),
      DISCORD_CLIENT_ID: preserve(),
      DISCORD_CLIENT_SECRET: preserve(),
      BETA_ALLOWED_DISCORD_IDS: preserve(),
      // Optional ones, listed so an apply doesn't delete them.
      SITE_ADMIN_DISCORD_IDS: preserve(),
      CREATION_LIMIT_PER_DAY: preserve(),
      IMAGE_UPLOAD_LIMIT_PER_DAY: preserve(),
      BETA_NOINDEX: preserve(),
      SENTRY_DSN: preserve(),
      SENTRY_ENVIRONMENT: preserve(),
    },
  });

  // Deletes the bucket objects of images removed more than 7 days ago (ADR-0006), then their rows: the web
  // image's `node /app/migrate/purge-images.mjs`, run once a day and then stopped. Like `web`, it builds
  // from GitHub `main` on staging and runs the same image as `web` in production (docs/deployment.md).
  const purgeImages = service("purge-images", {
    ...source,
    startCommand: "node /app/migrate/purge-images.mjs",
    deploy: { cronSchedule: "17 3 * * *", restartPolicyType: "NEVER" },
    env: {
      NODE_ENV: "production",
      RAILWAY_DOCKERFILE_PATH: "apps/web/Dockerfile",
      DATABASE_URL: Postgres.env.DATABASE_URL,
      ...imageBucketEnv,
    },
  });

  const realtime = service("realtime", {
    ...source,
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { iad: 1 },
    domains: [realtimeHost],
    env: {
      NODE_ENV: "production",
      RAILWAY_DOCKERFILE_PATH: "apps/realtime/Dockerfile",
      REDIS_URL: Redis.env.REDIS_URL,
      WEB_ORIGIN: `https://${webHost}`,
      SENTRY_DSN: preserve(),
      SENTRY_ENVIRONMENT: preserve(),
    },
  });

  return project("tournamentarc", {
    variables: { managed: true },
    resources: [realtime, Postgres, Redis, web, purgeImages, images, postgresVolume, redisVolume],
  });
});
