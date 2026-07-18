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

## 1. Establish source and rollback identity

```bash
ROOT=/opt/ai-relay/clowder-ai-jd
OLD=$(readlink -f "$ROOT/current")
SOURCE_ORIGIN=https://github.com/baiyuxi930826/clowder-ai.git
test "$(git -C "$OLD" remote get-url origin)" = "$SOURCE_ORIGIN"
TARGET_SHA=$(sudo -H -u clowder git -c safe.directory="$OLD" -C "$OLD" ls-remote origin refs/heads/main | awk '{print $1}')
NEW="$ROOT/releases/${TARGET_SHA:0:12}"

test -d "$OLD"
test -n "$TARGET_SHA"
printf 'old=%s\ntarget=%s\n' "$OLD" "$TARGET_SHA"
git -C "$OLD" rev-parse HEAD
```

The target is therefore the exact GitHub `main` commit observed in this release window. Create `NEW` as an independent Git checkout with its own `.git`; the ancestry gate cannot verify a source archive. Do not derive it by changing `OLD`, `current`, or the running release's Git metadata:

```bash
test ! -e "$NEW"
ORIGIN_URL=$(git -C "$OLD" remote get-url origin)
test "$ORIGIN_URL" = "$SOURCE_ORIGIN"
sudo -H -u clowder git clone --no-checkout "$ORIGIN_URL" "$NEW"
git -C "$NEW" checkout --detach "$TARGET_SHA"
test "$(git -C "$NEW" rev-parse HEAD)" = "$TARGET_SHA"
```

## 2. Use a release-external trusted gate

The candidate must never be allowed to grade itself. The production verifier, its skill checker, and its policy contract live outside every release and are root-owned/read-only:

```bash
TRUSTED_GATE_DIR="$ROOT/release-gates/v4"
TRUSTED_CONTRACT="$TRUSTED_GATE_DIR/production-release-contract.json"

test -r "$TRUSTED_GATE_DIR/verify-production-release.mjs"
test -r "$TRUSTED_GATE_DIR/materialize-release-skills.mjs"
test -r "$TRUSTED_CONTRACT"
(cd "$TRUSTED_GATE_DIR" && sha256sum -c SHA256SUMS)
```

For the first rollout that introduces gate v4 only, the operator must stop and perform this separately reviewed trust-on-first-use bootstrap. Never run this block automatically during later releases and never overwrite `v4`; a reviewed policy/tool change must be installed under a new versioned directory:

```bash
set -euo pipefail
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
The candidate's checked-in contract must remain byte-identical to this trusted contract. Any contract drift stops the release and requires a separately reviewed, newly versioned gate directory such as `v5`; never silently replace the policy in `v4`.

## 3. Preserve release-local runtime configuration byte-for-byte

These files are configuration overlays, not source code. Copy them without editing their contents:

```bash
for path in \
  .env \
  .agent-studio/accounts.json \
  .agent-studio/credentials.json \
  .agent-studio/agent-catalog.json \
  .agent-studio/capabilities.json \
  .agent-studio/governance-registry.json \
  .agent-studio/plugin-config/github.json
do
  mkdir -p "$NEW/$(dirname "$path")"
  cp -a "$OLD/$path" "$NEW/$path"
done
```

This is what protects provider configuration such as the Grok account/model catalog. Do not print secret-bearing file contents in release logs.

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

## 5. Install, build, stamp, and materialize skills

Run only inside `NEW`:

```bash
cd "$NEW"
pnpm install --frozen-lockfile
pnpm --filter @agent-studio/api build
pnpm --filter @agent-studio/mcp-server build
pnpm --filter @agent-studio/web build
pnpm check

HEAD=$(git rev-parse HEAD)
printf '%s\n' "$HEAD" > packages/shared/dist/.build-commit
printf '%s\n' "$HEAD" > packages/api/dist/.build-commit
printf '%s\n' "$HEAD" > packages/mcp-server/dist/.build-commit
printf '%s\n' "$HEAD" > packages/web/.next/.build-commit
node scripts/materialize-release-skills.mjs --root "$NEW"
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

Use an external tmux session and the development Redis boundary. Do not use `--daemon`: its PID file is shared under `$HOME/.agent-studio` and is not release-scoped. Explicit environment values win over the copied production `.env` ports because `AGENT_STUDIO_RESPECT_DOTENV_PORTS=0` restores the CLI overrides after loading dotenv:

