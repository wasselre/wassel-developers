FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY config/isolation.json config/manychat-collector.json ./config/
COPY scripts/_lib/serviceClient.mjs ./scripts/_lib/serviceClient.mjs
COPY scripts/manychat-mirror ./scripts/manychat-mirror
COPY scripts/manychat-replies/browser.mjs ./scripts/manychat-replies/browser.mjs
COPY release.json ./release.json
USER node
CMD ["node", "scripts/manychat-mirror/cloud-worker.mjs", "watch"]
