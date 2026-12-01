# API and worker share one image: `node dist/server.js` or `node dist/worker.js`.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @wapsi/api build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /repo /repo
WORKDIR /repo/services/api
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
