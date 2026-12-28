# syntax=docker/dockerfile:1
# WebEDI Suite as an image: docker build -f docker/Dockerfile -t webedi .
# Nothing in it depends on the kind of processor, so only the last part is made for each one.

FROM --platform=$BUILDPLATFORM node:24-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/label/package.json packages/label/
COPY packages/protocols/package.json packages/protocols/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/

# What the server needs while it runs
FROM packages AS server
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund --workspace @webedi/server && mkdir /data

# The user interface
FROM packages AS web
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.base.json ./
COPY scripts/build.mjs scripts/
COPY packages/core/src packages/core/src
COPY packages/label packages/label
COPY packages/web packages/web
RUN node scripts/build.mjs

FROM node:24-slim
LABEL org.opencontainers.image.title="WebEDI Suite" \
      org.opencontainers.image.description="EDI management for automotive suppliers: VDA, EDIFACT, transport labels, OFTP2, AS2" \
      org.opencontainers.image.source="https://github.com/ubden/ediwebsuite" \
      org.opencontainers.image.vendor="Ubden" \
      org.opencontainers.image.licenses="Apache-2.0"
WORKDIR /app
COPY --from=server /app/node_modules node_modules
COPY package.json LICENSE NOTICE THIRD-PARTY.md ./
COPY docs/terms.md docs/
COPY docs/tr/kullanim-kosullari.md docs/tr/
COPY docs/de/nutzungsbedingungen.md docs/de/
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
COPY packages/label/package.json packages/label/
COPY packages/label/fonts packages/label/fonts
COPY packages/label/src packages/label/src
COPY packages/protocols/package.json packages/protocols/
COPY packages/protocols/src packages/protocols/src
COPY packages/server/package.json packages/server/
COPY packages/server/migrations packages/server/migrations
COPY packages/server/src packages/server/src
COPY --from=web /app/packages/web/dist packages/web/dist
# The program writes here and nowhere else.
COPY --from=server --chown=node:node /data /data
ENV NODE_ENV=production WEBEDI_CONTAINER=1 WEBEDI_DATA=/data WEBEDI_HOST=0.0.0.0 WEBEDI_PORT=4170
USER node
VOLUME /data
# User interface, AS2, OFTP2 with TLS
EXPOSE 4170 4180 6619
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --start-interval=2s CMD ["node", "-e", "fetch('http://127.0.0.1:4170/api/state').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "packages/server/src/main.ts"]
