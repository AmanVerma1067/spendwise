FROM node:24-alpine AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

FROM base AS production-deps
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM base AS build
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
RUN pnpm --filter @spendwise/shared build
COPY apps/web apps/web
ENV NEXT_PUBLIC_PILOT=true NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @spendwise/web build
COPY apps/api/tsconfig*.json apps/api/nest-cli.json apps/api/drizzle.config.ts apps/api/
COPY apps/api/src apps/api/src
RUN pnpm --filter @spendwise/api build

FROM node:24-alpine AS pilot
WORKDIR /app/apps/api
ENV NODE_ENV=production SPENDWISE_PILOT=true
COPY --from=production-deps /app/node_modules /app/node_modules
COPY --from=production-deps /app/packages/shared /app/packages/shared
COPY --from=production-deps /app/apps/api ./
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/web/out ./public
COPY apps/api/drizzle ./drizzle
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT ?? process.env.APP_PORT ?? 4000)+'/api/v1/health/live').then(r=>process.exit(r.status===200?0:1))"]
CMD ["node", "dist/src/main.js"]
