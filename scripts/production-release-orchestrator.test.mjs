import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const orchestratorUrl = new URL('./production-release-orchestrator.sh', import.meta.url);
const safetyUrl = new URL('./lib/production-release-safety.sh', import.meta.url);

function bashPath(path) {
  const normalized = path.replaceAll('\\', '/');
  return process.platform === 'win32'
    ? normalized.replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`)
    : normalized;
}

function bash(command, env = {}) {
  const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
  return spawnSync(shell, ['-ceu', command], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function runOrchestrator(args, root) {
  const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
  return spawnSync(shell, [bashPath(fileURLToPath(orchestratorUrl)), ...args], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_STUDIO_RELEASE_ROOT: bashPath(root) },
  });
}

async function executable(path, content) {
  await writeFile(path, content, { mode: 0o755 });
  if (process.platform !== 'win32') await chmod(path, 0o755);
}

describe('production release orchestrator safety contract', () => {
  it('does not shut down Redis when the staging dir mismatches, even under || true', async () => {
    const safetyPath = bashPath(fileURLToPath(safetyUrl));
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-mismatch-'));
    const marker = join(dir, 'shutdown-called');
    const fakeBin = join(dir, 'bin');
    const root = join(dir, 'root');
    const runtime = join(root, 'data', 'staging', 'candidate');
    await mkdir(fakeBin, { recursive: true });
    await mkdir(join(runtime, 'redis'), { recursive: true });
    await executable(
      join(fakeBin, 'redis-cli'),
      `#!/usr/bin/env bash\nif [[ "$*" == *"CONFIG GET dir"* ]]; then printf 'dir\\n/foreign/redis\\n'; exit 0; fi\nprintf 'called:%s\\n' "$*" >> ${JSON.stringify(bashPath(marker))}\n`,
    );
    await executable(join(fakeBin, 'ss'), "#!/usr/bin/env bash\nprintf 'LISTEN fake\\n'\n");
    try {
      const result = bash(
        `source ${JSON.stringify(safetyPath)}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_REDIS_DIR=${JSON.stringify(bashPath(join(runtime, 'redis')))}
safe_shutdown_stage_redis 6398 || true
test ! -e ${JSON.stringify(bashPath(marker))}`,
        { PATH: `${bashPath(fakeBin)}:${process.env.PATH}` },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('shuts down only the verified staging Redis directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-authority-'));
    const root = join(dir, 'root');
    const runtime = join(root, 'data', 'staging', 'candidate');
    const redisDir = join(runtime, 'redis');
    const fakeBin = join(dir, 'bin');
    const calls = join(dir, 'redis-calls');
    await mkdir(redisDir, { recursive: true });
    await mkdir(fakeBin);
    await executable(
      join(fakeBin, 'redis-cli'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(bashPath(calls))}\nif [[ "$*" == *"CONFIG GET dir"* ]]; then printf 'dir\\n%s\\n' ${JSON.stringify(bashPath(redisDir))}; fi\n`,
    );
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_REDIS_DIR=${JSON.stringify(bashPath(redisDir))}
stage_port_is_listening() { return 0; }
safe_shutdown_stage_redis 6398
grep -Fq 'SHUTDOWN NOSAVE' ${JSON.stringify(bashPath(calls))}`,
        { PATH: `${bashPath(fakeBin)}:${process.env.PATH}` },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never shuts down staging Redis when CONFIG GET dir fails after partial output', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-config-failure-'));
    const root = join(dir, 'root');
    const runtime = join(root, 'data', 'staging', 'candidate');
    const redisDir = join(runtime, 'redis');
    const fakeBin = join(dir, 'bin');
    const shutdownMarker = join(dir, 'shutdown-called');
    await mkdir(redisDir, { recursive: true });
    await mkdir(fakeBin);
    await executable(
      join(fakeBin, 'redis-cli'),
      `#!/usr/bin/env bash
if [[ "$*" == *"CONFIG GET dir"* ]]; then printf 'dir\\n%s\\n' ${JSON.stringify(bashPath(redisDir))}; exit 42; fi
touch ${JSON.stringify(bashPath(shutdownMarker))}
`,
    );
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_REDIS_DIR=${JSON.stringify(bashPath(redisDir))}
stage_port_is_listening() { return 0; }
safe_shutdown_stage_redis 6398 || true
test ! -e ${JSON.stringify(bashPath(shutdownMarker))}`,
        { PATH: `${bashPath(fakeBin)}:${process.env.PATH}` },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses the private tmux socket and keeps stage active until server, descendants, and ports are gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-private-tmux-'));
    const calls = join(dir, 'calls');
    const root = bashPath(join(dir, 'root'));
    const runtime = `${root}/data/staging/candidate`;
    await mkdir(join(dir, 'root', 'data', 'staging', 'candidate', 'code'), { recursive: true });
    await mkdir(join(dir, 'root', 'data', 'staging', 'candidate', 'redis'), { recursive: true });
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(root)}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(runtime)}
STAGE_REDIS_DIR=${JSON.stringify(`${runtime}/redis`)}
STAGE_ENV_LOCAL=${JSON.stringify(`${runtime}/code/.env.local`)}
STAGE_SESSION=stage-session
STAGE_TMUX_SOCKET=private-socket
STAGE_SCOPE_UNIT=agent-studio-stage-candidate.scope
STAGE_ACTIVE=1
STAGE_PROCESS_PIDS=
STAGE_STOP_ATTEMPTS=1
STAGE_STOP_INTERVAL_SECONDS=0
stage_port_is_listening() { return 1; }
stop_stage_scope() { return 0; }
systemd_scope_is_empty_or_gone() { return 0; }
    run_as_clowder_in() {
      printf '%s\\n' "$*" >> ${JSON.stringify(bashPath(calls))}
      case "$*" in
        *'kill-server'*) touch ${JSON.stringify(`${bashPath(dir)}/tmux-killed`)}; return 0 ;;
        *'has-session'*) [ ! -e ${JSON.stringify(`${bashPath(dir)}/tmux-killed`)} ]; return ;;
      esac
      return 0
    }
stop_stage
test "$STAGE_ACTIVE" = 0
grep -Fq 'tmux -L private-socket kill-server' ${JSON.stringify(bashPath(calls))}`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);

      const failure = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(root)}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(runtime)}
STAGE_REDIS_DIR=${JSON.stringify(`${runtime}/redis`)}
STAGE_ENV_LOCAL=${JSON.stringify(`${runtime}/code/.env.local`)}
STAGE_SESSION=stage-session
STAGE_TMUX_SOCKET=private-socket
STAGE_SCOPE_UNIT=agent-studio-stage-candidate.scope
STAGE_ACTIVE=1
STAGE_PROCESS_PIDS=
STAGE_STOP_ATTEMPTS=1
STAGE_STOP_INTERVAL_SECONDS=0
stage_port_is_listening() { return 1; }
run_as_clowder_in() { return 1; }
stop_stage_scope() { return 1; }
stop_stage || true
test "$STAGE_ACTIVE" = 1`,
      );
      assert.equal(failure.status, 0, failure.stderr || failure.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'refuses a non-socket path before stale private tmux socket cleanup',
    { skip: process.platform === 'win32' ? 'Unix socket authority is verified on Linux' : false },
    () => {
      const safetyPath = bashPath(fileURLToPath(safetyUrl));
      const result = bash(`source ${JSON.stringify(safetyPath)}
uid=$(id -u)
socket_dir=/tmp/tmux-$uid
STAGE_TMUX_SOCKET=agent-studio-regular-$$
STAGE_TMUX_SOCKET_PATH=$socket_dir/$STAGE_TMUX_SOCKET
created_socket_dir=0
if [ ! -e "$socket_dir" ]; then install -d -m 0700 "$socket_dir"; created_socket_dir=1; fi
trap 'rm -f -- "$STAGE_TMUX_SOCKET_PATH"; if [ "$created_socket_dir" -eq 1 ]; then rmdir "$socket_dir"; fi' EXIT
printf 'keep\\n' > "$STAGE_TMUX_SOCKET_PATH"
if cleanup_stale_stage_tmux_socket; then exit 20; fi
grep -Fqx keep "$STAGE_TMUX_SOCKET_PATH"`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    },
  );

  it('bounds transient systemd scope termination before declaring staging stopped', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
checks=0
systemd_scope_is_empty_or_gone() {
  checks=$((checks + 1))
  [ "$checks" -ge 3 ]
}
systemctl() { printf '%s\\n' "$*" >> /tmp/agent-studio-scope-test-$$; }
sleep() { :; }
stop_systemd_scope_bounded agent-studio-stage-candidate.scope
grep -Fq 'kill --kill-who=all --signal=TERM agent-studio-stage-candidate.scope' /tmp/agent-studio-scope-test-$$
rm -f /tmp/agent-studio-scope-test-$$`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('fails stage stop when a live required process is missing from captured identities', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=/tmp
RELEASE_LABEL=candidate
STAGE_RUNTIME=/tmp/stage-runtime
STAGE_REDIS_DIR=/tmp/stage-runtime/redis
STAGE_ENV_LOCAL=
STAGE_SESSION=stage-session
STAGE_TMUX_SOCKET=stage-socket
STAGE_SCOPE_UNIT=agent-studio-stage-candidate.scope
STAGE_ACTIVE=1
STAGE_PROCESS_PIDS=$$
STAGE_TMUX_SERVER_PID=$$
cleanup_stage_env() { return 0; }
run_as_clowder_in() {
  case "$*" in
    *list-panes*) printf '%s\n' "$$"; return 0 ;;
    *has-session*) return 1 ;;
  esac
  return 0
}
collect_stage_process_tree() { printf '%s\n' "$$"; }
capture_stage_process_identities() { :; }
stop_stage_scope() { return 0; }
safe_shutdown_stage_redis() { return 0; }
terminate_captured_stage_processes() { return 0; }
verify_stage_process_secret_gone() { return 0; }
stop_stage || true
test "$STAGE_ACTIVE" = 1`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('fails stage stop when a live scope launcher is missing from captured identities', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=/tmp
RELEASE_LABEL=candidate
STAGE_RUNTIME=/tmp/stage-runtime
STAGE_REDIS_DIR=/tmp/stage-runtime/redis
STAGE_ENV_LOCAL=
STAGE_SESSION=stage-session
STAGE_TMUX_SOCKET=stage-socket
STAGE_SCOPE_UNIT=agent-studio-stage-candidate.scope
STAGE_ACTIVE=1
STAGE_PROCESS_PIDS=
STAGE_TMUX_SERVER_PID=
STAGE_SCOPE_LAUNCHER_PID=$$
cleanup_stage_env() { return 0; }
run_as_clowder_in() { return 1; }
collect_stage_process_tree() { :; }
capture_stage_process_identities() { :; }
stop_stage_scope() { return 0; }
safe_shutdown_stage_redis() { return 0; }
terminate_captured_stage_processes() { return 0; }
verify_stage_process_secret_gone() { return 0; }
stop_stage || true
test "$STAGE_ACTIVE" = 1`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('reaps a terminated scope launcher after its PID identity is gone', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
sleep 300 &
STAGE_SCOPE_LAUNCHER_PID=$!
STAGE_PROCESS_IDENTITIES=$(capture_stage_process_identities "$STAGE_SCOPE_LAUNCHER_PID")
test -n "$STAGE_PROCESS_IDENTITIES"
terminate_captured_stage_processes
reap_stage_scope_launcher
! kill -0 "$STAGE_SCOPE_LAUNCHER_PID" 2>/dev/null`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it(
    'stops a real private tmux server, secret-bearing descendants, socket, and isolated listeners',
    { skip: process.platform === 'win32' ? 'Linux integration runs in CI and on the staging host' : false },
    async () => {
      const prerequisites = spawnSync('bash', ['-lc', 'command -v tmux && command -v ss && command -v python3'], {
        encoding: 'utf8',
      });
      assert.equal(prerequisites.status, 0, 'Linux release gate requires tmux, ss, and python3');
      const dir = await mkdtemp(join(tmpdir(), 'release-real-tmux-'));
      const root = bashPath(join(dir, 'root'));
      const runtime = `${root}/data/staging/candidate`;
      await mkdir(join(dir, 'root', 'data', 'staging', 'candidate', 'code'), { recursive: true });
      await mkdir(join(dir, 'root', 'data', 'staging', 'candidate', 'redis'), { recursive: true });
      try {
        const result = bash(
          `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(root)}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(runtime)}
