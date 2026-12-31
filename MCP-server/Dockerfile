FROM node:24-alpine AS base
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"

FROM base AS build
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
RUN pnpm build

FROM build AS test
COPY . .
COPY --from=barbot src/api/types.ts /barbot/src/api/types.ts
RUN pnpm lint && pnpm typecheck && pnpm test

FROM base
ENV NODE_ENV=production
WORKDIR /app
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --prod
COPY --from=build /app/dist ./dist
COPY --from=build /app/ocr-data ./ocr-data
# A new volume gets the owner of this folder, so the server may write to it.
RUN mkdir /library-files && chown node:node /library-files
USER node
CMD ["node", "dist/main.js"]
