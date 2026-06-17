#!/usr/bin/env node

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const testHome = mkdtempSync(join(tmpdir(), 'cat-cafe-test-home-'));
const realHome = process.env.HOME ?? process.env.USERPROFILE ?? '';

function pathEntries() {
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean);
}

function resolveWindowsBash() {
  const candidates = [
    process.env.BASH,
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ...pathEntries().map((entry) => `${entry.replace(/[\\/]$/, '')}\\bash.exe`),
  ].filter(Boolean);

  return candidates.find((candidate) => {
    if (!existsSync(candidate)) return false;
    return !/\\(System32|WindowsApps)\\bash\.exe$/i.test(candidate);
  });
}

const env = {
  ...process.env,
  HOME: testHome,
  CAT_CAFE_TEST_SANDBOX: process.env.CAT_CAFE_TEST_SANDBOX ?? '1',
  CAT_CAFE_TEST_REAL_HOME: process.env.CAT_CAFE_TEST_REAL_HOME ?? realHome,
  CAT_CAFE_DISABLE_SHARED_STATE_PREFLIGHT: '1',
  NODE_ENV: 'test',
};

delete env.CAT_CAFE_RUNTIME_ROOT;
delete env.CAT_CAFE_MCP_SERVER_PATH;
delete env.CAT_CAFE_WORKSPACE_ROOT;
delete env.DEFAULT_CAT_ID;

if (process.platform === 'win32') {
  const bash = resolveWindowsBash();
  if (bash) {
    const gitRoot = bash.replace(/\\usr\\bin\\bash\.exe$/i, '').replace(/\\bin\\bash\.exe$/i, '');
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows';
    const gitPathEntries = [
      dirname(bash),
      `${gitRoot}\\cmd`,
      `${gitRoot}\\bin`,
      `${systemRoot}\\System32`,
      `${systemRoot}`,
    ].filter((entry) => existsSync(entry));
    env.BASH = bash;
    env.PATH = `${gitPathEntries.join(delimiter)}${delimiter}${env.PATH ?? ''}`;
  }
}

const requestedTests = process.argv.slice(2);
const testTargets = requestedTests.length > 0 ? requestedTests : ['test/*.test.js', 'test/**/*.test.js'];

const result = spawnSync(
  process.execPath,
  [
    '--import',
    pathToFileURL(resolve('test/helpers/setup-cat-registry.js')).href,
    '--test',
    '--test-timeout=60000',
    ...testTargets,
  ],
  {
    stdio: 'inherit',
    env,
  },
);

rmSync(testHome, { recursive: true, force: true });

if (result.signal) {
  process.kill(process.pid, result.signal);
} else {
  process.exit(result.status ?? 1);
}
