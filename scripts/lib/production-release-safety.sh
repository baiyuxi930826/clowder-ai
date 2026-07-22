#!/usr/bin/env bash

# Shared fail-closed helpers for the Agent Studio production release orchestrator.
# This file is sourced by the root-owned, release-external orchestrator and by the
# generated rollback script. It intentionally has no top-level side effects.

cleanup_stage_env() {
  local env_file=${STAGE_ENV_LOCAL:-}
  [ -n "$env_file" ] || return 0
  local expected_runtime expected_env
  expected_runtime=${ROOT:?ROOT is required}/data/staging/${RELEASE_LABEL:?RELEASE_LABEL is required}
  expected_env=$expected_runtime/code/.env.local
  if [ "${STAGE_RUNTIME:-}" != "$expected_runtime" ] || [ "$env_file" != "$expected_env" ]; then
    echo "refusing non-canonical staging env cleanup" >&2
    return 1
  fi
  assert_canonical_stage_ancestry "$expected_runtime" || return 1
  [ -d "$expected_runtime/code" ] && [ ! -L "$expected_runtime/code" ] || return 1
  [ "$(realpath -e "$expected_runtime/code")" = "$(realpath -e "$expected_runtime")/code" ] || return 1
  if [ -L "$env_file" ]; then
    echo "refusing to remove symlinked staging env: $env_file" >&2
    return 1
  fi
  if [ -e "$env_file" ] && [ ! -f "$env_file" ]; then
    echo "refusing to remove non-regular staging env: $env_file" >&2
    return 1
  fi
  rm -f -- "$env_file"
  [ ! -e "$env_file" ]
}

assert_canonical_stage_ancestry() {
  local expected_runtime=$1 root_real data_real staging_real runtime_real path
  for path in "${ROOT:?ROOT is required}" "$ROOT/data" "$ROOT/data/staging" "$expected_runtime"; do
    [ -d "$path" ] && [ ! -L "$path" ] || return 1
  done
  root_real=$(realpath -e "$ROOT") || return 1
  data_real=$(realpath -e "$ROOT/data") || return 1
  staging_real=$(realpath -e "$ROOT/data/staging") || return 1
  runtime_real=$(realpath -e "$expected_runtime") || return 1
  [ "$data_real" = "$root_real/data" ] || return 1
  [ "$staging_real" = "$root_real/data/staging" ] || return 1
  [ "$runtime_real" = "$root_real/data/staging/${RELEASE_LABEL:?RELEASE_LABEL is required}" ]
}

stage_port_is_listening() {
  local port=$1
  ss -ltnH "sport = :$port" | grep -q .
}

safe_shutdown_stage_redis() {
  local port=${1:-6398}
  local expected_dir actual_dir
  local expected_runtime=${ROOT:?ROOT is required}/data/staging/${RELEASE_LABEL:?RELEASE_LABEL is required}
  expected_dir=$expected_runtime/redis

  if ! stage_port_is_listening "$port"; then
    return 0
  fi
  if [ "${STAGE_RUNTIME:-}" != "$expected_runtime" ] || [ "${STAGE_REDIS_DIR:-}" != "$expected_dir" ]; then
    echo "refusing non-canonical staging Redis authority" >&2
    return 1
  fi
  assert_canonical_stage_ancestry "$expected_runtime" || return 1
  [ -d "$expected_dir" ] && [ ! -L "$expected_dir" ] || return 1
  [ "$(realpath -e "$expected_dir")" = "$(realpath -e "$expected_runtime")/redis" ] || return 1

  local config_output
  if ! config_output=$(redis-cli -p "$port" --raw CONFIG GET dir); then
    echo "refusing Redis shutdown: CONFIG GET dir failed on port=$port" >&2
    return 1
  fi
  actual_dir=$(printf '%s\n' "$config_output" | tail -n 1)
  if [ "$actual_dir" != "$expected_dir" ]; then
    echo "refusing Redis shutdown: port=$port dir=$actual_dir expected=$expected_dir" >&2
    return 1
  fi
  if ! redis-cli -p "$port" SHUTDOWN NOSAVE >/dev/null 2>&1; then
    echo "staging Redis shutdown failed: port=$port" >&2
    return 1
  fi
  return 0
}

stop_stage() {
  local failed=0
  local captured_pids=${STAGE_PROCESS_PIDS:-}
  local pane_pids required_pid process_status

  if ! cleanup_stage_env; then
    failed=1
  fi

  if [ "${STAGE_ACTIVE:-0}" -eq 1 ] || [ "${STAGE_LAUNCH_PENDING:-0}" -eq 1 ]; then
    [ -n "${STAGE_SCOPE_UNIT:-}" ] || failed=1
    if [ -z "${STAGE_SESSION:-}" ] || [ -z "${STAGE_TMUX_SOCKET:-}" ]; then
      failed=1
    else
      pane_pids=$(run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" list-panes -a -F '#{pane_pid}' 2>/dev/null) || pane_pids=''
      captured_pids="$captured_pids $pane_pids"
      if ! captured_pids=$(collect_stage_process_tree "$captured_pids"); then
        failed=1
      fi
      STAGE_PROCESS_PIDS=$captured_pids
      if ! STAGE_PROCESS_IDENTITIES=$(
        capture_stage_process_identities "$captured_pids ${STAGE_TMUX_SERVER_PID:-} ${STAGE_SCOPE_LAUNCHER_PID:-}"
      ); then
        STAGE_PROCESS_IDENTITIES=''
        failed=1
      fi
      for required_pid in $captured_pids ${STAGE_TMUX_SERVER_PID:-} ${STAGE_SCOPE_LAUNCHER_PID:-}; do
        case "$required_pid" in ''|*[!0-9]*) failed=1; continue ;; esac
        if stage_pid_is_live_non_zombie "$required_pid"; then
          if ! captured_identity_set_contains_pid "$STAGE_PROCESS_IDENTITIES" "$required_pid"; then
            failed=1
          fi
        else
          process_status=$?
          [ "$process_status" -eq 1 ] || failed=1
        fi
      done
      if run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" has-session 2>/dev/null; then
        if ! run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" kill-server; then
          failed=1
        fi
      fi
    fi
  fi

  if ! stop_stage_scope; then
    failed=1
  fi

  if ! safe_shutdown_stage_redis 6398; then
    failed=1
  fi

  if ! terminate_captured_stage_processes; then
    failed=1
  fi

  if ! reap_stage_scope_launcher; then
    failed=1
  fi

  if ! cleanup_stale_stage_tmux_socket; then
    failed=1
  fi

  if ! cleanup_stage_env; then
    failed=1
  fi

  if ! verify_stage_process_secret_gone; then
    failed=1
  fi
  if [ "$failed" -eq 0 ]; then
    STAGE_ACTIVE=0
    STAGE_LAUNCH_PENDING=0
  fi
  return "$failed"
}

stop_stage_scope() {
  local unit=${STAGE_SCOPE_UNIT:-}
  [ -n "$unit" ] || return 0
  case "$unit" in agent-studio-stage-*.scope) ;; *) return 1 ;; esac
  stop_systemd_scope_bounded "$unit"
}

systemd_scope_is_empty_or_gone() {
  local unit=$1 control_group
  if [ "$(systemctl show "$unit" --property LoadState --value 2>/dev/null || true)" = not-found ]; then
    return 0
  fi
  control_group=$(systemctl show "$unit" --property ControlGroup --value 2>/dev/null || true)
  [ -n "$control_group" ] || return 1
  [ ! -s "/sys/fs/cgroup$control_group/cgroup.procs" ] || return 1
  ! systemctl is-active --quiet "$unit" 2>/dev/null
}

stop_systemd_scope_bounded() {
  local unit=$1 attempt
  if systemd_scope_is_empty_or_gone "$unit"; then return 0; fi
  systemctl kill --kill-who=all --signal=TERM "$unit" >/dev/null 2>&1 || true
  for attempt in $(seq 1 30); do
    if systemd_scope_is_empty_or_gone "$unit"; then return 0; fi
    sleep 0.1
  done
  systemctl kill --kill-who=all --signal=KILL "$unit" >/dev/null 2>&1 || true
  systemctl stop "$unit" >/dev/null 2>&1 || true
  for attempt in $(seq 1 30); do
    if systemd_scope_is_empty_or_gone "$unit"; then return 0; fi
    sleep 0.1
  done
  return 1
}

