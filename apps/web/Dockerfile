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
# Build-time placeholders only: modules read these when they load, and none reaches the image's
# runtime environment.
RUN BETTER_AUTH_URL=http://localhost:3000 BETTER_AUTH_SECRET=build-only-placeholder-secret-0123456789 \
    pnpm --filter @tournamentarc/web build

# Prisma's CLI and the migrations, for the pre-deploy step `prisma migrate deploy`. The versions
# match packages/db/package.json.
FROM node:26-slim AS migrate
WORKDIR /migrate
RUN echo '{"type":"module"}' > package.json && npm install --no-audit --no-fund prisma@7.10.1 dotenv@18.0.9
COPY packages/db/prisma ./prisma
COPY packages/db/prisma.config.ts ./prisma.config.ts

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
# Pre-deploy migration (run from /app/migrate): node_modules/.bin/prisma migrate deploy
CMD ["node", "server.js"]
