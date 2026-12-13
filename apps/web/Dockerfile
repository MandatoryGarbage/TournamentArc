# The web app's production image. Build from the repo root:
#   docker build -f apps/web/Dockerfile .
# Nothing environment-specific is baked in, so one image serves every environment: the realtime
# address (REALTIME_URL) and everything else is read from the environment when it runs.

FROM node:26-slim AS build
RUN npm install --global pnpm@12.17.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @tournamentarc/db db:generate
# The pre-deploy script, bundled with `seedTitles` and the generated client. Its Prisma packages are
# installed in the migrate stage below.
RUN pnpm --filter @tournamentarc/db build:predeploy
# The scheduled job that purges removed images (ADR-0006), bundled the same way. Its packages are
# installed in the migrate stage below.
RUN pnpm --filter @tournamentarc/web build:purge-images
# Build-time placeholders only: modules read these when they load, and none reaches the image's
# runtime environment.
RUN BETTER_AUTH_URL=http://localhost:3000 BETTER_AUTH_SECRET=build-only-placeholder-secret-0123456789 \
    pnpm --filter @tournamentarc/web build

# The pre-deploy step, run by Railway as `node /app/migrate/predeploy.mjs`: `prisma migrate deploy`,
# then the Titles seed. Prisma's CLI and client, the migrations and the script live here. The
# versions match packages/db/package.json. The purge job (`node /app/migrate/purge-images.mjs`, a Railway
# cron service on this same image) lives here too, with the AWS SDK and zod it needs (versions match
# apps/web/package.json).
FROM node:26-slim AS migrate
WORKDIR /migrate
RUN echo '{"type":"module"}' > package.json && npm install --no-audit --no-fund prisma@7.10.1 @prisma/client@7.10.1 @prisma/adapter-pg@7.10.1 dotenv@18.0.9 @aws-sdk/client-s3@3.1189.0 zod@4.6.7
COPY packages/db/prisma ./prisma
COPY packages/db/prisma.config.ts ./prisma.config.ts
COPY --from=build /repo/packages/db/dist/predeploy.mjs ./predeploy.mjs
COPY --from=build /repo/apps/web/dist/purge-images.mjs ./purge-images.mjs

FROM node:26-slim AS run
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=migrate --chown=node:node /migrate /app/migrate
USER node
WORKDIR /app/apps/web
EXPOSE 3000
# Pre-deploy step (needs DATABASE_URL): node /app/migrate/predeploy.mjs
CMD ["node", "server.js"]
