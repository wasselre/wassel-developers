# The app image for one company on Google Cloud Run (docs/cloud-run.md). Vercel does not use it.
#
# One image per company: the browser's settings (VITE_...) are fixed when the app is built,
# so each company's image is built with that company's own addresses and public keys, passed
# as build arguments. None of them is a secret. Server keys never enter the image: Cloud Run
# gives them to the app from Secret Manager when it runs.
#
# The build fails closed like a Vercel build: scripts/check-isolation.mjs refuses settings
# that do not name one project (APP_PROJECT_REF, SUPABASE_URL, APP_DATA_ORIGIN, APP_ORIGIN).

FROM node:24.10.0-bookworm-slim AS build
WORKDIR /app
# The app's build needs more than Node's default heap (about 2 GB here); the build machine has 8 GB.
ENV NODE_OPTIONS=--max-old-space-size=6144
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG APP_PROJECT_REF
ARG VITE_APP_PROJECT_REF
ARG APP_ORIGIN
ARG APP_DATA_ORIGIN
ARG VITE_APP_DATA_ORIGIN
ARG SUPABASE_URL
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_ARCGIS_API_KEY
ARG VITE_VAPID_PUBLIC_KEY
ARG VITE_WA_CLOUD_APP_ID
ARG VITE_WA_CLOUD_CONFIG_ID
ARG VITE_FEATURE_FILES_LIBRARY
ARG VITE_FEATURE_RECORD_FILES
ARG APP_COMMIT_SHA
ARG APP_ENVIRONMENT=production
RUN npm run build:deploy && node server/build.mjs && node server/precompress.mjs dist

FROM node:24.10.0-bookworm-slim
WORKDIR /app
ARG APP_COMMIT_SHA
# The public (anon) key the browser bundle already carries; the server's signed-in routes read it too
# (SUPABASE_ANON_KEY), as Vercel gives them its VITE_ values. Public by design, never a server key.
ARG VITE_SUPABASE_ANON_KEY
ENV NODE_ENV=production \
    PORT=8080 \
    APP_BEHIND_LOAD_BALANCER=true \
    APP_COMMIT_SHA=${APP_COMMIT_SHA} \
    SUPABASE_ANON_KEY=${VITE_SUPABASE_ANON_KEY}
COPY --from=build /app/dist ./dist
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/smoke.mjs ./server/smoke.mjs
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "server/dist/index.js"]