collect_stage_process_tree() {
  local pending=$1 collected='' pid child children
  for pid in $pending; do
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    collected="$collected $pid"
  done
  pending=$collected
  while [ -n "$pending" ]; do
    children=''
    for pid in $pending; do
      while IFS= read -r child; do
        case "$child" in ''|*[!0-9]*) continue ;; esac
        case " $collected " in *" $child "*) ;; *) collected="$collected $child"; children="$children $child" ;; esac
      done < <(pgrep -P "$pid" 2>/dev/null || true)
    done
    pending=$children
  done
  printf '%s\n' "$collected"
}

capture_stage_process_identities() {
  local pids=$1 pid stat_line stat_tail process_state started
  for pid in $pids; do
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    [ -r "/proc/$pid/stat" ] || continue
    stat_line=$(cat "/proc/$pid/stat") || continue
    stat_tail=${stat_line##*) }
    set -- $stat_tail
    process_state=${1:-}
    started=${20:-}
    case "$started" in ''|*[!0-9]*) return 1 ;; esac
    [ "$process_state" != Z ] || continue
    printf '%s:%s\n' "$pid" "$started"
  done
}

stage_pid_is_live_non_zombie() {
  local pid=$1 stat_line stat_tail process_state
  case "$pid" in ''|*[!0-9]*) return 2 ;; esac
  [ -e "/proc/$pid/stat" ] || return 1
  [ -r "/proc/$pid/stat" ] || return 2
  stat_line=$(cat "/proc/$pid/stat") || return 2
  stat_tail=${stat_line##*) }
  set -- $stat_tail
  process_state=${1:-}
  [ -n "$process_state" ] || return 2
  [ "$process_state" != Z ] || return 1
  return 0
}

captured_identity_set_contains_pid() {
  local identities=$1 expected_pid=$2 identity
  while IFS= read -r identity; do
    [ -n "$identity" ] || continue
    if [ "${identity%%:*}" = "$expected_pid" ]; then return 0; fi
  done <<< "$identities"
  return 1
}

captured_stage_identity_is_current() {
  local identity=$1 pid expected stat_line stat_tail process_state actual
  pid=${identity%%:*}
  expected=${identity#*:}
  [ -r "/proc/$pid/stat" ] || return 1
  stat_line=$(cat "/proc/$pid/stat") || return 1
  stat_tail=${stat_line##*) }
  set -- $stat_tail
  process_state=${1:-}
  actual=${20:-}
  [ "$actual" = "$expected" ] && [ "$process_state" != Z ]
}

terminate_captured_stage_processes() {
  local identity pid attempt survivors=0
  [ -n "${STAGE_PROCESS_IDENTITIES:-}" ] || return 0
  while IFS= read -r identity; do
    [ -n "$identity" ] || continue
    if captured_stage_identity_is_current "$identity"; then
      pid=${identity%%:*}
      kill -TERM "$pid" 2>/dev/null || return 1
    fi
  done <<< "$STAGE_PROCESS_IDENTITIES"
  for attempt in $(seq 1 20); do
    survivors=0
    while IFS= read -r identity; do
      [ -n "$identity" ] || continue
      if captured_stage_identity_is_current "$identity"; then survivors=1; break; fi
    done <<< "$STAGE_PROCESS_IDENTITIES"
    [ "$survivors" -eq 0 ] && return 0
    sleep 0.1
  done
  while IFS= read -r identity; do
    [ -n "$identity" ] || continue
    if captured_stage_identity_is_current "$identity"; then
      pid=${identity%%:*}
      kill -KILL "$pid" 2>/dev/null || return 1
    fi
  done <<< "$STAGE_PROCESS_IDENTITIES"
  return 0
}

reap_stage_scope_launcher() {
  local pid=${STAGE_SCOPE_LAUNCHER_PID:-} process_status=0 wait_status=0
  [ -n "$pid" ] || return 0
  case "$pid" in *[!0-9]*) return 1 ;; esac
  stage_pid_is_live_non_zombie "$pid" || process_status=$?
  [ "$process_status" -ne 0 ] || return 1
  [ "$process_status" -eq 1 ] || return 1
  if [ -e "/proc/$pid/stat" ]; then
    wait "$pid" 2>/dev/null || wait_status=$?
    [ "$wait_status" -ne 127 ] || return 1
  fi
  [ ! -e "/proc/$pid/stat" ]
}

cleanup_stale_stage_tmux_socket() {
  local socket_path=${STAGE_TMUX_SOCKET_PATH:-} socket_name=${STAGE_TMUX_SOCKET:-}
  local expected_uid=${CLOWDER_UID:-} expected_path socket_dir identity
  [ -n "$socket_path" ] || return 0
  [ -n "$socket_name" ] || return 1
  if [ -z "$expected_uid" ]; then expected_uid=$(id -u) || return 1; fi
  case "$expected_uid" in ''|*[!0-9]*) return 1 ;; esac
  expected_path=/tmp/tmux-$expected_uid/$socket_name
  [ "$socket_path" = "$expected_path" ] || return 1
  socket_dir=/tmp/tmux-$expected_uid
  [ -d "$socket_dir" ] && [ ! -L "$socket_dir" ] || return 1
  [ "$(stat -c '%u:%a' "$socket_dir")" = "$expected_uid:700" ] || return 1
  [ ! -L "$socket_path" ] || return 1
  [ ! -e "$socket_path" ] && return 0
  [ -S "$socket_path" ] || return 1
  [ "$(stat -c %u "$socket_path")" = "$expected_uid" ] || return 1
  if run_as_clowder_in "$ROOT" tmux -L "$socket_name" has-session 2>/dev/null; then return 1; fi
  systemd_scope_is_empty_or_gone "${STAGE_SCOPE_UNIT:-}" || return 1
  while IFS= read -r identity; do
    [ -n "$identity" ] || continue
    if captured_stage_identity_is_current "$identity"; then return 1; fi
  done <<< "${STAGE_PROCESS_IDENTITIES:-}"
  rm -f -- "$socket_path"
  [ ! -e "$socket_path" ]
}

write_status() {
  local message=$*
  if [ -n "${RELEASE_STATUS:-}" ]; then
    printf '%s\n' "$message" > "$RELEASE_STATUS"
    chmod 0600 "$RELEASE_STATUS"
  fi
  printf '%s\n' "$message"
}

verify_rollback_health() {
  local attempt
  [ "$(readlink -f "${ROOT:?ROOT is required}/current")" = "${OLD:?OLD is required}" ] || return 1

  for attempt in $(seq 1 "${ROLLBACK_HEALTH_ATTEMPTS:-45}"); do
    if systemctl is-active --quiet clowder-ai-jd.service \
      && systemctl is-active --quiet clowder-ai-jd-auth.service \
      && curl -fsS --max-time 2 http://127.0.0.1:3004/api/health >/dev/null \
      && curl -fsS --max-time 2 http://127.0.0.1:3003/ >/dev/null \
      && verify_old_systemd_identity \
      && verify_rollback_config_authority \
      && verify_listener_in_unit_cgroup 3004 clowder-ai-jd.service \
      && verify_listener_in_unit_cgroup 3003 clowder-ai-jd.service \
      && [ "$(git -c safe.directory="$OLD" -C "$OLD" rev-parse HEAD)" = "${EXPECTED_OLD_SHA:?EXPECTED_OLD_SHA is required}" ]; then
      return 0
    fi
    sleep "${ROLLBACK_HEALTH_INTERVAL_SECONDS:-2}"
  done
  return 1
}

verify_bind_dropin_contract() {
  local unit=$1 dropin=$2
  [ -f "$dropin" ] && [ ! -L "$dropin" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$dropin")" = 644:root:root ] || return 1
  grep -Fxq "BindPaths=${PERSISTENT_CONFIG_ROOT:?}/.env:${ROOT:?}/current/.env" "$dropin" || return 1
  grep -Fxq "BindPaths=$PERSISTENT_CONFIG_ROOT/.agent-studio:$ROOT/current/.agent-studio" "$dropin" || return 1
  systemctl show "$unit" --property DropInPaths --value | grep -Fq "$dropin"
}

verify_unit_bind_namespace() {
  unit_namespace_matches_authority "$1" "${PERSISTENT_CONFIG_ROOT:?}"
}

