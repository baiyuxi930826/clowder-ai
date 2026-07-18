# Agent Studio production release runbook

This runbook is the required path for `jd.luccc.uk`. It is deliberately fail-closed: a candidate that drops the running production commit, runtime configuration, build identity, first-party skills, a protected capability's source/tests, or a declared external runtime dependency cannot be cut over.

A customization is not production-complete until it is committed to `main` and registered in `scripts/production-release-contract.json` with a stable capability ID, source markers, regression-test markers, external runtime requirements when applicable, and isolated/production smoke evidence. Uncommitted local changes are never release inputs because the candidate checkout must remain clean.

## Non-negotiable boundaries

- Never run `git pull` inside `current`.
- Never edit the release directory used by the running service.
- Never use ports `3003` or `3004` for staging.
- Never flush, migrate, restore, or manually edit Redis `6399` during a release.
- Keep both the resolved `current` and `rollback-current` targets. Release cleanup must refuse to delete either directory.
- Keep all generated/runtime state under `$ROOT/data/runtime`; a release directory is code and build output only.
- Keep Grok CLI state and its systemd binding outside every release; never copy credentials into a release or log the drop-in contents.
- Do not restart production from an Agent Studio child/runtime shell. State explicitly that systemd will replace the current API/frontend processes, then run the restart from an external shell or tmux session.
- Hold the host-wide release lock from preflight through post-deploy verification. A second release must stop before it builds, stages, changes `current`, or restarts services.
- Set and verify `umask 0022` in the external release shell, inside every `clowder` privilege boundary, and in every generated release/rollback/staging script. Never inherit a permissive SSM, tmux server, sudo, or target-user umask for release artifacts.

## 1. Establish source and rollback identity

```bash
set -Eeuo pipefail
umask 0022
test "$(umask)" = 0022
ROOT=/opt/ai-relay/clowder-ai-jd
run_as_clowder_in() {
  local working_directory="$1"
  shift
  test -d "$working_directory"
  sudo -H -u clowder bash -c '
    set -Eeuo pipefail
    umask 0022
    test "$(umask)" = 0022
    cd -- "$1"
    shift
    exec "$@"
  ' bash "$working_directory" "$@"
}
RELEASE_LOCK_FILE="$ROOT/data/release.lock"
install -d -o root -g root -m 0755 "$ROOT/data"
exec 9>"$RELEASE_LOCK_FILE"
if ! flock -n 9; then
  echo "another Agent Studio release owns $RELEASE_LOCK_FILE; stop without changing production" >&2
  exit 1
fi
printf 'release_lock_owner_pid=%s\n' "$$"
OLD=$(readlink -f "$ROOT/current")
SOURCE_ORIGIN=https://github.com/baiyuxi930826/clowder-ai.git
test "$(git -C "$OLD" remote get-url origin)" = "$SOURCE_ORIGIN"
TARGET_SHA=$(run_as_clowder_in "$OLD" git -c safe.directory="$OLD" -C "$OLD" ls-remote origin refs/heads/main | awk '{print $1}')
NEW="$ROOT/releases/${TARGET_SHA:0:12}"
RELEASE_CONTROL="$ROOT/data/release-control/${TARGET_SHA:0:12}"
RELEASE_STATUS="$RELEASE_CONTROL/status"

test -d "$OLD"
test -n "$TARGET_SHA"
test ! -e "$RELEASE_CONTROL"
install -d -o root -g root -m 0700 "$RELEASE_CONTROL"
install -o root -g root -m 0600 /dev/null "$RELEASE_STATUS"
test "$(stat -c '%a:%U:%G' "$RELEASE_CONTROL")" = 700:root:root
test "$(stat -c '%a:%U:%G' "$RELEASE_STATUS")" = 600:root:root
printf 'old=%s\ntarget=%s\n' "$OLD" "$TARGET_SHA"
git -C "$OLD" rev-parse HEAD
```

Run the entire release in this same external root shell or external tmux shell. Keep file descriptor `9` open until production verification or rollback is complete; closing that shell releases the lock automatically. SSM commands that each start a new shell are not a lock owner and must instead dispatch into the single external lock-owning tmux shell.

Every generated external orchestrator must begin with `umask 0022`, verify the effective value, and create its control directory/status file with the explicit `0700`/`0600` modes above. This is required even when every later `install` or `chmod` also names a mode: a long-lived tmux server can retain a wider umask than the SSM shell that dispatches into it. `sudo` may independently apply the target user's umask, so every command that crosses into `clowder` must use `run_as_clowder_in`; setting the outer root shell alone is insufficient. The helper resets and verifies `umask 0022` inside the child shell before changing directory or executing the requested command. Approval/abort marker files must be created as mode `0600`; logs may be `0640` and must never contain secret-bearing file contents. A resume must retain the failed candidate and prior log, acquire the same host lock, and validate the prior status, exact candidate SHA, clean tracked tree, unchanged `current`, and absence of staging before it changes the status file.

The target is therefore the exact GitHub `main` commit observed in this release window. Create `NEW` as an independent Git checkout with its own `.git`; the ancestry gate cannot verify a source archive. Do not derive it by changing `OLD`, `current`, or the running release's Git metadata:

```bash
test ! -e "$NEW"
ORIGIN_URL=$(git -C "$OLD" remote get-url origin)
test "$ORIGIN_URL" = "$SOURCE_ORIGIN"
run_as_clowder_in "$ROOT" git clone --no-checkout "$ORIGIN_URL" "$NEW"
run_as_clowder_in "$NEW" git checkout --detach "$TARGET_SHA"
test "$(git -C "$NEW" rev-parse HEAD)" = "$TARGET_SHA"
```

## 2. Use a release-external trusted gate

The candidate must never be allowed to grade itself. The production verifier, its skill checker, and its policy contract live outside every release and are root-owned/read-only:

