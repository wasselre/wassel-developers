# The connect relay (infra/connect-relay) on Google Cloud Run (docs/cloud-run.md). Vercel does
# not use it. No settings are built in: its secrets come from Secret Manager when it runs.
FROM node:24.10.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN node server/build.mjs

FROM node:24.10.0-bookworm-slim
WORKDIR /app
ARG APP_COMMIT_SHA
ENV NODE_ENV=production PORT=8080 APP_BEHIND_LOAD_BALANCER=true APP_COMMIT_SHA=${APP_COMMIT_SHA}
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/health.mjs ./server/health.mjs
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "server/dist/relay.js"]
