# syntax=docker/dockerfile:1
# API and worker images. The same images run under Docker Compose locally and at the
# Launch and Growth stages (docs/decisions/0001-technology-baseline.md).

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/platform/package.json packages/platform/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/db/package.json packages/db/
COPY packages/billing/package.json packages/billing/
COPY packages/tokens/package.json packages/tokens/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
RUN pnpm install --frozen-lockfile --filter tornaki --filter "@tornaki/api..." --filter "@tornaki/worker..."
COPY tsconfig.base.json tsconfig.json ./
COPY packages/platform packages/platform
COPY packages/contracts packages/contracts
COPY packages/domain packages/domain
COPY packages/db packages/db
COPY packages/billing packages/billing
COPY apps/api apps/api
COPY apps/worker apps/worker
RUN pnpm exec tsc -b apps/api apps/worker \
 && pnpm --filter @tornaki/api deploy --legacy --prod /out/api \
 && pnpm --filter @tornaki/worker deploy --legacy --prod /out/worker

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

FROM runtime AS api
COPY --from=build /out/api ./
# Migrations ship with the API image; the one-off migrate step runs from it.
COPY db ./db
ENV MIGRATIONS_DIR=/app/db/migrations SEEDS_DIR=/app/db/seeds
# Folder for the local WhatsApp code sink, owned by the runtime user so a Compose volume
# mounted here is writable. Unused unless WHATSAPP_MODE=fake (local and test only).
RUN mkdir -p /home/node/codes /home/node/gateway /home/node/evidence && chown node:node /home/node/codes /home/node/gateway /home/node/evidence
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build /out/worker ./
# Local fake folders (gateway state shared with the API, accounting and notice sinks), unused
# unless the fakes are switched on (local and test only).
RUN mkdir -p /home/node/gateway /home/node/accounting /home/node/notices /home/node/mailbox \
 && chown node:node /home/node/gateway /home/node/accounting /home/node/notices /home/node/mailbox
USER node
CMD ["node", "dist/main.js"]