STAGE_REDIS_DIR=${JSON.stringify(`${runtime}/redis`)}
STAGE_ENV_LOCAL=
STAGE_SESSION=stage-session
STAGE_TMUX_SOCKET=stage-socket-$$
STAGE_SCOPE_UNIT=agent-studio-stage-candidate.scope
diagnose_real_stage_test() {
  local status=$1 line=$2 identity port
  trap - ERR
  printf 'real-tmux failure line=%s status=%s active=%s launch_pending=%s\\n' \
    "$line" "$status" "\${STAGE_ACTIVE:-unset}" "\${STAGE_LAUNCH_PENDING:-unset}" >&2
  printf 'tmux_socket_path=%s exists=%s scope_gone=%s identities=%s\\n' \
    "\${STAGE_TMUX_SOCKET_PATH:-unset}" "$([ -n "\${STAGE_TMUX_SOCKET_PATH:-}" ] && [ -e "$STAGE_TMUX_SOCKET_PATH" ] && printf yes || printf no)" \
    "$(systemd_scope_is_empty_or_gone "$STAGE_SCOPE_UNIT" && printf yes || printf no)" \
    "$(printf '%s\\n' "\${STAGE_PROCESS_IDENTITIES:-}" | grep -Ec '^[0-9]+:[0-9]+$' || true)" >&2
  while IFS= read -r identity; do
    [ -n "$identity" ] || continue
    if captured_stage_identity_is_current "$identity"; then printf 'survivor=%s\\n' "$identity" >&2; fi
  done <<< "\${STAGE_PROCESS_IDENTITIES:-}"
  for port in 3103 3104 4110 6398; do
    if stage_port_is_listening "$port"; then printf 'listening_port=%s\\n' "$port" >&2; fi
  done
  if run_as_clowder_in "$ROOT" tmux -L "$STAGE_TMUX_SOCKET" has-session 2>/dev/null; then
    printf 'tmux_session_survived=yes\\n' >&2
  fi
  exit "$status"
}
trap 'diagnose_real_stage_test "$?" "$LINENO"' ERR
stop_stage_scope() { return 0; }
systemd_scope_is_empty_or_gone() { return 0; }
run_as_clowder_in() { local directory=$1; shift; (cd "$directory" && "$@"); }
export LUCCC_API_KEY=real-stage-secret
sleep 300 &
STAGE_SCOPE_LAUNCHER_PID=$!
launcher_pid=$STAGE_SCOPE_LAUNCHER_PID
trap 'kill "$launcher_pid" 2>/dev/null || true' EXIT
cat > "$STAGE_RUNTIME/reaping-stage-runner.sh" <<'SH'
#!/usr/bin/env bash
set -u
pids=''
cleanup() {
  trap - EXIT HUP INT TERM
  if [ -n "$pids" ]; then
    kill $pids 2>/dev/null || true
    wait $pids 2>/dev/null || true
  fi
}
trap 'cleanup; exit 0' EXIT HUP INT TERM
python3 -m http.server 3103 >/dev/null 2>&1 & pids="$pids $!"
python3 -m http.server 3104 >/dev/null 2>&1 & pids="$pids $!"
python3 -m http.server 4110 >/dev/null 2>&1 & pids="$pids $!"
wait
SH
chmod 0700 "$STAGE_RUNTIME/reaping-stage-runner.sh"
tmux -L "$STAGE_TMUX_SOCKET" new-session -d -s "$STAGE_SESSION" "$STAGE_RUNTIME/reaping-stage-runner.sh"
STAGE_ACTIVE=1
STAGE_TMUX_SERVER_PID=$(tmux -L "$STAGE_TMUX_SOCKET" display-message -p '#{pid}')
STAGE_TMUX_SOCKET_PATH=$(tmux -L "$STAGE_TMUX_SOCKET" display-message -p '#{socket_path}')
STAGE_PROCESS_PIDS=$(tmux -L "$STAGE_TMUX_SOCKET" list-panes -a -F '#{pane_pid}')
for _ in $(seq 1 30); do stage_port_is_listening 3103 && stage_port_is_listening 3104 && stage_port_is_listening 4110 && break; sleep 0.1; done
stage_port_is_listening 3103 && stage_port_is_listening 3104 && stage_port_is_listening 4110
stop_stage
test "$STAGE_ACTIVE" = 0
test -n "$STAGE_PROCESS_IDENTITIES"
identity_count=$(printf '%s\\n' "$STAGE_PROCESS_IDENTITIES" | grep -Ec '^[0-9]+:[0-9]+$')
test "$identity_count" -ge 6
printf '%s\\n' "$STAGE_PROCESS_IDENTITIES" | grep -Eq "^$STAGE_TMUX_SERVER_PID:"
printf '%s\\n' "$STAGE_PROCESS_IDENTITIES" | grep -Eq "^$launcher_pid:"
! kill -0 "$launcher_pid" 2>/dev/null
test ! -e "$STAGE_TMUX_SOCKET_PATH"
for port in 3103 3104 4110; do ! stage_port_is_listening "$port"; done`,
        );
        assert.equal(result.status, 0, result.stderr || result.stdout);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('removes staging env idempotently and wires cleanup into stop and signal paths', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    assert.match(safety, /cleanup_stage_env\(\)/);
    assert.match(orchestrator, /trap 'on_error[^']*' ERR/);
    assert.match(orchestrator, /trap 'on_signal 130 SIGINT' INT/);
    assert.match(orchestrator, /trap 'on_signal 143 SIGTERM' TERM/);
    assert.match(safety, /stop_stage\(\)[\s\S]*cleanup_stage_env/);

    const dir = await mkdtemp(join(tmpdir(), 'release-stage-env-'));
    const root = join(dir, 'root');
    const runtime = join(root, 'data', 'staging', 'candidate');
    const canonicalEnv = join(runtime, 'code', '.env.local');
    await mkdir(join(runtime, 'code'), { recursive: true });
    await writeFile(canonicalEnv, 'REDIS_PORT=6398\n', { mode: 0o600 });
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_ENV_LOCAL=${JSON.stringify(bashPath(canonicalEnv))}
cleanup_stage_env
cleanup_stage_env
test ! -e "$STAGE_ENV_LOCAL"`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never trusts inherited stage paths for cleanup or Redis authority', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-malicious-stage-env-'));
    const victim = join(dir, '.env.local');
    await writeFile(victim, 'KEEP=1\n');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=/trusted/root