service_namespace_current_release_root() {
  local unit=$1 pid current_release
  pid=$(systemctl show "$unit" --property MainPID --value) || return 1
  case "$pid" in ''|0|*[!0-9]*) return 1 ;; esac
  current_release=$(readlink -f "${ROOT:?ROOT is required}/current") || return 1
  [ "$(dirname -- "$current_release")" = "$ROOT/releases" ] || return 1
  printf '/proc/%s/root%s\n' "$pid" "$current_release"
}

unit_namespace_matches_authority() {
  local unit=$1 authority=$2 namespace_release namespace_env namespace_state
  assert_release_config_authority "$authority" || return 1
  namespace_release=$(service_namespace_current_release_root "$unit") || return 1
  namespace_env=$namespace_release/.env
  namespace_state=$namespace_release/.agent-studio
  [ "$(stat -Lc '%d:%i' "$namespace_env")" = "$(stat -Lc '%d:%i' "$authority/.env")" ] || return 1
  [ "$(stat -Lc '%d:%i' "$namespace_state")" = "$(stat -Lc '%d:%i' "$authority/.agent-studio")" ]
}

verify_persistent_bind_namespaces() {
  verify_bind_dropin_contract clowder-ai-jd.service "${PERSISTENT_BIND_MAIN:?}" || return 1
  verify_bind_dropin_contract clowder-ai-jd-auth.service "${PERSISTENT_BIND_AUTH:?}" || return 1
  verify_unit_bind_namespace clowder-ai-jd.service || return 1
  verify_unit_bind_namespace clowder-ai-jd-auth.service || return 1
  [ -z "${PERSISTENT_LOG_BIND_MAIN:-}" ] || verify_immutable_runtime_bind_namespace
}

verify_immutable_runtime_bind_namespace() {
  local unit=clowder-ai-jd.service namespace_release logs_target vendor_target
  verify_immutable_runtime_bind_contract "$unit" "${PERSISTENT_LOG_BIND_MAIN:?}" logs || return 1
  verify_immutable_runtime_bind_contract "$unit" "${PERSISTENT_VENDOR_BIND_MAIN:?}" web-public-vendor || return 1
  namespace_release=$(service_namespace_current_release_root "$unit") || return 1
  logs_target=$namespace_release/packages/api/data/logs
  vendor_target=$namespace_release/packages/web/public/vendor
  [ "$(stat -Lc '%d:%i' "$logs_target")" = "$(stat -Lc '%d:%i' "${PERSISTENT_WRITES_ROOT:?}/logs")" ] || return 1
  [ "$(stat -Lc '%d:%i' "$vendor_target")" = "$(stat -Lc '%d:%i' "$PERSISTENT_WRITES_ROOT/web-public-vendor")" ]
}

verify_immutable_runtime_bind_contract() {
  local unit=$1 dropin=$2 state_path=$3 target
  [ -f "$dropin" ] && [ ! -L "$dropin" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$dropin")" = 644:root:root ] || return 1
  case "$state_path" in
    logs)
      target=${ROOT:?}/current/packages/api/data/logs
      grep -Fxq 'Environment=AGENT_STUDIO_IMMUTABLE_RELEASE=1' "$dropin" || return 1
      grep -Fxq "Environment=PATH=${NODE_BIN:?}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" "$dropin" || return 1
      grep -Fxq "Environment=LOG_DIR=$ROOT/current/packages/api/data/logs/api" "$dropin" || return 1
      grep -Fxq "Environment=AUDIT_LOG_DIR=${PERSISTENT_WRITES_ROOT:?}/audit-logs" "$dropin" || return 1
      ;;
    web-public-vendor) target=${ROOT:?}/current/packages/web/public/vendor ;;
    *) return 1 ;;
  esac
  grep -Fxq "BindPaths=${PERSISTENT_WRITES_ROOT:?}/$state_path:$target" "$dropin" || return 1
  systemctl show "$unit" --property DropInPaths --value | grep -Fq "$dropin"
}

verify_listener_in_unit_cgroup() {
  local port=$1 unit=$2 pid control_group found=0
  control_group=$(systemctl show "$unit" --property ControlGroup --value)
  [ -n "$control_group" ] || return 1
  while IFS= read -r pid; do
    case "$pid" in ''|*[!0-9]*) return 1 ;; esac
    found=1
    awk -F: -v expected="$control_group" '$3 == expected { found = 1 } END { exit(found ? 0 : 1) }' \
      "/proc/$pid/cgroup" || return 1
  done < <(ss -ltnp "sport = :$port" | grep -o 'pid=[0-9][0-9]*' | cut -d= -f2 | sort -u)
  [ "$found" -eq 1 ]
}

rollback_release() {
  local failed_command=${1:-unknown}
  local rollback_error=''
  local migration_followup=ok
  local cleanup_followup=ok

  if ! ln -sfn "$OLD" "$ROOT/current"; then
    rollback_error=restore_current_pointer
  elif ! restore_rollback_systemd_identity; then
    rollback_error=restore_systemd_identity
  elif ! systemctl daemon-reload; then
    rollback_error=systemctl_daemon_reload
  elif ! systemctl restart clowder-ai-jd.service clowder-ai-jd-auth.service; then
    rollback_error=systemctl_restart
  elif ! verify_rollback_health; then
    rollback_error=bounded_health_verification
  fi

  if [ -n "$rollback_error" ]; then
    write_status "ROLLBACK_FAILED failed_command=$failed_command rollback_error=$rollback_error current=$(readlink -f "$ROOT/current" 2>/dev/null) evidence_dir=${OLD_SYSTEMD_BACKUP_DIR:-unavailable}"
    return 1
  fi

  if ! cleanup_stage_env; then
    cleanup_followup=failed
  fi
  if ! finalize_legacy_config_migration post-recovery; then
    migration_followup=failed
  fi

  ROLLBACK_DONE=1
  write_status "ROLLED_BACK failed_command=$failed_command current=$(readlink -f "$ROOT/current") cleanup=$cleanup_followup migration_followup=$migration_followup evidence_dir=${OLD_SYSTEMD_BACKUP_DIR:-unavailable}"
  return 0
}