```bash
TRUSTED_GATE_DIR="$ROOT/release-gates/v7"
TRUSTED_CONTRACT="$TRUSTED_GATE_DIR/production-release-contract.json"

test -r "$TRUSTED_GATE_DIR/verify-production-release.mjs"
test -r "$TRUSTED_GATE_DIR/materialize-release-skills.mjs"
test -r "$TRUSTED_CONTRACT"
(cd "$TRUSTED_GATE_DIR" && sha256sum -c SHA256SUMS)
```

For the first rollout that introduces gate v7 only, the operator must stop and perform this separately reviewed trust-on-first-use bootstrap. Never run this block automatically during later releases and never overwrite `v7`; a reviewed policy/tool change must be installed under a new versioned directory:

```bash
set -euo pipefail
umask 0022
test "$(umask)" = 0022
if ! sudo mkdir -- "$TRUSTED_GATE_DIR"; then
  echo "trusted gate already exists; refusing to overwrite: $TRUSTED_GATE_DIR" >&2
  exit 1
fi
sudo chown root:root "$TRUSTED_GATE_DIR"
sudo chmod 0755 "$TRUSTED_GATE_DIR"
sudo install -o root -g root -m 0444 \
  "$NEW/scripts/verify-production-release.mjs" \
  "$NEW/scripts/materialize-release-skills.mjs" \
  "$NEW/scripts/production-release-contract.json" \
  "$TRUSTED_GATE_DIR/"
(cd "$TRUSTED_GATE_DIR" && sha256sum \
  verify-production-release.mjs \
  materialize-release-skills.mjs \
  production-release-contract.json) | sudo tee "$TRUSTED_GATE_DIR/SHA256SUMS" >/dev/null
sudo chown root:root "$TRUSTED_GATE_DIR/SHA256SUMS"
sudo chmod 0444 "$TRUSTED_GATE_DIR/SHA256SUMS"
sudo chmod 0555 "$TRUSTED_GATE_DIR"
```

After bootstrap, repeat the first verification block and continue only if all three checksums pass.
The candidate's checked-in contract must remain byte-identical to this trusted contract. Any contract drift stops the release and requires a separately reviewed, newly versioned gate directory such as `v8`; never silently replace the policy in `v7`.

## 3. Seed the candidate from the shared configuration snapshot

`.env` and the entire `.agent-studio/` tree contain both configuration and mutable state. The tree includes account/model catalogs, credentials, capabilities, user ordering, linked roots, proxy mappings, installed packs, and the tool-usage archive. Production binds one release-external authority into both `current` and rollback releases, so a write after cutover remains visible after rollback. The first rollout bootstraps this authority under service stop in section 7; later releases copy from it immediately:

```bash
PERSISTENT_CONFIG_ROOT="$ROOT/data/runtime/release-config"
PERSISTENT_BIND_MAIN=/etc/systemd/system/clowder-ai-jd.service.d/35-persistent-release-state.conf
PERSISTENT_BIND_AUTH=/etc/systemd/system/clowder-ai-jd-auth.service.d/35-persistent-release-state.conf

assert_release_config_authority() {
  local authority="$1"
  test -d "$authority"
  test ! -L "$authority"
  test -f "$authority/.env"
  test ! -L "$authority/.env"
  test -d "$authority/.agent-studio"
  test ! -L "$authority/.agent-studio"
  if find "$authority/.agent-studio" -type l -print -quit | grep -q .; then
    echo "release configuration authority contains a symlink: $authority/.agent-studio" >&2
    return 1
  fi
  if find "$authority/.agent-studio" -mindepth 1 ! -type f ! -type d -print -quit | grep -q .; then
    echo "release configuration authority contains a non-regular entry: $authority/.agent-studio" >&2
    return 1
  fi
}

CONFIG_SOURCE="$OLD"
if [ -d "$PERSISTENT_CONFIG_ROOT" ]; then
  CONFIG_SOURCE="$PERSISTENT_CONFIG_ROOT"
fi
assert_release_config_authority "$CONFIG_SOURCE"
test ! -e "$NEW/.env"
test ! -e "$NEW/.agent-studio"
cp -a "$CONFIG_SOURCE/.env" "$NEW/.env"
cp -a "$CONFIG_SOURCE/.agent-studio" "$NEW/.agent-studio"
```

Never print secret-bearing file contents in release logs. The trusted gate recursively hashes the full external `.agent-studio/` authority in memory and compares it with the candidate copy; it rejects symlinks, missing files, extra files, and byte drift without logging contents.

## 4. Verify release-external runtime state

Production-generated files must survive release replacement. The service receives every mutable path from a root-owned systemd drop-in; none may resolve below `current` or `releases`:

```bash
RUNTIME_ROOT="$ROOT/data/runtime"
RUNTIME_ENV_FILE=/etc/systemd/system/clowder-ai-jd.service.d/30-persistent-runtime.conf
GROK_ENV_FILE=/etc/systemd/system/clowder-ai-jd.service.d/25-grok.conf

test -d "$RUNTIME_ROOT/transcripts"
test -d "$RUNTIME_ROOT/connector-media"
test -d "$RUNTIME_ROOT/uploads"
test -d "$RUNTIME_ROOT/tts-cache"
test -f "$RUNTIME_ROOT/evidence.sqlite"
test -f "$RUNTIME_ROOT/world.sqlite"
test -f "$RUNTIME_ROOT/task-outcome-episodes.sqlite"
test -f "$RUNTIME_ROOT/event-memory.sqlite"
test "$(stat -c '%U:%G' "$RUNTIME_ENV_FILE")" = root:root
test "$(stat -c '%a' "$RUNTIME_ENV_FILE")" = 644
test "$(stat -c '%U:%G' "$GROK_ENV_FILE")" = root:root
test "$(stat -c '%a' "$GROK_ENV_FILE")" = 644
```

