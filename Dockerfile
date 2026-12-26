FROM node:22-bookworm-slim AS base
ENV HOME=/home/node LANG=C.UTF-8 NODE_NO_WARNINGS=1
RUN mkdir /state /work && chown node:node /state /work
WORKDIR /work

FROM base AS bridge
COPY --chown=node:node src /app
USER node
CMD ["node","/app/bridge.mjs"]

FROM base AS agent
RUN mkdir -p /etc/ssl/certs && node -p "require('node:tls').rootCertificates.join('\\n')" > /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl && apt-get clean
USER node
CMD ["node","/app/worker.mjs"]

FROM agent AS codex
USER root
RUN npm install --global @openai/codex@0.180.0 && codex --version
COPY --chown=node:node src /app
USER node

FROM agent AS claude
USER root
RUN npm install --global @anthropic-ai/claude-code@2.1.358 && claude --version
COPY --chown=node:node src /app
USER node

FROM agent AS gemini
USER root
RUN apt-get install -y --no-install-recommends gnome-keyring dbus-daemon libsecret-tools && apt-get clean
RUN curl -fsSL https://antigravity.google/cli/install.sh -o /tmp/install-agy && HOME=/root bash /tmp/install-agy && \
    install -m 755 /root/.local/bin/agy /usr/local/bin/agy && agy --version
COPY --chown=node:node src /app
USER node
ENTRYPOINT ["bash","/app/gemini.sh"]
CMD ["node","/app/worker.mjs"]
ENV XDG_RUNTIME_DIR=/tmp/runtime DBUS_SESSION_BUS_ADDRESS=unix:path=/tmp/runtime/bus
