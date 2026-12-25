FROM node:24-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
COPY app/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY app/server.js app/schema.sql app/hash.js ./
COPY app/public ./public
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
# give the data folder to PUID:PGID, then drop root
CMD ["sh", "-c", "chown -R ${PUID:-1000}:${PGID:-1000} /data && exec su-exec ${PUID:-1000}:${PGID:-1000} node server.js"]
