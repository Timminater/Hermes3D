# syntax=docker/dockerfile:1
FROM node:22.22.1-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm_ca,target=/run/secrets/npm_ca \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    npm ci --ignore-scripts --omit=dev

FROM node:22.22.1-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm_ca,target=/run/secrets/npm_ca \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    npm ci --ignore-scripts
COPY . .
ARG HERMES3D_BUILD_ID
ENV NEXT_TELEMETRY_DISABLED=1
RUN HERMES3D_BUILD_ID="$HERMES3D_BUILD_ID" npm run build

FROM node:22.22.1-slim AS runner
WORKDIR /app
ARG HERMES3D_BUILD_ID
ARG SOURCE_REPOSITORY=https://github.com/Timminater/Hermes3D
LABEL org.opencontainers.image.source="$SOURCE_REPOSITORY" \
      org.opencontainers.image.revision="$HERMES3D_BUILD_ID" \
      org.opencontainers.image.description="Hermes3D — a 3D workspace for AI agents." \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HERMES_STATE_DIR=/app/state
RUN mkdir -p /app/state /app/.certs && chown node:node /app/state /app/.certs

COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/server ./server
COPY --from=builder --chown=node:node /app/package.json /app/next.config.mjs ./
COPY --from=builder --chown=node:node /app/LICENSE /app/src/app/fonts/*-OFL.txt ./licenses/
COPY --from=deps /app/node_modules ./node_modules

USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
