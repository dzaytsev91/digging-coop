FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p /data && chown node:node /data
COPY coop-server.cjs state-admin.cjs web-assets.cjs i18n.js index.html style.css lava.js terrain.js logic.js terrain-mesh.js world.js effects.js field-samples.js daylight.js game.js coop.js ./
COPY locales/ locales/
COPY vendor/ vendor/
ENV COOP_HOST=0.0.0.0 COOP_PORT=8762 COOP_DATA_FILE=/data/rooms.json COOP_COUNTRY_DB=/data/dbip-country.mmdb
USER node
EXPOSE 8762
HEALTHCHECK --interval=30s --timeout=3s CMD ["node","-e","fetch('http://127.0.0.1:8762/').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "coop-server.cjs"]
