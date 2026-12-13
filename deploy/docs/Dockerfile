# Docs images, built on the Docs LXC itself:   docker compose -f deploy/docs/docker-compose.yml --env-file deploy/docs/.env up -d --build
# Multi-stage, so the LXC needs only Docker: Node builds the web bundles, Maven builds the jars, and each runtime
# image gets one jar and a non-root user. Three apps: docs-internal (editor, also edits the portfolio), docs-public (Docs pages)
# and hub-public (the public portfolio, moved here from the Pi; the same code and image recipe as deploy/Dockerfile.public).
# The web tests and the Java tests of the modules built here run during the build, so a failing test stops the image.
# Base images are pinned by digest (multi-arch index); Dependabot updates tag and digest together.
# All base images are multi-arch (amd64 and arm64).

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web/ ./
RUN npm test && npm run build:docs-public && npm run build:docs-internal && npm run build:public
# The two public bundles are also packed into docs-internal (static-export/viewer and /portfolio, with files.txt), for the GitHub Pages copy.
RUN node scripts/pack-static-export.mjs /src/web/dist /pack

FROM maven:3.9-eclipse-temurin-21@sha256:99e61abcff91a9b1333463bd8451fb18495d6eba9250ac66a338b518f8278320 AS jars
WORKDIR /src
COPY pom.xml ./
COPY hub-snapshot/ hub-snapshot/
COPY web-common/ web-common/
COPY hub-auth/ hub-auth/
COPY hub-internal/pom.xml hub-internal/pom.xml
# Only the hub's migrations, for the docs-internal tests that check the portfolio tables match the hub's schema.
COPY hub-internal/src/main/resources/db/migration/ hub-internal/src/main/resources/db/migration/
COPY hub-public/ hub-public/
COPY docs-internal/ docs-internal/
COPY docs-public/ docs-public/
COPY --from=web /src/web/dist/docs-internal/ docs-internal/src/main/resources/static/
COPY --from=web /src/web/dist/docs-public/ docs-public/src/main/resources/static/
COPY --from=web /src/web/dist/public/ hub-public/src/main/resources/static/
COPY --from=web /pack/static-export/ docs-internal/src/main/resources/static-export/
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -pl docs-internal,docs-public,hub-public -am package \
 && cp docs-internal/target/docs-internal-0.1.0-SNAPSHOT.jar /docs-internal.jar \
 && cp docs-public/target/docs-public-0.1.0-SNAPSHOT.jar /docs-public.jar \
 && cp hub-public/target/hub-public-0.1.0-SNAPSHOT.jar /hub-public.jar

# docs-internal: the editor, its API and login, SQLite and the blob store under /data; writes the Docs snapshot to /snapshot and
# the portfolio snapshot to /portfolio-snapshot.
FROM eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b AS docs-internal
RUN useradd --system --uid 10003 --home-dir /nonexistent --shell /usr/sbin/nologin docs \
 && mkdir -p /data /snapshot /portfolio-snapshot && chown docs /data /snapshot /portfolio-snapshot
COPY --from=jars /docs-internal.jar /app/docs-internal.jar
USER docs
ENV DOCS_DATA_DIR=/data DOCS_SNAPSHOT_DIR=/snapshot DOCS_PORTFOLIO_SNAPSHOT_DIR=/portfolio-snapshot
VOLUME ["/data", "/snapshot", "/portfolio-snapshot"]
ENTRYPOINT ["java", "-jar", "/app/docs-internal.jar"]

# docs-public: one shared page per hostname, read-only. No database driver, no secrets, nothing writable.
FROM eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b AS docs-public
# /snapshot owned by docs-internal's uid: a new named volume takes the ownership of the first image that mounts it.
RUN useradd --system --uid 10004 --home-dir /nonexistent --shell /usr/sbin/nologin docspub \
 && mkdir -p /snapshot && chown 10003 /snapshot
COPY --from=jars /docs-public.jar /app/docs-public.jar
USER docspub
ENV DOCS_SNAPSHOT_DIR=/snapshot
ENTRYPOINT ["java", "-jar", "/app/docs-public.jar"]

# hub-public: the public portfolio. Reads only snapshot.json (written by docs-internal) from /snapshot. No database driver, no secrets.
FROM eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b AS hub-public
# Same rule as docs-public: /snapshot is owned by docs-internal's uid, so the volume works whichever container starts first
# (no depends_on between the apps, so each one starts and restarts on its own).
RUN useradd --system --uid 10002 --home-dir /nonexistent --shell /usr/sbin/nologin hubpub \
 && mkdir -p /snapshot && chown 10003 /snapshot
COPY --from=jars /hub-public.jar /app/hub-public.jar
USER hubpub
ENV HUB_SNAPSHOT_DIR=/snapshot
ENTRYPOINT ["java", "-jar", "/app/hub-public.jar"]
