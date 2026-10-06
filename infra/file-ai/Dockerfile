FROM node:22-bookworm-slim AS build
WORKDIR /app/worker
COPY worker/package.json worker/package-lock.json ./
RUN npm ci
COPY worker/tsconfig.json ./
COPY worker/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/worker
COPY --from=build /app/worker/dist ./dist
COPY --from=build /app/worker/node_modules ./node_modules
COPY worker/package.json ./
COPY config/isolation.json config/file-ai.json /app/config/
ARG RELEASE_SHA
ENV RELEASE_SHA=$RELEASE_SHA NODE_ENV=production PORT=8080
USER node
CMD ["node", "dist/fileAi.js"]
