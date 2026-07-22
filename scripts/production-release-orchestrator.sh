#!/usr/bin/env bash
set -Eeuo pipefail
umask 0022
test "$(umask)" = 0022

TARGET_SHA=${1:?usage: production-release-orchestrator.sh TARGET_SHA EXPECTED_OLD_SHA [RELEASE_LABEL]}
EXPECTED_OLD_SHA=${2:?usage: production-release-orchestrator.sh TARGET_SHA EXPECTED_OLD_SHA [RELEASE_LABEL]}
RELEASE_LABEL=${3:-${TARGET_SHA:0:12}}

for revision in "$TARGET_SHA" "$EXPECTED_OLD_SHA"; do
  case "$revision" in *[!0-9a-f]*) echo 'revisions must be lowercase Git SHAs' >&2; exit 2 ;; esac
  if [ "${#revision}" -ne 40 ]; then echo 'revisions must contain exactly 40 characters' >&2; exit 2; fi
done
if ! [[ "$RELEASE_LABEL" =~ ^[0-9a-z]([0-9a-z.-]*[0-9a-z])?$ ]]; then
  echo 'invalid release label' >&2
  exit 2
fi

ROOT=/opt/ai-relay/clowder-ai-jd
SOURCE_ORIGIN=https://github.com/baiyuxi930826/clowder-ai.git
NEW=$ROOT/releases/$RELEASE_LABEL
CONTROL=$ROOT/data/release-control/$RELEASE_LABEL
LOG_DIR=$ROOT/data/release-logs
LOG=$LOG_DIR/$RELEASE_LABEL-orchestrator.log
RELEASE_LOG=$LOG
RELEASE_STATUS=$CONTROL/status
RELEASE_LOCK_FILE=$ROOT/deploy-scripts/release.lock
RUNTIME_ROOT=$ROOT/data/runtime
RUNTIME_ENV_FILE=/etc/systemd/system/clowder-ai-jd.service.d/30-persistent-runtime.conf
GROK_ENV_FILE=/etc/systemd/system/clowder-ai-jd.service.d/25-grok.conf
PERSISTENT_CONFIG_ROOT=$RUNTIME_ROOT/release-config
PERSISTENT_BIND_MAIN=/etc/systemd/system/clowder-ai-jd.service.d/35-persistent-release-state.conf
PERSISTENT_BIND_AUTH=/etc/systemd/system/clowder-ai-jd-auth.service.d/35-persistent-release-state.conf
PERSISTENT_WRITES_ROOT=$RUNTIME_ROOT
PERSISTENT_LOG_BIND_MAIN=/etc/systemd/system/clowder-ai-jd.service.d/36-persistent-logs.conf
PERSISTENT_VENDOR_BIND_MAIN=/etc/systemd/system/clowder-ai-jd.service.d/37-persistent-web-vendor.conf
OLD_SYSTEMD_MAIN_UNIT=/etc/systemd/system/clowder-ai-jd.service
OLD_SYSTEMD_AUTH_UNIT=/etc/systemd/system/clowder-ai-jd-auth.service
TRUSTED_GATE_VERSION=v18
TRUSTED_GATE_DIR=$ROOT/release-gates/$TRUSTED_GATE_VERSION
INDEPENDENT_GATE_MANIFEST=$ROOT/release-gates/$TRUSTED_GATE_VERSION.INDEPENDENT-SHA256SUMS
TRUSTED_CONTRACT=$TRUSTED_GATE_DIR/production-release-contract.json
TRUSTED_DEPLOY_DIR=$ROOT/deploy-scripts/$TRUSTED_GATE_VERSION
INDEPENDENT_DEPLOY_MANIFEST=$ROOT/deploy-scripts/$TRUSTED_GATE_VERSION.INDEPENDENT-SHA256SUMS
TOOLCHAIN_ROOT=$ROOT/toolchains
NODE_VERSION=v22.23.1
NODE_HOME=$TOOLCHAIN_ROOT/node-v22.23.1-linux-x64
NODE_BIN=$NODE_HOME/bin
PNPM_ENV="PATH=$NODE_BIN:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
CLOWDER_UID=$(id -u clowder)
CLOWDER_GID=$(id -g clowder)