The one-time migration from a legacy release-local layout is a separate maintenance operation: stop the API, copy into a new temporary directory, atomically rename it to `$RUNTIME_ROOT`, install the drop-in, reload systemd, and restart the unchanged `current` release. Do not merge or overwrite an existing `$RUNTIME_ROOT`. Validate the unchanged release on ports `3004/3003` before starting a code release. The drop-in must contain exactly these non-secret path bindings:

```ini
[Service]
Environment="TRANSCRIPT_DATA_DIR=/opt/ai-relay/clowder-ai-jd/data/runtime/transcripts"
Environment="CONNECTOR_MEDIA_DIR=/opt/ai-relay/clowder-ai-jd/data/runtime/connector-media"
Environment="UPLOAD_DIR=/opt/ai-relay/clowder-ai-jd/data/runtime/uploads"
Environment="TTS_CACHE_DIR=/opt/ai-relay/clowder-ai-jd/data/runtime/tts-cache"
Environment="EVIDENCE_DB=/opt/ai-relay/clowder-ai-jd/data/runtime/evidence.sqlite"
Environment="WORLD_DB=/opt/ai-relay/clowder-ai-jd/data/runtime/world.sqlite"
Environment="TASK_OUTCOME_DB=/opt/ai-relay/clowder-ai-jd/data/runtime/task-outcome-episodes.sqlite"
Environment="EVENT_MEMORY_DB=/opt/ai-relay/clowder-ai-jd/data/runtime/event-memory.sqlite"
```

The Grok drop-in is a separate, non-secret path binding. Do not print or `cat` it into release logs. The trusted gate parses it in memory and requires both values to be absolute and outside `current`/`releases`; `AGENT_GROK_CLI_COMMAND` must resolve to an executable file and `AGENT_STUDIO_GROK_HOME` must resolve to a directory. Both systemd drop-ins must be regular files, not symlinks; ambiguous assignments, resets, `UnsetEnvironment`, duplicate keys, and undeclared keys fail the gate. The production contract pins the Grok drop-in itself to:

```ini
[Service]
Environment="AGENT_GROK_CLI_COMMAND=/opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok"
Environment="AGENT_STUDIO_GROK_HOME=/opt/ai-relay/clowder-ai-jd-grok"
```

The shared release-configuration drop-in is installed identically for both the main and auth services. `BindPaths` is read/write by design: application writes land in the release-external authority, not in whichever release happens to be current. The destination remains expressed through `current`, so restarting either NEW or OLD after a symlink change mounts the same source state:

```ini
[Service]
BindPaths=/opt/ai-relay/clowder-ai-jd/data/runtime/release-config/.env:/opt/ai-relay/clowder-ai-jd/current/.env
BindPaths=/opt/ai-relay/clowder-ai-jd/data/runtime/release-config/.agent-studio:/opt/ai-relay/clowder-ai-jd/current/.agent-studio
```

Do not remove these drop-ins during rollback. Keeping them installed is the rollback-after-write guarantee: an OLD process restarted after NEW wrote a title preference, linked root, proxy mapping, pack, or usage-archive entry sees the same external bytes. The v5 trusted gate proves both service drop-ins declare the complete identical mapping and recursively proves the candidate snapshot matches the external authority before every cutover.

## 5. Install, build, stamp, and materialize skills

Run only inside `NEW`:

```bash
cd "$NEW"
run_as_clowder_in "$NEW" pnpm install --frozen-lockfile
run_as_clowder_in "$NEW" pnpm --filter @agent-studio/api build
run_as_clowder_in "$NEW" pnpm --filter @agent-studio/mcp-server build
run_as_clowder_in "$NEW" pnpm --filter @agent-studio/web build
run_as_clowder_in "$NEW" pnpm check

HEAD=$(git rev-parse HEAD)
printf '%s\n' "$HEAD" > packages/shared/dist/.build-commit
printf '%s\n' "$HEAD" > packages/api/dist/.build-commit
printf '%s\n' "$HEAD" > packages/mcp-server/dist/.build-commit
printf '%s\n' "$HEAD" > packages/web/.next/.build-commit
run_as_clowder_in "$NEW" node scripts/materialize-release-skills.mjs --root "$NEW"
```

The skill materializer targets only `NEW`. It must never be replaced with the broad worktree sync command during production staging because that command can touch other registered worktrees.

Write the release manifest only after the build completes:

```bash
cat > "$NEW/.release-manifest" <<EOF
git_sha=$HEAD
source_sha=$HEAD
artifact_content=git-checkout-plus-local-build
stage_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
```

## 6. Isolated smoke only

Use an external tmux session and a release-external staging runtime. Do not use `--daemon`: its PID file is shared under `$HOME/.agent-studio` and is not release-scoped. Never start the production web build on `3103`: Next.js embeds `NEXT_PUBLIC_API_URL` and rewrite destinations at build time, so a runtime-only port override can still send staging browser traffic to production `3004`. Make a copy-on-write (`reflink` when supported, full copy otherwise) staging code copy, rebuild only its web artifact against `3104`, and run the copied API/web from there. The production candidate remains unchanged. The copied production `.env` sets `AGENT_STUDIO_RESPECT_DOTENV_PORTS=1`, so create a temporary staging-copy `.env.local` that pins every mutable path and disables connector/sidecar autostart; delete it after startup and before the gate:

