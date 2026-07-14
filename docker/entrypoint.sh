#!/usr/bin/env bash
set -Eeuo pipefail

api_pid=''
web_pid=''
stopping=0

terminate_children() {
  if (( stopping )); then
    return
  fi
  stopping=1

  local pid
  for pid in "$api_pid" "$web_pid"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
}

trap terminate_children TERM INT HUP

mkdir -p \
  /app/.agent-studio \
  /home/node/.agent-studio \
  /home/node/.codex \
  /state/audit \
  /state/connector-media \
  /state/logs/api \
  /state/transcripts \
  /state/uploads \
  /workspace

# The upstream first-run behavior intentionally creates an empty catalog for
# the interactive wizard. A local OCI runtime must boot its four non-secret
# capability channels, while never overwriting an existing user catalog.
catalog_path='/app/.agent-studio/agent-catalog.json'
if [[ ! -e "$catalog_path" ]]; then
  catalog_tmp="${catalog_path}.tmp.$$"
  cp /app/agent-template.json "$catalog_tmp"
  chmod 600 "$catalog_tmp"
  mv "$catalog_tmp" "$catalog_path"
fi

cd /app/packages/api
node dist/index.js &
api_pid=$!

cd /app/packages/web
./node_modules/.bin/next start -H 0.0.0.0 -p "${FRONTEND_PORT:-3003}" &
web_pid=$!

# The container is one deployable unit: either service exiting ends the unit.
set +e
wait -n "$api_pid" "$web_pid"
status=$?
set -e

terminate_children

set +e
wait "$api_pid" 2>/dev/null
wait "$web_pid" 2>/dev/null
set -e

# An unexpected clean child exit is still a failed combined service.
if (( status == 0 )); then
  status=1
fi

exit "$status"
