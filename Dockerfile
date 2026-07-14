# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:24.14.0-bookworm-slim

FROM ${NODE_IMAGE} AS build

ENV PNPM_HOME=/pnpm
ENV PATH="${PNPM_HOME}:${PATH}"
ENV NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential python3 pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && corepack prepare pnpm@9.15.4 --activate \
    && pnpm config set shamefully-hoist true --global \
    && pnpm config set strict-peer-dependencies false --global \
    && pnpm config set auto-install-peers true --global

WORKDIR /app

COPY . .

RUN --mount=type=cache,id=clowder-ai-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Next.js resolves the API rewrite at build time. Keeping both processes in the
# same container makes localhost:3004 the truthful production-build target.
ENV NODE_ENV=production
ENV FRONTEND_PORT=3003
ENV API_SERVER_PORT=3004
ENV NEXT_PUBLIC_API_URL=http://localhost:3004

RUN pnpm -r run build

# Fail the image build if any native addon is present but unusable for the
# target Linux architecture. File-existence checks alone would miss this.
RUN node --input-type=module -e \
    "import { createRequire } from 'node:module'; const require = createRequire('/app/packages/api/package.json'); for (const name of ['better-sqlite3', 'sharp', 'node-pty', 'sqlite-vec']) { require(name); console.log('[native-addon-ok] ' + name); }"

FROM ${NODE_IMAGE} AS runtime

ARG CODEX_VERSION=0.144.2
ARG CLAUDE_CODE_VERSION=2.1.117

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      git \
      libgcc-s1 \
      libstdc++6 \
      openssh-client \
      procps \
      python3 \
      ripgrep \
      tini \
      tmux \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --omit=dev \
      "pnpm@9.15.4" \
      "@openai/codex@${CODEX_VERSION}" \
      "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
    && test "$(pnpm --version)" = "9.15.4" \
    && test "$(codex --version | awk '{print $2}')" = "${CODEX_VERSION}" \
    && test "$(claude --version | awk '{print $1}')" = "${CLAUDE_CODE_VERSION}" \
    && npm cache clean --force

WORKDIR /app

COPY --from=build --chown=node:node /app /app
COPY --chown=root:root --chmod=0755 docker/entrypoint.sh /usr/local/bin/agent-studio-entrypoint

RUN mkdir -p \
      /app/.agent-studio \
      /home/node/.agent-studio \
      /home/node/.codex \
      /state/audit \
      /state/connector-media \
      /state/logs/api \
      /state/transcripts \
      /state/uploads \
      /workspace \
    && chown -R node:node \
      /app/.agent-studio \
      /home/node/.agent-studio \
      /home/node/.codex \
      /state \
      /workspace

ENV HOME=/home/node
ENV SHELL=/bin/bash
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV FRONTEND_PORT=3003
ENV API_SERVER_PORT=3004
ENV API_SERVER_HOST=0.0.0.0
ENV NEXT_PUBLIC_API_URL=http://localhost:3004
ENV AGENT_STUDIO_API_URL=http://127.0.0.1:3004
ENV AGENT_STUDIO_RUNTIME_ROOT=/app
ENV AGENT_STUDIO_WORKSPACE_ROOT=/workspace
ENV AGENT_STUDIO_DATA_DIR=/home/node/.agent-studio
ENV ALLOWED_WORKSPACE_DIRS=/workspace
ENV EVIDENCE_DB=/state/evidence.sqlite
ENV WORLD_DB=/state/world.sqlite
ENV TASK_OUTCOME_DB=/state/task-outcome-episodes.sqlite
ENV EVENT_MEMORY_DB=/state/event-memory.sqlite
ENV GLOBAL_KNOWLEDGE_DB=/home/node/.agent-studio/global_knowledge.sqlite
ENV UPLOAD_DIR=/state/uploads
ENV CONNECTOR_MEDIA_DIR=/state/connector-media
ENV LOG_DIR=/state/logs/api
ENV AUDIT_LOG_DIR=/state/audit
ENV TRANSCRIPT_DATA_DIR=/state/transcripts
ENV CONNECTOR_GATEWAY_AUTOSTART=0
ENV EMBED_MODE=off

USER node

EXPOSE 3003 3004

HEALTHCHECK --interval=15s --timeout=6s --start-period=120s --retries=4 \
  CMD node -e "const checks = [['api', 'http://127.0.0.1:3004/api/ready'], ['web', 'http://127.0.0.1:3003/']]; Promise.all(checks.map(async ([name, url]) => { const response = await fetch(url, { signal: AbortSignal.timeout(5000) }); if (!response.ok) throw new Error(name + ' returned ' + response.status); })).catch((error) => { console.error(error.message); process.exit(1); });"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/agent-studio-entrypoint"]