```bash
STAGE_SESSION="agent-studio-stage-${HEAD:0:12}"
STAGE_RUNTIME="$ROOT/data/staging/${HEAD:0:12}"
STAGE_CODE="$STAGE_RUNTIME/code"
STAGE_RUNNER="$STAGE_RUNTIME/run-stage.sh"
STAGE_LOG="$STAGE_RUNTIME/stage-smoke.log"
STAGE_ENV_LOCAL="$STAGE_CODE/.env.local"
test -x /opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok
test -d /opt/ai-relay/clowder-ai-jd-grok
test ! -e "$STAGE_RUNTIME"
test ! -e "$STAGE_ENV_LOCAL"
STAGE_ACTIVE=0
cleanup_stage_exit() {
  status=$?
  trap - EXIT INT TERM
  rm -f -- "$STAGE_ENV_LOCAL" || true
  if [ "${STAGE_ACTIVE:-0}" = 1 ]; then
    stop_stage || true
  fi
  exit "$status"
}
cleanup_stage_signal() {
  trap - EXIT INT TERM
  rm -f -- "$STAGE_ENV_LOCAL" || true
  if [ "${STAGE_ACTIVE:-0}" = 1 ]; then
    stop_stage || true
  fi
  exit 130
}
trap cleanup_stage_exit EXIT
trap cleanup_stage_signal INT TERM
for port in 3103 3104 4110 6398; do
  ! ss -ltnH "sport = :$port" | grep -q . || { echo "staging port already in use: $port" >&2; exit 1; }
done
install -d -o clowder -g clowder -m 0750 "$STAGE_RUNTIME"
run_as_clowder_in "$ROOT" mkdir -p "$STAGE_CODE" "$STAGE_RUNTIME"/{transcripts,connector-media,uploads,tts-cache,redis,redis-backups,workspace}
cp -a --reflink=auto "$NEW/." "$STAGE_CODE/"
chown -R clowder:clowder "$STAGE_CODE"
test "$(git -C "$STAGE_CODE" rev-parse HEAD)" = "$HEAD"
run_as_clowder_in "$STAGE_RUNTIME" touch "$STAGE_RUNTIME"/{evidence.sqlite,world.sqlite,task-outcome-episodes.sqlite,event-memory.sqlite}
cat > "$STAGE_ENV_LOCAL" <<EOF
AGENT_STUDIO_RESPECT_DOTENV_PORTS=0
API_SERVER_PORT=3104
FRONTEND_PORT=3103
NEXT_PUBLIC_API_URL=http://127.0.0.1:3104
PREVIEW_GATEWAY_PORT=4110
REDIS_PORT=6398
REDIS_URL=redis://127.0.0.1:6398
REDIS_DATA_DIR=$STAGE_RUNTIME/redis
REDIS_BACKUP_DIR=$STAGE_RUNTIME/redis-backups
AGENT_GROK_CLI_COMMAND=/opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok
AGENT_STUDIO_GROK_HOME=/opt/ai-relay/clowder-ai-jd-grok
TRANSCRIPT_DATA_DIR=$STAGE_RUNTIME/transcripts
CONNECTOR_MEDIA_DIR=$STAGE_RUNTIME/connector-media
UPLOAD_DIR=$STAGE_RUNTIME/uploads
TTS_CACHE_DIR=$STAGE_RUNTIME/tts-cache
EVIDENCE_DB=$STAGE_RUNTIME/evidence.sqlite
WORLD_DB=$STAGE_RUNTIME/world.sqlite
TASK_OUTCOME_DB=$STAGE_RUNTIME/task-outcome-episodes.sqlite
EVENT_MEMORY_DB=$STAGE_RUNTIME/event-memory.sqlite
AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR=0
AGENT_STUDIO_DIRECT_NO_WATCH=1
AGENT_STUDIO_RUNTIME_ROOT=$NEW
AGENT_STUDIO_WORKSPACE_ROOT=$STAGE_RUNTIME/workspace
ALLOWED_WORKSPACE_DIRS=$STAGE_RUNTIME/workspace
CONNECTOR_GATEWAY_AUTOSTART=0
ANTHROPIC_PROXY_ENABLED=0
ASR_ENABLED=0
TTS_ENABLED=0
LLM_POSTPROCESS_ENABLED=0
EMBED_ENABLED=0
AUDIO_SERVICE_ENABLED=0
EOF
chown clowder:clowder "$STAGE_ENV_LOCAL"
chmod 0600 "$STAGE_ENV_LOCAL"

run_as_clowder_in "$STAGE_CODE" env NODE_OPTIONS=--max-old-space-size=1536 API_SERVER_PORT=3104 FRONTEND_PORT=3103 NEXT_PUBLIC_API_URL=http://127.0.0.1:3104 \
  pnpm --filter @agent-studio/web build
grep -R -a -F 'http://127.0.0.1:3104' "$STAGE_CODE/packages/web/.next/static" >/dev/null
grep -F 'http://localhost:3104' "$STAGE_CODE/packages/web/.next/routes-manifest.json" >/dev/null
! grep -E '3004|6399' "$STAGE_CODE/packages/web/.next/routes-manifest.json"

cat > "$STAGE_RUNNER" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
umask 0022
test "\$(umask)" = 0022
cd "$STAGE_CODE"
exec env \\
  AGENT_STUDIO_RESPECT_DOTENV_PORTS=0 \\
  API_SERVER_PORT=3104 FRONTEND_PORT=3103 \\
  NEXT_PUBLIC_API_URL=http://127.0.0.1:3104 PREVIEW_GATEWAY_PORT=4110 \\
  REDIS_PORT=6398 REDIS_URL=redis://127.0.0.1:6398 \\
  REDIS_DATA_DIR="$STAGE_RUNTIME/redis" REDIS_BACKUP_DIR="$STAGE_RUNTIME/redis-backups" \\
  AGENT_GROK_CLI_COMMAND=/opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok \\
  AGENT_STUDIO_GROK_HOME=/opt/ai-relay/clowder-ai-jd-grok \\
  TRANSCRIPT_DATA_DIR="$STAGE_RUNTIME/transcripts" \\
  CONNECTOR_MEDIA_DIR="$STAGE_RUNTIME/connector-media" UPLOAD_DIR="$STAGE_RUNTIME/uploads" \\
  TTS_CACHE_DIR="$STAGE_RUNTIME/tts-cache" EVIDENCE_DB="$STAGE_RUNTIME/evidence.sqlite" \\
  WORLD_DB="$STAGE_RUNTIME/world.sqlite" TASK_OUTCOME_DB="$STAGE_RUNTIME/task-outcome-episodes.sqlite" \\
  EVENT_MEMORY_DB="$STAGE_RUNTIME/event-memory.sqlite" AGENT_STUDIO_DIRECT_NO_WATCH=1 \\
  AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR=0 \\
  AGENT_STUDIO_RUNTIME_ROOT="$NEW" AGENT_STUDIO_WORKSPACE_ROOT="$STAGE_RUNTIME/workspace" \\
  ALLOWED_WORKSPACE_DIRS="$STAGE_RUNTIME/workspace" CONNECTOR_GATEWAY_AUTOSTART=0 \\
  ANTHROPIC_PROXY_ENABLED=0 ASR_ENABLED=0 TTS_ENABLED=0 \\
  LLM_POSTPROCESS_ENABLED=0 EMBED_ENABLED=0 AUDIO_SERVICE_ENABLED=0 \\
  ./scripts/start-dev.sh --prod-web --quick --profile=production >>"$STAGE_LOG" 2>&1
EOF
chown clowder:clowder "$STAGE_RUNNER"
chmod 0750 "$STAGE_RUNNER"

stop_stage() {
  if run_as_clowder_in "$ROOT" tmux has-session -t "$STAGE_SESSION" 2>/dev/null; then
    run_as_clowder_in "$ROOT" tmux send-keys -t "$STAGE_SESSION" C-c || true
    for _ in $(seq 1 15); do
      run_as_clowder_in "$ROOT" tmux has-session -t "$STAGE_SESSION" 2>/dev/null || break
      sleep 1
    done
    run_as_clowder_in "$ROOT" tmux has-session -t "$STAGE_SESSION" 2>/dev/null \
      && run_as_clowder_in "$ROOT" tmux kill-session -t "$STAGE_SESSION"
  fi

  if ss -ltnH "sport = :6398" | grep -q .; then
    stage_redis_dir=$(redis-cli -p 6398 --raw CONFIG GET dir | tail -n 1)
    test "$stage_redis_dir" = "$STAGE_RUNTIME/redis" || {
      echo "refusing to stop non-staging Redis 6398: $stage_redis_dir" >&2
      return 1
    }
    redis-cli -p 6398 shutdown nosave
  fi

  for _ in $(seq 1 15); do
    listeners=0
    for port in 3103 3104 4110 6398; do
      ss -ltnH "sport = :$port" | grep -q . && listeners=1
    done
    test "$listeners" = 0 && return 0
    sleep 1
  done
  echo "staging listeners did not stop" >&2
  return 1
}

run_as_clowder_in "$ROOT" tmux has-session -t "$STAGE_SESSION" 2>/dev/null && {
  echo "staging tmux session already exists: $STAGE_SESSION" >&2
  rm -f -- "$STAGE_ENV_LOCAL"
  exit 1
}
run_as_clowder_in "$ROOT" tmux new-session -d -s "$STAGE_SESSION" -c "$STAGE_CODE" "$STAGE_RUNNER"
STAGE_ACTIVE=1
ready=0
for _ in $(seq 1 120); do
  if curl -fsS --max-time 2 http://127.0.0.1:3104/api/health >/dev/null 2>&1 \
    && curl -fsS --max-time 2 http://127.0.0.1:3103/ >/dev/null 2>&1; then
    ready=1
    break
  fi
  run_as_clowder_in "$ROOT" tmux has-session -t "$STAGE_SESSION" 2>/dev/null || break
  sleep 2
done
rm -f -- "$STAGE_ENV_LOCAL"
test ! -e "$STAGE_ENV_LOCAL"
if [ "$ready" != 1 ]; then
  tail -n 120 "$STAGE_LOG" || true
  exit 1
fi
```

