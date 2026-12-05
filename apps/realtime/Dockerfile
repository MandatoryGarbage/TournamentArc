# The realtime service's production image. Build from the repo root:
#   docker build -f apps/realtime/Dockerfile .
# It runs through tsx, because @tournamentarc/shared ships TypeScript source.

FROM node:26-slim
RUN npm install --global pnpm@12.17.0
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/realtime ./apps/realtime
COPY packages/shared ./packages/shared
# Only this service and what it depends on. tsx is a devDependency, so dev dependencies stay.
RUN NODE_ENV=development pnpm install --frozen-lockfile --filter "@tournamentarc/realtime..." \
    && chown -R node:node /repo
USER node
WORKDIR /repo/apps/realtime
EXPOSE 4000
CMD ["pnpm", "exec", "tsx", "src/index.ts"]
