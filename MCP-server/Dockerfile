FROM node:24-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@12.4.1 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
COPY --from=barbot src/api/types.ts /barbot/src/api/types.ts
RUN pnpm build

FROM build AS test
RUN pnpm lint && pnpm typecheck && pnpm test

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/pnpm-lock.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/ocr-data ./ocr-data
COPY --from=build /app/library.config.example.json ./
EXPOSE 3717
USER node
CMD ["node", "dist/main.js"]
