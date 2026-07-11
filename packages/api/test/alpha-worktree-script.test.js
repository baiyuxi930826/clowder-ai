import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const alphaScriptSource = join(__dirname, '..', '..', '..', 'scripts', 'alpha-worktree.sh');
const nodeRuntimeGuardSource = join(__dirname, '..', '..', '..', 'scripts', 'lib', 'node-runtime-guard.sh');
const tempDirs = [];

process.env.AGENT_STUDIO_SKIP_NODE_RUNTIME_GUARD = '1';

function pathEntries() {
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean);
}

function resolveBash() {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [
    process.env.BASH,
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ...pathEntries().map((entry) => `${entry.replace(/[\\/]$/, '')}\\bash.exe`),
  ].filter(Boolean);
  const bash = candidates.find((candidate) => existsSync(candidate) && !/\\(System32|WindowsApps)\\bash\.exe$/i.test(candidate));
  if (!bash) throw new Error('usable bash not found');
  return bash;
}

function toBashPath(value) {
  if (process.platform !== 'win32') return value;
  const result = spawnSync(resolveBash(), ['-lc', 'cygpath -u "$1"', '_', value], {
    encoding: 'utf8',
  });
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  return value.replace(/\\/g, '/');
}

function bashPathForTestBin(binDir) {
  if (process.platform !== 'win32') {
    return `${binDir}${delimiter}${process.env.PATH}`;
  }

  const bash = resolveBash();
  const bashDir = dirname(bash);
  const gitUsrBin = /[\\/]usr[\\/]bin$/i.test(bashDir) ? bashDir : join(dirname(bashDir), 'usr', 'bin');
  const entries = [binDir, gitUsrBin, bashDir, ...pathEntries()]
    .filter(Boolean)
    .map(toBashPath);
  return Array.from(new Set(entries)).join(':');
}

function createTempProject(name) {
  const projectDir = mkdtempSync(join(tmpdir(), `${name}-`));
  tempDirs.push(projectDir);

  mkdirSync(join(projectDir, 'scripts'), { recursive: true });
  mkdirSync(join(projectDir, 'scripts', 'lib'), { recursive: true });
  mkdirSync(join(projectDir, 'packages', 'web'), { recursive: true });
  mkdirSync(join(projectDir, 'packages', 'api'), { recursive: true });
  mkdirSync(join(projectDir, 'packages', 'mcp-server'), { recursive: true });
  mkdirSync(join(projectDir, 'packages', 'shared'), { recursive: true });

  writeFileSync(join(projectDir, 'scripts', 'alpha-worktree.sh'), readFileSync(alphaScriptSource, 'utf8'), {
    mode: 0o755,
  });
  writeFileSync(
    join(projectDir, 'scripts', 'lib', 'node-runtime-guard.sh'),
    readFileSync(nodeRuntimeGuardSource, 'utf8'),
    {
      mode: 0o644,
    },
  );
  writeFileSync(join(projectDir, 'scripts', 'start-dev.sh'), '#!/bin/sh\nprintf "ALPHA-STARTED:%s\\n" "$PWD"\n', {
    mode: 0o755,
  });
  writeFileSync(join(projectDir, 'packages', 'web', 'package.json'), '{}\n', 'utf8');
  writeFileSync(join(projectDir, 'packages', 'api', 'package.json'), '{}\n', 'utf8');
  writeFileSync(join(projectDir, 'packages', 'mcp-server', 'package.json'), '{}\n', 'utf8');
  writeFileSync(join(projectDir, 'packages', 'shared', 'package.json'), '{}\n', 'utf8');

  return projectDir;
}

