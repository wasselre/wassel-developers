# Wassel HQ (control/app) on Google Cloud Run (docs/cloud-run.md). Vercel does not use it.
# Built with control's own stack address and public key (build arguments, not secrets), as
# scripts/jobs/build-hq.mjs builds it for Vercel; served by server/hq.ts with the same headers.
FROM node:24.10.0-bookworm-slim AS build
WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=6144
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG CONTROL_DATA_ORIGIN
ARG CONTROL_ANON_KEY
ARG APP_COMMIT_SHA
RUN test -n "$CONTROL_DATA_ORIGIN" && test -n "$CONTROL_ANON_KEY" && test -n "$APP_COMMIT_SHA" \
 && VITE_CONTROL_FAKE=0 VITE_CONTROL_SUPABASE_URL="$CONTROL_DATA_ORIGIN" VITE_CONTROL_SUPABASE_ANON_KEY="$CONTROL_ANON_KEY" \
    node node_modules/vite/bin/vite.js build --config control/app/vite.config.ts --outDir /app/hq-dist \
 && printf '{"commit":"%s","application":"wassel-hq"}\n' "$APP_COMMIT_SHA" > /app/hq-dist/version.json \
 && sed -i "s#</head>#<meta name=\"source-commit\" content=\"$APP_COMMIT_SHA\" /></head>#" /app/hq-dist/index.html \
 && node server/build.mjs && node server/precompress.mjs /app/hq-dist

FROM node:24.10.0-bookworm-slim
WORKDIR /app
ARG APP_COMMIT_SHA
ENV NODE_ENV=production PORT=8080 APP_BEHIND_LOAD_BALANCER=true APP_COMMIT_SHA=${APP_COMMIT_SHA}
COPY --from=build /app/hq-dist ./dist
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/health.mjs ./server/health.mjs
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "server/dist/hq.js"]
