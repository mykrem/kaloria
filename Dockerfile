# syntax=docker/dockerfile:1.7
# Kalória – multi-arch (linux/arm64, linux/amd64) image. Raspberry Pi 4-en is lefordul.

ARG NODE_IMAGE=node:26-trixie-slim

# ---------------------------------------------------------------- 1. build
FROM ${NODE_IMAGE} AS build
WORKDIR /src
ENV CI=1 HUSKY=0
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# A better-sqlite3 előre fordított binárist hoz (linux-arm64/x64), így nem kell C++ fordító.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund \
 && npm rebuild esbuild
COPY tsconfig.base.json CHANGELOG.md ./
COPY packages packages
COPY apps apps
ARG APP_VERSION=0.0.0-dev
ENV APP_VERSION=${APP_VERSION}
RUN npm run build

# ---------------------------------------------------------------- 2. csak futásidejű függőségek
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /src
ENV CI=1 HUSKY=0
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      --workspace @kaloria/server --include-workspace-root=false \
 && rm -rf node_modules/@kaloria \
 && find node_modules/better-sqlite3/prebuilds -name '*.node' ! -name "linux-$(uname -m | sed 's/aarch64/arm64/;s/x86_64/x64/').node" -delete \
 && rm -rf node_modules/better-sqlite3/deps node_modules/better-sqlite3/src

# ---------------------------------------------------------------- 3. futtató image
FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION=0.0.0-dev
LABEL org.opencontainers.image.title="Kalória" \
      org.opencontainers.image.description="Self-hosted étel-analizátor és kalóriakövető PWA" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${APP_VERSION}"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8090 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups \
    STATIC_DIR=/app/public \
    MIGRATIONS_DIR=/app/drizzle \
    APP_VERSION=${APP_VERSION} \
    NODE_OPTIONS="--max-old-space-size=192"
WORKDIR /app
RUN mkdir -p /data /backups && chown node:node /data /backups
COPY --from=prod-deps --chown=node:node /src/node_modules ./node_modules
COPY --from=build --chown=node:node /src/apps/server/dist ./dist
COPY --from=build --chown=node:node /src/apps/server/drizzle ./drizzle
COPY --from=build --chown=node:node /src/apps/web/dist ./public
RUN printf '{"type":"module"}' > package.json
USER node
EXPOSE 8090
VOLUME ["/data", "/backups"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8090)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/server.js"]