Evidence required before marking staging complete:

- `http://127.0.0.1:3104/api/health` is healthy.
- `http://127.0.0.1:3103/` opens.
- Create a dedicated smoke session through `3104`/`3103`, then refresh and reopen it to prove the isolated Redis `6398` state persists across browser loads.
- The sidebar shows `自动重命名`.
- Auto-title opens an editable candidate and does not overwrite immediately.
- Applying the candidate persists the title.
- The workbench empty/loading/error surfaces match the Stitch workbench.
- The configured Grok model is visible and a focused non-destructive invocation smoke succeeds when credentials/quota are available.

After smoke passes, stop the staging API/frontend from the same external tmux owner. Because preflight required `6398` to be free, this release owns the development Redis it started and must prove all four staging listeners are gone. This never stops or restarts production:

```bash
stop_stage
STAGE_ACTIVE=0
trap - EXIT INT TERM
! curl -fsS --max-time 2 http://127.0.0.1:3104/api/health >/dev/null 2>&1
! curl -fsS --max-time 2 http://127.0.0.1:3103/ >/dev/null 2>&1
for port in 4110 6398; do
  ! ss -ltnH "sport = :$port" | grep -q .
done
test ! -e "$STAGE_ENV_LOCAL"
```

Only after the isolated API/frontend have stopped, mark staging complete and define the trusted gate command. The final gate is deliberately deferred until the production services are stopped in section 7: that is the only point where the first rollout can atomically capture the final release-local state, install the shared bindings, refresh the candidate copy, and prove that all three views are identical. Later releases use the same order so a write between staging and cutover cannot be lost:

```bash
: > "$NEW/.stage-complete"
verify_release_gate() {
  node "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
    --current "$OLD" \
    --candidate "$NEW" \
    --expected-head "$HEAD" \
    --contract "$TRUSTED_CONTRACT" \
    --runtime-root "$RUNTIME_ROOT" \
    --runtime-env-file "$RUNTIME_ENV_FILE" \
    --external-env-file "grok=$GROK_ENV_FILE"
}
```