assert_root_safe_directory() {
  local path=$1 expected_mode=${2:-755}
  [ -d "$path" ] || return 1
  [ ! -L "$path" ] || return 1
  [ "$(stat -c '%U:%G' "$path")" = root:root ] || return 1
  [ "$(stat -c '%a' "$path")" = "$expected_mode" ] || return 1
  [ $((8#$(stat -c '%a' "$path") & 8#022)) -eq 0 ]
}

assert_owned_no_symlink_ancestry() {
  local path=$1 expected_uid=${2:-0} boundary=${3:-/}
  local canonical_path canonical_boundary relative current component mode
  case "$path" in /*) ;; *) return 1 ;; esac
  case "$boundary" in /*) ;; *) return 1 ;; esac
  canonical_path=$(realpath -m "$path") || return 1
  canonical_boundary=$(realpath -m "$boundary") || return 1
  [ "$canonical_path" = "$path" ] || return 1
  [ "$canonical_boundary" = "$boundary" ] || return 1
  if [ "$canonical_boundary" = / ]; then
    case "$canonical_path" in /*) ;; *) return 1 ;; esac
  else
    case "$canonical_path/" in "$canonical_boundary/"*) ;; *) return 1 ;; esac
  fi

  current=$canonical_boundary
  while :; do
    [ -d "$current" ] && [ ! -L "$current" ] || return 1
    [ "$(stat -c '%u' "$current")" = "$expected_uid" ] || return 1
    mode=$(stat -c '%a' "$current") || return 1
    [ $((8#$mode & 8#022)) -eq 0 ] || return 1
    [ "$(realpath -e "$current")" = "$current" ] || return 1
    [ "$current" = "$canonical_path" ] && break
    if [ "$current" = / ]; then relative=${canonical_path#/}; else relative=${canonical_path#"$current"/}; fi
    component=${relative%%/*}
    [ -n "$component" ] || return 1
    if [ "$current" = / ]; then current=/$component; else current=$current/$component; fi
  done
}

assert_owned_safe_directory() {
  local path=$1 expected_uid=$2 mode
  [ -d "$path" ] || return 1
  [ ! -L "$path" ] || return 1
  [ "$(stat -c '%u' "$path")" = "$expected_uid" ] || return 1
  mode=$(stat -c '%a' "$path")
  [ $((8#$mode & 8#022)) -eq 0 ]
}

write_root_control_state_atomically() {
  local target=$1 value=$2 parent temp
  parent=$(dirname -- "$target")
  assert_root_safe_directory "$parent" 700 || return 1
  if [ -e "$target" ] || [ -L "$target" ]; then
    [ -f "$target" ] && [ ! -L "$target" ] || return 1
    [ "$(stat -c '%a:%U:%G' "$target")" = 600:root:root ] || return 1
  fi
  temp=$(mktemp "$parent/.$(basename -- "$target").tmp.XXXXXX")
  printf '%s\n' "$value" > "$temp"
  chown root:root "$temp"
  chmod 0600 "$temp"
  [ ! -L "$target" ] || return 1
  mv -T -- "$temp" "$target"
}

acquire_release_lock() {
  local lock_path=$1 expected_parent=$2 expected_uid=$3 canonical_parent canonical_lock shell_pid
  canonical_parent=$(realpath -m "$expected_parent")
  canonical_lock=$(realpath -m "$lock_path")
  [ "$canonical_lock" = "$canonical_parent/release.lock" ] || return 1
  assert_owned_safe_directory "$expected_parent" "$expected_uid" || return 1
  if [ -L "$lock_path" ]; then
    echo "refusing symlinked release lock" >&2
    return 1
  fi
  if [ -e "$lock_path" ]; then
    [ -f "$lock_path" ] || return 1
    [ "$(stat -c '%u' "$lock_path")" = "$expected_uid" ] || return 1
    [ $((8#$(stat -c '%a' "$lock_path") & 8#022)) -eq 0 ] || return 1
  else
    install -o "$expected_uid" -g "$expected_uid" -m 0600 /dev/null "$lock_path"
  fi
  exec 9<>"$lock_path"
  shell_pid=${BASHPID:-$$}
  [ "$(stat -Lc '%d:%i' "$lock_path")" = "$(stat -Lc '%d:%i' "/proc/$shell_pid/fd/9")" ] || return 1
  flock -n 9
}

preflight_systemd_dropin_dirs() {
  local unit dir
  for unit in clowder-ai-jd.service clowder-ai-jd-auth.service; do
    dir="/etc/systemd/system/$unit.d"
    if [ -L "$dir" ]; then
      echo "refusing symlinked systemd drop-in directory: $dir" >&2
      return 1
    fi
    if [ -e "$dir" ] && [ ! -d "$dir" ]; then
      echo "refusing non-directory systemd drop-in path: $dir" >&2
      return 1
    fi
    if [ ! -d "$dir" ]; then
      install -d -o root -g root -m 0755 "$dir"
    fi
    if ! assert_root_safe_directory "$dir" 755; then
      echo "unsafe systemd drop-in directory: $dir" >&2
      return 1
    fi
  done
}

preflight_systemd_dropin_targets() {
  local target parent
  while IFS= read -r target; do
    parent=$(dirname -- "$target")
    assert_root_safe_directory "$parent" 755 || return 1
    if [ -L "$target" ]; then
      echo "refusing symlinked systemd drop-in target: $target" >&2
      return 1
    fi
    if [ -e "$target" ]; then
      [ -f "$target" ] || return 1
      [ "$(stat -c '%a:%U:%G' "$target")" = 644:root:root ] || return 1
    fi
  done < <(bind_transaction_targets)
}

bind_transaction_targets() {
  printf '%s\n' "${PERSISTENT_BIND_MAIN:?}" "${PERSISTENT_BIND_AUTH:?}"
  [ -z "${PERSISTENT_LOG_BIND_MAIN:-}" ] || printf '%s\n' "$PERSISTENT_LOG_BIND_MAIN"
  [ -z "${PERSISTENT_VENDOR_BIND_MAIN:-}" ] || printf '%s\n' "$PERSISTENT_VENDOR_BIND_MAIN"
}

bind_transaction_label() {
  case "$1" in
    "${PERSISTENT_BIND_MAIN:?}") printf 'main-config\n' ;;
    "${PERSISTENT_BIND_AUTH:?}") printf 'auth-config\n' ;;
    "${PERSISTENT_LOG_BIND_MAIN:-__missing__}") printf 'main-logs\n' ;;
    "${PERSISTENT_VENDOR_BIND_MAIN:-__missing__}") printf 'main-vendor\n' ;;
    *) return 1 ;;
  esac
}

bind_transaction_template() {
  case "$1" in
    "${PERSISTENT_BIND_MAIN:?}"|"${PERSISTENT_BIND_AUTH:?}") printf '%s\n' "${BIND_TEMPLATE:?}" ;;
    "${PERSISTENT_LOG_BIND_MAIN:-__missing__}") printf '%s\n' "${LOG_BIND_TEMPLATE:?}" ;;
    "${PERSISTENT_VENDOR_BIND_MAIN:-__missing__}") printf '%s\n' "${VENDOR_BIND_TEMPLATE:?}" ;;
    *) return 1 ;;
  esac
}

bind_transaction_unit() {
  case "$1" in
    "${PERSISTENT_BIND_AUTH:?}") printf 'clowder-ai-jd-auth.service\n' ;;
    "${PERSISTENT_BIND_MAIN:?}"|"${PERSISTENT_LOG_BIND_MAIN:-__missing__}"|"${PERSISTENT_VENDOR_BIND_MAIN:-__missing__}")
      printf 'clowder-ai-jd.service\n'
      ;;
    *) return 1 ;;
  esac
}

old_systemd_identity_targets() {
  printf '%s\t%s\t%s\n' \
    main-unit "${OLD_SYSTEMD_MAIN_UNIT:?}" restore \
    auth-unit "${OLD_SYSTEMD_AUTH_UNIT:?}" restore \
    main-grok "${GROK_ENV_FILE:?}" restore \
    main-runtime "${RUNTIME_ENV_FILE:?}" restore \
    main-config "${PERSISTENT_BIND_MAIN:?}" shared-config \
    auth-config "${PERSISTENT_BIND_AUTH:?}" shared-config \
    main-logs "${PERSISTENT_LOG_BIND_MAIN:?}" restore \
    main-vendor "${PERSISTENT_VENDOR_BIND_MAIN:?}" shared-vendor
}

old_systemd_identity_units() {
  printf '%s\t%s\n' main clowder-ai-jd.service auth clowder-ai-jd-auth.service
}

persistent_config_is_authoritative() {
  [ -n "${PERSISTENT_MIGRATION_PHASE_FILE:-}" ] || return 1
  [ -f "$PERSISTENT_MIGRATION_PHASE_FILE" ] && [ ! -L "$PERSISTENT_MIGRATION_PHASE_FILE" ] || return 1
  [ "$(cat "$PERSISTENT_MIGRATION_PHASE_FILE")" = authoritative ]
}

verify_shared_config_dropin_file() {
  local dropin=$1
  [ -f "$dropin" ] && [ ! -L "$dropin" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$dropin")" = 644:root:root ] || return 1
  [ "$(wc -l < "$dropin")" -eq 3 ] || return 1
  grep -Fxq '[Service]' "$dropin" || return 1
  grep -Fxq "BindPaths=${PERSISTENT_CONFIG_ROOT:?}/.env:${ROOT:?}/current/.env" "$dropin" || return 1
  grep -Fxq "BindPaths=$PERSISTENT_CONFIG_ROOT/.agent-studio:$ROOT/current/.agent-studio" "$dropin"
}

verify_shared_vendor_dropin_file() {
  local dropin=$1
  [ -f "$dropin" ] && [ ! -L "$dropin" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$dropin")" = 644:root:root ] || return 1
  [ "$(wc -l < "$dropin")" -eq 2 ] || return 1
  grep -Fxq '[Service]' "$dropin" || return 1
  grep -Fxq "BindPaths=${PERSISTENT_WRITES_ROOT:?}/web-public-vendor:${ROOT:?}/current/packages/web/public/vendor" "$dropin"
}

read_systemd_identity_property() {
  local unit=$1 property=$2 raw stable
  raw=$(systemctl show "$unit" --property "$property" --value) || return 1
  if [ "$property" = ExecStart ]; then
    stable=$(printf '%s\n' "$raw" | sed -E \
      -e 's/ ; start_time=\[[^]]*\]//g' \
      -e 's/ ; stop_time=\[[^]]*\]//g' \
      -e 's/ ; pid=[^ ;}]*//g' \
      -e 's/ ; code=[^ ;}]*//g' \
      -e 's/ ; status=[^ ;}]*//g') || return 1
    [ "$stable" != "$raw" ] || return 1
    case "$stable" in
      *' ; start_time='*|*' ; stop_time='*|*' ; pid='*|*' ; code='*|*' ; status='*) return 1 ;;
    esac
    printf '%s\n' "$stable"
  else
    printf '%s\n' "$raw"
  fi
}

