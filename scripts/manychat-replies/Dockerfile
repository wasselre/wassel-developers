FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY config/isolation.json config/manychat-replies.json ./config/
COPY scripts/_lib/serviceClient.mjs ./scripts/_lib/serviceClient.mjs
COPY scripts/manychat-replies ./scripts/manychat-replies
USER node
CMD ["node", "scripts/manychat-replies/worker.mjs", "watch"]