bootstrap_assert_root_owned_no_symlink_ancestry() {
  local path=$1 current=/ component relative mode
  case "$path" in /*) ;; *) return 1 ;; esac
  [ "$(realpath -m "$path")" = "$path" ] || return 1
  while :; do
    [ -d "$current" ] && [ ! -L "$current" ] || return 1
    [ "$(stat -c '%u' "$current")" -eq 0 ] || return 1
    mode=$(stat -c '%a' "$current") || return 1
    [ $((8#$mode & 8#022)) -eq 0 ] || return 1
    [ "$(realpath -e "$current")" = "$current" ] || return 1
    [ "$current" = "$path" ] && break
    if [ "$current" = / ]; then relative=${path#/}; else relative=${path#"$current"/}; fi
    component=${relative%%/*}
    [ -n "$component" ] || return 1
    if [ "$current" = / ]; then current=/$component; else current=$current/$component; fi
  done
}

bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/data"
bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/deploy-scripts"
bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/release-gates"
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
SAFETY_LIB=$SCRIPT_DIR/lib/production-release-safety.sh
test "$SCRIPT_DIR" = "$TRUSTED_DEPLOY_DIR"
test ! -L "${BASH_SOURCE[0]}"
test "$(stat -c '%a:%U:%G' "$SCRIPT_DIR")" = 555:root:root
test "$(stat -c '%a:%U:%G' "${BASH_SOURCE[0]}")" = 555:root:root
test "$(stat -c '%a:%U:%G' "$SCRIPT_DIR/lib")" = 555:root:root
test "$(stat -c '%a:%U:%G' "$SAFETY_LIB")" = 444:root:root
test "$(stat -c '%a:%U:%G' "$INDEPENDENT_DEPLOY_MANIFEST")" = 444:root:root
test ! -L "$INDEPENDENT_DEPLOY_MANIFEST"
grep -Eq '^[0-9a-f]{64}  production-release-orchestrator\.sh$' "$INDEPENDENT_DEPLOY_MANIFEST"
grep -Eq '^[0-9a-f]{64}  lib/production-release-safety\.sh$' "$INDEPENDENT_DEPLOY_MANIFEST"
test "$(wc -l < "$INDEPENDENT_DEPLOY_MANIFEST")" -eq 2
(cd "$SCRIPT_DIR" && sha256sum -c "$INDEPENDENT_DEPLOY_MANIFEST")
test -f "$SAFETY_LIB" && test ! -L "$SAFETY_LIB"
# shellcheck source=lib/production-release-safety.sh
source "$SAFETY_LIB"

test "$(realpath -m "$NEW")" = "$(realpath -m "$ROOT/releases/$RELEASE_LABEL")"
test "$(dirname -- "$(realpath -m "$NEW")")" = "$(realpath -m "$ROOT/releases")"
test "$(realpath -m "$CONTROL")" = "$(realpath -m "$ROOT/data/release-control/$RELEASE_LABEL")"
test "$(dirname -- "$(realpath -m "$CONTROL")")" = "$(realpath -m "$ROOT/data/release-control")"

CUTOVER_STARTED=0
ROLLBACK_DONE=0
STAGE_ACTIVE=0
STAGE_PROCESS_PIDS=''
STAGE_PROCESS_IDENTITIES=''
STAGE_RUNTIME=''
STAGE_REDIS_DIR=''
STAGE_ENV_LOCAL=''
STAGE_ENV=''
STAGE_CODE=''
STAGE_RUNNER=''
STAGE_LOG=''
STAGE_SESSION=''
STAGE_TMUX_SOCKET=''
STAGE_TMUX_SERVER_PID=''
STAGE_TMUX_SOCKET_PATH=''
STAGE_LAUNCH_PENDING=0
STAGE_SCOPE_UNIT=''
STAGE_SCOPE_LAUNCHER_PID=''
STAGE_TRUST_VERIFIED=0
CANDIDATE_SOURCE_TRUST_VERIFIED=0
unset LUCCC_API_KEY
OLD=''
ROLLBACK_FILE=''
ROLLBACK_SCRIPT=''
BIND_TEMPLATE=''
BIND_TEMPLATE_SHA256=''
LOG_BIND_TEMPLATE=''
LOG_BIND_TEMPLATE_SHA256=''
VENDOR_BIND_TEMPLATE=''
VENDOR_BIND_TEMPLATE_SHA256=''
BIND_TRANSACTION_ACTIVE=0
CONFIG_SOURCE=''
PERSISTENT_STATE_BACKUP=$RUNTIME_ROOT/release-config.pre-$RELEASE_LABEL
PERSISTENT_MIGRATION_PHASE_FILE=$CONTROL/persistent-migration.phase
PERSISTENT_MIGRATION_FOLLOWUP_FILE=$CONTROL/persistent-migration.followup
OLD_SYSTEMD_BACKUP_DIR=$CONTROL/old-systemd-manifest
CANDIDATE_FROZEN=0

run_as_clowder_in() {
  local directory=$1
  shift
  sudo -H -u clowder bash -c '
    set -Eeuo pipefail
    umask 0022
    test "$(umask)" = 0022
    cd -- "$1"
    shift
    exec env -u LUCCC_API_KEY "$@"
  ' bash "$directory" "$@"
}

launch_stage_scope() {
  local ready=0
  [ "${STAGE_TRUST_VERIFIED:-0}" -eq 1 ]
  STAGE_SCOPE_UNIT=agent-studio-stage-$RELEASE_LABEL.scope
  case "$STAGE_SCOPE_UNIT" in agent-studio-stage-*.scope) ;; *) return 1 ;; esac
  [ "$(systemctl show "$STAGE_SCOPE_UNIT" --property LoadState --value 2>/dev/null || true)" = not-found ]
  STAGE_LAUNCH_PENDING=1
  printf '%s\n' "$LUCCC_API_KEY" | \
    systemd-run --scope --collect --unit="$STAGE_SCOPE_UNIT" --property=KillMode=control-group \
    sudo -H -u clowder bash -c '
      set -Eeuo pipefail
      umask 0022
      test "$(umask)" = 0022
      IFS= read -r LUCCC_API_KEY
      test -n "$LUCCC_API_KEY"
      export LUCCC_API_KEY
      root=$1
      socket=$2
      session=$3
      code=$4
      runner=$5
      cd -- "$root"
      tmux -L "$socket" new-session -d -s "$session" -c "$code" "$runner"
      while tmux -L "$socket" has-session -t "$session" 2>/dev/null; do sleep 1; done
    ' bash "$ROOT" "$STAGE_TMUX_SOCKET" "$STAGE_SESSION" "$STAGE_CODE" "$STAGE_RUNNER" &
  STAGE_SCOPE_LAUNCHER_PID=$!
  export -n LUCCC_API_KEY
  for _ in $(seq 1 100); do
    if run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" has-session -t "$STAGE_SESSION" 2>/dev/null; then
      ready=1
      break
    fi
    if ! kill -0 "$STAGE_SCOPE_LAUNCHER_PID" 2>/dev/null; then break; fi
    sleep 0.1
  done
  [ "$ready" -eq 1 ]
  systemctl is-active --quiet "$STAGE_SCOPE_UNIT"
  STAGE_ACTIVE=1
  STAGE_LAUNCH_PENDING=0
}

run_candidate_build_scope() {
  local unit=agent-studio-build-$RELEASE_LABEL.scope result=0
  [ "${CANDIDATE_SOURCE_TRUST_VERIFIED:-0}" -eq 1 ]
  case "$unit" in agent-studio-build-*.scope) ;; *) return 1 ;; esac
  [ "$(systemctl show "$unit" --property LoadState --value 2>/dev/null || true)" = not-found ]
  timeout --signal=TERM --kill-after=30s 45m \
    systemd-run --scope --collect --unit="$unit" --property=KillMode=control-group \
      sudo -H -u clowder bash -c '
        set -Eeuo pipefail
        umask 0022
        test "$(umask)" = 0022
        cd -- "$1"
        export PATH="$2:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
        export NODE_OPTIONS=--max-old-space-size=1536
        unset LUCCC_API_KEY NODE_ENV npm_config_production NPM_CONFIG_PRODUCTION
        test ! -e .env && test ! -L .env
        test ! -e .agent-studio && test ! -L .agent-studio
        test "$(node -v)" = "$3"
        test "$(pnpm --version)" = 9.15.4
        pnpm install --frozen-lockfile
        pnpm --filter @agent-studio/api rebuild better-sqlite3
        (cd packages/api && node -e "const Database = require(\"better-sqlite3\"); const db = new Database(\":memory:\"); db.close();")
        pnpm --filter @agent-studio/api build
        pnpm --filter @agent-studio/mcp-server build
        pnpm --filter @agent-studio/web build
        install -d -m 0755 packages/api/data/logs
        pnpm check
        node scripts/materialize-release-skills.mjs --root "$1"
      ' bash "$NEW" "$NODE_BIN" "$NODE_VERSION" || result=$?
  if ! systemd_scope_is_empty_or_gone "$unit"; then
    stop_systemd_scope_bounded "$unit" || true
    result=1
  fi
  [ "$result" -eq 0 ]
}

inject_stage_secret_from_process() {
  local production_pid entry
  [ "${STAGE_TRUST_VERIFIED:-0}" -eq 1 ]
  production_pid=$(systemctl show clowder-ai-jd.service --property MainPID --value)
  test "$production_pid" -gt 1
  test -r "/proc/$production_pid/environ"
  LUCCC_API_KEY=''
  while IFS= read -r -d '' entry; do
    case "$entry" in LUCCC_API_KEY=*) LUCCC_API_KEY=${entry#LUCCC_API_KEY=} ;; esac
  done < "/proc/$production_pid/environ"
  test -n "$LUCCC_API_KEY"
}

assert_control_marker() {
  local marker=$1
  test -f "$marker"
  test ! -L "$marker"
  test "$(stat -c '%a:%U:%G' "$marker")" = 600:root:root
}

write_clowder_text_atomically() {
  local target=$1 mode=$2 authority_root=$3 parent canonical_root canonical_parent
  [ -d "$authority_root" ] && [ ! -L "$authority_root" ] || return 1
  parent=$(dirname -- "$target")
  [ -d "$parent" ] && [ ! -L "$parent" ] || return 1
  canonical_root=$(realpath -e "$authority_root") || return 1
  canonical_parent=$(realpath -e "$parent") || return 1
  case "$canonical_parent/" in "$canonical_root/"*) ;; *) return 1 ;; esac
  [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
  sudo -H -u clowder bash -c '
    set -Eeuo pipefail
    umask 0022
    target=$1
    mode=$2
    parent=$(dirname -- "$target")
    temp=$(mktemp "$parent/.$(basename -- "$target").tmp.XXXXXX")
    cat > "$temp"
    chmod "$mode" "$temp"
    [ ! -e "$target" ] && [ ! -L "$target" ]
    mv -T -- "$temp" "$target"
  ' bash "$target" "$mode"
}

install_root_text_atomically() {
  local target=$1 mode=$2 expected_parent_mode=$3 parent temp
  parent=$(dirname -- "$target")
  assert_root_safe_directory "$parent" "$expected_parent_mode" || return 1
  [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
  temp=$(mktemp "$parent/.$(basename -- "$target").tmp.XXXXXX")
  cat > "$temp"
  chown root:root "$temp"
  chmod "$mode" "$temp"
  [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
  mv -T -- "$temp" "$target"
}

select_config_authority() {
  local main_persistent=0 main_old=0 auth_persistent=0 auth_old=0 main_contract=0 auth_contract=0
  CONFIG_SOURCE=$OLD
  if [ -e "$PERSISTENT_CONFIG_ROOT" ] || [ -L "$PERSISTENT_CONFIG_ROOT" ]; then
    assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
    if [ -e "$PERSISTENT_BIND_MAIN" ] || [ -L "$PERSISTENT_BIND_MAIN" ]; then
      verify_bind_dropin_contract clowder-ai-jd.service "$PERSISTENT_BIND_MAIN"
      main_contract=1
    fi
    if verify_unit_bind_namespace clowder-ai-jd.service; then main_persistent=1; fi
    if unit_namespace_matches_authority clowder-ai-jd.service "$OLD"; then main_old=1; fi
    if [ -e "$PERSISTENT_BIND_AUTH" ] || [ -L "$PERSISTENT_BIND_AUTH" ]; then
      verify_bind_dropin_contract clowder-ai-jd-auth.service "$PERSISTENT_BIND_AUTH"
      auth_contract=1
      if verify_unit_bind_namespace clowder-ai-jd-auth.service; then auth_persistent=1; fi
    fi
    if unit_namespace_matches_authority clowder-ai-jd-auth.service "$OLD"; then auth_old=1; fi
    if [ "$main_persistent" -eq 1 ] && [ "$auth_persistent" -eq 1 ] \
      && [ "$main_contract" -eq 1 ] && [ "$auth_contract" -eq 1 ]; then
      CONFIG_SOURCE=$PERSISTENT_CONFIG_ROOT
    elif [ "$main_old" -eq 1 ] && [ "$auth_old" -eq 1 ]; then
      CONFIG_SOURCE=$OLD
    else
      echo 'mixed or unverifiable production config namespaces' >&2
      return 1
    fi
  fi
  assert_release_config_authority "$CONFIG_SOURCE"
  if [ "$CONFIG_SOURCE" = "$OLD" ]; then
    write_root_control_state_atomically "$PERSISTENT_MIGRATION_PHASE_FILE" provisional
  else
    write_root_control_state_atomically "$PERSISTENT_MIGRATION_PHASE_FILE" authoritative
  fi
}

require_approval_without_emergency() {
  local emergency=$1 approval=$2 decision
  decision=$(resolve_control_markers "$emergency" "$approval") || return 1
  [ "$decision" = approve ] || return 1
  assert_control_marker "$approval" || return 1
  decision=$(resolve_control_markers "$emergency" "$approval") || return 1
  [ "$decision" = approve ]
}

assert_release_parent_safe() {
  local owner_uid mode
  [ -d "$ROOT/releases" ] && [ ! -L "$ROOT/releases" ] || return 1
  owner_uid=$(stat -c '%u' "$ROOT/releases")
  [ "$owner_uid" -eq 0 ] || return 1
  mode=$(stat -c '%a' "$ROOT/releases")
  [ $((8#$mode & 8#022)) -eq 0 ]
}

freeze_candidate_for_cutover() {
  [ "$STAGE_ACTIVE" -eq 0 ] && [ "$STAGE_LAUNCH_PENDING" -eq 0 ] || return 1
  systemd_scope_is_empty_or_gone "$STAGE_SCOPE_UNIT" || return 1
  [ -z "$(find -P "$NEW" ! -type f ! -type d ! -type l -print -quit)" ] || return 1
  chown root:root "$ROOT" "$ROOT/releases"
  chmod 0755 "$ROOT" "$ROOT/releases"
  freeze_release_tree "$NEW"
  assert_root_safe_directory "$ROOT" 755
  assert_root_safe_directory "$ROOT/releases" 755
  [ -d "$NEW" ] && [ ! -L "$NEW" ] && [ "$(stat -c '%U:%G' "$NEW")" = root:root ]
  CANDIDATE_FROZEN=1
}

freeze_old_release_for_rollback() {
  test "$(readlink -f "$ROOT/current")" = "$OLD"
  test "$(git -c safe.directory="$OLD" -C "$OLD" rev-parse HEAD)" = "$EXPECTED_OLD_SHA"
  freeze_release_tree "$OLD"
}

release_lock() {
  flock -u 9
  exec 9>&-
}

cleanup_cutover_temps() {
  if [ -n "$BIND_TEMPLATE" ] && [ -f "$BIND_TEMPLATE" ] && [ ! -L "$BIND_TEMPLATE" ]; then
    rm -f -- "$BIND_TEMPLATE"
  fi
  if [ -n "$LOG_BIND_TEMPLATE" ] && [ -f "$LOG_BIND_TEMPLATE" ] && [ ! -L "$LOG_BIND_TEMPLATE" ]; then
    rm -f -- "$LOG_BIND_TEMPLATE"
  fi
  if [ -n "$VENDOR_BIND_TEMPLATE" ] && [ -f "$VENDOR_BIND_TEMPLATE" ] && [ ! -L "$VENDOR_BIND_TEMPLATE" ]; then
    rm -f -- "$VENDOR_BIND_TEMPLATE"
  fi
}

on_error() {
  local exit_code=$1
  local failed_command=$2
  trap - ERR INT TERM
  if [ "$CUTOVER_STARTED" -eq 1 ] && [ "$ROLLBACK_DONE" -eq 0 ]; then
    if ! rollback_release "$failed_command"; then
      cleanup_cutover_temps
      exit "$exit_code"
    fi
    if ! final_secret_scan_after_cleanup; then
      write_status "SECRET_CLEANUP_FAILED command=$failed_command log=$LOG"
      unset LUCCC_API_KEY
      exit "$exit_code"
    fi
  else
    if [ "$BIND_TRANSACTION_ACTIVE" -eq 1 ]; then
      if ! restore_bind_dropin_transaction; then
        write_status "BIND_RESTORE_FAILED command=$failed_command current=$(readlink -f "$ROOT/current" 2>/dev/null) log=$LOG"
        exit "$exit_code"
      fi
      BIND_TRANSACTION_ACTIVE=0
    fi
    if ! stop_stage; then
      write_status "STAGE_CLEANUP_FAILED command=$failed_command current=$(readlink -f "$ROOT/current" 2>/dev/null) log=$LOG"
      exit "$exit_code"
    fi
    if ! final_secret_scan_after_cleanup; then
      write_status "SECRET_CLEANUP_FAILED command=$failed_command log=$LOG"
      unset LUCCC_API_KEY
      exit "$exit_code"
    fi
    cleanup_cutover_temps
    write_status "FAILED command=$failed_command current=$(readlink -f "$ROOT/current" 2>/dev/null) log=$LOG"
  fi
  unset LUCCC_API_KEY
  release_lock
  exit "$exit_code"
}

final_secret_scan_after_cleanup() {
  [ -n "${LUCCC_API_KEY:-}" ] || return 0
  verify_controlled_secret_absence "${CONFIG_SOURCE:-}" "$NEW" "$PERSISTENT_CONFIG_ROOT" "${STAGE_CODE:-}"
}

on_signal() {
  local exit_code=$1 signal_name=$2
  on_error "$exit_code" "$signal_name"
}

test -d "$ROOT" && test ! -L "$ROOT"
test -d "$ROOT/data" && test ! -L "$ROOT/data"
assert_owned_no_symlink_ancestry "$ROOT/data" 0
assert_root_safe_directory "$ROOT/deploy-scripts" 700
assert_root_safe_directory "$ROOT/data/release-control" 755
assert_root_safe_directory "$ROOT/data/release-logs" 755
assert_root_safe_directory "$ROOT/data/staging" 755
acquire_release_lock "$RELEASE_LOCK_FILE" "$ROOT/deploy-scripts" 0
if [ -e "$CONTROL" ] || [ -L "$CONTROL" ]; then
  assert_root_safe_directory "$CONTROL" 700
else
  install -d -o root -g root -m 0700 "$CONTROL"
fi
assert_root_safe_directory "$CONTROL" 700
test ! -e "$RELEASE_STATUS" && test ! -L "$RELEASE_STATUS"
install -o root -g root -m 0600 /dev/null "$RELEASE_STATUS"
test ! -e "$LOG" && test ! -L "$LOG"
install -o root -g root -m 0600 /dev/null "$LOG"
exec > >(tee -a "$LOG") 2>&1
trap 'on_error "$?" "$BASH_COMMAND"' ERR
trap 'on_signal 130 SIGINT' INT
trap 'on_signal 143 SIGTERM' TERM

verify_preprovisioned_deploy_bundle

write_status PREFLIGHT
OLD=$(readlink -f "$ROOT/current")
test -d "$OLD"
test "$OLD" = "$ROOT/releases/${EXPECTED_OLD_SHA:0:12}"
test "$(run_as_clowder_in "$OLD" git -c safe.directory="$OLD" rev-parse HEAD)" = "$EXPECTED_OLD_SHA"
test "$(run_as_clowder_in "$OLD" git -c safe.directory="$OLD" remote get-url origin)" = "$SOURCE_ORIGIN"
REMOTE_MAIN=$(run_as_clowder_in "$OLD" git -c safe.directory="$OLD" ls-remote origin refs/heads/main | cut -f1)
test "$REMOTE_MAIN" = "$TARGET_SHA"
test ! -e "$NEW"
test ! -L "$NEW"
test ! -e "$ROOT/data/staging/$RELEASE_LABEL"
for port in 3103 3104 4110 6398; do
  if stage_port_is_listening "$port"; then
    echo "isolated staging port already in use: $port" >&2
    exit 1
  fi
done
verify_preprovisioned_trusted_gate

write_status TOOLCHAIN
test "$(uname -m)" = x86_64
test -d "$NODE_HOME"
test ! -L "$NODE_HOME"
test -f "$NODE_BIN/node"
test ! -L "$NODE_BIN/node"
test "$(stat -c '%U:%G' "$NODE_HOME")" = root:root
test "$($NODE_BIN/node -v)" = "$NODE_VERSION"

write_status CLONING
assert_release_parent_safe
install -d -o clowder -g clowder -m 0755 "$NEW"
run_as_clowder_in "$NEW" git clone --no-checkout "$SOURCE_ORIGIN" .
run_as_clowder_in "$NEW" git checkout --detach "$TARGET_SHA"
test "$(run_as_clowder_in "$NEW" git rev-parse HEAD)" = "$TARGET_SHA"
test "$(run_as_clowder_in "$NEW" git remote get-url origin)" = "$SOURCE_ORIGIN"
test -z "$(run_as_clowder_in "$NEW" git status --porcelain --untracked-files=no)"
run_as_clowder_in "$NEW" git merge-base --is-ancestor "$EXPECTED_OLD_SHA" "$TARGET_SHA"
cmp -s "$NEW/scripts/production-release-contract.json" "$TRUSTED_CONTRACT"

env -u LUCCC_API_KEY "$NODE_BIN/node" "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --phase pre-build --current "$OLD" --candidate "$NEW" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"
verify_no_luccc_api_key_assignments "$NEW"
CANDIDATE_SOURCE_TRUST_VERIFIED=1
select_config_authority

assert_release_config_authority "$CONFIG_SOURCE"
verify_no_luccc_api_key_assignments "$CONFIG_SOURCE"
test ! -e "$NEW/.env" && test ! -L "$NEW/.env"
test ! -e "$NEW/.agent-studio" && test ! -L "$NEW/.agent-studio"

for path in transcripts connector-media uploads tts-cache; do test -d "$RUNTIME_ROOT/$path"; done
for path in evidence.sqlite world.sqlite task-outcome-episodes.sqlite event-memory.sqlite; do test -f "$RUNTIME_ROOT/$path"; done
test "$(stat -c '%a:%U:%G' "$RUNTIME_ENV_FILE")" = 644:root:root
test "$(stat -c '%a:%U:%G' "$GROK_ENV_FILE")" = 644:root:root
test -x /opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok
test -d /opt/ai-relay/clowder-ai-jd-grok

test "$(run_as_clowder_in "$NEW" env "$PNPM_ENV" node -v)" = "$NODE_VERSION"
test "$(run_as_clowder_in "$NEW" env "$PNPM_ENV" pnpm --version)" = 9.15.4

write_status BUILDING
run_candidate_build_scope
test "$(run_as_clowder_in "$NEW" git rev-parse HEAD)" = "$TARGET_SHA"
test -z "$(run_as_clowder_in "$NEW" git status --porcelain --untracked-files=no)"
test ! -e "$NEW/.env" && test ! -L "$NEW/.env"
test ! -e "$NEW/.agent-studio" && test ! -L "$NEW/.agent-studio"
verify_no_luccc_api_key_assignments "$NEW"
env -u LUCCC_API_KEY "$NODE_BIN/node" "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --phase pre-build --current "$OLD" --candidate "$NEW" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"
for stamp in \
  packages/shared/dist/.build-commit \
  packages/api/dist/.build-commit \
  packages/mcp-server/dist/.build-commit \
  packages/web/.next/.build-commit; do
  printf '%s\n' "$TARGET_SHA" | write_clowder_text_atomically "$NEW/$stamp" 0644 "$NEW"
done
write_clowder_text_atomically "$NEW/.release-manifest" 0644 "$NEW" <<EOF
git_sha=$TARGET_SHA
source_sha=$TARGET_SHA
artifact_content=git-checkout-plus-local-build
stage_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)
trusted_gate=$TRUSTED_GATE_VERSION
EOF

write_status STAGING
STAGE_SESSION=agent-studio-stage-$RELEASE_LABEL
STAGE_TMUX_SOCKET=agent-studio-stage-$RELEASE_LABEL
STAGE_RUNTIME=$ROOT/data/staging/$RELEASE_LABEL
STAGE_REDIS_DIR=$STAGE_RUNTIME/redis
STAGE_CODE=$STAGE_RUNTIME/code
STAGE_RUNNER=$STAGE_RUNTIME/run-stage.sh
STAGE_LOG=$STAGE_RUNTIME/stage-smoke.log
STAGE_ENV_LOCAL=$STAGE_CODE/.env.local
STAGE_ENV=$STAGE_ENV_LOCAL
test ! -e "$STAGE_RUNTIME"
install -d -o clowder -g clowder -m 0750 "$STAGE_RUNTIME"
run_as_clowder_in "$ROOT" mkdir -p "$STAGE_CODE" "$STAGE_RUNTIME"/{transcripts,connector-media,uploads,tts-cache,redis,redis-backups,workspace}
cp -a --reflink=auto "$NEW/." "$STAGE_CODE/"
chown -R -h clowder:clowder "$STAGE_CODE"
test "$(run_as_clowder_in "$STAGE_CODE" git rev-parse HEAD)" = "$TARGET_SHA"
verify_no_luccc_api_key_assignments "$STAGE_CODE"
run_as_clowder_in "$STAGE_RUNTIME" touch "$STAGE_RUNTIME"/{evidence.sqlite,world.sqlite,task-outcome-episodes.sqlite,event-memory.sqlite}
write_stage_environment() {
  write_clowder_text_atomically "$STAGE_ENV_LOCAL" 0600 "$STAGE_RUNTIME" <<EOF
AGENT_STUDIO_RESPECT_DOTENV_PORTS=0
API_SERVER_PORT=3104
FRONTEND_PORT=3103
NEXT_PUBLIC_API_URL=http://127.0.0.1:3104
PREVIEW_GATEWAY_PORT=4110
REDIS_PORT=6398
REDIS_URL=redis://127.0.0.1:6398
REDIS_DATA_DIR=$STAGE_REDIS_DIR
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
AGENT_STUDIO_RUNTIME_ROOT=$STAGE_RUNTIME
AGENT_STUDIO_WORKSPACE_ROOT=$STAGE_RUNTIME/workspace
ALLOWED_WORKSPACE_DIRS=$STAGE_RUNTIME/workspace
AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR=0
AGENT_STUDIO_DIRECT_NO_WATCH=1
CONNECTOR_GATEWAY_AUTOSTART=0
ANTHROPIC_PROXY_ENABLED=0
ASR_ENABLED=0
TTS_ENABLED=0
LLM_POSTPROCESS_ENABLED=0
EMBED_ENABLED=0
AUDIO_SERVICE_ENABLED=0
EOF
}

env -u LUCCC_API_KEY "$NODE_BIN/node" "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --phase pre-build --current "$OLD" --candidate "$STAGE_CODE" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"
run_as_clowder_in "$STAGE_CODE" env "$PNPM_ENV" NODE_OPTIONS=--max-old-space-size=1536 \
  API_SERVER_PORT=3104 FRONTEND_PORT=3103 NEXT_PUBLIC_API_URL=http://127.0.0.1:3104 \
  pnpm --filter @agent-studio/web build
grep -R -a -F 'http://127.0.0.1:3104' "$STAGE_CODE/packages/web/.next/static" >/dev/null
if grep -E '3004|6399' "$STAGE_CODE/packages/web/.next/routes-manifest.json"; then
  echo 'production port leaked into staging build' >&2
  exit 1
fi
printf '%s\n' "$TARGET_SHA" \
  | write_clowder_text_atomically "$STAGE_RUNTIME/web-build-commit" 0644 "$STAGE_RUNTIME"
safe_copy_file_atomically "$STAGE_RUNTIME/web-build-commit" "$STAGE_CODE/packages/web/.next" .build-commit "$CLOWDER_UID"

test ! -e "$STAGE_CODE/.env" && test ! -L "$STAGE_CODE/.env"
test ! -e "$STAGE_CODE/.agent-studio" && test ! -L "$STAGE_CODE/.agent-studio"
verify_no_luccc_api_key_assignments "$STAGE_CODE"
env -u LUCCC_API_KEY "$NODE_BIN/node" "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --phase pre-build --current "$OLD" --candidate "$STAGE_CODE" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"

write_stage_environment

write_clowder_text_atomically "$STAGE_RUNNER" 0750 "$STAGE_RUNTIME" <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
umask 0022
test "\$(umask)" = 0022
cd "$STAGE_CODE"
exec env \\
  PATH="$NODE_BIN:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \\
  AGENT_STUDIO_RESPECT_DOTENV_PORTS=0 API_SERVER_PORT=3104 FRONTEND_PORT=3103 \\
  NEXT_PUBLIC_API_URL=http://127.0.0.1:3104 PREVIEW_GATEWAY_PORT=4110 \\
  REDIS_PORT=6398 REDIS_URL=redis://127.0.0.1:6398 REDIS_DATA_DIR="$STAGE_REDIS_DIR" \\
  REDIS_BACKUP_DIR="$STAGE_RUNTIME/redis-backups" \\
  AGENT_GROK_CLI_COMMAND=/opt/ai-relay/clowder-ai-jd-home/.grok/bin/grok \\
  AGENT_STUDIO_GROK_HOME=/opt/ai-relay/clowder-ai-jd-grok \\
  TRANSCRIPT_DATA_DIR="$STAGE_RUNTIME/transcripts" CONNECTOR_MEDIA_DIR="$STAGE_RUNTIME/connector-media" \\
  UPLOAD_DIR="$STAGE_RUNTIME/uploads" TTS_CACHE_DIR="$STAGE_RUNTIME/tts-cache" \\
  EVIDENCE_DB="$STAGE_RUNTIME/evidence.sqlite" WORLD_DB="$STAGE_RUNTIME/world.sqlite" \\
  TASK_OUTCOME_DB="$STAGE_RUNTIME/task-outcome-episodes.sqlite" \\
  EVENT_MEMORY_DB="$STAGE_RUNTIME/event-memory.sqlite" AGENT_STUDIO_RUNTIME_ROOT="$STAGE_RUNTIME" \\
  AGENT_STUDIO_WORKSPACE_ROOT="$STAGE_RUNTIME/workspace" ALLOWED_WORKSPACE_DIRS="$STAGE_RUNTIME/workspace" \\
  AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR=0 AGENT_STUDIO_DIRECT_NO_WATCH=1 \\
  CONNECTOR_GATEWAY_AUTOSTART=0 ANTHROPIC_PROXY_ENABLED=0 ASR_ENABLED=0 TTS_ENABLED=0 \\
  LLM_POSTPROCESS_ENABLED=0 EMBED_ENABLED=0 AUDIO_SERVICE_ENABLED=0 \\
  ./scripts/start-dev.sh --prod-web --quick --profile=production >>"$STAGE_LOG" 2>&1
EOF

test ! -e "$STAGE_LOG" && test ! -L "$STAGE_LOG"
assert_release_config_authority "$CONFIG_SOURCE"
verify_no_luccc_api_key_assignments "$CONFIG_SOURCE"
test ! -e "$NEW/.env" && test ! -L "$NEW/.env"
test ! -e "$NEW/.agent-studio" && test ! -L "$NEW/.agent-studio"
test ! -e "$STAGE_CODE/.env" && test ! -L "$STAGE_CODE/.env"
test ! -e "$STAGE_CODE/.agent-studio" && test ! -L "$STAGE_CODE/.agent-studio"
safe_copy_file_atomically "$CONFIG_SOURCE/.env" "$NEW" .env 0
run_as_clowder_in "$NEW" mkdir "$NEW/.agent-studio"
safe_sync_directory_atomically "$CONFIG_SOURCE/.agent-studio" "$NEW" .agent-studio \
  0 "$CLOWDER_UID" "$CLOWDER_GID" 755
safe_copy_file_atomically "$CONFIG_SOURCE/.env" "$STAGE_CODE" .env "$CLOWDER_UID"
run_as_clowder_in "$STAGE_CODE" mkdir "$STAGE_CODE/.agent-studio"
safe_sync_directory_atomically "$CONFIG_SOURCE/.agent-studio" "$STAGE_CODE" .agent-studio \
  "$CLOWDER_UID" "$CLOWDER_UID" "$CLOWDER_GID" 755
assert_release_config_authority "$STAGE_CODE"
verify_no_luccc_api_key_assignments "$STAGE_CODE"
verify_preprovisioned_trusted_gate
env -u LUCCC_API_KEY "$NODE_BIN/node" "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --phase pre-secret --config-authority "$CONFIG_SOURCE" \
  --current "$OLD" --candidate "$STAGE_CODE" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"
STAGE_TRUST_VERIFIED=1
inject_stage_secret_from_process
verify_controlled_secret_absence "$CONFIG_SOURCE" "$NEW" "$PERSISTENT_CONFIG_ROOT" "$STAGE_CODE"
launch_stage_scope
STAGE_TMUX_SERVER_PID=$(run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" display-message -p '#{pid}')
STAGE_TMUX_SOCKET_PATH=$(run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" display-message -p '#{socket_path}')
case "$STAGE_TMUX_SERVER_PID" in ''|*[!0-9]*) exit 1 ;; esac
test "$(basename -- "$STAGE_TMUX_SOCKET_PATH")" = "$STAGE_TMUX_SOCKET"
test "$STAGE_TMUX_SOCKET_PATH" = "/tmp/tmux-$CLOWDER_UID/$STAGE_TMUX_SOCKET"
test -S "$STAGE_TMUX_SOCKET_PATH"
STAGE_PROCESS_PIDS=$(run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" list-panes -t "$STAGE_SESSION" -F '#{pane_pid}')
ready=0
for _ in $(seq 1 120); do
  if curl -fsS --max-time 2 http://127.0.0.1:3104/api/health >/dev/null \
    && curl -fsS --max-time 2 http://127.0.0.1:3103/ >/dev/null; then
    ready=1
    break
  fi
  if ! run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" has-session -t "$STAGE_SESSION" 2>/dev/null; then
    break
  fi
  sleep 2
done
cleanup_stage_env
test "$ready" = 1
verify_controlled_secret_absence "$CONFIG_SOURCE" "$NEW" "$PERSISTENT_CONFIG_ROOT" "$STAGE_CODE"
write_status "STAGE_READY api=http://127.0.0.1:3104 web=http://127.0.0.1:3103 redis=6398 log=$STAGE_LOG"

while :; do
  stage_decision=$(resolve_control_markers "$CONTROL/abort" "$CONTROL/approve-stage")
  case "$stage_decision" in
    emergency-conflict)
      assert_control_marker "$CONTROL/abort"
      assert_control_marker "$CONTROL/approve-stage"
      stop_stage
      final_secret_scan_after_cleanup
      unset LUCCC_API_KEY
      write_status ABORTED_CONTROL_CONFLICT
      release_lock
      exit 1
      ;;
    emergency)
      assert_control_marker "$CONTROL/abort"
      stop_stage
      final_secret_scan_after_cleanup
      unset LUCCC_API_KEY
      write_status ABORTED_BEFORE_CUTOVER
      release_lock
      exit 0
      ;;
    approve)
      assert_control_marker "$CONTROL/approve-stage"
      stage_decision=$(resolve_control_markers "$CONTROL/abort" "$CONTROL/approve-stage")
      [ "$stage_decision" = approve ] || continue
      break
      ;;
    wait) sleep 2 ;;
    *) exit 1 ;;
  esac
done

write_status STOPPING_STAGE
stop_stage
verify_stage_process_secret_gone
verify_controlled_secret_absence "$CONFIG_SOURCE" "$NEW" "$PERSISTENT_CONFIG_ROOT" "$STAGE_CODE"
unset LUCCC_API_KEY
write_clowder_text_atomically "$NEW/.stage-complete" 0644 "$NEW" </dev/null
freeze_candidate_for_cutover

snapshot_core_redis_state() {
  local destination=$1 spec label pattern key key_hash value_hash output_file scan_file value_file canonical_file redis_type redis_type_after
  local -a redis_command
  canonicalize_redis_value() {
    local type=$1 source=$2 destination_file=$3
    "$NODE_BIN/node" - "$type" "$source" "$destination_file" <<'NODEJS'
const fs = require('node:fs');

const [type, source, destination] = process.argv.slice(2);
const { TextDecoder } = require('node:util');
const sourceBytes = fs.readFileSync(source);
const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes));
const encoded = (entry) => JSON.stringify(entry);
const compareEncoded = (left, right) => {
  const encodedLeft = encoded(left);
  const encodedRight = encoded(right);
  return encodedLeft < encodedRight ? -1 : encodedLeft > encodedRight ? 1 : 0;
};
let canonical;

if (type === 'hash') {
  let entries;
  if (Array.isArray(value)) {
    if (value.length % 2 !== 0) throw new Error('odd Redis hash response');
    entries = [];
    for (let index = 0; index < value.length; index += 2) entries.push([value[index], value[index + 1]]);
  } else if (value !== null && typeof value === 'object') {
    entries = Object.entries(value);
  } else {
    throw new Error('invalid Redis hash response');
  }
  entries.sort((left, right) => compareEncoded(left[0], right[0]));
  canonical = entries;
} else if (type === 'set') {
  if (!Array.isArray(value)) throw new Error('invalid Redis set response');
  canonical = [...value].sort(compareEncoded);
} else {
  canonical = value;
}

fs.writeFileSync(destination, `${type}\n${JSON.stringify(canonical)}\n`, { encoding: 'utf8' });
NODEJS
  }
  mkdir -p "$destination"
  for spec in \
    'threads|agent-studio:thread:*' \
    'thread-lists|agent-studio:threads:user:*' \
    'messages|agent-studio:msg:*' \
    'sessions|agent-studio:session*' \
    'runtime-sessions|agent-studio:runtime-session*'; do
    label=${spec%%|*}
    pattern=${spec#*|}
    output_file=$(mktemp "$destination/.$label.sha256.XXXXXX") || return 1
    scan_file=$(mktemp "$destination/.$label.scan.XXXXXX") || { rm -f -- "$output_file"; return 1; }
    value_file=$(mktemp "$destination/.$label.value.XXXXXX") || {
      rm -f -- "$output_file" "$scan_file"
      return 1
    }
    canonical_file=$(mktemp "$destination/.$label.canonical.XXXXXX") || {
      rm -f -- "$output_file" "$scan_file" "$value_file"
      return 1
    }
    chmod 0600 "$output_file" "$scan_file" "$value_file" "$canonical_file"
    if ! redis-cli -p 6399 --scan --pattern "$pattern" > "$scan_file"; then
      rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
      return 1
    fi
    while IFS= read -r key; do
      [ -n "$key" ] || continue
      key_hash=$(printf '%s' "$key" | sha256sum | awk '{print $1}')
      if ! redis_type=$(redis-cli -p 6399 --raw TYPE "$key"); then
        rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
        return 1
      fi
      case "$redis_type" in
        string) redis_command=(GET "$key") ;;
        list) redis_command=(LRANGE "$key" 0 -1) ;;
        set) redis_command=(SMEMBERS "$key") ;;
        zset) redis_command=(ZRANGE "$key" 0 -1 WITHSCORES) ;;
        hash) redis_command=(HGETALL "$key") ;;
        stream) redis_command=(XRANGE "$key" - +) ;;
        *)
          rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
          return 1
          ;;
      esac
      if ! redis-cli -p 6399 --json "${redis_command[@]}" > "$value_file"; then
        rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
        return 1
      fi
      if ! redis_type_after=$(redis-cli -p 6399 --raw TYPE "$key") || [ "$redis_type_after" != "$redis_type" ]; then
        rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
        return 1
      fi
      if ! canonicalize_redis_value "$redis_type" "$value_file" "$canonical_file"; then
        rm -f -- "$output_file" "$scan_file" "$value_file" "$canonical_file"
        return 1
      fi
      value_hash=$(sha256sum "$canonical_file" | awk '{print $1}')
      printf '%s %s\n' "$key_hash" "$value_hash" >> "$output_file"
    done < "$scan_file"
    LC_ALL=C sort -u -o "$output_file" "$output_file"
    mv -T -- "$output_file" "$destination/$label.sha256"
    rm -f -- "$scan_file" "$value_file" "$canonical_file"
  done
}

test "$(redis-cli -p 6399 PING)" = PONG
REDIS_GUARD_DIR=$LOG_DIR/$RELEASE_LABEL-redis-guard
test ! -e "$REDIS_GUARD_DIR"
install -d -o root -g root -m 0700 "$REDIS_GUARD_DIR"
REDIS_DBSIZE_BEFORE=$(redis-cli -p 6399 DBSIZE)
snapshot_core_redis_state "$REDIS_GUARD_DIR/before"
test "$(cat "$REDIS_GUARD_DIR"/before/*.sha256 | wc -l)" -gt 0

ROLLBACK_FILE=$ROOT/deploy-scripts/rollback-current-$RELEASE_LABEL-$(date -u +%Y%m%dT%H%M%SZ)
printf '%s\n' "$OLD" | install_root_text_atomically "$ROLLBACK_FILE" 0644 700

ROLLBACK_SCRIPT=$ROOT/deploy-scripts/rollback-$RELEASE_LABEL.sh
install_root_text_atomically "$ROLLBACK_SCRIPT" 0700 700 <<EOF
#!/usr/bin/env bash
set -Eeuo pipefail
umask 0022
test "\$(umask)" = 0022
ROLLBACK_LOCK_ACQUIRED=0
rollback_script_abort() {
  code=\$1
  reason=\$2
  trap - ERR INT TERM
  if [ "\$ROLLBACK_LOCK_ACQUIRED" -eq 1 ]; then
    write_status "ROLLBACK_FAILED phase=\$reason current=\$(readlink -f \"\$ROOT/current\" 2>/dev/null || true)"
  fi
  exit "\$code"
}
trap 'rollback_script_abort \$? preflight' ERR
trap 'rollback_script_abort 130 SIGINT' INT
trap 'rollback_script_abort 143 SIGTERM' TERM
ROOT=$ROOT
OLD=$OLD
NEW=$NEW
EXPECTED_OLD_SHA=$EXPECTED_OLD_SHA
EXPECTED_NEW_SHA=$TARGET_SHA
RELEASE_STATUS=$RELEASE_STATUS
STAGE_ENV_LOCAL=
RELEASE_LOCK_FILE=$RELEASE_LOCK_FILE
PERSISTENT_CONFIG_ROOT=$PERSISTENT_CONFIG_ROOT
PERSISTENT_BIND_MAIN=$PERSISTENT_BIND_MAIN
PERSISTENT_BIND_AUTH=$PERSISTENT_BIND_AUTH
PERSISTENT_WRITES_ROOT=$PERSISTENT_WRITES_ROOT
NODE_BIN=$NODE_BIN
PERSISTENT_LOG_BIND_MAIN=$PERSISTENT_LOG_BIND_MAIN
PERSISTENT_VENDOR_BIND_MAIN=$PERSISTENT_VENDOR_BIND_MAIN
OLD_SYSTEMD_MAIN_UNIT=$OLD_SYSTEMD_MAIN_UNIT
OLD_SYSTEMD_AUTH_UNIT=$OLD_SYSTEMD_AUTH_UNIT
GROK_ENV_FILE=$GROK_ENV_FILE
RUNTIME_ENV_FILE=$RUNTIME_ENV_FILE
OLD_SYSTEMD_BACKUP_DIR=$OLD_SYSTEMD_BACKUP_DIR
PERSISTENT_STATE_BACKUP=$PERSISTENT_STATE_BACKUP
PERSISTENT_MIGRATION_PHASE_FILE=$PERSISTENT_MIGRATION_PHASE_FILE
PERSISTENT_MIGRATION_FOLLOWUP_FILE=$PERSISTENT_MIGRATION_FOLLOWUP_FILE
CLOWDER_UID=$CLOWDER_UID
CLOWDER_GID=$CLOWDER_GID
TRUSTED_DEPLOY_DIR=$TRUSTED_DEPLOY_DIR
INDEPENDENT_DEPLOY_MANIFEST=$INDEPENDENT_DEPLOY_MANIFEST
bootstrap_assert_root_owned_no_symlink_ancestry() {
  local path=\$1 current=/ component relative mode
  case "\$path" in /*) ;; *) return 1 ;; esac
  [ "\$(realpath -m "\$path")" = "\$path" ] || return 1
  while :; do
    [ -d "\$current" ] && [ ! -L "\$current" ] || return 1
    [ "\$(stat -c '%u' "\$current")" -eq 0 ] || return 1
    mode=\$(stat -c '%a' "\$current") || return 1
    [ \$((8#\$mode & 8#022)) -eq 0 ] || return 1
    [ "\$(realpath -e "\$current")" = "\$current" ] || return 1
    [ "\$current" = "\$path" ] && break
    if [ "\$current" = / ]; then relative=\${path#/}; else relative=\${path#"\$current"/}; fi
    component=\${relative%%/*}
    [ -n "\$component" ] || return 1
    if [ "\$current" = / ]; then current=/\$component; else current=\$current/\$component; fi
  done
}
bootstrap_assert_root_owned_no_symlink_ancestry "\$ROOT/data"
bootstrap_assert_root_owned_no_symlink_ancestry "\$ROOT/deploy-scripts"
test ! -L "\$TRUSTED_DEPLOY_DIR"
test ! -L "\$TRUSTED_DEPLOY_DIR/lib"
test "\$(stat -c '%a:%U:%G' "\$TRUSTED_DEPLOY_DIR")" = 555:root:root
test "\$(stat -c '%a:%U:%G' "\$TRUSTED_DEPLOY_DIR/lib")" = 555:root:root
test ! -L "$SAFETY_LIB"
test "\$(stat -c '%a:%U:%G' "$SAFETY_LIB")" = 444:root:root
test ! -L "\$INDEPENDENT_DEPLOY_MANIFEST"
test "\$(stat -c '%a:%U:%G' "\$INDEPENDENT_DEPLOY_MANIFEST")" = 444:root:root
grep -Eq '^[0-9a-f]{64}  production-release-orchestrator\.sh$' "\$INDEPENDENT_DEPLOY_MANIFEST"
grep -Eq '^[0-9a-f]{64}  lib/production-release-safety\.sh$' "\$INDEPENDENT_DEPLOY_MANIFEST"
test "\$(wc -l < "\$INDEPENDENT_DEPLOY_MANIFEST")" -eq 2
(cd "\$TRUSTED_DEPLOY_DIR" && sha256sum -c "\$INDEPENDENT_DEPLOY_MANIFEST")
source "$SAFETY_LIB"
verify_preprovisioned_deploy_bundle
acquire_release_lock "\$RELEASE_LOCK_FILE" "\$ROOT/deploy-scripts" 0
ROLLBACK_LOCK_ACQUIRED=1
current=\$(readlink -f "\$ROOT/current")
case "\$current" in
  "\$OLD") test "\$(git -c safe.directory=\$OLD -C "\$OLD" rev-parse HEAD)" = "\$EXPECTED_OLD_SHA" ;;
  "\$NEW") test "\$(git -c safe.directory=\$NEW -C "\$NEW" rev-parse HEAD)" = "\$EXPECTED_NEW_SHA" ;;
  *) echo "stale rollback refused: current=\$current expected=\$OLD-or-\$NEW" >&2; rollback_script_abort 1 stale_guard ;;
esac
assert_immutable_release_tree "\$OLD"
if ! assert_immutable_release_tree "\$NEW"; then
  echo "rollback warning: NEW is no longer immutable; continuing toward verified OLD" >&2
fi
if rollback_release manual; then
  trap - ERR INT TERM
  release_lock
  exit 0
else
  code=\$?
  trap - ERR INT TERM
  exit "\$code"
fi
EOF
test "$(stat -c '%a:%U:%G' "$ROLLBACK_SCRIPT")" = 700:root:root

prepare_persistent_state_and_dropins() {
  preflight_systemd_dropin_dirs
  if [ -e "$PERSISTENT_CONFIG_ROOT" ] || [ -L "$PERSISTENT_CONFIG_ROOT" ]; then
    assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
  else
    assert_release_config_authority "$OLD"
    replace_config_authority_atomically "$OLD" "$PERSISTENT_CONFIG_ROOT" "$CLOWDER_UID" \
      "$PERSISTENT_STATE_BACKUP" "$CLOWDER_UID" "$CLOWDER_GID"
  fi
  normalize_release_config_authority_owner "$PERSISTENT_CONFIG_ROOT" "$CLOWDER_UID" "$CLOWDER_GID"
  assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
  [ -z "$(find -P "$PERSISTENT_CONFIG_ROOT" \( ! -uid "$CLOWDER_UID" -o ! -gid "$CLOWDER_GID" \) -print -quit)" ]
  sudo -H -u clowder test -x "$PERSISTENT_CONFIG_ROOT"
  sudo -H -u clowder test -r "$PERSISTENT_CONFIG_ROOT/.env"
  sudo -H -u clowder find "$PERSISTENT_CONFIG_ROOT/.agent-studio" -type d -exec test -x '{}' ';'
  if [ -e "$PERSISTENT_CONFIG_ROOT/.agent-studio/credentials.json" ]; then
    sudo -H -u clowder test -r "$PERSISTENT_CONFIG_ROOT/.agent-studio/credentials.json"
  fi
  for writable in "$PERSISTENT_WRITES_ROOT/logs" "$PERSISTENT_WRITES_ROOT/audit-logs" "$PERSISTENT_WRITES_ROOT/web-public-vendor"; do
    if [ -L "$writable" ] || { [ -e "$writable" ] && [ ! -d "$writable" ]; }; then return 1; fi
    if [ ! -d "$writable" ]; then install -d -o clowder -g clowder -m 0755 "$writable"; fi
    [ "$(stat -c '%U:%G' "$writable")" = clowder:clowder ]
    [ "$(stat -c '%a' "$writable")" = 755 ]
    [ -z "$(find -P "$writable" ! -type f ! -type d -print -quit)" ]
  done

  BIND_TEMPLATE=$CONTROL/persistent-release-bind.conf
  install_root_text_atomically "$BIND_TEMPLATE" 0644 700 <<EOF
[Service]
BindPaths=$PERSISTENT_CONFIG_ROOT/.env:$ROOT/current/.env
BindPaths=$PERSISTENT_CONFIG_ROOT/.agent-studio:$ROOT/current/.agent-studio
EOF
  BIND_TEMPLATE_SHA256=$(sha256sum "$BIND_TEMPLATE" | awk '{print $1}')
  LOG_BIND_TEMPLATE=$CONTROL/persistent-logs-bind.conf
  install_root_text_atomically "$LOG_BIND_TEMPLATE" 0644 700 <<EOF
[Service]
Environment=AGENT_STUDIO_IMMUTABLE_RELEASE=1
Environment=PATH=$NODE_BIN:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
Environment=LOG_DIR=$ROOT/current/packages/api/data/logs/api
Environment=AUDIT_LOG_DIR=$PERSISTENT_WRITES_ROOT/audit-logs
BindPaths=$PERSISTENT_WRITES_ROOT/logs:$ROOT/current/packages/api/data/logs
EOF
  LOG_BIND_TEMPLATE_SHA256=$(sha256sum "$LOG_BIND_TEMPLATE" | awk '{print $1}')
  VENDOR_BIND_TEMPLATE=$CONTROL/persistent-web-vendor-bind.conf
  install_root_text_atomically "$VENDOR_BIND_TEMPLATE" 0644 700 <<EOF
[Service]
BindPaths=$PERSISTENT_WRITES_ROOT/web-public-vendor:$ROOT/current/packages/web/public/vendor
EOF
  VENDOR_BIND_TEMPLATE_SHA256=$(sha256sum "$VENDOR_BIND_TEMPLATE" | awk '{print $1}')
  preflight_systemd_dropin_targets
  capture_old_systemd_identity
  begin_bind_dropin_transaction
  for bind_file in "$PERSISTENT_BIND_MAIN" "$PERSISTENT_BIND_AUTH" "$PERSISTENT_LOG_BIND_MAIN" "$PERSISTENT_VENDOR_BIND_MAIN"; do
    test -f "$bind_file"
    test ! -L "$bind_file"
    test "$(stat -c '%a:%U:%G' "$bind_file")" = 644:root:root
    case "$bind_file" in
      "$PERSISTENT_BIND_MAIN"|"$PERSISTENT_BIND_AUTH") cmp -s "$BIND_TEMPLATE" "$bind_file" ;;
      "$PERSISTENT_LOG_BIND_MAIN") cmp -s "$LOG_BIND_TEMPLATE" "$bind_file" ;;
      "$PERSISTENT_VENDOR_BIND_MAIN") cmp -s "$VENDOR_BIND_TEMPLATE" "$bind_file" ;;
    esac
  done
}

sync_persistent_release_state_to_candidate() {
  assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
  verify_no_luccc_api_key_assignments "$PERSISTENT_CONFIG_ROOT"
  [ "$CANDIDATE_FROZEN" -eq 1 ]
  assert_root_safe_directory "$ROOT/releases" 755
  safe_copy_file_atomically "$PERSISTENT_CONFIG_ROOT/.env" "$NEW" .env 0
  safe_sync_directory_atomically "$PERSISTENT_CONFIG_ROOT/.agent-studio" "$NEW" .agent-studio 0 0 0 755
  assert_release_config_authority "$NEW"
  verify_no_luccc_api_key_assignments "$NEW"
}

finalize_persistent_authority_after_stop() {
  if [ "$CONFIG_SOURCE" = "$OLD" ]; then
    finalize_legacy_config_migration
  else
    [ "$CONFIG_SOURCE" = "$PERSISTENT_CONFIG_ROOT" ]
    write_root_control_state_atomically "$PERSISTENT_MIGRATION_PHASE_FILE" authoritative
  fi
  CONFIG_SOURCE=$PERSISTENT_CONFIG_ROOT
  assert_release_config_authority "$PERSISTENT_CONFIG_ROOT"
}

prepare_persistent_state_and_dropins
sync_persistent_release_state_to_candidate
verify_preprovisioned_trusted_gate
node "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --current "$OLD" --candidate "$NEW" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"

require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"
write_status "CUTOVER_READY rollback_file=$ROLLBACK_FILE rollback_command=$ROLLBACK_SCRIPT old=$OLD new=$NEW"
commit_bind_dropin_transaction
require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"
systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service
require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"
finalize_persistent_authority_after_stop
sync_persistent_release_state_to_candidate
freeze_old_release_for_rollback
freeze_candidate_for_cutover
verify_preprovisioned_trusted_gate
node "$TRUSTED_GATE_DIR/verify-production-release.mjs" \
  --current "$OLD" --candidate "$NEW" --expected-head "$TARGET_SHA" \
  --contract "$TRUSTED_CONTRACT" --runtime-root "$RUNTIME_ROOT" \
  --runtime-env-file "$RUNTIME_ENV_FILE" \
  --external-env-file "grok=$GROK_ENV_FILE"

require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"
ln -sfn "$NEW" "$ROOT/current"
test "$(readlink -f "$ROOT/current")" = "$NEW"
systemctl daemon-reload
systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service
require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"

verify_rollback_health_candidate() {
  local attempt
  test "$(readlink -f "$ROOT/current")" = "$NEW"
  for attempt in $(seq 1 90); do
    if systemctl is-active --quiet clowder-ai-jd.service \
      && systemctl is-active --quiet clowder-ai-jd-auth.service \
      && curl -fsS --max-time 2 http://127.0.0.1:3004/api/health >/dev/null \
      && curl -fsS --max-time 2 http://127.0.0.1:3003/ >/dev/null \
      && verify_persistent_bind_namespaces \
      && verify_listener_in_unit_cgroup 3004 clowder-ai-jd.service \
      && verify_listener_in_unit_cgroup 3003 clowder-ai-jd.service \
      && [ "$(run_as_clowder_in "$NEW" git -c safe.directory="$NEW" rev-parse HEAD)" = "$TARGET_SHA" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}
verify_rollback_health_candidate
require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"
verify_persistent_bind_namespaces

test "$(redis-cli -p 6399 PING)" = PONG
REDIS_DBSIZE_AFTER=$(redis-cli -p 6399 DBSIZE)
snapshot_core_redis_state "$REDIS_GUARD_DIR/after"
REDIS_INTEGRITY_FAILED=0
for label in threads thread-lists messages sessions runtime-sessions; do
  missing_count=$(join -v 1 "$REDIS_GUARD_DIR/before/$label.sha256" "$REDIS_GUARD_DIR/after/$label.sha256" | wc -l)
  changed_count=$(join "$REDIS_GUARD_DIR/before/$label.sha256" "$REDIS_GUARD_DIR/after/$label.sha256" \
    | awk '$2 != $3 { count += 1 } END { print count + 0 }')
  printf 'redis_guard_%s_missing=%s changed=%s\n' "$label" "$missing_count" "$changed_count"
  if [ "$missing_count" -gt 0 ] || [ "$changed_count" -gt 0 ]; then REDIS_INTEGRITY_FAILED=1; fi
done
test "$REDIS_INTEGRITY_FAILED" -eq 0

write_status "PROD_AUTO_READY old=$OLD new=$NEW current=$(readlink -f "$ROOT/current") rollback_file=$ROLLBACK_FILE rollback_command=$ROLLBACK_SCRIPT redis_before=$REDIS_DBSIZE_BEFORE redis_after=$REDIS_DBSIZE_AFTER redis_guard=$REDIS_GUARD_DIR"
while :; do
  production_decision=$(resolve_control_markers "$CONTROL/rollback" "$CONTROL/approve-production")
  case "$production_decision" in
    emergency-conflict)
      assert_control_marker "$CONTROL/rollback"
      assert_control_marker "$CONTROL/approve-production"
      rollback_release 'production control conflict'
      exit 1
      ;;
    emergency)
      assert_control_marker "$CONTROL/rollback"
      rollback_release 'manual production acceptance failed'
      exit 1
      ;;
    approve)
      assert_control_marker "$CONTROL/approve-production"
      production_decision=$(resolve_control_markers "$CONTROL/rollback" "$CONTROL/approve-production")
      [ "$production_decision" = approve ] || continue
      break
      ;;
    wait) sleep 2 ;;
    *) exit 1 ;;
  esac
done

require_approval_without_emergency "$CONTROL/rollback" "$CONTROL/approve-production"
trap - ERR INT TERM
cleanup_cutover_temps
write_status "COMPLETE old=$OLD new=$NEW current=$(readlink -f "$ROOT/current") rollback_file=$ROLLBACK_FILE rollback_command=$ROLLBACK_SCRIPT redis_guard=$REDIS_GUARD_DIR log=$LOG"
release_lock
