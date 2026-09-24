# Builds apps/$APP (web | landing) as static files and serves them with nginx.
FROM node:24-slim AS build
ARG APP
ARG VITE_APP_URL=""
# empty => the browser calls same-origin /api, which nginx proxies to the api container
ENV VITE_API_URL="" VITE_APP_URL=${VITE_APP_URL}
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages ./packages
COPY apps/${APP} ./apps/${APP}
RUN pnpm install --frozen-lockfile --filter "@pharma/${APP}..."
RUN pnpm --filter "@pharma/${APP}..." run build

FROM nginx:1.29-alpine
ARG APP
COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/${APP}/dist /usr/share/nginx/html
