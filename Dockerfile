# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Monorepo Dependency & Production Build
# ==============================================================================
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/backend/package.json ./packages/backend/
COPY packages/simulator/package.json ./packages/simulator/
COPY packages/dashboard-web/package.json ./packages/dashboard-web/
COPY packages/collector-pwa/package.json ./packages/collector-pwa/

RUN npm ci

COPY packages ./packages
RUN npm run build

# Prune devDependencies for lean Node runtime images
RUN npm prune --omit=dev

# ==============================================================================
# Target 1: BinPulse Cloud API, MQTT Worker & WebSocket Hub
# ==============================================================================
FROM node:22-alpine AS api
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/backend/package.json ./packages/backend/
COPY --from=builder /app/packages/backend/dist ./packages/backend/dist

USER node
EXPOSE 4000
CMD ["node", "packages/backend/dist/index.js"]

# ==============================================================================
# Target 2: LoRaWAN AS923 WSN Fleet Simulator Service
# ==============================================================================
FROM node:22-alpine AS simulator
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/simulator/package.json ./packages/simulator/
COPY --from=builder /app/packages/simulator/dist ./packages/simulator/dist

USER node
CMD ["node", "packages/simulator/dist/index.js"]

# ==============================================================================
# Target 3: SaaS Management Web Portal (:4520)
# ==============================================================================
FROM nginx:1.27-alpine AS dashboard
COPY nginx.spa.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/dashboard-web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

# ==============================================================================
# Target 4: Installable Collector Mobile PWA (:4522)
# ==============================================================================
FROM nginx:1.27-alpine AS collector
COPY nginx.spa.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/collector-pwa/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