RELEASE_LABEL=candidate
STAGE_RUNTIME=/attacker/runtime
STAGE_REDIS_DIR=/attacker/redis
STAGE_ENV_LOCAL=${JSON.stringify(bashPath(victim))}
cleanup_stage_env || true
test -e ${JSON.stringify(bashPath(victim))}`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses cleanup when the canonical staging code parent is replaced by a symlink', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-stage-parent-symlink-'));
    const root = join(dir, 'root');
    const runtime = join(root, 'data', 'staging', 'candidate');
    const outside = join(dir, 'outside');
    const victim = join(outside, '.env.local');
    await mkdir(runtime, { recursive: true });
    await mkdir(outside);
    await writeFile(victim, 'KEEP=1\n');
    await symlink(outside, join(runtime, 'code'), 'junction');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_ENV_LOCAL=${JSON.stringify(bashPath(join(runtime, 'code', '.env.local')))}
cleanup_stage_env`,
      );
      assert.notEqual(result.status, 0, 'symlinked staging parent must fail closed');
      assert.equal(await readFile(victim, 'utf8'), 'KEEP=1\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses cleanup when the staging ancestor itself is a symlink', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-stage-ancestor-symlink-'));
    const root = join(dir, 'root');
    const outsideStaging = join(dir, 'outside-staging');
    const runtime = join(root, 'data', 'staging', 'candidate');
    const victim = join(outsideStaging, 'candidate', 'code', '.env.local');
    await mkdir(join(root, 'data'), { recursive: true });
    await mkdir(join(outsideStaging, 'candidate', 'code'), { recursive: true });
    await writeFile(victim, 'KEEP=1\n');
    await symlink(outsideStaging, join(root, 'data', 'staging'), 'junction');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
RELEASE_LABEL=candidate
STAGE_RUNTIME=${JSON.stringify(bashPath(runtime))}
STAGE_ENV_LOCAL=${JSON.stringify(bashPath(victim))}
cleanup_stage_env`,
      );
      assert.notEqual(result.status, 0, 'symlinked staging ancestor must fail closed');
      assert.equal(await readFile(victim, 'utf8'), 'KEEP=1\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects non-regular entries in the mutable config authority', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-config-fifo-'));
    await mkdir(join(dir, '.agent-studio'));
    await writeFile(join(dir, '.env'), 'SAFE=1\n');
    const fifo = bash(`mkfifo ${JSON.stringify(bashPath(join(dir, '.agent-studio', 'blocked.fifo')))}`);
    assert.equal(fifo.status, 0, fifo.stderr || fifo.stdout);
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_release_config_authority ${JSON.stringify(bashPath(dir))}`,
      );
      assert.notEqual(result.status, 0, 'FIFO/socket/device entries must fail closed before copy or chown');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('accepts lowercase full SHAs but rejects wrong lengths, uppercase, dot labels, and traversal labels', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-input-validation-'));
    const good = 'a'.repeat(40);
    const old = 'b'.repeat(40);
    try {
      const valid = runOrchestrator([good, old, 'candidate'], dir);
      assert.notEqual(valid.status, 2, valid.stderr || valid.stdout);
      for (const args of [
        ['a'.repeat(39), old, 'candidate'],
        ['a'.repeat(41), old, 'candidate'],
        ['A'.repeat(40), old, 'candidate'],
        [good, old, '.'],
        [good, old, '..'],
        [good, old, '../escape'],
      ]) {
        const invalid = runOrchestrator(args, dir);
        assert.equal(invalid.status, 2, `${args.join(' ')}\n${invalid.stderr || invalid.stdout}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('marks rollback failed unless pointer, services, and both health endpoints recover', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    const rollback = safety.match(/rollback_release\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(rollback, 'rollback_release must be implemented in the safety library');
    assert.doesNotMatch(rollback, /systemctl[^\n]*\|\| true/);
    assert.doesNotMatch(rollback, /curl[^\n]*\|\| true/);
    assert.match(rollback, /verify_rollback_health/);
    assert.match(rollback, /ROLLBACK_FAILED/);
    assert.match(orchestrator, /rollback_release/);

    const dir = await mkdtemp(join(tmpdir(), 'release-rollback-health-'));
    const root = join(dir, 'root');
    const old = join(root, 'releases', 'old');
    const current = join(root, 'current');
    const fakeBin = join(dir, 'bin');
    await mkdir(old, { recursive: true });
    await mkdir(fakeBin, { recursive: true });
    await symlink(old, current, 'junction');
    await executable(
      join(fakeBin, 'systemctl'),
      '#!/usr/bin/env bash\n[[ "$1" == is-active && "$3" != clowder-ai-jd-auth.service ]]\n',
    );
    await executable(join(fakeBin, 'curl'), '#!/usr/bin/env bash\nexit 0\n');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}\nROOT=${JSON.stringify(bashPath(root))}\nOLD=${JSON.stringify(bashPath(old))}\nverify_rollback_health`,
        { PATH: `${bashPath(fakeBin)}:${process.env.PATH}` },
      );
      assert.notEqual(result.status, 0, 'inactive auth service must fail rollback verification');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'requires every listener PID to match the exact systemd cgroup path',
    { skip: process.platform === 'win32' ? 'Linux cgroup integration runs in CI and on the staging host' : false },
    () => {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
control=$(awk -F: '$1 == "0" { print $3 }' /proc/$$/cgroup)
sleep 5 & child=$!
ss() { printf 'LISTEN users:(("node",pid=%s,fd=1),("node",pid=%s,fd=2))\\n' "$$" "$child"; }
systemctl() { printf '%s\\n' "$control"; }
verify_listener_in_unit_cgroup 3004 clowder-ai-jd.service
systemctl() { printf '%s-evil.scope\\n' "$control"; }
if verify_listener_in_unit_cgroup 3004 clowder-ai-jd.service; then kill "$child"; exit 20; fi
kill "$child"
wait "$child" 2>/dev/null || true`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    },
  );

  it('requires an independently provisioned trusted gate and never bootstraps it from NEW', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    assert.match(orchestrator, /INDEPENDENT_GATE_MANIFEST/);
    assert.match(orchestrator, /verify_preprovisioned_trusted_gate/);
    assert.doesNotMatch(orchestrator, /install[^\n]*\$NEW\/scripts\/verify-production-release/);
    assert.doesNotMatch(orchestrator, /sha256sum[\s\S]{0,120}\$NEW\/scripts\/verify-production-release/);
    assert.doesNotMatch(orchestrator, /mkdir[^\n]*TRUSTED_GATE_DIR/);
  });

  it('runs the trusted pre-secret gate on staged code before reading or injecting LUCCC_API_KEY', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    assert.doesNotMatch(orchestrator, /STAGE_SECRET_PROBE_ONLY/);
    const injectionCalls = [...orchestrator.matchAll(/^inject_stage_secret_from_process$/gm)];
    assert.equal(injectionCalls.length, 1, 'the production secret must be read exactly once');
    const stagingStart = orchestrator.indexOf('write_status STAGING');
    const stageBuild = orchestrator.indexOf('pnpm --filter @agent-studio/web build', stagingStart);
    const stageLaunch = orchestrator.indexOf('launch_stage_scope', stageBuild);
    assert.ok(stageBuild >= 0 && stageLaunch > stageBuild, 'staging build and launch must exist in order');
    const preLaunch = orchestrator.slice(stageBuild, stageLaunch);
    const gateIndex = preLaunch.indexOf('--phase pre-secret');
    const secretIndex = preLaunch.indexOf('inject_stage_secret_from_process');
    assert.ok(gateIndex >= 0, 'trusted pre-secret gate must run after the staged build');
    assert.ok(secretIndex > gateIndex, 'candidate code must be trusted before the production API key is read');
    assert.match(preLaunch, /--candidate "\$STAGE_CODE"/);
    assert.match(preLaunch, /STAGE_TRUST_VERIFIED=1/);
    assert.match(orchestrator, /launch_stage_scope\(\)[\s\S]*?\[ "\$\{STAGE_TRUST_VERIFIED:-0\}" -eq 1 \]/);
    const injectionBody = orchestrator.match(/inject_stage_secret_from_process\(\) \{([\s\S]*?)\n\}/)?.[1];
    assert.ok(injectionBody, 'secret injection helper must exist');
    assert.match(injectionBody, /^\s*local production_pid entry\s*\n\s*\[ "\$\{STAGE_TRUST_VERIFIED:-0\}" -eq 1 \]/);
    assert.ok(
      injectionCalls[0].index > orchestrator.indexOf('STAGE_TRUST_VERIFIED=1', gateIndex + stagingStart),
      'the only production secret read must follow the trusted pre-secret verdict',
    );
  });

  it('runs a trusted pre-build gate before candidate commands and keeps production config out of builds', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const checkout = orchestrator.indexOf('git checkout --detach "$TARGET_SHA"');
    const preBuildGates = [...orchestrator.matchAll(/--phase pre-build/g)].map(({ index }) => index);
    const mainBuild = orchestrator.indexOf('\nrun_candidate_build_scope\n', checkout);
    const stageCopy = orchestrator.indexOf('cp -a --reflink=auto "$NEW/." "$STAGE_CODE/"');
    const stageBuild = orchestrator.indexOf(
      'pnpm --filter @agent-studio/web build',
      orchestrator.indexOf('write_status STAGING'),
    );
    const configCopy = orchestrator.indexOf('safe_copy_file_atomically "$CONFIG_SOURCE/.env"');
    const preSecretGate = orchestrator.indexOf('--phase pre-secret');

    assert.equal(preBuildGates.length, 4, 'checkout and both builds must be bracketed by four trusted gates');
    const [sourceGate, postMainGate, preStageGate, postStageGate] = preBuildGates;
    assert.ok(checkout >= 0 && sourceGate > checkout, 'pre-build gate must inspect the exact checkout');
    assert.ok(mainBuild > sourceGate, 'no candidate build may run before the trusted pre-build verdict');
    assert.ok(postMainGate > mainBuild && postMainGate < stageCopy, 'main build output must be rechecked before copy');
    assert.ok(preStageGate > stageCopy && preStageGate < stageBuild, 'staged code must be checked before Next build');
    assert.ok(postStageGate > stageBuild && postStageGate < configCopy, 'Next build output must be rechecked');
    assert.ok(stageBuild > mainBuild, 'the isolated web build must follow the main build');
    assert.ok(configCopy > stageBuild, 'production config must remain absent through every candidate build');
    assert.ok(preSecretGate > configCopy, 'the pre-secret gate must verify the final config refresh');

    const beforeBuild = orchestrator.slice(checkout, mainBuild);
    assert.doesNotMatch(beforeBuild, /(?:cp|safe_copy|safe_sync)[^\n]*\$CONFIG_SOURCE/);
    const throughStageBuild = orchestrator.slice(
      mainBuild,
      stageBuild + 'pnpm --filter @agent-studio/web build'.length,
    );
    assert.doesNotMatch(throughStageBuild, /(?:cp|safe_copy|safe_sync)[^\n]*\$CONFIG_SOURCE/);
  });

  it('prebuilds better-sqlite3 with the pinned production Node and makes immutable startup read-only', async () => {
    const [orchestrator, startDev] = await Promise.all([
      readFile(orchestratorUrl, 'utf8'),
      readFile(new URL('./start-dev.sh', import.meta.url), 'utf8'),
    ]);
    const buildScope = orchestrator.match(/run_candidate_build_scope\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    const install = buildScope.indexOf('pnpm install --frozen-lockfile');
    const rebuild = buildScope.indexOf('pnpm --filter @agent-studio/api rebuild better-sqlite3');
    const load = buildScope.indexOf('require(\\"better-sqlite3\\")');
    const apiBuild = buildScope.indexOf('pnpm --filter @agent-studio/api build');
    assert.ok(install >= 0 && rebuild > install, 'native rebuild must happen after frozen install');
    assert.ok(load > rebuild && apiBuild > load, 'native load must pass before package builds');
    const guard = startDev.match(/ensure_api_native_addons\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    assert.match(guard, /AGENT_STUDIO_IMMUTABLE_RELEASE/);
    assert.match(guard, /immutable release.*refusing.*rebuild/i);
    const immutableBranch = guard.indexOf('AGENT_STUDIO_IMMUTABLE_RELEASE');
    assert.ok(immutableBranch >= 0 && immutableBranch < guard.indexOf('pnpm -C "$PROJECT_DIR/packages/api" rebuild'));
  });

  it('executes the native addon probe after the outer Bash command string is parsed', async () => {
    const orchestrator = (await readFile(orchestratorUrl, 'utf8')).replaceAll('\r', '');
    const buildScope = orchestrator.match(/run_candidate_build_scope\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    assert.notEqual(buildScope, '');

    const dir = await mkdtemp(join(tmpdir(), 'release-native-probe-quote-'));
    const apiDir = join(dir, 'packages', 'api');
    const moduleDir = join(apiDir, 'node_modules', 'better-sqlite3');
    const captured = join(dir, 'captured-build-scope.sh');
    await mkdir(moduleDir, { recursive: true });
    await writeFile(
      join(moduleDir, 'index.js'),
      "module.exports = class Database { constructor(path) { if (path !== ':memory:') throw new Error(path); } close() {} };\n",
    );

    try {
      const result = bash(`${buildScope}
CANDIDATE_SOURCE_TRUST_VERIFIED=1
RELEASE_LABEL=test
NEW=${JSON.stringify(bashPath(dir))}
NODE_BIN=/unused
NODE_VERSION=v22.23.1
systemctl() { printf 'not-found\\n'; }
systemd_scope_is_empty_or_gone() { return 0; }
timeout() {
  while [ "$#" -gt 0 ]; do
    if [ "$1" = -c ]; then printf '%s\\n' "$2" > ${JSON.stringify(bashPath(captured))}; return 0; fi
    shift
  done
  return 1
}
run_candidate_build_scope
probe=$(grep -F 'node -e' ${JSON.stringify(bashPath(captured))})
cd ${JSON.stringify(bashPath(dir))}
eval "$probe"
`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'rejects writable or symlinked production-root ancestry before controlled paths are used',
    { skip: process.platform === 'win32' ? 'Linux ownership and lstat integration runs in CI' : false },
    async () => {
      const safetyPath = bashPath(fileURLToPath(safetyUrl));
      const dir = await mkdtemp(join(tmpdir(), 'release-root-ancestry-'));
      const safeRoot = join(dir, 'authority', 'root');
      const data = join(safeRoot, 'data');
      await mkdir(data, { recursive: true });
      try {
        const defaultBoundary = bash(`source ${JSON.stringify(safetyPath)}; assert_owned_no_symlink_ancestry /usr 0`);
        assert.equal(defaultBoundary.status, 0, defaultBoundary.stderr || defaultBoundary.stdout);

        await chmod(dir, 0o700);
        await chmod(join(dir, 'authority'), 0o700);
        await chmod(safeRoot, 0o700);
        await chmod(data, 0o700);
        const uid = process.getuid();
        const valid = bash(
          `source ${JSON.stringify(safetyPath)}; assert_owned_no_symlink_ancestry ${JSON.stringify(bashPath(data))} ${uid} ${JSON.stringify(bashPath(dir))}`,
        );
        assert.equal(valid.status, 0, valid.stderr || valid.stdout);

        await chmod(join(dir, 'authority'), 0o720);
        const writable = bash(
          `source ${JSON.stringify(safetyPath)}; assert_owned_no_symlink_ancestry ${JSON.stringify(bashPath(data))} ${uid} ${JSON.stringify(bashPath(dir))}`,
        );
        assert.notEqual(writable.status, 0, 'a group-writable ancestor must fail closed');
        await chmod(join(dir, 'authority'), 0o700);

        const realData = join(safeRoot, 'real-data');
        await mkdir(realData);
        await chmod(realData, 0o700);
        await rm(data, { recursive: true });
        await symlink(realData, data, 'dir');
        const linked = bash(
          `source ${JSON.stringify(safetyPath)}; assert_owned_no_symlink_ancestry ${JSON.stringify(bashPath(data))} ${uid} ${JSON.stringify(bashPath(dir))}`,
        );
        assert.notEqual(linked.status, 0, 'a symlinked authority component must fail closed');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('bootstraps production-root ancestry before trusted bundle reads and lock creation', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const firstGate = orchestrator.indexOf('bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/data"');
    const deployGate = orchestrator.indexOf('bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/deploy-scripts"');
    const releaseGate = orchestrator.indexOf('bootstrap_assert_root_owned_no_symlink_ancestry "$ROOT/release-gates"');
    assert.ok(firstGate >= 0, 'entrypoint bootstrap ancestry gate must exist');
    assert.ok(deployGate > firstGate, 'deploy-scripts ancestry must be established before trusted bundle reads');
    assert.ok(releaseGate > deployGate, 'release-gates ancestry must be established before trusted gate reads');
    assert.ok(firstGate < orchestrator.indexOf('SCRIPT_DIR='), 'ancestry must be trusted before deploy bundle paths');
    assert.ok(deployGate < orchestrator.indexOf('SCRIPT_DIR='), 'deploy authority must be trusted before script paths');
    assert.ok(releaseGate < orchestrator.indexOf('SCRIPT_DIR='), 'gate authority must be trusted before script paths');
    assert.ok(
      firstGate < orchestrator.indexOf('source "$SAFETY_LIB"'),
      'ancestry must be trusted before sourcing helpers',
    );
    assert.ok(
      firstGate < orchestrator.indexOf('acquire_release_lock'),
      'ancestry must be trusted before opening the lock',
    );

    const rollback = orchestrator.match(/install_root_text_atomically "\$ROLLBACK_SCRIPT"[\s\S]*?^EOF$/m)?.[0] ?? '';
    assert.match(rollback, /bootstrap_assert_root_owned_no_symlink_ancestry "\\\$ROOT\/data"/);
    assert.match(rollback, /bootstrap_assert_root_owned_no_symlink_ancestry "\\\$ROOT\/deploy-scripts"/);
    assert.ok(
      rollback.indexOf('bootstrap_assert_root_owned_no_symlink_ancestry "\\$ROOT/data"') <
        rollback.indexOf('source "$SAFETY_LIB"'),
      'rollback must establish ancestry before sourcing trusted helpers',
    );
    assert.ok(
      rollback.indexOf('bootstrap_assert_root_owned_no_symlink_ancestry "\\$ROOT/deploy-scripts"') <
        rollback.indexOf('source "$SAFETY_LIB"'),
      'rollback must establish deploy authority before sourcing trusted helpers',
    );
  });

  it('rejects a tampered or symlinked independently provisioned trusted gate', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-trusted-gate-tamper-'));
    const gateDir = join(dir, 'gate');
    const manifest = join(dir, 'SHA256SUMS');
    const names = [
      'verify-production-release.mjs',
      'materialize-release-skills.mjs',
      'production-release-contract.json',
    ];
    await mkdir(gateDir);
    for (const name of names) await writeFile(join(gateDir, name), `${name}\n`);
    const createManifest = bash(
      `cd ${JSON.stringify(bashPath(gateDir))} && sha256sum ${names.join(' ')} | sed 's/ \\*/  /' > ${JSON.stringify(bashPath(manifest))}`,
    );
    assert.equal(createManifest.status, 0, createManifest.stderr || createManifest.stdout);
    const harness = `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_root_safe_directory() { [ -d "$1" ] && [ ! -L "$1" ]; }
assert_root_readonly_file() { [ -f "$1" ] && [ ! -L "$1" ]; }
TRUSTED_GATE_DIR=${JSON.stringify(bashPath(gateDir))}
INDEPENDENT_GATE_MANIFEST=${JSON.stringify(bashPath(manifest))}`;
    try {
      const valid = bash(`${harness}\nverify_preprovisioned_trusted_gate`);
      assert.equal(valid.status, 0, valid.stderr || valid.stdout);
      await writeFile(join(gateDir, names[0]), 'tampered\n');
      const tampered = bash(`${harness}\nverify_preprovisioned_trusted_gate`);
      assert.notEqual(tampered.status, 0, 'hash tampering must fail closed');
      await rm(join(gateDir, names[0]));
      await symlink(join(gateDir, names[1]), join(gateDir, names[0]));
      const linked = bash(`${harness}\nverify_preprovisioned_trusted_gate`);
      assert.notEqual(linked.status, 0, 'symlinked trusted gate file must fail closed');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('injects LUCCC_API_KEY only through process environment and forbids disk or log leakage', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    assert.match(orchestrator, /inject_stage_secret_from_process/);
    assert.doesNotMatch(orchestrator, /--preserve-env=LUCCC_API_KEY/);
    assert.match(orchestrator, /printf '%s\\n' "\$LUCCC_API_KEY" \|[\s\S]*systemd-run --scope --collect/);
    assert.doesNotMatch(orchestrator, /systemd-run --scope --pipe/);
    assert.match(orchestrator, /verify_controlled_secret_absence/);
    assert.match(orchestrator, /verify_stage_process_secret_gone/);
    const stageEnv = orchestrator.match(
      /write_clowder_text_atomically "\$STAGE_ENV_LOCAL"[^\n]* <<EOF\n([\s\S]*?)\nEOF/,
    )?.[1];
    const stageRunner = orchestrator.match(
      /write_clowder_text_atomically "\$STAGE_RUNNER"[^\n]* <<EOF\n([\s\S]*?)\nEOF/,
    )?.[1];
    assert.ok(stageEnv, 'staging env heredoc must exist');
    assert.ok(stageRunner, 'staging runner heredoc must exist');
    assert.doesNotMatch(stageEnv, /LUCCC_API_KEY=/);
    assert.doesNotMatch(stageRunner, /LUCCC_API_KEY=/);
    assert.doesNotMatch(safety, /grep[^\n]*"\$secret_value"/);
    assert.match(safety, /verify_no_luccc_api_key_assignments/);
    assert.match(orchestrator, /verify_controlled_secret_absence/);

    const dir = await mkdtemp(join(tmpdir(), 'release-secret-env-'));
    await writeFile(join(dir, '.env'), 'LUCCC_API_KEY=must-not-be-on-disk\n');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
verify_no_luccc_api_key_assignments ${JSON.stringify(bashPath(dir))}`,
      );
      assert.notEqual(result.status, 0, 'a controlled .env assignment must be rejected');

      await writeFile(join(dir, '.env'), 'OTHER=hidden-stage-secret\n');
      const hiddenValue = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
export LUCCC_API_KEY=hidden-stage-secret
verify_controlled_secret_absence ${JSON.stringify(bashPath(dir))}`,
      );
      assert.notEqual(hiddenValue.status, 0, 'the secret value under another key must be rejected');

      const runner = join(dir, 'stage-runner.sh');
      const log = join(dir, 'stage.log');
      await writeFile(join(dir, '.env'), 'SAFE=1\n');
      await writeFile(runner, 'echo safe\n');
      await writeFile(log, 'hidden-stage-secret\n');
      const leakedLog = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
export LUCCC_API_KEY=hidden-stage-secret
STAGE_RUNNER=${JSON.stringify(bashPath(runner))}
STAGE_LOG=${JSON.stringify(bashPath(log))}
verify_controlled_secret_absence ${JSON.stringify(bashPath(dir))}`,
      );
      assert.notEqual(leakedLog.status, 0, 'the secret value in the staging log must be rejected');

      await writeFile(log, 'safe log\n');
      await writeFile(runner, 'LUCCC_API_KEY=forbidden\n');
      const leakedRunner = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
export LUCCC_API_KEY=hidden-stage-secret
STAGE_RUNNER=${JSON.stringify(bashPath(runner))}
STAGE_LOG=${JSON.stringify(bashPath(log))}
verify_controlled_secret_absence ${JSON.stringify(bashPath(dir))}`,
      );
      assert.notEqual(leakedRunner.status, 0, 'an assignment in the staging runner must be rejected');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses scope-compatible inherited stdin while keeping the staging secret out of the command line', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const launch = orchestrator
      .match(/launch_stage_scope\(\) \{[\s\S]*?\n\}\n\nrun_candidate_build_scope\(\)/)?.[0]
      ?.replace(/\n\nrun_candidate_build_scope\(\)[\s\S]*$/, '');
    assert.ok(launch, 'launch_stage_scope must be extractable');
    const dir = await mkdtemp(join(tmpdir(), 'release-stage-secret-pipe-'));
    const args = join(dir, 'args');
    const stdin = join(dir, 'stdin');
    try {
      const result = bash(`${launch}
CAPTURE_ARGS=${JSON.stringify(bashPath(args))}
CAPTURE_STDIN=${JSON.stringify(bashPath(stdin))}
systemd-run() {
  printf '%s\\n' "$@" > "$CAPTURE_ARGS"
  cat > "$CAPTURE_STDIN"
  sleep 1
}
systemctl() {
  case "$*" in
    *'--property LoadState --value'*) printf 'not-found\\n' ;;
    *'is-active --quiet'*) return 0 ;;
    *) return 0 ;;
  esac
}
run_as_clowder_in() { return 0; }
STAGE_TRUST_VERIFIED=1
RELEASE_LABEL=test-stage
STAGE_TMUX_SOCKET=test-socket
STAGE_SESSION=test-session
STAGE_CODE=/safe/stage/code
STAGE_RUNNER=/safe/stage/run-stage.sh
ROOT=/safe/root
LUCCC_API_KEY=hidden-stage-secret
launch_stage_scope
wait "$STAGE_SCOPE_LAUNCHER_PID" || true
! grep -F 'hidden-stage-secret' "$CAPTURE_ARGS"
grep -Fx 'hidden-stage-secret' "$CAPTURE_STDIN"
test "$STAGE_ACTIVE" = 1
test "$STAGE_LAUNCH_PENDING" = 0`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes an empty stage completion marker required by the full trusted gate', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    assert.match(orchestrator, /write_clowder_text_atomically "\$NEW\/\.stage-complete" 0644 "\$NEW" <\/dev\/null/);
    assert.doesNotMatch(orchestrator, /stage_complete_utc=.*\.stage-complete/);
  });

  it('fails closed on Redis SCAN or semantic value-read errors without publishing a digest', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const functionMatch = orchestrator.match(/snapshot_core_redis_state\(\) \{[\s\S]*?\n\}\n\ntest "\$\(redis-cli/);
    assert.ok(functionMatch, 'snapshot_core_redis_state must be extractable for a fake Redis regression');
    const snapshotFunction = functionMatch[0].replace(/\n\ntest "\$\(redis-cli[\s\S]*$/, '');
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-snapshot-'));
    const scanDestination = join(dir, 'scan-failure');
    const valueReadDestination = join(dir, 'value-read-failure');
    try {
      const scanFailure = bash(`${snapshotFunction}