capture_old_systemd_identity() {
  local label target policy state mode unit_label unit property file manifest_temp
  local backup_dir=${OLD_SYSTEMD_BACKUP_DIR:?}
  [ ! -e "$backup_dir" ] && [ ! -L "$backup_dir" ] || return 1
  install -d -o root -g root -m 0700 "$backup_dir" || return 1
  while IFS=$'\t' read -r label target policy; do
    [ -n "$label" ] && [ -n "$target" ] && [ -n "$policy" ] || return 1
    [ ! -L "$target" ] || return 1
    state=$backup_dir/$label.state
    if [ -e "$target" ]; then
      [ -f "$target" ] && [ "$(stat -c '%U:%G' "$target")" = root:root ] || return 1
      mode=$(stat -c '%a' "$target") || return 1
      case "$mode" in ''|*[!0-7]*) return 1 ;; esac
      [ $((8#$mode & 8#022)) -eq 0 ] || return 1
      install -o root -g root -m 0600 "$target" "$backup_dir/$label.conf" || return 1
      printf 'present:%s\n' "$mode" > "$state"
    else
      printf 'absent\n' > "$state"
    fi
    chown root:root "$state" && chmod 0600 "$state" || return 1
  done < <(old_systemd_identity_targets)
  while IFS=$'\t' read -r unit_label unit; do
    for property in FragmentPath DropInPaths ExecStart Environment BindPaths; do
      file=$backup_dir/$unit_label.$property
      read_systemd_identity_property "$unit" "$property" > "$file" || return 1
      chown root:root "$file" && chmod 0600 "$file" || return 1
    done
  done < <(old_systemd_identity_units)
  manifest_temp=$backup_dir/.SHA256SUMS.tmp
  : > "$manifest_temp"
  while IFS= read -r file; do
    (cd "$backup_dir" && sha256sum "$(basename -- "$file")") >> "$manifest_temp" || return 1
  done < <(find -P "$backup_dir" -maxdepth 1 -type f ! -name '.SHA256SUMS.tmp' ! -name SHA256SUMS -print | sort)
  chown root:root "$manifest_temp" && chmod 0600 "$manifest_temp" || return 1
  mv -T -- "$manifest_temp" "$backup_dir/SHA256SUMS" || return 1
  verify_old_systemd_identity_bundle
}

verify_old_systemd_identity_bundle() {
  local backup_dir=${OLD_SYSTEMD_BACKUP_DIR:?} manifest=$OLD_SYSTEMD_BACKUP_DIR/SHA256SUMS
  [ -d "$backup_dir" ] && [ ! -L "$backup_dir" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$backup_dir")" = 700:root:root ] || return 1
  [ -f "$manifest" ] && [ ! -L "$manifest" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$manifest")" = 600:root:root ] || return 1
  (cd "$backup_dir" && sha256sum -c SHA256SUMS >/dev/null)
}

restore_old_systemd_file() {
  local label=$1 target=$2 state mode parent temp
  state=$(cat "${OLD_SYSTEMD_BACKUP_DIR:?}/$label.state") || return 1
  case "$state" in
    present:*)
      mode=${state#present:}
      case "$mode" in ''|*[!0-7]*) return 1 ;; esac
      parent=$(dirname -- "$target")
      assert_root_safe_directory "$parent" 755 || return 1
      [ ! -L "$target" ] || return 1
      temp=$(mktemp "$parent/.$(basename -- "$target").rollback.XXXXXX") || return 1
      install -o root -g root -m "$mode" "$OLD_SYSTEMD_BACKUP_DIR/$label.conf" "$temp" || return 1
      mv -T -- "$temp" "$target"
      ;;
    absent)
      [ ! -L "$target" ] || return 1
      rm -f -- "$target"
      ;;
    *) return 1 ;;
  esac
}

verify_restored_old_systemd_file() {
  local label=$1 target=$2 state mode
  state=$(cat "${OLD_SYSTEMD_BACKUP_DIR:?}/$label.state") || return 1
  case "$state" in
    present:*)
      mode=${state#present:}
      [ -f "$target" ] && [ ! -L "$target" ] || return 1
      [ "$(stat -c '%a:%U:%G' "$target")" = "$mode:root:root" ] || return 1
      cmp -s "$OLD_SYSTEMD_BACKUP_DIR/$label.conf" "$target"
      ;;
    absent) [ ! -e "$target" ] && [ ! -L "$target" ] ;;
    *) return 1 ;;
  esac
}

restore_rollback_systemd_identity() {
  local label target policy
  verify_old_systemd_identity_bundle || return 1
  while IFS=$'\t' read -r label target policy; do
    case "$policy" in
      shared-config)
        if persistent_config_is_authoritative && verify_shared_config_dropin_file "$target"; then :
        else restore_old_systemd_file "$label" "$target" || return 1
        fi
        ;;
      shared-vendor)
        if persistent_config_is_authoritative && verify_shared_vendor_dropin_file "$target"; then :
        else restore_old_systemd_file "$label" "$target" || return 1
        fi
        ;;
      restore) restore_old_systemd_file "$label" "$target" || return 1 ;;
      *) return 1 ;;
    esac
  done < <(old_systemd_identity_targets)
  verify_restored_old_systemd_files || return 1
  write_root_control_state_atomically "$OLD_SYSTEMD_BACKUP_DIR/rollback.state" systemd-files-restored
}

verify_restored_old_systemd_files() {
  local label target policy
  verify_old_systemd_identity_bundle || return 1
  while IFS=$'\t' read -r label target policy; do
    case "$policy" in
      shared-config)
        if persistent_config_is_authoritative; then verify_shared_config_dropin_file "$target" || return 1
        else verify_restored_old_systemd_file "$label" "$target" || return 1
        fi
        ;;
      shared-vendor)
        if persistent_config_is_authoritative; then verify_shared_vendor_dropin_file "$target" || return 1
        else verify_restored_old_systemd_file "$label" "$target" || return 1
        fi
        ;;
      restore) verify_restored_old_systemd_file "$label" "$target" || return 1 ;;
      *) return 1 ;;
    esac
  done < <(old_systemd_identity_targets)
}

old_systemd_identity_dropins() {
  printf '%s\t%s\t%s\t%s\n' \
    main-grok "${GROK_ENV_FILE:?}" restore clowder-ai-jd.service \
    main-runtime "${RUNTIME_ENV_FILE:?}" restore clowder-ai-jd.service \
    main-config "${PERSISTENT_BIND_MAIN:?}" shared-config clowder-ai-jd.service \
    auth-config "${PERSISTENT_BIND_AUTH:?}" shared-config clowder-ai-jd-auth.service \
    main-logs "${PERSISTENT_LOG_BIND_MAIN:?}" restore clowder-ai-jd.service \
    main-vendor "${PERSISTENT_VENDOR_BIND_MAIN:?}" shared-vendor clowder-ai-jd.service
}

loaded_dropin_paths_contain() {
  local paths=$1 expected=$2 path
  for path in $paths; do
    [ "$path" = "$expected" ] && return 0
  done
  return 1
}

verify_loaded_old_systemd_dropins() {
  local label target policy unit state paths expect_loaded
  while IFS=$'\t' read -r label target policy unit; do
    expect_loaded=0
    case "$policy" in
      shared-config|shared-vendor)
        if persistent_config_is_authoritative; then
          expect_loaded=1
        else
          state=$(cat "${OLD_SYSTEMD_BACKUP_DIR:?}/$label.state") || return 1
          case "$state" in present:*) expect_loaded=1 ;; absent) ;; *) return 1 ;; esac
        fi
        ;;
      restore)
        state=$(cat "${OLD_SYSTEMD_BACKUP_DIR:?}/$label.state") || return 1
        case "$state" in present:*) expect_loaded=1 ;; absent) ;; *) return 1 ;; esac
        ;;
      *) return 1 ;;
    esac
    paths=$(systemctl show "$unit" --property DropInPaths --value) || return 1
    if [ "$expect_loaded" -eq 1 ]; then
      loaded_dropin_paths_contain "$paths" "$target" || return 1
    elif loaded_dropin_paths_contain "$paths" "$target"; then
      return 1
    fi
  done < <(old_systemd_identity_dropins)
}

