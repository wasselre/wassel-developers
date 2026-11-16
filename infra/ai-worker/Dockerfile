# The combined AI worker (worker/src/aiWorker.ts): file AI, the designer and the writer's backup lane,
# later transcription and brochures. Merges infra/file-ai (ffmpeg) and infra/studio-designer (Chromium,
# fonts); infra/studio-writer needed nothing more. Node follows worker/package.json engines (>=22).
FROM node:22-bookworm-slim AS build
WORKDIR /app/worker
COPY worker/package.json worker/package-lock.json ./
RUN npm ci
COPY worker/tsconfig.json ./
COPY worker/src ./src
# The build compiles every worker module; the retired appWhatsAppAgent imports these two at compile time.
COPY config/isolation.json config/whatsapp-agent.json /app/config/
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
# ffmpeg reads audio and video for file AI; Chromium draws the designer's posts. Arabic and Latin text
# comes from the designer's embedded fonts; the Noto fonts (Arabic and Latin) only back them up.
# poppler-utils (pdfinfo, pdftotext, pdftoppm) and tesseract with Arabic and English are file AI's pages
# pipeline (worker/src/fileAi/reader): local tools, no network.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg chromium fonts-noto-core fonts-noto-color-emoji ca-certificates \
     poppler-utils tesseract-ocr tesseract-ocr-ara tesseract-ocr-eng \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/worker
COPY --from=build /app/worker/dist ./dist
COPY --from=build /app/worker/node_modules ./node_modules
COPY worker/package.json ./
# Each lane reads its own capability file; a lane whose file says off never starts.
# Every lane's file is read at start (lanes.ts switchedOnLanes), so a missing one stops the worker.
COPY config/isolation.json config/file-ai.json config/studio-designer.json config/studio-writer.json \
  config/transcription.json config/studio-brochures.json /app/config/
ARG RELEASE_SHA
ENV RELEASE_SHA=$RELEASE_SHA NODE_ENV=production PORT=8080 CHROMIUM_PATH=/usr/bin/chromium
USER node
# The image has no scripts/ or vite, so it runs the entry itself; the entry checks each lane's
# project and credential (`npm run start:ai` adds check-isolation.mjs for local starts).
CMD ["node", "dist/aiWorker.js"]
