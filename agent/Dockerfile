FROM node:24-alpine
RUN npm install --global pnpm@10.29.3
WORKDIR /app
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --prod
COPY agent.config.json instructions.md ./
COPY src ./src
USER node
CMD ["node", "src/main.ts"]