verify_old_systemd_identity() {
  local unit_label unit property expected actual
  verify_restored_old_systemd_files || return 1
  while IFS=$'\t' read -r unit_label unit; do
    for property in FragmentPath ExecStart Environment; do
      expected=$(cat "${OLD_SYSTEMD_BACKUP_DIR:?}/$unit_label.$property") || return 1
      actual=$(read_systemd_identity_property "$unit" "$property") || return 1
      [ "$actual" = "$expected" ] || return 1
    done
  done < <(old_systemd_identity_units)
  verify_loaded_old_systemd_dropins || return 1
  if persistent_config_is_authoritative; then
    verify_bind_dropin_contract clowder-ai-jd.service "${PERSISTENT_BIND_MAIN:?}" || return 1
    verify_bind_dropin_contract clowder-ai-jd-auth.service "${PERSISTENT_BIND_AUTH:?}" || return 1
    verify_shared_vendor_dropin_file "${PERSISTENT_VENDOR_BIND_MAIN:?}" || return 1
    systemctl show clowder-ai-jd.service --property DropInPaths --value | grep -Fq "$PERSISTENT_VENDOR_BIND_MAIN" || return 1
  else
    while IFS=$'\t' read -r unit_label unit; do
      for property in DropInPaths BindPaths; do
        expected=$(cat "$OLD_SYSTEMD_BACKUP_DIR/$unit_label.$property") || return 1
        actual=$(systemctl show "$unit" --property "$property" --value) || return 1
        [ "$actual" = "$expected" ] || return 1
      done
    done < <(old_systemd_identity_units)
  fi
}

verify_rollback_config_authority() {
  if persistent_config_is_authoritative; then
    verify_bind_dropin_contract clowder-ai-jd.service "${PERSISTENT_BIND_MAIN:?}" || return 1
    verify_bind_dropin_contract clowder-ai-jd-auth.service "${PERSISTENT_BIND_AUTH:?}" || return 1
    verify_unit_bind_namespace clowder-ai-jd.service || return 1
    verify_unit_bind_namespace clowder-ai-jd-auth.service
  else
    unit_namespace_matches_authority clowder-ai-jd.service "${OLD:?}" || return 1
    unit_namespace_matches_authority clowder-ai-jd-auth.service "$OLD"
  fi
}

assert_root_readonly_file() {
  local path=$1
  [ -f "$path" ] || return 1
  [ ! -L "$path" ] || return 1
  [ "$(stat -c '%a:%U:%G' "$path")" = 444:root:root ]
}

verify_preprovisioned_trusted_gate() {
  local gate_file
  assert_root_safe_directory "${TRUSTED_GATE_DIR:?TRUSTED_GATE_DIR is required}" 555
  assert_root_readonly_file "${INDEPENDENT_GATE_MANIFEST:?INDEPENDENT_GATE_MANIFEST is required}"
  for gate_file in \
    verify-production-release.mjs \
    materialize-release-skills.mjs \
    production-release-contract.json; do
    assert_root_readonly_file "$TRUSTED_GATE_DIR/$gate_file"
    grep -Eq "^[0-9a-f]{64}  $gate_file$" "$INDEPENDENT_GATE_MANIFEST" || return 1
  done
  [ "$(wc -l < "$INDEPENDENT_GATE_MANIFEST")" -eq 3 ] || return 1
  (cd "$TRUSTED_GATE_DIR" && sha256sum -c "$INDEPENDENT_GATE_MANIFEST")
}

verify_preprovisioned_deploy_bundle() {
  local deploy_file
  assert_root_safe_directory "${TRUSTED_DEPLOY_DIR:?}" 555
  assert_root_safe_directory "$TRUSTED_DEPLOY_DIR/lib" 555
  assert_root_readonly_file "${INDEPENDENT_DEPLOY_MANIFEST:?}"
  [ "$(stat -c '%a:%U:%G' "$TRUSTED_DEPLOY_DIR/production-release-orchestrator.sh")" = 555:root:root ] || return 1
  assert_root_readonly_file "$TRUSTED_DEPLOY_DIR/lib/production-release-safety.sh"
  for deploy_file in production-release-orchestrator.sh lib/production-release-safety.sh; do
    awk -v expected="$deploy_file" '
      NF == 2 && length($1) == 64 && $1 !~ /[^0-9a-f]/ && $2 == expected { count += 1 }
      END { exit(count == 1 ? 0 : 1) }
    ' "$INDEPENDENT_DEPLOY_MANIFEST" || return 1
  done
  [ "$(wc -l < "$INDEPENDENT_DEPLOY_MANIFEST")" -eq 2 ] || return 1
  (cd "$TRUSTED_DEPLOY_DIR" && sha256sum -c "$INDEPENDENT_DEPLOY_MANIFEST")
}

assert_regular_nonsymlink() {
  local path=$1
  [ -f "$path" ] && [ ! -L "$path" ]
}

assert_release_config_authority() {
  local authority=$1
  [ -d "$authority" ] && [ ! -L "$authority" ] || return 1
  assert_regular_nonsymlink "$authority/.env" || return 1
  [ -d "$authority/.agent-studio" ] && [ ! -L "$authority/.agent-studio" ] || return 1
  [ -z "$(find -P "$authority/.agent-studio" -type l -print -quit)" ] || return 1
  [ -z "$(find -P "$authority/.agent-studio" ! -type f ! -type d -print -quit)" ]
}

normalize_release_config_authority_owner() {
  local authority=$1 owner_uid=$2 owner_gid=$3
  assert_release_config_authority "$authority" || return 1
  chown -R -h "$owner_uid:$owner_gid" "$authority" || return 1
  [ "$(stat -c '%u:%g' "$authority")" = "$owner_uid:$owner_gid" ] || return 1
  [ -z "$(find -P "$authority" \( ! -uid "$owner_uid" -o ! -gid "$owner_gid" \) -print -quit)" ]
}

safe_sync_directory_atomically() {
  local source=$1 candidate_root=$2 relative=$3 expected_parent_uid=${4:-0}
  local target_uid=${5:-0} target_gid=${6:-0} target_mode=${7:-755}
  local destination temp backup parent base temp_prefix backup_prefix
  case "$relative" in ''|/*|*..*|*/*) return 1 ;; esac
  [ -d "$source" ] && [ ! -L "$source" ] || return 1
  [ -d "$candidate_root" ] && [ ! -L "$candidate_root" ] || return 1
  parent=$(dirname -- "$candidate_root")
  base=$(basename -- "$candidate_root")
  assert_owned_safe_directory "$parent" "$expected_parent_uid" || return 1
  [ "$(realpath -m "$candidate_root")" = "$(realpath -m "$parent")/$base" ] || return 1
  destination=$candidate_root/$relative
  [ "$(realpath -m "$destination")" = "$(realpath -m "$candidate_root")/$relative" ] || return 1
  [ -d "$destination" ] && [ ! -L "$destination" ] || return 1
  [ -z "$(find "$destination" -type l -print -quit)" ] || return 1
  temp_prefix=$parent/.$base.${relative#.}.sync.
  backup_prefix=$parent/.$base.${relative#.}.previous.
  temp=$(mktemp -d "$temp_prefix"XXXXXX)
  backup=$(mktemp -d "$backup_prefix"XXXXXX)
  rmdir -- "$backup"
  [ "$(dirname -- "$temp")" = "$parent" ] && [ ! -L "$temp" ] || return 1
  if ! rsync -a --delete "$source/" "$temp/"; then
    return 1
  fi
  chown -R -h "$target_uid:$target_gid" "$temp" || return 1
  chmod "$target_mode" "$temp" || return 1
  [ -z "$(find -P "$temp" \( ! -uid "$target_uid" -o ! -gid "$target_gid" \) -print -quit)" ] || return 1
  [ -z "$(find "$temp" -type l -print -quit)" ] || return 1
  [ "$(realpath -m "$destination")" = "$(realpath -m "$candidate_root")/$relative" ] || return 1
  [ -d "$destination" ] && [ ! -L "$destination" ] || return 1
  [ -z "$(find "$destination" -type l -print -quit)" ] || return 1
  if ! mv -T -- "$destination" "$backup"; then
    return 1
  fi
  if ! mv -T -- "$temp" "$destination"; then
    mv -T -- "$backup" "$destination"
    return 1
  fi
  [ "$(dirname -- "$backup")" = "$parent" ] && [ ! -L "$backup" ] || return 1
  case "$(basename -- "$backup")" in ".$base.${relative#.}.previous."*) ;; *) return 1 ;; esac
  rm -rf -- "$backup"
}

