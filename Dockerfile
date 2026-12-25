# Production images (docs/modules/platform/deployment.md). One target per image:
#   docker build --target api .     API, worker, migrations, maintenance scripts
#   docker build --target web .     storefront
#   docker build --target admin .   admin and POS
# An image holds no configuration: every value comes from the environment of
# the container, and the process stops at startup when one is missing.

FROM node:24-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /repo

# --- The part of the monorepo that one app needs ---------------------------

FROM base AS source
COPY . .
# The same turbo as in the repository, without installing the whole workspace.
RUN npm install --global "turbo@$(node -p "require('./package.json').devDependencies.turbo")"

FROM source AS source-api
RUN turbo prune @flower/api --docker
FROM source AS source-web
RUN turbo prune @flower/web --docker
FROM source AS source-admin
RUN turbo prune @flower/admin --docker

# --- Builds: manifests first, so a code change does not reinstall packages -

FROM base AS build-api
COPY --from=source-api /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=source-api /repo/out/full/ ./
RUN pnpm turbo run build --filter=@flower/api
# Production dependencies only, with the workspace packages copied in.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm --filter @flower/api deploy --prod --legacy --store-dir /pnpm/store /app/deployed \
  && mkdir /app/api \
  && mv /app/deployed/node_modules /app/deployed/package.json /app/api/ \
  && cp -r apps/api/dist apps/api/drizzle /app/api/

FROM base AS build-web
COPY --from=source-web /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=source-web /repo/out/full/ ./
# Tailwind reads every file that .gitignore does not exclude. Without it the
# server build also reads the finished client build, and its pages link to a
# stylesheet that does not exist.
COPY .gitignore ./
RUN pnpm turbo run build --filter=@flower/web

FROM base AS build-admin
COPY --from=source-admin /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=source-admin /repo/out/full/ ./
COPY .gitignore ./
# The admin shows the repository's documents; turbo prune leaves them out.
COPY docs ./docs
RUN pnpm turbo run build --filter=@flower/admin

# --- What runs in production -------------------------------------------------

FROM node:24-bookworm-slim AS runtime
LABEL org.opencontainers.image.source=https://github.com/DevAgassi/flower-network
ENV NODE_ENV=production
WORKDIR /app
# Nothing installs packages here, and npm brings vulnerable packages of its own.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
  /usr/local/bin/yarn /usr/local/bin/yarnpkg
USER node

FROM runtime AS api
COPY --from=build-api /app/api ./
EXPOSE 3001
CMD ["node", "dist/main.js"]

FROM runtime AS web
COPY --from=build-web /repo/apps/web/.output ./.output
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]

FROM runtime AS admin
# TanStack Start in SPA mode: the server answers every page with the empty
# shell, as in development. Without it the built server renders pages itself.
ENV TSS_SHELL=true
COPY --from=build-admin /repo/apps/admin/.output ./.output
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
