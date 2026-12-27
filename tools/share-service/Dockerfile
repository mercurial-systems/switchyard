# Runway share service: stores only encrypted decks. Set PUBLIC_URL (https://your-domain) and
# mount a volume at /data. Publishers need no token: they sign requests with their own keys.
FROM node:24-alpine
WORKDIR /app
COPY server.mjs viewer.html package.json ./
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/data NODE_ENV=production
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/s/health >/dev/null || exit 1
CMD ["node", "server.mjs"]
