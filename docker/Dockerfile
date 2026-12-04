# herdr-pocket: herdr, die App, Codex, opencode und die Werkzeuge der Agents in einem Image.
# Claude Code kommt bewusst nicht ins Image: der native Installer legt es im Heimatordner ab und aktualisiert es dort selbst.
# Bauen aus dem Repo: docker build -f docker/Dockerfile -t herdr-pocket .
FROM ubuntu:24.04

ARG TARGETARCH
ARG NODE_VERSION=22.23.3
ARG BUN_VERSION=1.4.5
ARG HERDR_VERSION=0.9.5
ARG CODEX_VERSION=0.168.0
ARG OPENCODE_VERSION=1.19.5
ARG GH_VERSION=2.106.0
ARG UV_VERSION=0.13.1
ARG HERDR_POCKET_COMMIT=""

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 TZ=Europe/Berlin TINI_SUBREAPER=1

RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends \
      ca-certificates curl git jq ripgrep sqlite3 iproute2 openssh-client python3 bubblewrap age tini \
      unzip xz-utils less procps tzdata util-linux bash-completion nano \
 && rm -rf /var/lib/apt/lists/* \
 && { userdel -r ubuntu 2>/dev/null || true; }

# Node (für Codex, opencode und npx), Bun, herdr, gh, uv: feste Versionen
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in amd64) NA=x64; BA=x64; HA=x86_64; GA=amd64; UA=x86_64 ;; arm64) NA=arm64; BA=aarch64; HA=aarch64; GA=arm64; UA=aarch64 ;; *) echo "Architektur $TARGETARCH fehlt"; exit 1 ;; esac; \
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NA}.tar.xz" | tar -xJ -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE; \
    curl -fsSL -o /tmp/bun.zip "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-${BA}.zip"; \
    unzip -q -j /tmp/bun.zip -d /usr/local/bin; rm /tmp/bun.zip; chmod 755 /usr/local/bin/bun; \
    curl -fsSL -o /usr/local/bin/herdr "https://github.com/herdrdev/herdr/releases/download/v${HERDR_VERSION}/herdr-linux-${HA}"; chmod 755 /usr/local/bin/herdr; \
    curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${GA}.tar.gz" | tar -xz -C /usr/local --strip-components=1 --wildcards '*/bin/gh'; \
    curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-${UA}-unknown-linux-gnu.tar.gz" | tar -xz -C /usr/local/bin --strip-components=1; \
    npm install -g --no-fund --no-audit "@openai/codex@${CODEX_VERSION}" "opencode-ai@${OPENCODE_VERSION}" >/dev/null; \
    npm cache clean --force >/dev/null 2>&1; \
    herdr --version; bun --version; node --version; gh --version | head -1; uv --version; codex --version; opencode --version

WORKDIR /opt/herdr-pocket
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server ./server
COPY web ./web
COPY bin ./bin
COPY install ./install
COPY docker/entrypoint.sh /usr/local/bin/pocket-entry
COPY docker/codex-wrapper.sh /usr/local/bin/codex.wrapper
COPY docker/pocket-setup.sh /usr/local/bin/pocket-setup
# Compose-Dateien und ctl.sh: install.sh und ctl holen sie aus dem Image, nicht aus einem Checkout im Heimatordner
COPY docker/compose.yaml docker/compose.dev.yaml docker/compose.docker.yaml docker/ctl.sh ./docker/
RUN mv /usr/local/bin/codex /usr/local/bin/codex.real && mv /usr/local/bin/codex.wrapper /usr/local/bin/codex && chmod 755 /usr/local/bin/codex
RUN chmod 755 /usr/local/bin/pocket-entry /usr/local/bin/pocket-setup \
 && find /opt/herdr-pocket/bin -type f -exec chmod 755 {} + \
 && chmod 644 /opt/herdr-pocket/docker/*
ENV HERDR_POCKET_COMMIT=${HERDR_POCKET_COMMIT}

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/pocket-entry"]
CMD ["app"]
