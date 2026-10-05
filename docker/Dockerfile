# syntax=docker/dockerfile:1
# ─── Builder ───────────────────────────────────────────────────────────
FROM node:24-alpine AS builder

WORKDIR /app

# Copy manifest truoc de cache layer npm install
COPY package.json package-lock.json* ./

# npm ci de reproducible; --ignore-scripts de build image an toan
RUN npm ci --ignore-scripts

# Copy source sau
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

# Build TypeScript
RUN npm run build

# Giai doan: cai lai production deps da prune
RUN npm ci --omit=dev --ignore-scripts

# ─── Runtime ───────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime

# dumb-init de xu ly SIGTERM dung cach (graceful shutdown)
RUN apk add --no-cache dumb-init

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8000

# Khong chay voi root
RUN addgroup -S nodejs -g 1001 \
 && adduser -S api -u 1001 -G nodejs

COPY --from=builder --chown=api:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=api:nodejs /app/dist ./dist
COPY --chown=api:nodejs package.json ./

USER api

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/server.js"]
