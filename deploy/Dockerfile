# Production images (docs/hospedagem.md). One file, three targets:
#   api   the Fastify API (Node, no dev tools, runs as a normal user)
#   web   Caddy with the built screens inside (HTTPS by itself, security headers from apps/web/seguranca)
#   tools one-shot jobs: migrations and the first admin (the same code as the API plus the database tools)
# Versions are fixed on purpose (CLAUDE.md): change them here, test, and build again.
# Render builds the LAST stage of the file, and passes the service's environment variables as build arguments: ALVO picks which
# image that last stage is (api or web-render). Docker Compose ignores it: it names its own target.
ARG ALVO=api
FROM node:24.20.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm CI=true
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@12.14.0 --activate
WORKDIR /repo

# ---- everything installed once, then built ----
FROM base AS construir
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
RUN pnpm --filter @glpi/shared build && pnpm --filter @glpi/api build && pnpm --filter @glpi/web exec vite build
# A self-contained copy of the API: only the production dependencies, with the shared package inside.
RUN pnpm --filter @glpi/api deploy --prod --legacy /saida/api
RUN cp -r apps/api/drizzle /saida/api/drizzle && cp -r apps/api/dist /saida/api/dist

# ---- the API ----
FROM node:24.20.0-bookworm-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=construir /saida/api /app
# Render only: builds the database URLs from the pieces Render gives and creates the three roles (docs/hospedagem-render.md).
COPY deploy/render/iniciar.mjs deploy/render/papeis.mjs deploy/render/verificar.mjs deploy/render/preparar.mjs /app/render/
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]

# ---- one-shot jobs (migrations, first admin): same image, other commands ----
FROM api AS tools
CMD ["node", "dist/db/migrar.js"]

# ---- the screens + HTTPS ----
FROM caddy:2.10.2-alpine AS web
COPY --from=construir /repo/apps/web/dist /srv/web
COPY deploy/Caddyfile /etc/caddy/Caddyfile

# ---- the screens on Render (Render ends the HTTPS, so Caddy speaks plain HTTP) ----
FROM caddy:2.10.2-alpine AS web-render
# The official image gives /usr/bin/caddy the file capability to bind ports below 1024. Render starts containers without that capability
# ("exec /usr/bin/caddy: operation not permitted"), and here Caddy listens on port 10000 anyway: remove it.
RUN apk add --no-cache libcap && setcap -r /usr/bin/caddy && apk del libcap
COPY --from=construir /repo/apps/web/dist /srv/web
COPY deploy/render/Caddyfile /etc/caddy/Caddyfile

# ---- what Render builds (see ALVO at the top) ----
FROM ${ALVO} AS final
