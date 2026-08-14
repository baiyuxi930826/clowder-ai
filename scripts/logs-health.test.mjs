import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';

function bashPath(path) {
  if (process.platform !== 'win32') return path;
  return path.replace(/^([A-Za-z]):\\/, (_, drive) => `/${drive.toLowerCase()}/`).replaceAll('\\', '/');
}

describe('logs-health CLI raw archive path', () => {
  let tempRoot;
  let apiDataDir;
  let projectDataDir;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'agent-studio-logs-health-'));
    apiDataDir = join(tempRoot, 'packages', 'api', 'data');
    projectDataDir = join(tempRoot, 'data');
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  function run(archiveDir) {
    return spawnSync(shell, ['scripts/logs-health.sh', bashPath(apiDataDir), bashPath(projectDataDir)], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, CLI_RAW_ARCHIVE_DIR: archiveDir },
    });
  }

  test('uses the persistent default for a blank override', () => {
    const result = run('   ');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Forensics dir: ${bashPath(join(apiDataDir, 'logs', 'cli-raw-archive'))}`));
  });

  test('resolves a relative override from the API working directory', () => {
    const result = run('./custom/raw-archive');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Forensics dir: ${bashPath(dirname(apiDataDir))}/\\./custom/raw-archive`));
  });

  test('keeps an absolute override', () => {
    const archiveDir = bashPath(join(tempRoot, 'shared', 'raw-archive'));
    const result = run(archiveDir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Forensics dir: ${archiveDir}`));
  });
});
