FROM node:24-alpine AS build
WORKDIR /app
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci
COPY apps/api/tsconfig.json ./
COPY apps/api/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production API_PORT=3000 API_HOST=0.0.0.0
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
USER node
CMD ["node","build/main.js"]