```bash
STAGE_SESSION="agent-studio-stage-${HEAD:0:12}"
STAGE_RUNTIME="$NEW/.stage-runtime"
GROK_CLI=$(sed -n 's/^Environment="AGENT_GROK_CLI_COMMAND=\(.*\)"$/\1/p' "$GROK_ENV_FILE")
GROK_HOME=$(sed -n 's/^Environment="AGENT_STUDIO_GROK_HOME=\(.*\)"$/\1/p' "$GROK_ENV_FILE")
test -x "$GROK_CLI"
test -d "$GROK_HOME"
mkdir -p "$STAGE_RUNTIME"/{transcripts,connector-media,uploads,tts-cache}
touch "$STAGE_RUNTIME"/{evidence.sqlite,world.sqlite,task-outcome-episodes.sqlite,event-memory.sqlite}
tmux has-session -t "$STAGE_SESSION" 2>/dev/null && {
  echo "staging tmux session already exists: $STAGE_SESSION" >&2
  exit 1
}

tmux new-session -d -s "$STAGE_SESSION" -c "$NEW" \
  "env AGENT_STUDIO_RESPECT_DOTENV_PORTS=0 API_SERVER_PORT=3104 FRONTEND_PORT=3103 NEXT_PUBLIC_API_URL=http://127.0.0.1:3104 REDIS_PORT=6398 REDIS_URL=redis://127.0.0.1:6398 AGENT_GROK_CLI_COMMAND=$GROK_CLI AGENT_STUDIO_GROK_HOME=$GROK_HOME TRANSCRIPT_DATA_DIR=$STAGE_RUNTIME/transcripts CONNECTOR_MEDIA_DIR=$STAGE_RUNTIME/connector-media UPLOAD_DIR=$STAGE_RUNTIME/uploads TTS_CACHE_DIR=$STAGE_RUNTIME/tts-cache EVIDENCE_DB=$STAGE_RUNTIME/evidence.sqlite WORLD_DB=$STAGE_RUNTIME/world.sqlite TASK_OUTCOME_DB=$STAGE_RUNTIME/task-outcome-episodes.sqlite EVENT_MEMORY_DB=$STAGE_RUNTIME/event-memory.sqlite AGENT_STUDIO_DIRECT_NO_WATCH=1 ./scripts/start-dev.sh --prod-web --quick --profile=production > stage-smoke.log 2>&1"
```

Evidence required before marking staging complete:

- `http://127.0.0.1:3104/api/health` is healthy.
- `http://127.0.0.1:3103/` opens.
- An existing development session from Redis `6398` loads.
- The sidebar shows `自动重命名`.
- Auto-title opens an editable candidate and does not overwrite immediately.
- Applying the candidate persists the title.
- The workbench empty/loading/error surfaces match the Stitch workbench.
- The configured Grok model is visible and a focused non-destructive invocation smoke succeeds when credentials/quota are available.

After smoke passes, stop the staging API/frontend from the same external tmux owner. This must not stop or restart production and must not shut down a pre-existing Redis `6398` instance:

```bash
tmux send-keys -t "$STAGE_SESSION" C-c
for _ in $(seq 1 15); do
  tmux has-session -t "$STAGE_SESSION" 2>/dev/null || break
  sleep 1
done
tmux has-session -t "$STAGE_SESSION" 2>/dev/null && tmux kill-session -t "$STAGE_SESSION"
! curl -fsS --max-time 2 http://127.0.0.1:3104/api/health >/dev/null 2>&1
! curl -fsS --max-time 2 http://127.0.0.1:3103/ >/dev/null 2>&1
```

Only after the isolated API/frontend have stopped, mark staging complete and run the gate:

```bash
: > "$NEW/.stage-complete"
node "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --current "$OLD" \
  --candidate "$NEW" \
  --expected-head "$HEAD" \
  --contract "$TRUSTED_CONTRACT" \
  --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"
```

The gate verifies Git ancestry, a clean tracked checkout, API/Web/MCP manifest and build identity, byte-identical runtime config, release-external generated state bindings, protected capability source and regression-test markers, Grok's external CLI/Home binding, and every canonical skill link for Claude/Codex/Gemini/Kimi.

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

Create the rollback record before changing the symlink:

```bash
ROLLBACK_FILE="$ROOT/rollback-current-$(date -u +%Y%m%dT%H%M%SZ)"
printf '%s\n' "$OLD" > "$ROLLBACK_FILE"
ln -sfn "$OLD" "$ROOT/rollback-current"
test "$(readlink -f "$ROOT/rollback-current")" = "$OLD"
ln -sfn "$NEW" "$ROOT/current"
```

Before the next command, announce: the current Agent Studio API/frontend processes on `3004/3003` will be replaced, and the restart is being issued from an external shell/tmux through systemd with `ROLLBACK_FILE` already present.

```bash
rollback_release() {
  FAILED_COMMAND="$1"
  FAILED_LOG="$ROOT/release-failure-$(date -u +%Y%m%dT%H%M%SZ).log"
  sudo journalctl -u clowder-ai-jd.service -u clowder-ai-jd-auth.service \
    --since '-10 minutes' --no-pager > "$FAILED_LOG" 2>&1 || true
  OLD=$(cat "$ROLLBACK_FILE")
  ln -sfn "$OLD" "$ROOT/current"
  sudo systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service || true
  printf 'release failed\nfailed_command=%s\nlog=%s\ncurrent=%s\n' \
    "$FAILED_COMMAND" "$FAILED_LOG" "$(readlink -f "$ROOT/current")" >&2
}

if ! sudo systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service; then
  rollback_release 'systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service'
  exit 1
fi
```

Rollback is one command (run from the same external shell):

```bash
OLD=$(cat "$ROLLBACK_FILE") && ln -sfn "$OLD" "$ROOT/current" && sudo systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service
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
