# Build from the repo root:  docker build -f server/Dockerfile -t skiibox .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY admin/package.json admin/
COPY clients/web/package.json clients/web/
# better-sqlite3 ships prebuilt binaries; skip npm's automatic node-gyp rebuild.
RUN npm ci --ignore-scripts
COPY shared shared
COPY server server
COPY admin admin
COPY clients/web clients/web
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
# ffprobe reads uploaded ident lengths; ffmpeg measures how loud ads and idents are (once each).
# Nothing is ever encoded.
COPY --from=mwader/static-ffmpeg:7.1 /ffprobe /usr/local/bin/ffprobe
COPY --from=mwader/static-ffmpeg:7.1 /ffmpeg /usr/local/bin/ffmpeg
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/admin/dist admin/dist
COPY --from=build /app/clients/web/dist clients/web/dist
VOLUME /data
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