function createPnpmStub(projectDir) {
  const binDir = join(projectDir, 'bin');
  const logFile = join(projectDir, 'pnpm.log');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(logFile, '', 'utf8');
  writeFileSync(
    join(binDir, 'pnpm'),
    `#!/bin/bash
set -euo pipefail
log_file="\${ALPHA_TEST_PNPM_LOG:?}"
printf '%s\\n' "$*" >> "$log_file"
target_dir="$PWD"
if [ "\${1:-}" = "-C" ]; then
  target_dir="$2"
  shift 2
fi
if [ "\${1:-}" = "install" ] && [ "\${2:-}" = "--frozen-lockfile" ]; then
  mkdir -p "$target_dir/node_modules/.pnpm"
  mkdir -p "$target_dir/packages/web/node_modules/next"
  : > "$target_dir/packages/web/node_modules/next/package.json"
  mkdir -p "$target_dir/packages/api/node_modules/tsx"
  : > "$target_dir/packages/api/node_modules/tsx/package.json"
  mkdir -p "$target_dir/packages/mcp-server/node_modules/typescript"
  : > "$target_dir/packages/mcp-server/node_modules/typescript/package.json"
  exit 0
fi
exit 0
`,
    { mode: 0o755 },
  );

  return { binDir, logFile };
}

function seedPartialAlphaInstall(alphaDir) {
  mkdirSync(join(alphaDir, 'node_modules', '.pnpm'), { recursive: true });
}

function initProjectWithAlphaWorktree(projectDir) {
  const remoteDir = mkdtempSync(join(tmpdir(), 'alpha-worktree-remote-'));
  const alphaSandboxDir = mkdtempSync(join(tmpdir(), 'alpha-worktree-sandbox-'));
  const alphaDir = join(alphaSandboxDir, 'alpha');
  tempDirs.push(remoteDir, alphaSandboxDir);

  execFileSync('git', ['init', '-b', 'main'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: projectDir, stdio: 'ignore' });

  execFileSync('git', ['init', '--bare', remoteDir], { stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', remoteDir], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['fetch', 'origin', 'main'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['worktree', 'add', alphaDir, '-b', 'alpha/main-sync', 'origin/main'], {
    cwd: projectDir,
    stdio: 'ignore',
  });

  return realpathSync(alphaDir);
}

function runAlpha(projectDir, alphaDir, extraArgs = []) {
  const { binDir, logFile } = createPnpmStub(projectDir);
  const result = spawnSync(
    resolveBash(),
    [
      toBashPath(join(projectDir, 'scripts', 'alpha-worktree.sh')),
      'start',
      '--dir',
      toBashPath(alphaDir),
      '--no-sync',
      '--no-quick',
      ...extraArgs,
    ],
    {
      cwd: projectDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: bashPathForTestBin(binDir),
        ALPHA_TEST_PNPM_LOG: logFile,
        AGENT_STUDIO_ALPHA_FRONTEND_PORT: '19511',
        AGENT_STUDIO_ALPHA_API_PORT: '19512',
        AGENT_STUDIO_ALPHA_PREVIEW_GATEWAY_PORT: '19513',
        AGENT_STUDIO_ALPHA_REDIS_PORT: '19514',
      },
    },
  );

  return { ...result, pnpmLog: readFileSync(logFile, 'utf8') };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('alpha-worktree.sh', () => {
  it('auto-installs when node_modules exists but dependency markers are incomplete', () => {
    const projectDir = createTempProject('alpha-self-heal-install');
    const alphaDir = initProjectWithAlphaWorktree(projectDir);
    seedPartialAlphaInstall(alphaDir);

    const result = runAlpha(projectDir, alphaDir);

    assert.equal(result.status, 0, `exit=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    assert.match(result.stdout, /detected missing alpha prerequisites/);
    assert.match(result.stdout, /installing dependencies in alpha worktree/);
    assert.match(result.stdout, /ALPHA-STARTED:/);
    assert.match(result.pnpmLog, /install --frozen-lockfile/);
  });

  it('fails with guidance when dependency markers are incomplete and auto-install is disabled', () => {
    const projectDir = createTempProject('alpha-self-heal-no-install');
    const alphaDir = initProjectWithAlphaWorktree(projectDir);
    seedPartialAlphaInstall(alphaDir);

    const result = runAlpha(projectDir, alphaDir, ['--no-install']);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /alpha prerequisites missing/);
    assert.match(result.stderr, /install --frozen-lockfile/);
    assert.doesNotMatch(result.stdout, /ALPHA-STARTED:/);
  });
});