redis-cli() {
  case "$*" in
    *--scan*) printf 'partial-key\\n'; return 42 ;;
    *' TYPE '*) printf 'hash\\n'; return 0 ;;
    *' HGETALL '*) printf '{"field":"value"}\\n'; return 0 ;;
  esac
}
if snapshot_core_redis_state ${JSON.stringify(bashPath(scanDestination))}; then exit 20; fi
test ! -e ${JSON.stringify(bashPath(join(scanDestination, 'threads.sha256')))}`);
      assert.equal(scanFailure.status, 0, scanFailure.stderr || scanFailure.stdout);

      const valueReadFailure = bash(`${snapshotFunction}
redis-cli() {
  case "$*" in
    *--scan*) printf 'one-key\\n'; return 0 ;;
    *' TYPE '*) printf 'hash\\n'; return 0 ;;
    *' HGETALL '*) printf '{"field":"partial-value"}\\n'; return 43 ;;
  esac
}
NODE_BIN=$(dirname "$(command -v node)")
if snapshot_core_redis_state ${JSON.stringify(bashPath(valueReadDestination))}; then exit 21; fi
test ! -e ${JSON.stringify(bashPath(join(valueReadDestination, 'threads.sha256')))}`);
      assert.equal(valueReadFailure.status, 0, valueReadFailure.stderr || valueReadFailure.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('hashes Redis logical values so hash field order changes across restart do not trip the guard', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const functionMatch = orchestrator.match(/snapshot_core_redis_state\(\) \{[\s\S]*?\n\}\n\ntest "\$\(redis-cli/);
    assert.ok(functionMatch, 'snapshot_core_redis_state must be extractable for a fake Redis regression');
    const snapshotFunction = functionMatch[0].replace(/\n\ntest "\$\(redis-cli[\s\S]*$/, '');
    assert.doesNotMatch(snapshotFunction, /\bDUMP\b/, 'raw DUMP bytes are unstable across Redis restarts');
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-semantic-snapshot-'));
    const before = join(dir, 'before');
    const after = join(dir, 'after');
    try {
      const result = bash(`${snapshotFunction}
