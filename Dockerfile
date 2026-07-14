# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Reproducibility boundary: the Dockerfile frontend and Node base are pinned by
# digest, and the runtime pins top-level pnpm/Codex/Claude versions. Debian APT
# indexes and the CLIs' npm transitive dependencies may still drift, so this is
# intentionally not described as a bit-for-bit reproducible build.
ARG NODE_IMAGE=node:24.14.0-bookworm-slim@sha256:4bd6219054c8bebcd26a66bfd8ca0bd6e1024b4b97474c59bb7ee3bbcbef4fe8
ARG OCI_SOURCE=https://github.com/baiyuxi930826/clowder-ai
ARG OCI_REVISION=local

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

# Keep the build context source-only. In particular, never make local CLI
# sessions, runtime state, or private discussion exports available to a layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY scripts ./scripts
COPY agent-studio-skills ./agent-studio-skills
COPY docs ./docs
COPY guides ./guides
COPY plugins ./plugins
COPY sop-definitions ./sop-definitions
COPY assets ./assets
COPY agent-template.json ./

# Positive COPY rules are the primary boundary; these assertions make a future
# allowlist expansion fail closed if it accidentally reintroduces local state.
RUN set -eu; \
    for path in \
      /app/.mcp.json \
      /app/agent-config.json \
      /app/cat-config.json \
      /app/private \
      /app/docs/discussions/exported-threads \
      /app/.harness; do \
      test ! -e "$path"; \
    done; \
    test -z "$(find /app -type f \( -name '*.local.md' -o -name '*.local-override.md' \) -print -quit)"; \
    test -z "$(find /app -type d \( \
      -name .agent -o -name .agents -o -name .augment -o -name .claude -o \
      -name .codex -o -name .cursor -o -name .gemini -o -name .kimi -o \
      -name .antigravitycli -o -name .idea -o -name .kiro -o -name .trae -o \
      -name .dare -o -name .gitnexus -o -name .harness -o -name .vscode \
    \) -print -quit)"

RUN --mount=type=cache,id=clowder-ai-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Next.js resolves the API rewrite at build time. Keeping both processes in the
# same container makes localhost:3004 the truthful production-build target.
ENV NODE_ENV=production
ENV FRONTEND_PORT=3003
ENV API_SERVER_PORT=3004
ENV NEXT_PUBLIC_API_URL=http://localhost:3004

RUN pnpm -r run build

# Fail the image build unless each native addon performs a real operation for
# the target Linux architecture. A require()-only check misses broken binaries.
RUN node --input-type=module <<'NATIVE_SMOKE'
import { createRequire } from 'node:module';

const require = createRequire('/app/packages/api/package.json');
const Database = require('better-sqlite3');
const sqliteVec = require('sqlite-vec');
const sharp = require('sharp');
const pty = require('node-pty');

const db = new Database(':memory:');
if (db.prepare('SELECT 1 AS value').get().value !== 1) {
  throw new Error('better-sqlite3 query failed');
}
sqliteVec.load(db);
const vecVersion = db.prepare('SELECT vec_version() AS version').get().version;
db.close();

const png = await sharp({
  create: { width: 1, height: 1, channels: 4, background: '#336699ff' },
}).png().toBuffer();
if (png.length === 0) throw new Error('sharp produced an empty PNG');

const ptyOutput = await new Promise((resolve, reject) => {
  const child = pty.spawn('/bin/sh', ['-c', 'printf pty-ok'], {
    cols: 80,
    rows: 24,
    cwd: '/tmp',
    env: { ...process.env, TERM: 'xterm' },
  });
  let output = '';
  const timeout = setTimeout(() => {
    child.kill();
    reject(new Error('node-pty smoke timed out'));
  }, 5_000);
  child.onData((chunk) => { output += chunk; });
  child.onExit(({ exitCode }) => {
    clearTimeout(timeout);
    if (exitCode !== 0 || !output.includes('pty-ok')) {
      reject(new Error(`node-pty failed: exit=${exitCode} output=${JSON.stringify(output)}`));
      return;
    }
    resolve(output.trim());
  });
});

