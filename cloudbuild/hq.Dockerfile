# Wassel HQ (control/app) on Google Cloud Run (docs/cloud-run.md). Vercel does not use it.
# HQ is built by scripts/jobs/build-hq.mjs, the same script as for Vercel: Control's data address from
# scripts/jobs/control-binding.json (which must say moved: true), the public key's ref and role checked, the bundle
# checked to name only the stack, and version.json with commit, controlProjectRef and dataOrigin. The key comes as a
# build argument, read from the binding's Secret Manager secret by cloudbuild/hq.yaml (it is public: it ships in the
# bundle). The sales map's two public keys (Esri, Google) come the same way when hq.yaml names their secrets, and are
# empty otherwise (HQ then says the map is not available). Served by server/hq.ts with the same headers as on Vercel.
FROM node:24.10.0-bookworm-slim AS build
WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=6144
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG CONTROL_ANON_KEY
ARG APP_COMMIT_SHA
ARG ARCGIS_API_KEY=
ARG GOOGLE_MAPS_API_KEY=
RUN test -n "$CONTROL_ANON_KEY" && test -n "$APP_COMMIT_SHA" \
 && FLEET_CONTROL_REF="$(node -p "require('./scripts/jobs/control-binding.json').ref")" \
    HQ_BUILD_COMMIT="$APP_COMMIT_SHA" HQ_BUILD_ANON_KEY="$CONTROL_ANON_KEY" HQ_BUILD_OUT=/app/hq-dist \
    HQ_BUILD_ARCGIS_KEY="$ARCGIS_API_KEY" HQ_BUILD_MAPS_KEY="$GOOGLE_MAPS_API_KEY" \
    node scripts/jobs/build-hq.mjs \
 && rm /app/hq-dist/vercel.json \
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
