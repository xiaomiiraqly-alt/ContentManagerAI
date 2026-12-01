FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm-ca \
    if [ -f /run/secrets/npm-ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm-ca; fi \
    && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM dependencies AS frontend
COPY index.html vite.config.js ./
COPY src/ ./src/
RUN npm run build

FROM dependencies AS application
COPY --from=frontend /app/dist/ ./dist/
COPY src/*.js ./src/
COPY ai-server.js ./
COPY server/ ./server/
RUN chmod -R a+rX server src dist && chmod a+r ai-server.js package.json \
    && mkdir -p var/private && chown -R node:node var
USER node
CMD ["node","server/app.ts"]

FROM application AS media
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
USER node
RUN node --input-type=module -e "import {mediaProfile} from './server/media-models.mjs'; await mediaProfile({model:'tesseract-rus-eng',operation:'ocr'}); await mediaProfile({model:'wan21-local',operation:'video-generation'});" \
    && ffmpeg -nostdin -loglevel error -f lavfi -i color=size=32x32:rate=5 -t 1 -c:v libx264 -threads 1 /tmp/contentmanager-sample.mp4 \
    && node --input-type=module -e "import {exportVideo} from './server/video-export.mjs'; for (const kind of ['cover','clip']) { const bytes=await exportVideo('/tmp/contentmanager-sample.mp4',{start:0,end:0.6,kind}); if (!bytes.length) throw Error(kind); }" \
    && rm /tmp/contentmanager-sample.mp4

FROM media AS worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends clamav clamav-freshclam && rm -rf /var/lib/apt/lists/* && chown clamav:clamav /var/lib/clamav
USER node
CMD ["node","server/scan-quarantine.mjs"]

FROM media AS api
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    libimage-exiftool-perl poppler-utils \
    && rm -rf /var/lib/apt/lists/*
USER node
RUN pdftotext -v && exiftool -ver && tesseract --list-langs | grep -Fx rus \
    && tesseract --list-langs | grep -Fx eng