console.log(`[native-operation-ok] sqlite=${vecVersion} png_bytes=${png.length} pty=${ptyOutput}`);
NATIVE_SMOKE

FROM ${NODE_IMAGE} AS runtime

ARG CODEX_VERSION=0.144.2
ARG CLAUDE_CODE_VERSION=2.1.117
ARG OCI_SOURCE
ARG OCI_REVISION

LABEL org.opencontainers.image.source="${OCI_SOURCE}" \
      org.opencontainers.image.revision="${OCI_REVISION}" \
      org.opencontainers.image.title="Baiyuxi Agent Studio"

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
      util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --omit=dev \
      "pnpm@9.15.4" \
      "@openai/codex@${CODEX_VERSION}" \
      "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
    && test "$(pnpm --version)" = "9.15.4" \
    && test "$(codex --version | awk '{print $2}')" = "${CODEX_VERSION}" \
    && test "$(claude --version | awk '{print $1}')" = "${CLAUDE_CODE_VERSION}" \
    && command -v setsid >/dev/null \
    && npm cache clean --force

WORKDIR /app

COPY --from=build --chown=node:node /app /app
COPY --chown=root:root --chmod=0755 docker/entrypoint.sh /usr/local/bin/agent-studio-entrypoint

RUN mkdir -p \
      /app/.agent-studio \
      /home/node/.agent-studio \
      /home/node/.claude \
      /home/node/.codex \
      /state/audit \
      /state/api-data \
      /state/cli-raw-archive \
      /state/connector-media \
      /state/logs/api \
      /state/root-data \
      /state/transcripts \
      /state/tts-cache \
      /state/uploads \
      /workspace \
    && rm -rf /app/data /app/packages/api/data \
    && ln -s /state/root-data /app/data \
    && ln -s /state/api-data /app/packages/api/data \
    && chown -R node:node \
      /app/.agent-studio \
      /home/node/.agent-studio \
      /home/node/.claude \
      /home/node/.codex \
      /state \
      /workspace \
    && for path in \
      /app/.mcp.json \
      /app/agent-config.json \
      /app/cat-config.json \
      /app/private \
      /app/docs/discussions/exported-threads \
      /app/.harness; do \
      test ! -e "$path"; \
    done \
    && test -z "$(find /app -path /app/node_modules -prune -o -type f \( \
      -name '*.local.md' -o -name '*.local-override.md' -o -name auth.json -o \
      -name credentials.json -o -name cookies.json -o -name tokens.json \
    \) -print -quit)" \
    && test -z "$(find /app -path /app/node_modules -prune -o -type d \( \
      -name .agent -o -name .agents -o -name .augment -o -name .claude -o \
      -name .codex -o -name .cursor -o -name .gemini -o -name .kimi -o \
      -name .antigravitycli -o -name .idea -o -name .kiro -o -name .trae -o \
      -name .dare -o -name .gitnexus -o -name .harness -o -name .vscode \
    \) -print -quit)"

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
ENV CLI_RAW_ARCHIVE_DIR=/state/cli-raw-archive
ENV TTS_CACHE_DIR=/state/tts-cache
ENV CONNECTOR_GATEWAY_AUTOSTART=0
ENV EMBED_MODE=off

USER node

EXPOSE 3003 3004

HEALTHCHECK --interval=15s --timeout=6s --start-period=120s --retries=4 \
  CMD node -e "const checks = [['api', 'http://127.0.0.1:3004/api/ready'], ['web', 'http://127.0.0.1:3003/']]; Promise.all(checks.map(async ([name, url]) => { const response = await fetch(url, { signal: AbortSignal.timeout(5000) }); if (!response.ok) throw new Error(name + ' returned ' + response.status); })).catch((error) => { console.error(error.message); process.exit(1); });"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/agent-studio-entrypoint"]
