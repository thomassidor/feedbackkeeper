# Feedbackkeeper in a container, with the Claude CLI for triage. Build from the repo root:
#   docker build -t feedbackkeeper .
# compose.yaml runs it; the README's "Docker" says how to sign Claude in.
FROM node:22-slim

LABEL org.opencontainers.image.source=https://github.com/thomassidor/feedbackkeeper \
      org.opencontainers.image.description="Feedbackkeeper: a triage desk for feedback on your projects" \
      org.opencontainers.image.licenses=Apache-2.0

# The Claude CLI that triage runs. CLAUDE_CODE_VERSION pins it (default: the newest).
ARG CLAUDE_CODE_VERSION=latest
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force

WORKDIR /app
# No dependencies: the app is these files.
COPY package.json server.js sync.js config.example.json LICENSE NOTICE ./
COPY lib lib
COPY public public
COPY scripts scripts
COPY demo demo

# The data and the Claude login live in volumes; the server listens on the container's network.
ENV NODE_ENV=production FEEDBACKKEEPER_DATA=/data CLAUDE_CONFIG_DIR=/claude HOST=0.0.0.0 PORT=4321
RUN mkdir -p /data /claude && chown node:node /data /claude
USER node
VOLUME ["/data", "/claude"]
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4321)+'/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