The gate verifies Git ancestry, a clean tracked checkout, API/Web/MCP manifest and build identity, recursive byte identity between the release-external `.env`/`.agent-studio/` authority and the candidate, both root-owned persistent `BindPaths` drop-ins, release-external generated state bindings, protected capability source and regression-test markers, Grok's external CLI/Home binding, and every canonical skill link for Claude/Codex/Gemini/Kimi. It fails on internal symlinks, missing or extra files, content drift, a dropped mount, or an untrusted bind file.

## 7. Atomic cutover and one-command rollback

Start a production write-silence window before taking the snapshot: stop sending chat messages, changing titles, delivering connector events, or starting Atlas/Grok invocations, and confirm no invocation is still active. Keep this window in effect until the post-restart Redis comparison succeeds. The digest deliberately treats a changed pre-existing value as a release failure, so postpone the release if the write-silence window cannot be established.

Take a hashed snapshot of every existing core conversation key and its serialized value before changing the symlink. These read-only Redis commands use only `PING`, `DBSIZE`, incremental `SCAN`, and `DUMP`; they never write, delete, migrate, or restore Redis data. Raw keys and values are never written to disk or logs: the evidence contains only SHA-256 key/value digests. New keys are allowed, while any missing or changed pre-existing key fails the release.

```bash
set -euo pipefail
REDIS_PRODUCTION_PORT=6399
REDIS_GUARD_DIR="$ROOT/data/release-logs/${HEAD:0:12}-redis-guard"
test ! -e "$REDIS_GUARD_DIR"
mkdir -p "$REDIS_GUARD_DIR"
chmod 0700 "$REDIS_GUARD_DIR"

snapshot_core_redis_state() {
  local destination="$1" spec label pattern key key_hash value_hash keys
  mkdir -p "$destination" || return 1
  for spec in \
    'threads|agent-studio:thread:*' \
    'thread-lists|agent-studio:threads:user:*' \
    'messages|agent-studio:msg:*' \
    'sessions|agent-studio:session*' \
    'runtime-sessions|agent-studio:runtime-session*'
  do
    label=${spec%%|*}
    pattern=${spec#*|}
    : > "$destination/$label.sha256" || return 1
    if ! keys=$(redis-cli -p "$REDIS_PRODUCTION_PORT" --scan --pattern "$pattern"); then
      return 1
    fi
    while IFS= read -r key; do
      [ -n "$key" ] || continue
      key_hash=$(printf '%s' "$key" | sha256sum | awk '{print $1}') || return 1
      if ! value_hash=$(redis-cli -p "$REDIS_PRODUCTION_PORT" --raw DUMP "$key" | sha256sum | awk '{print $1}'); then
        return 1
      fi
      printf '%s %s\n' "$key_hash" "$value_hash" >> "$destination/$label.sha256" || return 1
    done <<< "$keys"
    unset keys
    LC_ALL=C sort -u -o "$destination/$label.sha256" "$destination/$label.sha256" || return 1
  done
}

if ! REDIS_PING_BEFORE=$(redis-cli -p "$REDIS_PRODUCTION_PORT" PING) || [ "$REDIS_PING_BEFORE" != PONG ]; then
  echo 'Redis 6399 unavailable before cutover; release not started' >&2
  exit 1
fi
if ! REDIS_DBSIZE_BEFORE=$(redis-cli -p "$REDIS_PRODUCTION_PORT" DBSIZE); then
  echo 'Redis 6399 DBSIZE failed before cutover; release not started' >&2
  exit 1
fi
if ! snapshot_core_redis_state "$REDIS_GUARD_DIR/before"; then
  echo 'Redis 6399 before snapshot failed; release not started' >&2
  exit 1
fi
if ! REDIS_CORE_RECORDS_BEFORE=$(awk 'END { print NR }' "$REDIS_GUARD_DIR"/before/*.sha256); then
  echo 'Redis 6399 before snapshot count failed; release not started' >&2
  exit 1
fi
if [ "$REDIS_CORE_RECORDS_BEFORE" -le 0 ]; then
  echo 'Redis 6399 before snapshot is unexpectedly empty; release not started' >&2
  exit 1
fi
printf 'redis_dbsize_before=%s\nredis_core_records_before=%s\nredis_guard=%s\n' \
  "$REDIS_DBSIZE_BEFORE" "$REDIS_CORE_RECORDS_BEFORE" "$REDIS_GUARD_DIR"
```

Create the rollback record before stopping or changing anything, prepare the exact shared binding, and define rollback first. If a persistent authority already exists, both service drop-ins must already match exactly; drift stops before the services are touched. If this is the first rollout, neither the authority nor either drop-in may exist yet:

