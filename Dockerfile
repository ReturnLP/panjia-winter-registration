FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/data/registrations.db

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.mjs ./
COPY src ./src
COPY public ./public

# Render mounts the persistent disk at runtime. Running as root allows the
# mounted directory to be initialized reliably across platforms.
RUN mkdir -p /data /var/data

EXPOSE 3000
VOLUME ["/data"]

CMD ["node", "server.mjs"]
