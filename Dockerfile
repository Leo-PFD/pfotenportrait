FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -p /app/data && chown node:node /app/data
COPY server.mjs catalogue.config.json catalogue.snapshot.json pricing.config.json gelato.config.json ./
COPY lib ./lib
COPY index.html style.css app.js commerce.js ./
COPY assets ./assets
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/app/data TRUST_PROXY=true
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server.mjs"]