```bash
ROLLBACK_FILE="$ROOT/rollback-current-$(date -u +%Y%m%dT%H%M%SZ)"
printf '%s\n' "$OLD" > "$ROLLBACK_FILE"
ln -sfn "$OLD" "$ROOT/rollback-current"
test "$(readlink -f "$ROOT/rollback-current")" = "$OLD"
ROLLBACK_SCRIPT="$ROOT/deploy-scripts/rollback-${HEAD:0:12}.sh"
test ! -e "$ROLLBACK_SCRIPT"
cat > "$ROLLBACK_SCRIPT" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
umask 0022
test "\$(umask)" = 0022
ROOT=$ROOT
RELEASE_LOCK_FILE=$RELEASE_LOCK_FILE
exec 9>"\$RELEASE_LOCK_FILE"
if ! flock -n 9; then
  echo "another Agent Studio release owns \$RELEASE_LOCK_FILE; refusing concurrent rollback" >&2
  exit 1
fi
OLD=\$(cat "$ROLLBACK_FILE")
ln -sfn "\$OLD" "\$ROOT/current"
systemctl daemon-reload
systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service
printf 'current=%s\\n' "\$(readlink -f "\$ROOT/current")"
EOF
chown root:root "$ROLLBACK_SCRIPT"
chmod 0700 "$ROLLBACK_SCRIPT"
PERSISTENT_CONFIG_TMP="$ROOT/data/runtime/.release-config-${HEAD:0:12}-$$"
BIND_TEMPLATE=$(mktemp "$ROOT/data/runtime/.persistent-release-bind.XXXXXX")
SERVICES_STOPPED=0
PERSISTENT_BOOTSTRAP=0

cat > "$BIND_TEMPLATE" <<EOF
[Service]
BindPaths=$PERSISTENT_CONFIG_ROOT/.env:$ROOT/current/.env
BindPaths=$PERSISTENT_CONFIG_ROOT/.agent-studio:$ROOT/current/.agent-studio
EOF

if [ -e "$PERSISTENT_CONFIG_ROOT" ] || [ -L "$PERSISTENT_CONFIG_ROOT" ]; then
  test -d "$PERSISTENT_CONFIG_ROOT"
  test ! -L "$PERSISTENT_CONFIG_ROOT"
  test -f "$PERSISTENT_CONFIG_ROOT/.env"
  test -d "$PERSISTENT_CONFIG_ROOT/.agent-studio"
  test -f "$PERSISTENT_BIND_MAIN"
  test -f "$PERSISTENT_BIND_AUTH"
  cmp -s "$BIND_TEMPLATE" "$PERSISTENT_BIND_MAIN"
  cmp -s "$BIND_TEMPLATE" "$PERSISTENT_BIND_AUTH"
else
  PERSISTENT_BOOTSTRAP=1
  test ! -e "$PERSISTENT_BIND_MAIN"
  test ! -L "$PERSISTENT_BIND_MAIN"
  test ! -e "$PERSISTENT_BIND_AUTH"
  test ! -L "$PERSISTENT_BIND_AUTH"
fi

cleanup_cutover_temps() {
  rm -f -- "$BIND_TEMPLATE" || true
  case "$PERSISTENT_CONFIG_TMP" in
    "$ROOT/data/runtime/.release-config-"*) rm -rf -- "$PERSISTENT_CONFIG_TMP" || true ;;
    *) echo "refusing unsafe temporary cleanup: $PERSISTENT_CONFIG_TMP" >&2 ;;
  esac
}

rollback_release() {
  local FAILED_COMMAND="$1"
  local FAILED_LOG="$ROOT/release-failure-$(date -u +%Y%m%dT%H%M%SZ).log"
  trap - ERR INT TERM
  set +e
  sudo journalctl -u clowder-ai-jd.service -u clowder-ai-jd-auth.service \
    --since '-10 minutes' --no-pager > "$FAILED_LOG" 2>&1 || true
  OLD=$(cat "$ROLLBACK_FILE")
  ln -sfn "$OLD" "$ROOT/current"
  # rollback keeps the persistent BindPaths installed, so post-cutover writes remain visible to OLD.
  if [ "$PERSISTENT_BOOTSTRAP" -eq 1 ] && [ -d "$PERSISTENT_CONFIG_ROOT" ] && [ -f "$BIND_TEMPLATE" ]; then
    sudo install -o root -g root -m 0644 "$BIND_TEMPLATE" "$PERSISTENT_BIND_MAIN" || true
    sudo install -o root -g root -m 0644 "$BIND_TEMPLATE" "$PERSISTENT_BIND_AUTH" || true
  fi
  sudo systemctl daemon-reload || true
  if [ "$SERVICES_STOPPED" -eq 1 ]; then
    sudo systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service || true
  fi
  cleanup_cutover_temps
  printf 'release failed\nfailed_command=%s\nlog=%s\ncurrent=%s\n' \
    "$FAILED_COMMAND" "$FAILED_LOG" "$(readlink -f "$ROOT/current")" >&2
  flock -u 9 || true
  exec 9>&-
  return 1
}

cutover_failed() {
  local EXIT_CODE=$?
  local FAILED_COMMAND="$1"
  rollback_release "$FAILED_COMMAND" || true
  exit "$EXIT_CODE"
}

trap 'cutover_failed "$BASH_COMMAND"' ERR
trap 'rollback_release "signal during production cutover" || true; exit 1' INT TERM
```

Before the next command, announce: the current Agent Studio API/frontend processes on `3004/3003` will be killed/replaced, and the stop/start is being issued from an external shell/tmux through systemd with `ROLLBACK_FILE` already present. Then stop both services while `current` still points to OLD. On the first rollout, copy the now-quiescent final bytes to a temporary sibling and atomically rename it into place. Install both root-owned drop-ins only after the complete authority exists:

```bash
SERVICES_STOPPED=1
sudo systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service

if [ "$PERSISTENT_BOOTSTRAP" -eq 1 ]; then
  assert_release_config_authority "$OLD"
  test ! -e "$PERSISTENT_CONFIG_TMP"
  install -d -o clowder -g clowder -m 0750 "$PERSISTENT_CONFIG_TMP"
  cp -a "$OLD/.env" "$PERSISTENT_CONFIG_TMP/.env"
  cp -a "$OLD/.agent-studio" "$PERSISTENT_CONFIG_TMP/.agent-studio"
  sync "$PERSISTENT_CONFIG_TMP"
  mv -- "$PERSISTENT_CONFIG_TMP" "$PERSISTENT_CONFIG_ROOT"
  sudo install -o root -g root -m 0644 "$BIND_TEMPLATE" "$PERSISTENT_BIND_MAIN"
  sudo install -o root -g root -m 0644 "$BIND_TEMPLATE" "$PERSISTENT_BIND_AUTH"
fi
sudo systemctl daemon-reload
```

Refresh the non-running candidate from the authoritative state, run the trusted gate while production is still stopped and `current` still resolves to OLD, and only then change the pointer. This function is intentionally allowed to modify NEW only; it never writes into OLD:

