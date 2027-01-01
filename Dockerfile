# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Strip the npm scripts so that editing them does not reinstall every package.
FROM base AS manifest
COPY package.json ./
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));delete p.scripts;fs.writeFileSync('package.json',JSON.stringify(p,null,2))"

# Only reruns when dependencies change. The Prisma client is generated later,
# so a schema change does not reinstall every package either.
FROM base AS dependencies
ENV NODE_ENV=development
COPY --from=manifest /app/package.json ./
COPY package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM dependencies AS prisma-client
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN npx prisma generate

# Backend and frontend are separate stages so that Docker builds them in parallel.
FROM prisma-client AS backend-builder
COPY tsconfig.server.json ./
COPY src ./src
RUN npx tsc -p tsconfig.server.json

FROM prisma-client AS frontend-builder
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_DISCORD_CLIENT_ID
ENV NODE_ENV=production \
    DATABASE_URL=file:/tmp/guildpilot-build.db \
    NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_DISCORD_CLIENT_ID=${NEXT_PUBLIC_DISCORD_CLIENT_ID}
COPY . .
# The cache only holds reusable compile and type-check state from earlier builds.
RUN --mount=type=cache,target=/app/.next/cache npx next build

FROM base AS backend
RUN apt-get update \
    && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
ENV PORT=3001 \
    HOST=0.0.0.0 \
    DOCKER_DEPLOYMENT=true
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=prisma-client --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node prisma ./prisma
COPY --from=backend-builder --chown=node:node /app/dist ./dist
COPY --chown=node:node docker/backend-entrypoint.sh /usr/local/bin/guildpilot-entrypoint
RUN chmod 0555 /usr/local/bin/guildpilot-entrypoint
USER node
EXPOSE 3001
ENTRYPOINT ["guildpilot-entrypoint"]

FROM base AS frontend
ENV PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=frontend-builder --chown=node:node /app/.next/standalone ./
COPY --from=frontend-builder --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
