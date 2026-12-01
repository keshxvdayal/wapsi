# Build arg APP selects apps/web or apps/site.
FROM node:22-alpine AS build
ARG APP=web
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @wapsi/${APP} build

FROM node:22-alpine
ARG APP=web
ENV NODE_ENV=production APP=${APP}
WORKDIR /repo
COPY --from=build /repo /repo
WORKDIR /repo/apps/${APP}
USER node
CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