```bash
sync_persistent_release_state_to_candidate() {
  local ENV_TMP="$NEW/.env.persistent.$$"
  assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
  test -f "$NEW/.env"
  test ! -L "$NEW/.env"
  test -d "$NEW/.agent-studio"
  test ! -L "$NEW/.agent-studio"
  cp -a "$PERSISTENT_CONFIG_ROOT/.env" "$ENV_TMP"
  mv -f -- "$ENV_TMP" "$NEW/.env"
  rsync -a --delete "$PERSISTENT_CONFIG_ROOT/.agent-studio/" "$NEW/.agent-studio/"
}

sync_persistent_release_state_to_candidate
verify_release_gate
ln -sfn "$NEW" "$ROOT/current"
test "$(readlink -f "$ROOT/current")" = "$NEW"
sudo systemctl start clowder-ai-jd.service clowder-ai-jd-auth.service
rm -f -- "$BIND_TEMPLATE"
trap - ERR INT TERM
```

Rollback is one command (run from the same external shell). It deliberately keeps the shared authority and both persistent drop-ins installed, so an OLD restart sees writes made after NEW started:

```bash
OLD=$(cat "$ROLLBACK_FILE") && ln -sfn "$OLD" "$ROOT/current" && sudo systemctl daemon-reload && sudo systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service && flock -u 9 && exec 9>&-
```

## 8. Production verification

Verify both service ownership and behavior. Every command failure is bound to the rollback function above:

```bash
if [ "$(readlink -f "$ROOT/current")" != "$NEW" ]; then
  rollback_release 'readlink current mismatch'
  exit 1
fi
if [ "$(readlink -f "$ROOT/rollback-current")" != "$OLD" ] || [ ! -d "$OLD" ]; then
  rollback_release 'rollback-current target missing'
  exit 1
fi
if ! systemctl is-active --quiet clowder-ai-jd.service || ! systemctl is-active --quiet clowder-ai-jd-auth.service; then
  rollback_release 'systemctl is-active production services'
  exit 1
fi
verify_persistent_bind_namespace() {
  local SERVICE="$1" PID STATE_PATH SOURCE_PATH TARGET_PATH
  PID=$(systemctl show "$SERVICE" --property MainPID --value)
  test "$PID" -gt 1
  for STATE_PATH in .env .agent-studio; do
    SOURCE_PATH="$PERSISTENT_CONFIG_ROOT/$STATE_PATH"
    TARGET_PATH="$ROOT/current/$STATE_PATH"
    sudo nsenter --target "$PID" --mount -- \
      sh -ceu 'test "$(stat -Lc "%d:%i" "$1")" = "$(stat -Lc "%d:%i" "$2")"' \
      sh "$SOURCE_PATH" "$TARGET_PATH"
  done
}
if ! verify_persistent_bind_namespace clowder-ai-jd.service; then
  rollback_release 'persistent BindPaths missing in clowder-ai-jd.service mount namespace'
  exit 1
fi
if ! verify_persistent_bind_namespace clowder-ai-jd-auth.service; then
  rollback_release 'persistent BindPaths missing in clowder-ai-jd-auth.service mount namespace'
  exit 1
fi
if ! curl -fsS http://127.0.0.1:3004/api/health; then
  rollback_release 'curl 127.0.0.1:3004/api/health'
  exit 1
fi
if ! curl -fsSI http://127.0.0.1:3003/; then
  rollback_release 'curl 127.0.0.1:3003/'
  exit 1
fi
if ! REDIS_PING_AFTER=$(redis-cli -p "$REDIS_PRODUCTION_PORT" PING) || [ "$REDIS_PING_AFTER" != PONG ]; then
  rollback_release 'Redis 6399 unavailable after restart'
  exit 1
fi
if ! REDIS_DBSIZE_AFTER=$(redis-cli -p "$REDIS_PRODUCTION_PORT" DBSIZE); then
  rollback_release 'Redis 6399 DBSIZE failed after restart'
  exit 1
fi
if ! snapshot_core_redis_state "$REDIS_GUARD_DIR/after"; then
  rollback_release 'Redis 6399 after snapshot failed'
  exit 1
fi
REDIS_INTEGRITY_FAILED=0
for label in threads thread-lists messages sessions runtime-sessions; do
  if ! missing_count=$(join -v 1 \
    "$REDIS_GUARD_DIR/before/$label.sha256" \
    "$REDIS_GUARD_DIR/after/$label.sha256" | wc -l); then
    rollback_release 'Redis 6399 missing-key comparison failed'
    exit 1
  fi
  if ! changed_count=$(join \
    "$REDIS_GUARD_DIR/before/$label.sha256" \
    "$REDIS_GUARD_DIR/after/$label.sha256" | awk '$2 != $3 { count += 1 } END { print count + 0 }'); then
    rollback_release 'Redis 6399 changed-value comparison failed'
    exit 1
  fi
  printf 'redis_guard_%s_missing=%s changed=%s\n' "$label" "$missing_count" "$changed_count"
  if [ "$missing_count" -gt 0 ] || [ "$changed_count" -gt 0 ]; then
    REDIS_INTEGRITY_FAILED=1
  fi
done
if [ "$REDIS_INTEGRITY_FAILED" -ne 0 ]; then
  rollback_release 'Redis 6399 core state missing or changed'
  exit 1
fi
printf 'redis_dbsize_after=%s\n' "$REDIS_DBSIZE_AFTER"
```

Then verify the exact `Baiyuxi Agent Studio` brand, an existing production session opens, the editable auto-title candidate flow completes, the Stitch workbench is present, and the Atlas/Grok account/model can complete a focused non-destructive invocation. If any manual behavior check fails, immediately run `rollback_release '<failed behavior check>'`; do not investigate while the bad release remains current. Redis `6399` is observed only through normal application behavior/health checks; no release step writes or migrates its data manually.

Only after every automatic and manual production check passes, release the host-wide lock explicitly and keep the rollback release and rollback record in place:

```bash
flock -u 9
exec 9>&-
printf 'release_lock_released=%s\n' "$RELEASE_LOCK_FILE"
```