assert_immutable_release_tree() {
  local release=$1 expected_uid=${2:-0} link resolved
  [ -d "$release" ] && [ ! -L "$release" ] || return 1
  [ -z "$(find -P "$release" ! -uid "$expected_uid" -print -quit)" ] || return 1
  [ -z "$(find -P "$release" \( -type f -o -type d \) -perm /022 -print -quit)" ] || return 1
  while IFS= read -r link; do
    [ "$(stat -c '%u' "$link")" = "$expected_uid" ] || return 1
    resolved=$(realpath -e "$link") || return 1
    case "$resolved" in "$release"|"$release"/*) ;; *) return 1 ;; esac
  done < <(find -P "$release" -type l -print)
  git -c safe.directory="$release" -C "$release" diff --quiet HEAD -- || return 1
  git -c safe.directory="$release" -C "$release" diff --cached --quiet HEAD --
}

freeze_release_tree() {
  local release=$1
  [ -d "$release" ] && [ ! -L "$release" ] || return 1
  chown -R -h root:root "$release" || return 1
  chmod -R go-w "$release" || return 1
  assert_immutable_release_tree "$release"
}

safe_copy_file_atomically() {
  local source=$1 candidate_root=$2 relative=$3 expected_parent_uid=${4:-0}
  local destination temp parent base
  case "$relative" in ''|/*|*..*|*/*) return 1 ;; esac
  assert_regular_nonsymlink "$source" || return 1
  [ -d "$candidate_root" ] && [ ! -L "$candidate_root" ] || return 1
  parent=$(dirname -- "$candidate_root")
  base=$(basename -- "$candidate_root")
  assert_owned_safe_directory "$parent" "$expected_parent_uid" || return 1
  destination=$candidate_root/$relative
  [ "$(realpath -m "$destination")" = "$(realpath -m "$candidate_root")/$relative" ] || return 1
  [ ! -L "$destination" ] || return 1
  [ ! -e "$destination" ] || [ -f "$destination" ] || return 1
  temp=$(mktemp "$parent/.$base.${relative#.}.sync.XXXXXX")
  [ "$(dirname -- "$temp")" = "$parent" ] && [ ! -L "$temp" ] || return 1
  cp -a -- "$source" "$temp"
  [ ! -L "$destination" ] || return 1
  [ "$(realpath -m "$destination")" = "$(realpath -m "$candidate_root")/$relative" ] || return 1
  mv -T -- "$temp" "$destination"
}

replace_config_authority_atomically() {
  local source=$1 destination=$2 expected_parent_uid=$3 backup=$4 owner_uid=$5 owner_gid=$6
  local parent base temp had_destination=0
  assert_release_config_authority "$source" || return 1
  parent=$(dirname -- "$destination")
  base=$(basename -- "$destination")
  assert_owned_safe_directory "$parent" "$expected_parent_uid" || return 1
  [ "$(realpath -m "$destination")" = "$(realpath -m "$parent")/$base" ] || return 1
  [ "$(dirname -- "$backup")" = "$parent" ] || return 1
  [ ! -e "$backup" ] && [ ! -L "$backup" ] || return 1
  if [ -e "$destination" ] || [ -L "$destination" ]; then
    assert_release_config_authority "$destination" || return 1
    had_destination=1
  fi
  temp=$(mktemp -d "$parent/.$base.refresh.XXXXXX")
  [ ! -L "$temp" ] || return 1
  cp -a -- "$source/.env" "$temp/.env"
  cp -a -- "$source/.agent-studio" "$temp/.agent-studio"
  chown -R -h "$owner_uid:$owner_gid" "$temp"
  chmod 0750 "$temp"
  assert_release_config_authority "$temp" || return 1
  if [ "$had_destination" -eq 1 ]; then
    mv -T -- "$destination" "$backup" || return 1
  fi
  if ! mv -T -- "$temp" "$destination"; then
    if [ "$had_destination" -eq 1 ]; then mv -T -- "$backup" "$destination"; fi
    return 1
  fi
  assert_release_config_authority "$destination"
}

config_authorities_equal() {
  local left=$1 right=$2
  assert_release_config_authority "$left" || return 1
  assert_release_config_authority "$right" || return 1
  cmp -s "$left/.env" "$right/.env" || return 1
  diff -qr "$left/.agent-studio" "$right/.agent-studio" >/dev/null
}

finalize_legacy_config_migration() {
  local mode=${1:-planned-stop} phase backup
  [ -n "${PERSISTENT_MIGRATION_PHASE_FILE:-}" ] || return 0
  phase=$(cat "$PERSISTENT_MIGRATION_PHASE_FILE") || return 1
  [ "$phase" = provisional ] || { [ "$phase" = authoritative ]; return; }
  if [ "$mode" = post-recovery ]; then
    if [ -n "${PERSISTENT_MIGRATION_FOLLOWUP_FILE:-}" ]; then
      write_root_control_state_atomically "$PERSISTENT_MIGRATION_FOLLOWUP_FILE" \
        "pending phase=provisional current=$(readlink -f "${ROOT:?}/current" 2>/dev/null)"
    fi
    return 1
  fi
  [ "$mode" = planned-stop ] || return 1
  systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service || return 1
  if ! config_authorities_equal "${OLD:?}" "${PERSISTENT_CONFIG_ROOT:?}"; then
    backup=${PERSISTENT_STATE_BACKUP:?}
    if [ -e "$backup" ] || [ -L "$backup" ]; then
      backup=$backup.retry.$(date -u +%Y%m%dT%H%M%SZ).$$
    fi
    replace_config_authority_atomically "$OLD" "$PERSISTENT_CONFIG_ROOT" \
      "${CLOWDER_UID:?}" "$backup" "${CLOWDER_UID:?}" "${CLOWDER_GID:?}" || return 1
  fi
  config_authorities_equal "$OLD" "$PERSISTENT_CONFIG_ROOT" || return 1
  write_root_control_state_atomically "$PERSISTENT_MIGRATION_PHASE_FILE" authoritative
}

install_bind_dropin_atomically() {
  local source=$1 target=$2 parent temp
  assert_regular_nonsymlink "$source" || return 1
  if [ -n "${BIND_TEMPLATE:-}" ] && [ "$source" = "$BIND_TEMPLATE" ]; then
    [ "$(sha256sum "$source" | awk '{print $1}')" = "${BIND_TEMPLATE_SHA256:?}" ] || return 1
  fi
  if [ -n "${LOG_BIND_TEMPLATE:-}" ] && [ "$source" = "$LOG_BIND_TEMPLATE" ]; then
    [ "$(sha256sum "$source" | awk '{print $1}')" = "${LOG_BIND_TEMPLATE_SHA256:?}" ] || return 1
  fi
  if [ -n "${VENDOR_BIND_TEMPLATE:-}" ] && [ "$source" = "$VENDOR_BIND_TEMPLATE" ]; then
    [ "$(sha256sum "$source" | awk '{print $1}')" = "${VENDOR_BIND_TEMPLATE_SHA256:?}" ] || return 1
  fi
  parent=$(dirname -- "$target")
  assert_root_safe_directory "$parent" 755 || return 1
  [ ! -L "$target" ] || return 1
  temp=$parent/.$(basename -- "$target").tmp.$$
  test ! -e "$temp" && test ! -L "$temp"
  install -o root -g root -m 0644 "$source" "$temp"
  mv -T -- "$temp" "$target"
}

