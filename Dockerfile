# The locked SQLite binary needs glibc 2.38 or later on Linux x64.
FROM node:24-trixie-slim
WORKDIR /studio
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    STUDIO_SETUP_MODE=true \
    HOST=0.0.0.0 \
    PORT=3456
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && node -e "require('sqlite3')" \
 && ./node_modules/.bin/playwright install --with-deps chromium --only-shell \
 && apt-get update && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p data logs temp config \
 && chown -R node:node data logs temp config
COPY index.js LICENSE ./
COPY dashboard/ dashboard/
COPY agents/ agents/
COPY utils/ utils/
COPY schedules/ schedules/
COPY database/db.js database/
COPY scripts/doctor.js scripts/
COPY integrations/flowpilot-local/extension/lib/ integrations/flowpilot-local/extension/lib/
USER node
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s \
  CMD ["node","-e","fetch('http://127.0.0.1:3456/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","index.js"]