redis-cli() {
  case "$*" in
    *--scan*) printf 'logical-hash-key\\n' ;;
    *' TYPE '*) printf 'hash\\n' ;;
    *' HGETALL '*)
      if [ "$HASH_ORDER" = ab ]; then
        printf '{"field-a":"value-a","field-b":"value-b"}\\n'
      else
        printf '{"field-b":"value-b","field-a":"value-a"}\\n'
      fi
      ;;
    *) return 44 ;;
  esac
}
NODE_BIN=$(dirname "$(command -v node)")
HASH_ORDER=ab snapshot_core_redis_state ${JSON.stringify(bashPath(before))}
HASH_ORDER=ba snapshot_core_redis_state ${JSON.stringify(bashPath(after))}
for before_digest in ${JSON.stringify(bashPath(before))}/*.sha256; do
  label=$(basename "$before_digest")
  cmp "$before_digest" ${JSON.stringify(`${bashPath(after)}/$label`)}
done`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when redis-cli JSON contains invalid UTF-8 instead of hashing replacement characters', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const functionMatch = orchestrator.match(/snapshot_core_redis_state\(\) \{[\s\S]*?\n\}\n\ntest "\$\(redis-cli/);
    assert.ok(functionMatch, 'snapshot_core_redis_state must be extractable for a fake Redis regression');
    const snapshotFunction = functionMatch[0].replace(/\n\ntest "\$\(redis-cli[\s\S]*$/, '');
    const dir = await mkdtemp(join(tmpdir(), 'release-redis-invalid-utf8-'));
    try {
      const result = bash(`${snapshotFunction}
redis-cli() {
  case "$*" in
    *--scan*) printf 'binary-key\\n' ;;
    *' TYPE '*) printf 'string\\n' ;;
    *' GET '*) printf '%s' '"\\\\u0000'; printf '\\377'; printf '%s\\n' 'A"' ;;
    *) return 44 ;;
  esac
}
NODE_BIN=$(dirname "$(command -v node)")
if snapshot_core_redis_state ${JSON.stringify(bashPath(dir))}; then exit 20; fi
test ! -e ${JSON.stringify(bashPath(join(dir, 'threads.sha256')))}`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('verifies stopped staging processes by captured identity rather than raw PID existence', async () => {
    const safety = await readFile(safetyUrl, 'utf8');
    const verifier = safety.match(/verify_stage_process_secret_gone\(\) \{[\s\S]*?\n\}/)?.[0];
    const capture = safety.match(/capture_stage_process_identities\(\) \{[\s\S]*?\n\}/)?.[0];
    const identityCheck = safety.match(/captured_stage_identity_is_current\(\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(verifier, 'stage process verifier must exist');
    assert.ok(capture, 'stage process identity capture must exist');
    assert.ok(identityCheck, 'stage process identity check must exist');
    assert.match(verifier, /STAGE_PROCESS_IDENTITIES/);
    assert.doesNotMatch(verifier, /STAGE_PROCESS_PIDS/);
    assert.doesNotMatch(verifier, /STAGE_TMUX_SERVER_PID[^\n]*\/proc/);
    assert.match(safety, /captured_stage_identity_is_current\(\)[\s\S]*process_state[\s\S]*!= Z/);

    const direct = bash(`${capture}\n${identityCheck}
captured=$(capture_stage_process_identities "$$")
test -n "$captured"
captured_stage_identity_is_current "$captured"
! captured_stage_identity_is_current "\${captured%%:*}:0"`);
    assert.equal(direct.status, 0, direct.stderr || direct.stdout);
  });

  it('pins the safety library to the independently hashed root-owned deploy bundle', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    assert.doesNotMatch(orchestrator, /AGENT_STUDIO_RELEASE_SAFETY_LIB/);
    assert.match(orchestrator, /INDEPENDENT_DEPLOY_MANIFEST/);
    assert.match(orchestrator, /verify_preprovisioned_deploy_bundle/);
    assert.match(orchestrator, /production-release-safety\.sh/);
    const sourceIndex = orchestrator.indexOf('source "$SAFETY_LIB"');
    const manifestCountIndex = orchestrator.indexOf('wc -l < "$INDEPENDENT_DEPLOY_MANIFEST"');
    const safetyManifestIndex = orchestrator.indexOf('lib/production-release-safety\\.sh');
    assert.ok(sourceIndex >= 0);
    assert.ok(manifestCountIndex >= 0 && manifestCountIndex < sourceIndex);
    assert.ok(safetyManifestIndex >= 0 && safetyManifestIndex < sourceIndex);
  });

  it('rejects a missing-entry or symlinked independently hashed deploy bundle', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-deploy-bundle-tamper-'));
    const deployDir = join(dir, 'deploy');
    const libDir = join(deployDir, 'lib');
    const script = join(deployDir, 'production-release-orchestrator.sh');
    const safety = join(libDir, 'production-release-safety.sh');
    const manifest = join(dir, 'SHA256SUMS');
    await mkdir(libDir, { recursive: true });
    await writeFile(script, '#!/bin/sh\n');
    await writeFile(safety, 'safe\n');
    const makeManifest = () =>
      bash(
        `cd ${JSON.stringify(bashPath(deployDir))} && sha256sum production-release-orchestrator.sh lib/production-release-safety.sh | sed 's/ \\*/  /' > ${JSON.stringify(bashPath(manifest))}`,
      );
    assert.equal(makeManifest().status, 0);
    const harness = `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_root_safe_directory() { [ -d "$1" ] && [ ! -L "$1" ]; }
assert_root_readonly_file() { [ -f "$1" ] && [ ! -L "$1" ]; }
stat() { case "$*" in *production-release-orchestrator.sh*) printf '555:root:root\\n' ;; *) command stat "$@" ;; esac; }
TRUSTED_DEPLOY_DIR=${JSON.stringify(bashPath(deployDir))}
INDEPENDENT_DEPLOY_MANIFEST=${JSON.stringify(bashPath(manifest))}`;
    try {
      const valid = bash(`${harness}\nverify_preprovisioned_deploy_bundle`);
      assert.equal(valid.status, 0, valid.stderr || valid.stdout);
      const missing = bash(
        `sed -i '/lib\\/production-release-safety/d' ${JSON.stringify(bashPath(manifest))}
${harness}
verify_preprovisioned_deploy_bundle`,
      );
      assert.notEqual(missing.status, 0, 'manifest with no safety entry must fail closed');
      assert.equal(makeManifest().status, 0);
      await rm(safety);
      await symlink(script, safety);
      const linked = bash(`${harness}\nverify_preprovisioned_deploy_bundle`);
      assert.notEqual(linked.status, 0, 'symlinked safety library must fail closed');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('renders a syntactically valid rollback with lock, stale guard, and failure traps', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const match = orchestrator.match(
      /install_root_text_atomically "\$ROLLBACK_SCRIPT" 0700 700 <<EOF\n([\s\S]*?)\nEOF/,
    );
    assert.ok(match, 'rollback heredoc must remain extractable for independent validation');
    const dir = await mkdtemp(join(tmpdir(), 'release-rendered-rollback-'));
    const output = join(dir, 'rollback.sh');
    const root = bashPath(join(dir, 'root'));
    const values = `ROOT=${JSON.stringify(root)}
OLD=${JSON.stringify(`${root}/old`)}
NEW=${JSON.stringify(`${root}/new`)}
EXPECTED_OLD_SHA=${'1'.repeat(40)}
TARGET_SHA=${'2'.repeat(40)}
RELEASE_STATUS=${JSON.stringify(`${root}/status`)}
RELEASE_LOCK_FILE=${JSON.stringify(`${root}/deploy-scripts/release.lock`)}
PERSISTENT_CONFIG_ROOT=${JSON.stringify(`${root}/persistent`)}
PERSISTENT_BIND_MAIN=${JSON.stringify(`${root}/main.conf`)}
PERSISTENT_BIND_AUTH=${JSON.stringify(`${root}/auth.conf`)}
PERSISTENT_WRITES_ROOT=${JSON.stringify(`${root}/runtime`)}
NODE_BIN=${JSON.stringify(`${root}/node/bin`)}
PERSISTENT_LOG_BIND_MAIN=${JSON.stringify(`${root}/logs.conf`)}
PERSISTENT_VENDOR_BIND_MAIN=${JSON.stringify(`${root}/vendor.conf`)}
OLD_SYSTEMD_MAIN_UNIT=${JSON.stringify(`${root}/clowder-ai-jd.service`)}
OLD_SYSTEMD_AUTH_UNIT=${JSON.stringify(`${root}/clowder-ai-jd-auth.service`)}
GROK_ENV_FILE=${JSON.stringify(`${root}/25-grok.conf`)}
RUNTIME_ENV_FILE=${JSON.stringify(`${root}/30-runtime.conf`)}
OLD_SYSTEMD_BACKUP_DIR=${JSON.stringify(`${root}/old-systemd-manifest`)}
PERSISTENT_STATE_BACKUP=${JSON.stringify(`${root}/persistent.backup`)}
PERSISTENT_MIGRATION_PHASE_FILE=${JSON.stringify(`${root}/phase`)}
PERSISTENT_MIGRATION_FOLLOWUP_FILE=${JSON.stringify(`${root}/followup`)}
CLOWDER_UID=1000
CLOWDER_GID=1000
TRUSTED_DEPLOY_DIR=${JSON.stringify(`${root}/trusted`)}
INDEPENDENT_DEPLOY_MANIFEST=${JSON.stringify(`${root}/trusted/SHA256SUMS`)}
SAFETY_LIB=${JSON.stringify(`${root}/trusted/lib/production-release-safety.sh`)}`;
    try {
      const rendered = bash(`${values}
cat > ${JSON.stringify(bashPath(output))} <<EOF
${match[1]}
EOF
bash -n ${JSON.stringify(bashPath(output))}`);
      assert.equal(rendered.status, 0, rendered.stderr || rendered.stdout);
      const script = await readFile(output, 'utf8');
      assert.match(script, /ROLLBACK_LOCK_ACQUIRED=0/);
      assert.match(script, /acquire_release_lock "\$RELEASE_LOCK_FILE" "\$ROOT\/deploy-scripts" 0/);
      assert.match(script, /trap 'rollback_script_abort \$\? preflight' ERR/);
      assert.match(script, /trap 'rollback_script_abort 130 SIGINT' INT/);
      assert.match(script, /trap 'rollback_script_abort 143 SIGTERM' TERM/);
      assert.match(script, /git -c safe\.directory=\$OLD -C "\$OLD" rev-parse HEAD/);
      assert.match(script, /assert_immutable_release_tree "\$OLD"/);
      assert.match(script, /if ! assert_immutable_release_tree "\$NEW"; then/);
      assert.match(script, /continuing toward verified OLD/);
      assert.match(script, /rollback_script_abort 1 stale_guard/);
      const abortFunction = script.match(/rollback_script_abort\(\) \{[\s\S]*?^\}/m)?.[0];
      assert.ok(abortFunction);
      assert.doesNotMatch(abortFunction, /release_lock/);
      const status = join(dir, 'rollback-status');
      const stale = bash(`${abortFunction}
ROOT=${JSON.stringify(root)}
RELEASE_STATUS=${JSON.stringify(bashPath(status))}
ROLLBACK_LOCK_ACQUIRED=1
write_status() { printf '%s\\n' "$*" > "$RELEASE_STATUS"; }
release_lock() { :; }
readlink() { printf '%s\\n' /unexpected/release; }
rollback_script_abort 1 stale_guard`);
      assert.equal(stale.status, 1, stale.stderr || stale.stdout);
      assert.match(await readFile(status, 'utf8'), /ROLLBACK_FAILED phase=stale_guard/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('propagates SIGINT and SIGTERM as nonzero failures through rollback', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    assert.match(orchestrator, /trap 'on_signal 130 SIGINT' INT/);
    assert.match(orchestrator, /trap 'on_signal 143 SIGTERM' TERM/);
    assert.match(orchestrator, /on_error\(\)[\s\S]*local exit_code=\$1/);
    assert.match(orchestrator, /on_signal\(\)[\s\S]*on_error "\$exit_code" "\$signal_name"/);
    const onError = orchestrator.match(/on_error\(\) \{[\s\S]*?^\}/m)?.[0];
    const onSignal = orchestrator.match(/on_signal\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(onError && onSignal);
    for (const [code, signal] of [
      [130, 'SIGINT'],
      [143, 'SIGTERM'],
    ]) {
      const result = bash(`${onError}
${onSignal}
CUTOVER_STARTED=1
ROLLBACK_DONE=0
cleanup_stage_env() { return 0; }
rollback_release() { ROLLBACK_DONE=1; return 0; }
cleanup_cutover_temps() { return 0; }
final_secret_scan_after_cleanup() { return 0; }
release_lock() { return 0; }
on_signal ${code} ${signal}`);
      assert.equal(result.status, code, `${signal} must remain nonzero after successful rollback`);
    }
  });

  it('preflights both systemd drop-in directories before stopping production services', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const preflightIndex = orchestrator.indexOf('preflight_systemd_dropin_dirs');
    const stopIndex = orchestrator.indexOf('systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service');
    assert.ok(preflightIndex >= 0, 'drop-in preflight must exist');
    assert.ok(stopIndex > preflightIndex, 'drop-in preflight must run before service stop');
    assert.match(orchestrator, /clowder-ai-jd\.service\.d/);
    assert.match(orchestrator, /clowder-ai-jd-auth\.service\.d/);
    assert.match(orchestrator, /preflight_systemd_dropin_targets/);
    assert.match(safetyUrl.pathname, /production-release-safety\.sh$/);
  });

  it('rejects a symlinked release lock before opening or truncating its target', async () => {
    const safety = await readFile(safetyUrl, 'utf8');
    assert.match(safety, /acquire_release_lock\(\)/);
    const dir = await mkdtemp(join(tmpdir(), 'release-lock-symlink-'));
    const parent = join(dir, 'control');
    const target = join(dir, 'target');
    const lock = join(parent, 'release.lock');
    await mkdir(parent, { recursive: true });
    await writeFile(target, 'DO-NOT-TRUNCATE\n');
    await symlink(target, lock);
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
acquire_release_lock ${JSON.stringify(bashPath(lock))} ${JSON.stringify(bashPath(parent))} "$(id -u)"`,
      );
      assert.notEqual(result.status, 0, 'symlinked lock must fail closed');
      assert.equal(await readFile(target, 'utf8'), 'DO-NOT-TRUNCATE\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'rejects unsafe lock authority and a concurrent owner of the same host lock',
    { skip: process.platform === 'win32' ? 'Linux flock integration runs in CI and on the staging host' : false },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'release-lock-concurrency-'));
      const parent = bashPath(join(dir, 'data'));
      const lock = `${parent}/release.lock`;
      await mkdir(join(dir, 'data'), { mode: 0o700 });
      await writeFile(join(dir, 'data', 'release.lock'), '', { mode: 0o600 });
      try {
        const result = bash(
          `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
chmod 0777 ${JSON.stringify(parent)}
if acquire_release_lock ${JSON.stringify(lock)} ${JSON.stringify(parent)} "$(id -u)"; then exit 20; fi
chmod 0700 ${JSON.stringify(parent)}
(
  source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
  acquire_release_lock ${JSON.stringify(lock)} ${JSON.stringify(parent)} "$(id -u)"
  touch ${JSON.stringify(`${parent}/ready`)}
  sleep 2
) &
owner=$!
for _ in $(seq 1 30); do [ -e ${JSON.stringify(`${parent}/ready`)} ] && break; sleep 0.1; done
if (source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}; acquire_release_lock ${JSON.stringify(lock)} ${JSON.stringify(parent)} "$(id -u)"); then kill "$owner"; exit 21; fi
wait "$owner"`,
        );
        assert.equal(result.status, 0, result.stderr || result.stdout);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('verifies the opened release lock against the current Bash process fd', async () => {
    const safety = await readFile(safetyUrl, 'utf8');
    assert.match(safety, /shell_pid=\$\{BASHPID:-\$\$\}/);
    assert.match(safety, /\/proc\/\$shell_pid\/fd\/9/);
  });

  it('refuses a build-replaced candidate state symlink before destructive sync', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-safe-sync-'));
    const source = join(dir, 'source');
    const candidate = join(dir, 'candidate');
    const outside = join(dir, 'outside');
    const fakeBin = join(dir, 'bin');
    const rsyncMarker = join(dir, 'rsync-called');
    await mkdir(source);
    await mkdir(candidate);
    await mkdir(outside);
    await mkdir(fakeBin);
    await writeFile(join(source, 'new-value'), 'new\n');
    await writeFile(join(outside, 'sentinel'), 'KEEP\n');
    await writeFile(join(outside, 'stale'), 'STILL-HERE\n');
    await executable(join(fakeBin, 'rsync'), `#!/usr/bin/env bash\ntouch ${JSON.stringify(bashPath(rsyncMarker))}\n`);
    await symlink(outside, join(candidate, '.agent-studio'), 'junction');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
safe_sync_directory_atomically ${JSON.stringify(bashPath(source))} ${JSON.stringify(bashPath(candidate))} .agent-studio "$(id -u)"`,
        { PATH: `${bashPath(fakeBin)}:${process.env.PATH}` },
      );
      assert.notEqual(result.status, 0, 'symlinked candidate target must fail before rsync');
      await assert.rejects(readFile(rsyncMarker), { code: 'ENOENT' });
      assert.equal(await readFile(join(outside, 'sentinel'), 'utf8'), 'KEEP\n');
      assert.equal(await readFile(join(outside, 'stale'), 'utf8'), 'STILL-HERE\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'sets an explicit traversable owner and mode on atomically synced mutable state',
    { skip: process.platform === 'win32' ? 'Linux rsync and permission integration runs in CI' : false },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'release-state-permissions-'));
      const source = join(dir, 'source');
      const candidate = join(dir, 'candidate');
      await mkdir(source, { recursive: true });
      await mkdir(join(candidate, '.agent-studio'), { recursive: true });
      await writeFile(join(source, 'credentials.json'), '{"secret":"test-only"}\n', { mode: 0o600 });
      try {
        const safety = await readFile(safetyUrl, 'utf8');
        assert.match(safety, /chown -R -h "\$target_uid:\$target_gid" "\$temp"/);
        const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
safe_sync_directory_atomically ${JSON.stringify(bashPath(source))} ${JSON.stringify(bashPath(candidate))} .agent-studio "$(id -u)" "$(id -u)" "$(id -g)" 750
test "$(stat -c '%u:%g:%a' ${JSON.stringify(bashPath(join(candidate, '.agent-studio')))})" = "$(id -u):$(id -g):750"
test "$(stat -c '%u:%g:%a' ${JSON.stringify(bashPath(join(candidate, '.agent-studio', 'credentials.json')))})" = "$(id -u):$(id -g):600"
test -r ${JSON.stringify(bashPath(join(candidate, '.agent-studio', 'credentials.json')))}
touch ${JSON.stringify(bashPath(join(candidate, '.agent-studio', 'write-probe')))}`);
        assert.equal(result.status, 0, result.stderr || result.stdout);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it(
    'rejects writable or dirty release trees after freeze and accepts a clean immutable tree',
    { skip: process.platform === 'win32' ? 'Linux permission integration runs in CI' : false },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'release-immutable-tree-'));
      const release = join(dir, 'release');
      await mkdir(release, { recursive: true });
      await writeFile(join(release, 'tracked.txt'), 'clean\n');
      try {
        const setup = bash(`git -C ${JSON.stringify(bashPath(release))} init -q
git -C ${JSON.stringify(bashPath(release))} -c user.name=test -c user.email=test@example.invalid add tracked.txt
git -C ${JSON.stringify(bashPath(release))} -c user.name=test -c user.email=test@example.invalid commit -qm initial
chmod go-w ${JSON.stringify(bashPath(release))} ${JSON.stringify(bashPath(join(release, 'tracked.txt')))}`);
        assert.equal(setup.status, 0, setup.stderr || setup.stdout);
        const clean = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_immutable_release_tree ${JSON.stringify(bashPath(release))} "$(id -u)"`);
        assert.equal(clean.status, 0, clean.stderr || clean.stdout);
        const writable = bash(`chmod g+w ${JSON.stringify(bashPath(join(release, 'tracked.txt')))}
source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_immutable_release_tree ${JSON.stringify(bashPath(release))} "$(id -u)"`);
        assert.notEqual(writable.status, 0, 'group-writable release content must fail closed');
        const dirty = bash(`chmod go-w ${JSON.stringify(bashPath(join(release, 'tracked.txt')))}
printf dirty >> ${JSON.stringify(bashPath(join(release, 'tracked.txt')))}
source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_immutable_release_tree ${JSON.stringify(bashPath(release))} "$(id -u)"`);
        assert.notEqual(dirty.status, 0, 'tracked modifications must fail the rollback identity guard');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('atomically refreshes mutable authority and retains the pre-cutover backup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-persistent-refresh-'));
    const runtime = join(dir, 'runtime');
    const source = join(dir, 'source');
    const destination = join(runtime, 'release-config');
    const backup = join(runtime, 'release-config.pre-candidate');
    await mkdir(join(source, '.agent-studio'), { recursive: true });
    await mkdir(join(destination, '.agent-studio'), { recursive: true });
    await writeFile(join(source, '.env'), 'VERSION=new\n');
    await writeFile(join(source, '.agent-studio', 'state'), 'NEW-STATE\n');
    await writeFile(join(source, '.agent-studio', 'credentials.json'), '{"secret":"test-only"}\n', { mode: 0o600 });
    await writeFile(join(destination, '.env'), 'VERSION=old\n');
    await writeFile(join(destination, '.agent-studio', 'state'), 'OLD-STATE\n');
    try {
      const safety = await readFile(safetyUrl, 'utf8');
      const replace = safety.match(/replace_config_authority_atomically\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
      assert.match(replace, /chown -R -h "\$owner_uid:\$owner_gid" "\$temp"/);
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
replace_config_authority_atomically ${JSON.stringify(bashPath(source))} ${JSON.stringify(bashPath(destination))} "$(id -u)" ${JSON.stringify(bashPath(backup))} "$(id -u)" "$(id -g)"
test "$(stat -c '%u' ${JSON.stringify(bashPath(destination))})" = "$(id -u)"
test "$(stat -c '%u:%g' ${JSON.stringify(bashPath(join(destination, '.env')))})" = "$(id -u):$(id -g)"
if [ ${JSON.stringify(process.platform)} != win32 ]; then
  test "$(stat -c '%a' ${JSON.stringify(bashPath(destination))})" = 750
  test "$(stat -c '%u:%g:%a' ${JSON.stringify(bashPath(join(destination, '.agent-studio', 'credentials.json')))})" = "$(id -u):$(id -g):600"
fi
touch ${JSON.stringify(bashPath(join(destination, '.agent-studio', 'write-probe')))}`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(await readFile(join(destination, '.agent-studio', 'state'), 'utf8'), 'NEW-STATE\n');
      assert.equal(await readFile(join(backup, '.agent-studio', 'state'), 'utf8'), 'OLD-STATE\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('restores and verifies OLD before a non-blocking legacy migration follow-up', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-rollback-order-'));
    const root = join(dir, 'root');
    const old = join(root, 'releases', 'old');
    const current = join(root, 'current');
    const status = join(dir, 'status');
    const calls = join(dir, 'calls');
    await mkdir(old, { recursive: true });
    await symlink(join(root, 'releases', 'new'), current, 'dir');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
OLD=${JSON.stringify(bashPath(old))}
RELEASE_STATUS=${JSON.stringify(bashPath(status))}
ROLLBACK_DONE=0
cleanup_stage_env() { printf 'cleanup-stage\\n' >> ${JSON.stringify(bashPath(calls))}; return 0; }
ln() { printf 'pointer\\n' >> ${JSON.stringify(bashPath(calls))}; rm -rf -- "$3"; command ln -s "$2" "$3"; }
restore_rollback_systemd_identity() { printf 'restore-systemd-identity\\n' >> ${JSON.stringify(bashPath(calls))}; return 0; }
systemctl() { printf 'systemctl:%s\\n' "$*" >> ${JSON.stringify(bashPath(calls))}; return 0; }
verify_rollback_health() { printf 'health\\n' >> ${JSON.stringify(bashPath(calls))}; return 0; }
finalize_legacy_config_migration() { printf 'migration\\n' >> ${JSON.stringify(bashPath(calls))}; return 42; }
rollback_release test-failure
test "$ROLLBACK_DONE" -eq 1
grep -Fq 'migration_followup=failed' "$RELEASE_STATUS"`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const order = (await readFile(calls, 'utf8')).trim().split(/\r?\n/);
      assert.deepEqual(order, [
        'pointer',
        'restore-systemd-identity',
        'systemctl:daemon-reload',
        'systemctl:restart clowder-ai-jd.service clowder-ai-jd-auth.service',
        'health',
        'cleanup-stage',
        'migration',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not let staging cleanup failure block an otherwise healthy OLD recovery', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-rollback-cleanup-followup-'));
    const root = join(dir, 'root');
    const old = join(root, 'releases', 'old');
    const status = join(dir, 'status');
    await mkdir(old, { recursive: true });
    await symlink(join(root, 'releases', 'new'), join(root, 'current'), 'dir');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
OLD=${JSON.stringify(bashPath(old))}
RELEASE_STATUS=${JSON.stringify(bashPath(status))}
ROLLBACK_DONE=0
ln() { rm -rf -- "$3"; command ln -s "$2" "$3"; }
cleanup_stage_env() { return 42; }
restore_rollback_systemd_identity() { return 0; }
systemctl() { return 0; }
verify_rollback_health() { return 0; }
finalize_legacy_config_migration() { return 0; }
rollback_release test-cleanup-failure
test "$ROLLBACK_DONE" -eq 1
grep -Fq 'cleanup=failed' "$RELEASE_STATUS"`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(await readFile(status, 'utf8'), /cleanup=failed/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails closed before OLD restart when systemd identity restoration is partial', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-rollback-partial-systemd-'));
    const root = join(dir, 'root');
    const old = join(root, 'releases', 'old');
    const status = join(dir, 'status');
    const calls = join(dir, 'calls');
    const evidence = join(dir, 'old-systemd-manifest');
    await mkdir(old, { recursive: true });
    await mkdir(evidence);
    await symlink(join(root, 'releases', 'new'), join(root, 'current'), 'dir');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=${JSON.stringify(bashPath(root))}
OLD=${JSON.stringify(bashPath(old))}
RELEASE_STATUS=${JSON.stringify(bashPath(status))}
OLD_SYSTEMD_BACKUP_DIR=${JSON.stringify(bashPath(evidence))}
ROLLBACK_DONE=0
ln() { rm -rf -- "$3"; command ln -s "$2" "$3"; }
cleanup_stage_env() { return 0; }
restore_rollback_systemd_identity() { return 23; }
systemctl() { printf '%s\\n' "$*" >> ${JSON.stringify(bashPath(calls))}; return 0; }
verify_rollback_health() { return 0; }
finalize_legacy_config_migration() { return 0; }
rollback_release test-partial-restore`);
      assert.notEqual(result.status, 0, 'partial systemd restoration must fail rollback');
      await assert.rejects(readFile(calls), { code: 'ENOENT' });
      const failure = await readFile(status, 'utf8');
      assert.match(failure, /rollback_error=restore_systemd_identity/);
      assert.match(failure, /evidence_dir=/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('captures OLD systemd identity before the bind transaction and verifies OLD-specific rollback health', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    const capture = orchestrator.indexOf('capture_old_systemd_identity');
    const bindTransaction = orchestrator.indexOf('begin_bind_dropin_transaction');
    const productionStop = orchestrator.indexOf('systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service');
    assert.ok(capture >= 0 && capture < bindTransaction && bindTransaction < productionStop);
    assert.match(orchestrator, /OLD_SYSTEMD_BACKUP_DIR=/);
    assert.match(orchestrator, /OLD_SYSTEMD_BACKUP_DIR=\$OLD_SYSTEMD_BACKUP_DIR/);
    const rollbackHealth = safety.match(/verify_rollback_health\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    assert.match(rollbackHealth, /verify_old_systemd_identity/);
    assert.match(rollbackHealth, /verify_rollback_config_authority/);
    assert.doesNotMatch(rollbackHealth, /verify_persistent_bind_namespaces/);
    assert.doesNotMatch(rollbackHealth, /verify_immutable_runtime_bind_namespace/);
    assert.match(safety, /verify_loaded_old_systemd_dropins\(\)/);
    assert.match(safety, /verify_loaded_old_systemd_dropins \|\| return 1/);
  });

  it('ignores volatile systemd ExecStart runtime metadata but still detects command identity drift', async () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
systemctl() {
  case "$SYSTEMD_SAMPLE" in
    before) printf '{ path=/safe/start ; argv[]=/safe/start --old ; ignore_errors=no ; start_time=[before] ; stop_time=[n/a] ; pid=101 ; code=(null) ; status=0/0 }\\n' ;;
    after) printf '{ path=/safe/start ; argv[]=/safe/start --old ; ignore_errors=no ; start_time=[after] ; stop_time=[n/a] ; pid=202 ; code=(null) ; status=0/0 }\\n' ;;
    changed) printf '{ path=/safe/start ; argv[]=/safe/start --new ; ignore_errors=no ; start_time=[after] ; stop_time=[n/a] ; pid=202 ; code=(null) ; status=0/0 }\\n' ;;
    *) return 1 ;;
  esac
}
SYSTEMD_SAMPLE=before
before=$(read_systemd_identity_property sample.service ExecStart)
SYSTEMD_SAMPLE=after
after=$(read_systemd_identity_property sample.service ExecStart)
test "$before" = "$after"
SYSTEMD_SAMPLE=changed
changed=$(read_systemd_identity_property sample.service ExecStart)
test "$before" != "$changed"`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('retains every ExecStart command while removing volatile runtime metadata', async () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
systemctl() {
  case "$SYSTEMD_SAMPLE" in
    before) printf '{ path=/safe/one ; argv[]=/safe/one --old ; ignore_errors=no ; start_time=[before] ; pid=101 ; status=0/0 } ; { path=/safe/two ; argv[]=/safe/two --old ; ignore_errors=no ; start_time=[before] ; pid=102 ; status=0/0 }\\n' ;;
    after) printf '{ path=/safe/one ; argv[]=/safe/one --old ; ignore_errors=no ; start_time=[after] ; pid=201 ; status=0/0 } ; { path=/safe/two ; argv[]=/safe/two --CHANGED ; ignore_errors=yes ; start_time=[after] ; pid=202 ; status=0/0 }\\n' ;;
    *) return 1 ;;
  esac
}
SYSTEMD_SAMPLE=before
before=$(read_systemd_identity_property sample.service ExecStart)
SYSTEMD_SAMPLE=after
after=$(read_systemd_identity_property sample.service ExecStart)
test "$before" != "$after"
printf '%s\\n' "$before" | grep -Fq 'argv[]=/safe/two --old'
printf '%s\\n' "$after" | grep -Fq 'argv[]=/safe/two --CHANGED'`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('fails OLD health when any restored managed drop-in is not loaded by systemd', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-old-dropin-load-'));
    const backup = join(dir, 'backup');
    const logs = join(dir, '36-logs.conf');
    const config = join(dir, '35-config.conf');
    await mkdir(backup);
    await writeFile(join(backup, 'main-logs.state'), 'present:644\n');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
OLD_SYSTEMD_BACKUP_DIR=${JSON.stringify(bashPath(backup))}
old_systemd_identity_dropins() {
  printf '%s\\t%s\\t%s\\t%s\\n' \\
    main-logs ${JSON.stringify(bashPath(logs))} restore clowder-ai-jd.service \\
    main-config ${JSON.stringify(bashPath(config))} shared-config clowder-ai-jd-auth.service
}
persistent_config_is_authoritative() { return 0; }
systemctl() {
  case "$2" in
    clowder-ai-jd.service) printf '%s\\n' ${JSON.stringify(bashPath(logs))} ;;
    clowder-ai-jd-auth.service) printf '%s\\n' ${JSON.stringify(bashPath(config))} ;;
    *) return 1 ;;
  esac
}
verify_loaded_old_systemd_dropins
systemctl() { printf '%s\\n' ${JSON.stringify(bashPath(config))}; }
if verify_loaded_old_systemd_dropins; then exit 91; fi`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never runs staging cleanup before cutover rollback has restored and verified OLD', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const onError = orchestrator.match(/on_error\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    const onSignal = orchestrator.match(/on_signal\(\) \{[\s\S]*?^\}/m)?.[0] ?? '';
    const cutoverBranch = onError.slice(0, onError.indexOf('else'));
    assert.match(cutoverBranch, /rollback_release "\$failed_command"/);
    assert.doesNotMatch(cutoverBranch, /cleanup_stage_env/);
    assert.doesNotMatch(onSignal, /cleanup_stage_env/);
  });

  it('restores OLD runtime compatibility while retaining authoritative shared config and vendor mounts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-rollback-systemd-policy-'));
    const main = join(dir, 'main-config.conf');
    const auth = join(dir, 'auth-config.conf');
    const logs = join(dir, 'main-logs.conf');
    const vendor = join(dir, 'main-vendor.conf');
    const backup = join(dir, 'backup');
    await mkdir(backup);
    await writeFile(main, 'SHARED-CONFIG\n');
    await writeFile(auth, 'SHARED-CONFIG\n');
    await writeFile(logs, 'NEW-RUNTIME\n');
    await writeFile(vendor, 'SHARED-VENDOR\n');
    await writeFile(join(backup, 'main-logs.state'), 'present:644\n');
    await writeFile(join(backup, 'main-logs.conf'), 'OLD-RUNTIME\n');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
