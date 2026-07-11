import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, '..', '..', '..');

export const installScript = resolve(repoRoot, 'scripts', 'install.sh');

function resolveBashBin() {
  if (process.env.BASH && existsSync(process.env.BASH)) return process.env.BASH;
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe') : '',
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return 'bash';
}

export const bashBin = resolveBashBin();

export function toBashPath(value) {
  if (process.platform !== 'win32') return value;
  const result = spawnSync(bashBin, ['-lc', 'cygpath -u "$1"', '_', value], {
    encoding: 'utf8',
  });
  if (result.status === 0 && result.stdout.trim()) {
    return result.stdout.trim();
  }
  return value.replace(/\\/g, '/');
}

export function toComparablePath(value) {
  if (process.platform !== 'win32') return value;
  const normalized = value.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash > 0) {
    const parent = normalized.slice(0, lastSlash);
    const leaf = normalized.slice(lastSlash + 1);
    const parentResult = spawnSync(bashBin, ['-lc', 'cygpath -alm "$1"', '_', parent], {
      encoding: 'utf8',
    });
    if (parentResult.status === 0 && parentResult.stdout.trim()) {
      return `${parentResult.stdout.trim().replace(/\\/g, '/')}/${leaf}`;
    }
  }

  const result = spawnSync(bashBin, ['-lc', 'cygpath -alm "$1"', '_', normalized], {
    encoding: 'utf8',
  });
  if (result.status === 0 && result.stdout.trim()) {
    return result.stdout.trim().replace(/\\/g, '/');
  }
  return value.replace(/\\/g, '/');
}

export {
  assert,
  basename,
  existsSync,
  join,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  spawnSync,
  symlinkSync,
  tmpdir,
  writeFileSync,
};

export function runSourceOnlySnippet(snippet) {
  const result = spawnSync(
    bashBin,
    ['-lc', `set -e\nsource "$1" --source-only >/dev/null 2>&1\n${snippet}`, '_', toBashPath(installScript)],
    { encoding: 'utf8' },
  );

  assert.equal(
    result.status,
    0,
    [`exit=${result.status}`, `stdout:\n${result.stdout}`, `stderr:\n${result.stderr}`].join('\n'),
  );

  return result.stdout.trim();
}

export function runGit(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(
    result.status,
    0,
    [`git ${args.join(' ')}`, `exit=${result.status}`, `stdout:\n${result.stdout}`, `stderr:\n${result.stderr}`].join(
      '\n',
    ),
  );
  return result;
}

export function initGitRepo(repoRoot, readmeContent = 'seed\n') {
  writeFileSync(join(repoRoot, 'README.md'), readmeContent, 'utf8');
  runGit(['init', '-b', 'main'], repoRoot);
  runGit(['config', 'user.email', 'test@example.com'], repoRoot);
  runGit(['config', 'user.name', 'Test User'], repoRoot);
  runGit(['add', 'README.md'], repoRoot);
  runGit(['commit', '-m', 'init'], repoRoot);
}

export function addWorktree(repoRoot, worktreeRoot, branchName) {
  return runGit(['worktree', 'add', worktreeRoot, '-b', branchName], repoRoot);
}
