FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

# The settings are in docker/nginx.conf.template.
FROM nginx:1.29-alpine
COPY --from=build /app/dist /usr/share/nginx/html