begin_bind_dropin_transaction() {
  local target label state_file template unit
  preflight_systemd_dropin_dirs
  preflight_systemd_dropin_targets
  assert_regular_nonsymlink "${BIND_TEMPLATE:?}" || return 1
  [ "$(sha256sum "$BIND_TEMPLATE" | awk '{print $1}')" = "${BIND_TEMPLATE_SHA256:?}" ] || return 1
  if [ -n "${PERSISTENT_LOG_BIND_MAIN:-}" ]; then
    assert_regular_nonsymlink "${LOG_BIND_TEMPLATE:?}" || return 1
    [ "$(sha256sum "$LOG_BIND_TEMPLATE" | awk '{print $1}')" = "${LOG_BIND_TEMPLATE_SHA256:?}" ] || return 1
    assert_regular_nonsymlink "${VENDOR_BIND_TEMPLATE:?}" || return 1
    [ "$(sha256sum "$VENDOR_BIND_TEMPLATE" | awk '{print $1}')" = "${VENDOR_BIND_TEMPLATE_SHA256:?}" ] || return 1
  fi
  BIND_BACKUP_DIR=${CONTROL:?CONTROL is required}/bind-dropin-backup
  test ! -e "$BIND_BACKUP_DIR" && test ! -L "$BIND_BACKUP_DIR"
  install -d -o root -g root -m 0700 "$BIND_BACKUP_DIR"
  while IFS= read -r target; do
    label=$(bind_transaction_label "$target") || return 1
    state_file=$BIND_BACKUP_DIR/$label.state
    if [ -e "$target" ]; then
      cp -a -- "$target" "$BIND_BACKUP_DIR/$label.conf"
      printf 'present\n' > "$state_file"
    else
      printf 'absent\n' > "$state_file"
    fi
    chown root:root "$state_file"
    chmod 0600 "$state_file"
  done < <(bind_transaction_targets)
  BIND_TRANSACTION_ACTIVE=1
  while IFS= read -r target; do
    template=$(bind_transaction_template "$target") || return 1
    install_bind_dropin_atomically "$template" "$target"
  done < <(bind_transaction_targets)
  systemctl daemon-reload
  [ "$(systemctl show clowder-ai-jd.service --property LoadState --value)" = loaded ]
  [ "$(systemctl show clowder-ai-jd-auth.service --property LoadState --value)" = loaded ]
  systemctl show clowder-ai-jd.service --property DropInPaths --value | grep -Fq "$PERSISTENT_BIND_MAIN"
  systemctl show clowder-ai-jd-auth.service --property DropInPaths --value | grep -Fq "$PERSISTENT_BIND_AUTH"
  while IFS= read -r target; do
    unit=$(bind_transaction_unit "$target") || return 1
    systemctl show "$unit" --property DropInPaths --value | grep -Fq "$target"
  done < <(bind_transaction_targets)
}

restore_bind_dropin_transaction() {
  local target label state
  [ "${BIND_TRANSACTION_ACTIVE:-0}" -eq 1 ] || return 0
  preflight_systemd_dropin_dirs || return 1
  while IFS= read -r target; do
    label=$(bind_transaction_label "$target") || return 1
    state=$(cat "$BIND_BACKUP_DIR/$label.state")
    case "$state" in
      present) install_bind_dropin_atomically "$BIND_BACKUP_DIR/$label.conf" "$target" ;;
      absent)
        [ ! -L "$target" ] || return 1
        rm -f -- "$target"
        ;;
      *) return 1 ;;
    esac
  done < <(bind_transaction_targets)
  systemctl daemon-reload
  while IFS= read -r target; do
    label=$(bind_transaction_label "$target") || return 1
    state=$(cat "$BIND_BACKUP_DIR/$label.state")
    if [ "$state" = present ]; then
      cmp -s "$BIND_BACKUP_DIR/$label.conf" "$target" || return 1
    else
      [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
    fi
  done < <(bind_transaction_targets)
  write_root_control_state_atomically "$BIND_BACKUP_DIR/transaction.state" restored
  BIND_TRANSACTION_ACTIVE=0
}

commit_bind_dropin_transaction() {
  [ "${BIND_TRANSACTION_ACTIVE:-0}" -eq 1 ] || return 1
  write_root_control_state_atomically "$BIND_BACKUP_DIR/transaction.state" committed || return 1
  CUTOVER_STARTED=1
  BIND_TRANSACTION_ACTIVE=0
}

resolve_control_markers() {
  local emergency=$1 approval=$2 emergency_exists=0 approval_exists=0
  if [ -e "$emergency" ] || [ -L "$emergency" ]; then
    [ -f "$emergency" ] && [ ! -L "$emergency" ] || return 2
    emergency_exists=1
  fi
  if [ -e "$approval" ] || [ -L "$approval" ]; then
    [ -f "$approval" ] && [ ! -L "$approval" ] || return 2
    approval_exists=1
  fi
  if [ "$emergency_exists" -eq 1 ] && [ "$approval_exists" -eq 1 ]; then
    printf 'emergency-conflict\n'
  elif [ "$emergency_exists" -eq 1 ]; then
    printf 'emergency\n'
  elif [ "$approval_exists" -eq 1 ]; then
    printf 'approve\n'
  else
    printf 'wait\n'
  fi
}

verify_no_luccc_api_key_assignments() {
  local root=$1 file
  [ -e "$root" ] || return 0
  [ ! -L "$root" ] || return 1
  while IFS= read -r -d '' file; do
    [ ! -L "$file" ] || return 1
    [ -f "$file" ] || return 1
    if grep -Fq 'LUCCC_API_KEY=' "$file"; then
      return 1
    fi
  done < <(find -P "$root" \( -type f -o -type l \) -name '.env*' -print0)
}

file_contains_secret_from_environment() {
  local file=$1 line
  [ -n "${LUCCC_API_KEY:-}" ] || return 2
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *"$LUCCC_API_KEY"*) return 0 ;; esac
  done < "$file"
  return 1
}

verify_controlled_secret_absence() {
  local root file
  [ -n "${LUCCC_API_KEY:-}" ] || return 1
  for root in "$@"; do
    [ -n "$root" ] || continue
    verify_no_luccc_api_key_assignments "$root" || return 1
    [ -e "$root" ] || continue
    while IFS= read -r -d '' file; do
      [ -f "$file" ] && [ ! -L "$file" ] || return 1
      if file_contains_secret_from_environment "$file"; then return 1; fi
    done < <(find -P "$root" -type f -name '.env*' -print0)
  done
  for file in "${STAGE_RUNNER:-}" "${STAGE_LOG:-}" "${RELEASE_LOG:-}"; do
    [ -n "$file" ] || continue
    [ ! -L "$file" ] || return 1
    [ ! -e "$file" ] && continue
    [ -f "$file" ] || return 1
    if grep -Eq '(^|[[:space:]])LUCCC_API_KEY=' "$file"; then
      return 1
    fi
    if file_contains_secret_from_environment "$file"; then return 1; fi
  done
}

verify_secret_absent_from_stage_files() {
  verify_controlled_secret_absence "${STAGE_CODE:-}"
}

verify_stage_process_secret_gone() {
  local identity port attempt processes_gone ports_gone tmux_gone scope_gone
  for attempt in $(seq 1 "${STAGE_STOP_ATTEMPTS:-50}"); do
    processes_gone=1
    while IFS= read -r identity; do
      [ -n "$identity" ] || continue
      if captured_stage_identity_is_current "$identity"; then processes_gone=0; break; fi
    done <<< "${STAGE_PROCESS_IDENTITIES:-}"
    ports_gone=1
    for port in 3103 3104 4110 6398; do
      if stage_port_is_listening "$port"; then ports_gone=0; break; fi
    done
    tmux_gone=1
    if [ -n "${STAGE_TMUX_SOCKET:-}" ] \
      && run_as_clowder_in "${ROOT:?}" tmux -L "$STAGE_TMUX_SOCKET" has-session 2>/dev/null; then
      tmux_gone=0
    fi
    if [ -n "${STAGE_TMUX_SOCKET_PATH:-}" ] && [ -e "$STAGE_TMUX_SOCKET_PATH" ]; then
      tmux_gone=0
    fi
    scope_gone=1
    if [ -n "${STAGE_SCOPE_UNIT:-}" ] && ! systemd_scope_is_empty_or_gone "$STAGE_SCOPE_UNIT"; then scope_gone=0; fi
    if [ "$processes_gone" -eq 1 ] && [ "$ports_gone" -eq 1 ] && [ "$tmux_gone" -eq 1 ] && [ "$scope_gone" -eq 1 ]; then
      return 0
    fi
    sleep "${STAGE_STOP_INTERVAL_SECONDS:-0.1}"
  done
  echo "staging process, tmux server, or isolated port survived stop" >&2
  return 1
}
