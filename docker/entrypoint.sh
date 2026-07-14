#!/usr/bin/env bash
set -Eeuo pipefail

api_pid=''
api_pgid=''
web_pid=''
web_pgid=''
shutdown_requested=0

terminate_groups() {
  local pgid
  for pgid in "$api_pgid" "$web_pgid"; do
    if [[ -n "$pgid" ]]; then
      # Signal the whole service process group so active CLI/tmux descendants
      # cannot survive a container shutdown and retain leases.
      kill -TERM -- "-${pgid}" 2>/dev/null || true
    fi
  done
}

request_shutdown() {
  shutdown_requested=1
  terminate_groups
}

trap request_shutdown TERM INT HUP

mkdir -p \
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
  /workspace

# The upstream first-run behavior intentionally creates an empty catalog for
# the interactive wizard. This local image installs only the Opus (Claude) and
# Codex CLIs; Gemini and Kimi stay in the roster but are explicitly unavailable.
# Never overwrite an existing user catalog.
catalog_path='/app/.agent-studio/agent-catalog.json'
write_local_runtime_catalog() {
  local output_path="$1"

  CATALOG_TMP="$output_path" node --input-type=module <<'SEED_CATALOG'
import { readFile, writeFile } from 'node:fs/promises';

const catalog = JSON.parse(await readFile('/app/agent-template.json', 'utf8'));
const availability = { opus: true, codex: true, gemini: false, kimi: false };
for (const [agentId, available] of Object.entries(availability)) {
  if (!catalog.roster?.[agentId]) {
    throw new Error(`agent-template.json is missing roster.${agentId}`);
  }
  catalog.roster[agentId].available = available;
}
await writeFile(process.env.CATALOG_TMP, `${JSON.stringify(catalog, null, 2)}\n`, {
  encoding: 'utf8',
  flag: 'wx',
  mode: 0o600,
});
SEED_CATALOG
}

if [[ ! -e "$catalog_path" ]]; then
  catalog_tmp="${catalog_path}.tmp.$$.$RANDOM"
  write_local_runtime_catalog "$catalog_tmp"
  # link(2) creates the destination atomically and fails rather than replacing
  # a catalog another first-run process may have created in the meantime.
  ln "$catalog_tmp" "$catalog_path" 2>/dev/null || true
  rm -f "$catalog_tmp"
elif cmp -s /app/agent-template.json "$catalog_path"; then
  # ea2716b83 copied agent-template.json byte-for-byte and advertised Gemini
  # and Kimi even though their CLIs were absent. Only that exact, unmodified
  # legacy seed is migrated; any user-edited catalog remains untouched.
  catalog_tmp="${catalog_path}.tmp.$$.$RANDOM"
  write_local_runtime_catalog "$catalog_tmp"
  if cmp -s /app/agent-template.json "$catalog_path"; then
    mv -f "$catalog_tmp" "$catalog_path"
  else
    rm -f "$catalog_tmp"
  fi
fi

start_process_group() {
  local workdir="$1"
  shift

  # A signal may arrive before either process group exists. Do not create new
  # work after the shutdown request has already been observed.
  if (( shutdown_requested )); then
    return 1
  fi

  (cd "$workdir" && exec setsid "$@") &
  started_pid=$!

  # setsid normally execs in place because a background shell is not a group
  # leader. Verify that invariant instead of risking a signal to our own group.
  started_pgid=''
  for _ in {1..100}; do
    started_pgid="$(ps -o pgid= -p "$started_pid" 2>/dev/null | tr -d '[:space:]')"
    if [[ "$started_pgid" == "$started_pid" ]]; then
      break
    fi
    if ! kill -0 "$started_pid" 2>/dev/null; then
      break
    fi
    sleep 0.01
  done
  if [[ -z "$started_pgid" || "$started_pgid" != "$started_pid" ]]; then
    echo "failed to isolate process group: pid=${started_pid} pgid=${started_pgid:-missing}" >&2
    kill -TERM "$started_pid" 2>/dev/null || true
    wait "$started_pid" 2>/dev/null || true
    return 1
  fi

  # Close the signal-registration race: a TERM received while setsid/ps was
  # running could not target this group through api_pgid/web_pgid yet.
  if (( shutdown_requested )); then
    kill -TERM -- "-${started_pgid}" 2>/dev/null || true
    wait "$started_pid" 2>/dev/null || true
    return 1
  fi
}

if start_process_group /app/packages/api node dist/index.js; then
  api_pid="$started_pid"
  api_pgid="$started_pgid"
else
  if (( shutdown_requested )); then
    exit 0
  fi
  exit 1
fi

if start_process_group /app/packages/web \
  ./node_modules/.bin/next start -H 0.0.0.0 -p "${FRONTEND_PORT:-3003}"; then
  web_pid="$started_pid"
  web_pgid="$started_pgid"
else
  terminate_groups
  wait "$api_pid" 2>/dev/null || true
  if (( shutdown_requested )); then
    exit 0
  fi
  exit 1
fi

# The container is one deployable unit: either service exiting ends the unit.
set +e
wait -n "$api_pid" "$web_pid"
status=$?
set -e

terminate_groups

set +e
wait "$api_pid" 2>/dev/null
wait "$web_pid" 2>/dev/null
set -e

# A management-requested stop is successful after both process groups drain.
if (( shutdown_requested )); then
  exit 0
fi

# An unexpected clean child exit is still a failed combined service.
if (( status == 0 )); then
  status=1
fi

exit "$status"
