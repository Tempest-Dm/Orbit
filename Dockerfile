# O ZIP inclui dist. Depois de editar o front, execute npm run build antes do docker build.
FROM node:24-bookworm-slim
WORKDIR /orbit
ENV NODE_ENV=production PORT=3000 ORBIT_DATA_DIR=/data
RUN mkdir /data && chown node:node /data
COPY dist ./dist
COPY server ./server
COPY scripts/backup.mjs ./scripts/backup.mjs
COPY src/core/storage.ts ./src/core/storage.ts
COPY package.json ./
RUN chmod -R a+rX /orbit
USER node
VOLUME /data
EXPOSE 3000
CMD ["node","server/start.mjs"]
