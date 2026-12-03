# syntax=docker/dockerfile:1

# Build stage: installs everything, builds the web app and the server, then drops the dev dependencies.
FROM node:26-alpine AS build
WORKDIR /app
# pnpm runs without prompts, as it would in CI.
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Node no longer ships Corepack, so install the pnpm version package.json pins.
RUN npm install -g "$(node -p "require('./package.json').packageManager")" && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

# Runtime stage: only the built files and the production dependencies.
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/health || exit 1
CMD ["node", "dist/server/index.js"]