OLD_SYSTEMD_BACKUP_DIR=${JSON.stringify(bashPath(backup))}
old_systemd_identity_targets() {
  printf '%s\\t%s\\t%s\\n' \\
    main-config ${JSON.stringify(bashPath(main))} shared-config \\
    auth-config ${JSON.stringify(bashPath(auth))} shared-config \\
    main-logs ${JSON.stringify(bashPath(logs))} restore \\
    main-vendor ${JSON.stringify(bashPath(vendor))} shared-vendor
}
verify_old_systemd_identity_bundle() { return 0; }
persistent_config_is_authoritative() { return 0; }
verify_shared_config_dropin_file() { grep -Fxq SHARED-CONFIG "$1"; }
verify_shared_vendor_dropin_file() { grep -Fxq SHARED-VENDOR "$1"; }
verify_restored_old_systemd_file() { [ "$1" != main-logs ] || grep -Fxq OLD-RUNTIME "$2"; }
assert_root_safe_directory() { return 0; }
install() { local source="\${@: -2:1}" target="\${@: -1}"; cp -- "$source" "$target"; chmod 0644 "$target"; }
write_root_control_state_atomically() { printf '%s\\n' "$2" > "$1"; }
restore_rollback_systemd_identity
test "$(cat ${JSON.stringify(bashPath(main))})" = SHARED-CONFIG
test "$(cat ${JSON.stringify(bashPath(auth))})" = SHARED-CONFIG
test "$(cat ${JSON.stringify(bashPath(logs))})" = OLD-RUNTIME
test "$(cat ${JSON.stringify(bashPath(vendor))})" = SHARED-VENDOR
test "$(cat "$OLD_SYSTEMD_BACKUP_DIR/rollback.state")" = systemd-files-restored`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('finalizes provisional OLD writes during the planned stopped migration window', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-migration-rollback-'));
    const runtime = join(dir, 'runtime');
    const old = join(dir, 'old');
    const persistent = join(runtime, 'release-config');
    const backup = join(runtime, 'release-config.pre-candidate');
    const phase = join(dir, 'persistent-migration.phase');
    await mkdir(join(old, '.agent-studio'), { recursive: true });
    await mkdir(join(persistent, '.agent-studio'), { recursive: true });
    await writeFile(join(old, '.env'), 'VERSION=latest\n');
    await writeFile(join(old, '.agent-studio', 'state'), 'WRITE-AFTER-PROVISIONAL\n');
    await writeFile(join(persistent, '.env'), 'VERSION=stale\n');
    await writeFile(join(persistent, '.agent-studio', 'state'), 'PROVISIONAL\n');
    await writeFile(phase, 'provisional\n');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
OLD=${JSON.stringify(bashPath(old))}
PERSISTENT_CONFIG_ROOT=${JSON.stringify(bashPath(persistent))}
PERSISTENT_STATE_BACKUP=${JSON.stringify(bashPath(backup))}
PERSISTENT_MIGRATION_PHASE_FILE=${JSON.stringify(bashPath(phase))}
CLOWDER_UID=$(id -u)
CLOWDER_GID=$(id -g)
systemctl() { [ "$1" = stop ]; }
write_root_control_state_atomically() { printf '%s\\n' "$2" > "$1"; }
finalize_legacy_config_migration
test "$(cat "$PERSISTENT_MIGRATION_PHASE_FILE")" = authoritative`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(await readFile(join(persistent, '.agent-studio', 'state'), 'utf8'), 'WRITE-AFTER-PROVISIONAL\n');
      assert.equal(await readFile(join(backup, '.agent-studio', 'state'), 'utf8'), 'PROVISIONAL\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves post-cutover persistent writes during authoritative rollback-after-write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-authoritative-rollback-'));
    const old = join(dir, 'old');
    const persistent = join(dir, 'persistent');
    const phase = join(dir, 'phase');
    const systemctlCalled = join(dir, 'systemctl-called');
    for (const authority of [old, persistent]) {
      await mkdir(join(authority, '.agent-studio'), { recursive: true });
      await writeFile(join(authority, '.env'), 'BRAND=BaiYuxi\n');
    }
    await writeFile(join(old, '.agent-studio', 'state'), 'STALE-OLD\n');
    await writeFile(join(persistent, '.agent-studio', 'state'), 'POST-CUTOVER-WRITE\n');
    await writeFile(phase, 'authoritative\n');
    try {
      const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
OLD=${JSON.stringify(bashPath(old))}
PERSISTENT_CONFIG_ROOT=${JSON.stringify(bashPath(persistent))}
PERSISTENT_MIGRATION_PHASE_FILE=${JSON.stringify(bashPath(phase))}
systemctl() { touch ${JSON.stringify(bashPath(systemctlCalled))}; return 1; }
finalize_legacy_config_migration
test "$(cat ${JSON.stringify(bashPath(join(persistent, '.agent-studio', 'state')))})" = POST-CUTOVER-WRITE
test "$(cat ${JSON.stringify(bashPath(phase))})" = authoritative
test ! -e ${JSON.stringify(bashPath(systemctlCalled))}`);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(await readFile(join(persistent, '.agent-studio', 'state'), 'utf8'), 'POST-CUTOVER-WRITE\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('treats config, API logs, and web vendor BindPaths as one restorable four-file transaction', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    assert.match(safety, /begin_bind_dropin_transaction\(\)/);
    assert.match(safety, /restore_bind_dropin_transaction\(\)/);
    assert.match(safety, /install_bind_dropin_atomically\(\)/);
    assert.match(orchestrator, /BIND_TRANSACTION_ACTIVE/);
    assert.match(orchestrator, /on_error\(\)[\s\S]*restore_bind_dropin_transaction/);
    const begin = orchestrator.indexOf('begin_bind_dropin_transaction');
    const stop = orchestrator.indexOf('systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service');
    assert.ok(begin >= 0 && begin < stop, 'drop-in transaction must finish before production stop');

    const dir = await mkdtemp(join(tmpdir(), 'release-bind-transaction-'));
    const mainDir = join(dir, 'clowder-ai-jd.service.d');
    const authDir = join(dir, 'clowder-ai-jd-auth.service.d');
    const main = join(mainDir, '35-persistent-release-state.conf');
    const auth = join(authDir, '35-persistent-release-state.conf');
    const logs = join(mainDir, '36-persistent-logs.conf');
    const vendor = join(mainDir, '37-persistent-web-vendor.conf');
    const template = join(dir, 'new.conf');
    const logsTemplate = join(dir, 'logs.conf');
    const vendorTemplate = join(dir, 'vendor.conf');
    const control = join(dir, 'control');
    await mkdir(mainDir);
    await mkdir(authDir);
    await writeFile(main, 'OLD-MAIN\n');
    await writeFile(template, 'NEW-BIND\n');
    await writeFile(logsTemplate, 'NEW-LOGS\n');
    await writeFile(vendorTemplate, 'NEW-VENDOR\n');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
PERSISTENT_BIND_MAIN=${JSON.stringify(bashPath(main))}
PERSISTENT_BIND_AUTH=${JSON.stringify(bashPath(auth))}
PERSISTENT_LOG_BIND_MAIN=${JSON.stringify(bashPath(logs))}
PERSISTENT_VENDOR_BIND_MAIN=${JSON.stringify(bashPath(vendor))}
BIND_TEMPLATE=${JSON.stringify(bashPath(template))}
BIND_TEMPLATE_SHA256=$(sha256sum "$BIND_TEMPLATE" | awk '{print $1}')
LOG_BIND_TEMPLATE=${JSON.stringify(bashPath(logsTemplate))}
LOG_BIND_TEMPLATE_SHA256=$(sha256sum "$LOG_BIND_TEMPLATE" | awk '{print $1}')
VENDOR_BIND_TEMPLATE=${JSON.stringify(bashPath(vendorTemplate))}
VENDOR_BIND_TEMPLATE_SHA256=$(sha256sum "$VENDOR_BIND_TEMPLATE" | awk '{print $1}')
CONTROL=${JSON.stringify(bashPath(control))}
BIND_TRANSACTION_ACTIVE=0
preflight_systemd_dropin_dirs() { return 0; }
preflight_systemd_dropin_targets() { return 0; }
install() { mkdir -p "\${@: -1}"; }
chown() { return 0; }
chmod() { return 0; }
write_root_control_state_atomically() { printf '%s\\n' "$2" > "$1"; }
install_bind_dropin_atomically() { cp -- "$1" "$2"; }
systemctl() {
  case "$*" in
    *'LoadState'*) printf 'loaded\\n' ;;
    *clowder-ai-jd-auth*'DropInPaths'*) printf '%s\\n' "$PERSISTENT_BIND_AUTH" ;;
    *'DropInPaths'*) printf '%s\\n' "$PERSISTENT_BIND_MAIN" "$PERSISTENT_LOG_BIND_MAIN" "$PERSISTENT_VENDOR_BIND_MAIN" ;;
  esac
  return 0
}
begin_bind_dropin_transaction
test "$(cat "$PERSISTENT_BIND_MAIN")" = NEW-BIND
test "$(cat "$PERSISTENT_BIND_AUTH")" = NEW-BIND
test "$(cat "$PERSISTENT_LOG_BIND_MAIN")" = NEW-LOGS
test "$(cat "$PERSISTENT_VENDOR_BIND_MAIN")" = NEW-VENDOR
restore_bind_dropin_transaction
test "$(cat "$PERSISTENT_BIND_MAIN")" = OLD-MAIN
test ! -e "$PERSISTENT_BIND_AUTH"
test ! -e "$PERSISTENT_LOG_BIND_MAIN"
test ! -e "$PERSISTENT_VENDOR_BIND_MAIN"`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('verifies all four live mount namespaces by exact device and inode identity', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=/opt/ai-relay/clowder-ai-jd
PERSISTENT_WRITES_ROOT=/runtime
PERSISTENT_LOG_BIND_MAIN=/logs.conf
PERSISTENT_VENDOR_BIND_MAIN=/vendor.conf
verify_immutable_runtime_bind_contract() { return 0; }
systemctl() { printf '123\\n'; }
readlink() { printf '%s\\n' "$ROOT/releases/candidate"; }
stat() {
  case "$*" in
    *packages/api/data/logs*|*/runtime/logs*) printf '1:10\\n' ;;
    *packages/web/public/vendor*|*/runtime/web-public-vendor*) printf '1:20\\n' ;;
    *) return 1 ;;
  esac
}
verify_immutable_runtime_bind_namespace`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('resolves current before entering a service mount namespace for BindPaths inode checks', () => {
    const result = bash(`source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
