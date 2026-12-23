# Feedbackkeeper in a container, with the triage agents' CLIs. Build from the repo root:
#   docker build -t feedbackkeeper .
#   docker build --build-arg AGENT_CLIS=codex -t feedbackkeeper .     # only the ones you use
# compose.yaml runs it; SETUP.md says how to sign an agent in.
FROM node:22-slim

LABEL org.opencontainers.image.source=https://github.com/thomassidor/feedbackkeeper \
      org.opencontainers.image.description="Feedbackkeeper: a triage desk for feedback on your projects" \
      org.opencontainers.image.licenses=Apache-2.0

# The CLIs triage can run: any of claude, codex and gemini. The *_VERSION arguments pin them (default: the newest).
ARG AGENT_CLIS="claude codex gemini"
ARG CLAUDE_CODE_VERSION=latest
ARG CODEX_VERSION=latest
ARG GEMINI_CLI_VERSION=latest
RUN set -e; pkgs=""; \
    for a in $AGENT_CLIS; do case "$a" in \
      claude) pkgs="$pkgs @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" ;; \
      codex) pkgs="$pkgs @openai/codex@${CODEX_VERSION}" ;; \
      gemini) pkgs="$pkgs @google/gemini-cli@${GEMINI_CLI_VERSION}" ;; \
      *) echo "AGENT_CLIS: unknown agent \"$a\" (claude, codex or gemini)"; exit 1 ;; \
    esac; done; \
    if [ -n "$pkgs" ]; then npm install -g $pkgs; fi; npm cache clean --force

WORKDIR /app
# The app is these files and its one dependency, keeperkit (fetched as a tarball: no git needed).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.js sync.js config.example.json LICENSE NOTICE ./
COPY lib lib
COPY public public
COPY scripts scripts
COPY demo demo

# The data and the agents' logins live in volumes: the CLIs keep theirs in the home folder (~/.claude, ~/.codex,
# ~/.gemini). The server listens on the container's network.
ENV NODE_ENV=production FEEDBACKKEEPER_DOCKER=1 FEEDBACKKEEPER_DATA=/data HOST=0.0.0.0 PORT=4321
RUN mkdir -p /data && chown node:node /data /home/node
USER node
VOLUME ["/data", "/home/node"]
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4321)+'/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
