# syntax=docker/dockerfile:1
# 建置情境（context）是 repo 根目錄，因為映像要包含 heartsutra/：
#   docker build -f server/Dockerfile .
# docker-compose.yml 已如此設定。

FROM node:22-bookworm-slim AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
RUN npm run build

FROM node:22-bookworm-slim AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data
WORKDIR /app/server
COPY --from=deps /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY server/package.json ./
COPY server/migrations ./migrations
COPY server/public ./public
# 既有的心經頁，由伺服器於 /heartsutra/ 原樣提供（路徑相對於 server/ 為 ../heartsutra）
COPY heartsutra /app/heartsutra
# 匯入程式的來源資料（科判、段資料、scripture.json）；原始下載 data/amec 不放進映像。
# docker-compose.yml 另以唯讀掛載 ./data 到 /data 並設 DATA_DIR=/data，改資料不必重建映像。
COPY data/lamrim /app/data/lamrim
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