ROOT=/opt/ai-relay/clowder-ai-jd
PERSISTENT_CONFIG_ROOT=/runtime/release-config
PERSISTENT_WRITES_ROOT=/runtime
PERSISTENT_LOG_BIND_MAIN=/logs.conf
PERSISTENT_VENDOR_BIND_MAIN=/vendor.conf
assert_release_config_authority() { return 0; }
verify_immutable_runtime_bind_contract() { return 0; }
systemctl() { printf '123\\n'; }
readlink() {
  if [ "$1" = -f ] && [ "$2" = "$ROOT/current" ]; then
    printf '%s\\n' "$ROOT/releases/candidate"
  else
    return 1
  fi
}
stat() {
  case "$*" in
    */proc/123/root/opt/ai-relay/clowder-ai-jd/releases/candidate/.env*|*/runtime/release-config/.env*) printf '1:10\\n' ;;
    */proc/123/root/opt/ai-relay/clowder-ai-jd/releases/candidate/.agent-studio*|*/runtime/release-config/.agent-studio*) printf '1:20\\n' ;;
    */proc/123/root/opt/ai-relay/clowder-ai-jd/releases/candidate/packages/api/data/logs*|*/runtime/logs*) printf '1:30\\n' ;;
    */proc/123/root/opt/ai-relay/clowder-ai-jd/releases/candidate/packages/web/public/vendor*|*/runtime/web-public-vendor*) printf '1:40\\n' ;;
    *'/current/'*) printf '9:99\\n' ;;
    *) return 1 ;;
  esac
}
verify_unit_bind_namespace clowder-ai-jd.service
verify_immutable_runtime_bind_namespace`);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

  it('restores both BindPaths targets when the second transactional install fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-bind-transaction-failure-'));
    const mainDir = join(dir, 'clowder-ai-jd.service.d');
    const authDir = join(dir, 'clowder-ai-jd-auth.service.d');
    const main = join(mainDir, '35-persistent-release-state.conf');
    const auth = join(authDir, '35-persistent-release-state.conf');
    const template = join(dir, 'new.conf');
    const control = join(dir, 'control');
    await mkdir(mainDir);
    await mkdir(authDir);
    await writeFile(main, 'OLD-MAIN\n');
    await writeFile(template, 'NEW-BIND\n');
    try {
      const result = bash(
        `set -Ee
source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
PERSISTENT_BIND_MAIN=${JSON.stringify(bashPath(main))}
PERSISTENT_BIND_AUTH=${JSON.stringify(bashPath(auth))}
BIND_TEMPLATE=${JSON.stringify(bashPath(template))}
BIND_TEMPLATE_SHA256=$(sha256sum "$BIND_TEMPLATE" | awk '{print $1}')
CONTROL=${JSON.stringify(bashPath(control))}
BIND_TRANSACTION_ACTIVE=0
preflight_systemd_dropin_dirs() { return 0; }
preflight_systemd_dropin_targets() { return 0; }
install() { mkdir -p "\${@: -1}"; }
chown() { return 0; }
chmod() { return 0; }
write_root_control_state_atomically() { printf '%s\\n' "$2" > "$1"; }
install_bind_dropin_atomically() {
  if [ "$1" = "$BIND_TEMPLATE" ] && [ "$2" = "$PERSISTENT_BIND_AUTH" ]; then return 42; fi
  cp -- "$1" "$2"
}
systemctl() { return 0; }
trap 'code=$?; trap - ERR; restore_bind_dropin_transaction; exit "$code"' ERR
begin_bind_dropin_transaction`,
      );
      assert.notEqual(result.status, 0, 'the injected second install failure must propagate');
      assert.equal(await readFile(main, 'utf8'), 'OLD-MAIN\n');
      await assert.rejects(readFile(auth), { code: 'ENOENT' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('crosses the cutover boundary only after the BindPaths commit marker is durable', () => {
    const failed = bash(
      `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
BIND_TRANSACTION_ACTIVE=1
CUTOVER_STARTED=0
BIND_BACKUP_DIR=/unused
write_root_control_state_atomically() { return 1; }
commit_bind_dropin_transaction || true
test "$CUTOVER_STARTED" = 0
test "$BIND_TRANSACTION_ACTIVE" = 1`,
    );
    assert.equal(failed.status, 0, failed.stderr || failed.stdout);

    const committed = bash(
      `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
BIND_TRANSACTION_ACTIVE=1
CUTOVER_STARTED=0
BIND_BACKUP_DIR=/unused
write_root_control_state_atomically() { [ "$2" = committed ]; }
commit_bind_dropin_transaction
test "$CUTOVER_STARTED" = 1
test "$BIND_TRANSACTION_ACTIVE" = 0`,
    );
    assert.equal(committed.status, 0, committed.stderr || committed.stdout);
  });

  it('refuses a symlinked BindPaths target without changing its external sentinel', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-bind-target-symlink-'));
    const dropinDir = join(dir, 'clowder-ai-jd.service.d');
    const source = join(dir, 'new.conf');
    const outside = join(dir, 'outside.conf');
    const target = join(dropinDir, '35-persistent-release-state.conf');
    await mkdir(dropinDir);
    await writeFile(source, 'NEW-BIND\n');
    await writeFile(outside, 'KEEP-OUTSIDE\n');
    await symlink(outside, target);
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
assert_root_safe_directory() { return 0; }
install_bind_dropin_atomically ${JSON.stringify(bashPath(source))} ${JSON.stringify(bashPath(target))}`,
      );
      assert.notEqual(result.status, 0, 'symlinked drop-in target must fail before install');
      assert.equal(await readFile(outside, 'utf8'), 'KEEP-OUTSIDE\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('gives abort and rollback priority over stale approval, including simultaneous markers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-control-priority-'));
    const emergency = join(dir, 'rollback');
    const approval = join(dir, 'approve-production');
    await writeFile(emergency, '');
    await writeFile(approval, '');
    try {
      const result = bash(
        `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}
test "$(resolve_control_markers ${JSON.stringify(bashPath(emergency))} ${JSON.stringify(bashPath(approval))})" = emergency-conflict`,
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const orchestrator = await readFile(orchestratorUrl, 'utf8');
      assert.match(orchestrator, /resolve_control_markers "\$CONTROL\/abort" "\$CONTROL\/approve-stage"/);
      assert.match(orchestrator, /resolve_control_markers "\$CONTROL\/rollback" "\$CONTROL\/approve-production"/);
      assert.match(orchestrator, /emergency-conflict/);
      const stageConflict = orchestrator.match(/emergency-conflict\)[\s\S]*?;;/)?.[0];
      const productionConflict = orchestrator.match(
        /write_status "PROD_AUTO_READY[\s\S]*?emergency-conflict\)[\s\S]*?;;/,
      )?.[0];
      assert.match(stageConflict ?? '', /stop_stage[\s\S]*exit 1/);
      assert.match(productionConflict ?? '', /rollback_release[\s\S]*exit 1/);

      await rm(emergency);
      assert.equal(
        bash(
          `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}; test "$(resolve_control_markers /missing ${JSON.stringify(bashPath(approval))})" = approve`,
        ).status,
        0,
      );
      await rm(approval);
      assert.equal(
        bash(
          `source ${JSON.stringify(bashPath(fileURLToPath(safetyUrl)))}; test "$(resolve_control_markers /missing-a /missing-b)" = wait`,
        ).status,
        0,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('pins outer and child umask, host lock, immutable target identity, and two approval markers', async () => {
    const [orchestrator, safety] = await Promise.all([readFile(orchestratorUrl, 'utf8'), readFile(safetyUrl, 'utf8')]);
    assert.match(orchestrator, /^set -Eeuo pipefail\numask 0022\ntest "\$\(umask\)" = 0022/m);
    assert.match(safety, /flock -n 9/);
    assert.match(orchestrator, /git merge-base --is-ancestor/);
    assert.match(orchestrator, /approve-stage/);
    assert.match(orchestrator, /approve-production/);
    assert.match(orchestrator, /run_as_clowder_in\(\)[\s\S]*umask 0022/);
    assert.match(orchestrator, /^ROOT=\/opt\/ai-relay\/clowder-ai-jd$/m);
    assert.doesNotMatch(orchestrator, /AGENT_STUDIO_RELEASE_ROOT/);
    assert.match(orchestrator, /RELEASE_LOCK_FILE=\$ROOT\/deploy-scripts\/release\.lock/);
    assert.match(orchestrator, /systemd-run --scope --collect[\s\S]*KillMode=control-group/);
    assert.match(orchestrator, /STAGE_LAUNCH_PENDING=1[\s\S]*systemd-run --scope/);
    assert.match(orchestrator, /run_candidate_build_scope/);
    assert.match(orchestrator, /replace_config_authority_atomically/);
    assert.match(orchestrator, /unit_namespace_matches_authority clowder-ai-jd\.service "\$OLD"/);
    assert.match(orchestrator, /unit_namespace_matches_authority clowder-ai-jd-auth\.service "\$OLD"/);
    assert.match(orchestrator, /mixed or unverifiable production config namespaces/);
    assert.match(orchestrator, /verify_persistent_bind_namespaces/);
    assert.match(orchestrator, /verify_listener_in_unit_cgroup 3004 clowder-ai-jd\.service/);
    assert.match(orchestrator, /BIND_TEMPLATE=\$CONTROL\/persistent-release-bind\.conf/);
    assert.match(orchestrator, /BIND_TEMPLATE_SHA256=/);
    assert.doesNotMatch(orchestrator, /> "\$NEW\//);
    assert.doesNotMatch(orchestrator, /cat > "\$STAGE_RUNNER"/);
    assert.doesNotMatch(orchestrator, /cat > "\$ROLLBACK_SCRIPT"/);
    assert.ok(
      orchestrator.split('require_approval_without_emergency "$CONTROL/abort" "$CONTROL/approve-stage"').length - 1 >=
        5,
      'abort must be rechecked across the entire cutover boundary',
    );
    assert.ok(
      orchestrator.split('require_approval_without_emergency "$CONTROL/rollback" "$CONTROL/approve-production"')
        .length -
        1 >=
        1,
      'rollback must be rechecked immediately before COMPLETE',
    );
  });
});
