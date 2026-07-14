import assert from 'node:assert/strict';
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

const { createCodexApiKeyHomeResolver } = await import(
  '../dist/domains/agents/services/agents/providers/codex-api-key-home.js'
);

const MARKER_FILENAME = '.agent-studio-home.json';
const RESOLVER_MODULE_URL = new URL(
  '../dist/domains/agents/services/agents/providers/codex-api-key-home.js',
  import.meta.url,
).href;
const RESOLVER_WORKER_SOURCE = String.raw`
const { syncBuiltinESMExports } = require('node:module');
const fs = require('node:fs');
const { parentPort, workerData } = require('node:worker_threads');

if (workerData.role === 'delayed-writer') {
  const originalWriteFileSync = fs.writeFileSync;
  let delayed = false;
  fs.writeFileSync = (path, data, options = {}) => {
    const normalizedOptions = typeof options === 'string' ? { encoding: options } : options;
    if (!delayed && normalizedOptions.flag === 'wx') {
      delayed = true;
      const descriptor = fs.openSync(path, 'wx', normalizedOptions.mode ?? 0o666);
      parentPort.postMessage({ type: 'exclusive-open' });
      Atomics.wait(new Int32Array(workerData.gate), 0, 0, 10_000);
      try {
        const bytes = Buffer.isBuffer(data)
          ? data
          : Buffer.from(data, normalizedOptions.encoding ?? 'utf8');
        fs.writeSync(descriptor, bytes, 0, bytes.length);
      } finally {
        fs.closeSync(descriptor);
      }
      return;
    }
    return originalWriteFileSync(path, data, options);
  };
}

if (workerData.role === 'observer') {
  const originalReadFileSync = fs.readFileSync;
  fs.readFileSync = (path, options) => {
    if (String(path).endsWith('${MARKER_FILENAME}')) {
      parentPort.postMessage({ type: 'marker-read' });
    }
    return originalReadFileSync(path, options);
  };
}

if (workerData.role === 'cleanup-failure') {
  const originalUnlinkSync = fs.unlinkSync;
  fs.unlinkSync = (path) => {
    if (String(path).endsWith('.tmp')) {
      const error = new Error('injected temporary marker cleanup failure');
      error.code = 'EPERM';
      throw error;
    }
    return originalUnlinkSync(path);
  };
}

syncBuiltinESMExports();

(async () => {
  const { createCodexApiKeyHomeResolver } = await import(workerData.moduleUrl);
  parentPort.postMessage({ type: 'started' });
  try {
    const result = createCodexApiKeyHomeResolver({ dataRoot: workerData.dataRoot }).resolve(
      workerData.scope,
    );
    parentPort.postMessage({ type: 'result', ok: true, result });
  } catch (error) {
    parentPort.postMessage({
      type: 'result',
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
})().catch((error) => {
  parentPort.postMessage({
    type: 'result',
    ok: false,
    error: error instanceof Error ? error.stack : String(error),
  });
});
`;

function makeTempRoot() {
  const trustedParent =
    process.platform === 'win32' ? process.env.LOCALAPPDATA?.trim() || homedir() : tmpdir();
  return mkdtempSync(join(trustedParent, 'codex-api-key-home-test-'));
}

function makeScope(overrides = {}) {
  return {
    userId: 'user-a',
    runtimeAccountId: 'account-a',
    agentId: 'owen',
    providerBaseUrl: 'https://relay.example.test/v1',
    ...overrides,
  };
}

function markerPathFor(result) {
  return join(dirname(result.homeDir), MARKER_FILENAME);
}

function modeBits(path) {
  return statSync(path).mode & 0o777;
}

function isWithin(root, candidate) {
  const pathFromRoot = relative(root, candidate);
  return (
    pathFromRoot === '' ||
    (!isAbsolute(pathFromRoot) && pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`))
  );
}

function createDirectoryLink(target, path, t) {
  try {
    symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'EACCES') {
      t.skip(`symbolic links unavailable on this host: ${error.code}`);
      return false;
    }
    throw error;
  }
}

function waitForWorkerMessage(worker, type, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`worker did not emit ${type} within ${timeoutMs}ms`));
    }, timeoutMs);
    const onMessage = (message) => {
      if (message?.type !== type) return;
      cleanup();
      resolve(message);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onExit = (code) => {
      cleanup();
      reject(new Error(`worker exited with code ${code} before emitting ${type}`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
  });
}

function createResolverWorker({ dataRoot, scope, role, gate }) {
  return new Worker(RESOLVER_WORKER_SOURCE, {
    eval: true,
    workerData: { dataRoot, gate, moduleUrl: RESOLVER_MODULE_URL, role, scope },
  });
}

test('resolves the same stable HOME for the same scope and canonical provider URL', () => {
  const dataRoot = makeTempRoot();
  try {
    const resolver = createCodexApiKeyHomeResolver({ dataRoot });
    const first = resolver.resolve(
      makeScope({ providerBaseUrl: 'https://Relay.Example.Test/v1/?trace=private#fragment' }),
    );
    const second = resolver.resolve(makeScope({ providerBaseUrl: 'https://relay.example.test/v1' }));

    assert.deepEqual(second, first);
    assert.equal(first.codexHomeDir, join(first.homeDir, '.codex'));
    assert.match(first.scopeHash, /^[a-f0-9]{64}$/);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('isolates HOME by user, runtime account, agent, and provider', () => {
  const dataRoot = makeTempRoot();
  try {
    const resolver = createCodexApiKeyHomeResolver({ dataRoot });
    const baseline = resolver.resolve(makeScope()).homeDir;
    const variants = [
      makeScope({ userId: 'user-b' }),
      makeScope({ runtimeAccountId: 'account-b' }),
      makeScope({ agentId: 'ethan' }),
      makeScope({ providerBaseUrl: 'https://other-relay.example.test/v1' }),
    ];

    for (const scope of variants) {
      assert.notEqual(resolver.resolve(scope).homeDir, baseline);
    }
    assert.equal(
      resolver.resolve(makeScope({ runtimeAccountId: undefined })).homeDir,
      resolver.resolve(makeScope({ runtimeAccountId: 'unbound' })).homeDir,
    );
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('creates owner-only managed directories and a redacted marker', () => {
  const dataRoot = makeTempRoot();
  try {
    const resolver = createCodexApiKeyHomeResolver({ dataRoot });
    const scope = makeScope({
      userId: 'raw-user-930826',
      runtimeAccountId: 'raw-account-42',
      agentId: 'raw-agent-owen',
      providerBaseUrl: 'https://raw-provider.example.test/private-path?token=raw-url-token',
    });
    const result = resolver.resolve(scope);
    const markerPath = markerPathFor(result);
    const markerText = readFileSync(markerPath, 'utf8');
    const visibleState = `${result.homeDir}\n${result.codexHomeDir}\n${markerText}`;

    assert.deepEqual(JSON.parse(markerText), { schemaVersion: 1, scopeHash: result.scopeHash });
    for (const rawValue of [
      scope.userId,
      scope.runtimeAccountId,
      scope.agentId,
      'raw-provider.example.test',
      'private-path',
      'raw-url-token',
    ]) {
      assert.doesNotMatch(visibleState, new RegExp(rawValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
    }

    const managedRoot = join(dataRoot, 'codex-api-key-homes');
    const versionRoot = join(managedRoot, 'v1');
    const scopeRoot = dirname(result.homeDir);
    for (const path of [managedRoot, versionRoot, scopeRoot, result.homeDir, result.codexHomeDir]) {
      assert.equal(lstatSync(path).isDirectory(), true, `${path} should be a directory`);
      if (process.platform !== 'win32') {
        assert.equal(modeBits(path), 0o700, `${path} should be owner-only`);
      }
    }
    if (process.platform !== 'win32') {
      assert.equal(modeBits(markerPath), 0o600, 'marker should be owner-readable only');
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('rejects a non-directory managed root', () => {
  const dataRoot = makeTempRoot();
  try {
    writeFileSync(join(dataRoot, 'codex-api-key-homes'), 'not-a-directory', 'utf8');
    const resolver = createCodexApiKeyHomeResolver({ dataRoot });

    assert.throws(() => resolver.resolve(makeScope()), /must be a directory/i);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test(
  'rejects a POSIX data root writable by group or others',
  { skip: process.platform === 'win32' },
  () => {
    const dataRoot = makeTempRoot();
    try {
      chmodSync(dataRoot, 0o722);
      const resolver = createCodexApiKeyHomeResolver({ dataRoot });

      assert.throws(() => resolver.resolve(makeScope()), /group or other writable/i);
    } finally {
      chmodSync(dataRoot, 0o700);
      rmSync(dataRoot, { recursive: true, force: true });
    }
  },
);

test(
  'rejects a POSIX data root owned by another uid',
  { skip: process.platform === 'win32' || typeof process.getuid !== 'function' },
  (t) => {
    if (process.getuid() !== 0) {
      t.skip('changing directory ownership requires a root test process');
      return;
    }

    const dataRoot = makeTempRoot();
    const originalOwner = statSync(dataRoot);
    try {
      chownSync(dataRoot, 1, originalOwner.gid);
      const resolver = createCodexApiKeyHomeResolver({ dataRoot });

      assert.throws(() => resolver.resolve(makeScope()), /owned by the current process user/i);
    } finally {
      chownSync(dataRoot, originalOwner.uid, originalOwner.gid);
      rmSync(dataRoot, { recursive: true, force: true });
    }
  },
);

test(
  'rejects a Windows data root outside the current user storage roots',
  { skip: process.platform !== 'win32' },
  (t) => {
    const candidateParent = realpathSync(process.cwd());
    const allowedRoots = [homedir(), process.env.LOCALAPPDATA]
      .filter(Boolean)
      .map((path) => realpathSync(path));
    if (allowedRoots.some((root) => isWithin(root, candidateParent))) {
      t.skip('the test workspace is already inside an allowed Windows user storage root');
      return;
    }

    const dataRoot = mkdtempSync(join(candidateParent, 'codex-api-key-home-untrusted-'));
    try {
      const resolver = createCodexApiKeyHomeResolver({ dataRoot });
      assert.throws(
        () => resolver.resolve(makeScope()),
        /must be within the current Windows user home or LocalAppData/i,
      );
    } finally {
      rmSync(dataRoot, { recursive: true, force: true });
    }
  },
);

test(
  'does not trust TEMP or TMP redirected outside Windows user storage roots',
  { skip: process.platform !== 'win32' },
  (t) => {
    const candidateParent = realpathSync(process.cwd());
    const allowedRoots = [homedir(), process.env.LOCALAPPDATA]
      .filter(Boolean)
      .map((path) => realpathSync(path));
    if (allowedRoots.some((root) => isWithin(root, candidateParent))) {
      t.skip('the test workspace is already inside an allowed Windows user storage root');
      return;
    }

    const redirectedTemp = mkdtempSync(join(candidateParent, 'codex-api-key-home-redirected-temp-'));
    const dataRoot = join(redirectedTemp, 'agent-studio-data');
    mkdirSync(dataRoot, { mode: 0o700 });
    const originalTemp = process.env.TEMP;
    const originalTmp = process.env.TMP;
    try {
      process.env.TEMP = redirectedTemp;
      process.env.TMP = redirectedTemp;
      assert.equal(realpathSync(tmpdir()), realpathSync(redirectedTemp));

      const resolver = createCodexApiKeyHomeResolver({ dataRoot });
      assert.throws(
        () => resolver.resolve(makeScope()),
        /must be within the current Windows user home or LocalAppData/i,
      );
    } finally {
      if (originalTemp === undefined) delete process.env.TEMP;
      else process.env.TEMP = originalTemp;
      if (originalTmp === undefined) delete process.env.TMP;
      else process.env.TMP = originalTmp;
      rmSync(redirectedTemp, { recursive: true, force: true });
    }
  },
);

test('rejects a symbolic-link data root', (t) => {
  const linkParent = makeTempRoot();
  const outsideRoot = makeTempRoot();
  try {
    const dataRoot = join(linkParent, 'linked-data-root');
    if (!createDirectoryLink(outsideRoot, dataRoot, t)) return;

    const resolver = createCodexApiKeyHomeResolver({ dataRoot });
    assert.throws(() => resolver.resolve(makeScope()), /must not be a symbolic link/i);
  } finally {
    rmSync(linkParent, { recursive: true, force: true });
    rmSync(outsideRoot, { recursive: true, force: true });
  }
});

test('rejects symbolic links at every managed directory layer', async (t) => {
  const layers = [
    ['managed root', ({ dataRoot }) => join(dataRoot, 'codex-api-key-homes')],
    ['version root', ({ dataRoot }) => join(dataRoot, 'codex-api-key-homes', 'v1')],
    ['scope root', ({ result }) => dirname(result.homeDir)],
    ['HOME', ({ result }) => result.homeDir],
    ['CODEX_HOME', ({ result }) => result.codexHomeDir],
  ];

  for (const [name, selectPath] of layers) {
    await t.test(name, (t) => {
      const dataRoot = makeTempRoot();
      const outsideRoot = makeTempRoot();
      try {
        const resolver = createCodexApiKeyHomeResolver({ dataRoot });
        const result = resolver.resolve(makeScope());
        const path = selectPath({ dataRoot, result });
        rmSync(path, { recursive: true, force: true });
        if (!createDirectoryLink(outsideRoot, path, t)) return;

        assert.throws(() => resolver.resolve(makeScope()), /must not be a symbolic link/i);
      } finally {
        rmSync(dataRoot, { recursive: true, force: true });
        rmSync(outsideRoot, { recursive: true, force: true });
      }
    });
  }
});

test('constructs and returns canonical paths from each real parent', (t) => {
  const realParent = makeTempRoot();
  const linkParent = makeTempRoot();
  try {
    const realDataRoot = join(realParent, 'nested-data-root');
    mkdirSync(realDataRoot, { mode: 0o700 });
    const linkedAncestor = join(linkParent, 'linked-ancestor');
    if (!createDirectoryLink(realParent, linkedAncestor, t)) return;
    const configuredDataRoot = join(linkedAncestor, 'nested-data-root');

    const result = createCodexApiKeyHomeResolver({ dataRoot: configuredDataRoot }).resolve(makeScope());
    const expectedHome = join(
      realpathSync(realDataRoot),
      'codex-api-key-homes',
      'v1',
      result.scopeHash,
      'home',
    );

    assert.equal(result.homeDir, expectedHome);
    assert.equal(result.codexHomeDir, join(expectedHome, '.codex'));
    assert.equal(result.homeDir, realpathSync(result.homeDir));
    assert.equal(result.codexHomeDir, realpathSync(result.codexHomeDir));
  } finally {
    rmSync(linkParent, { recursive: true, force: true });
    rmSync(realParent, { recursive: true, force: true });
  }
});

test('resolves one scope repeatedly and idempotently', () => {
  const dataRoot = makeTempRoot();
  try {
    const resolver = createCodexApiKeyHomeResolver({ dataRoot });
    const results = Array.from({ length: 32 }, () => resolver.resolve(makeScope()));

    for (const result of results.slice(1)) {
      assert.deepEqual(result, results[0]);
    }
    assert.equal(existsSync(markerPathFor(results[0])), true);
    assert.deepEqual(JSON.parse(readFileSync(markerPathFor(results[0]), 'utf8')), {
      schemaVersion: 1,
      scopeHash: results[0].scopeHash,
    });
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('does not expose a partial marker to a concurrent worker', async () => {
  const dataRoot = makeTempRoot();
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const gateView = new Int32Array(gate);
  let delayedWriter;
  let observer;
  try {
    delayedWriter = createResolverWorker({
      dataRoot,
      gate,
      role: 'delayed-writer',
      scope: makeScope(),
    });
    const writerOpened = waitForWorkerMessage(delayedWriter, 'exclusive-open');
    const writerResult = waitForWorkerMessage(delayedWriter, 'result');
    await writerOpened;

    observer = createResolverWorker({ dataRoot, gate, role: 'observer', scope: makeScope() });
    const observerRead = waitForWorkerMessage(observer, 'marker-read');
    const observerResult = waitForWorkerMessage(observer, 'result');
    await observerRead;

    Atomics.store(gateView, 0, 1);
    Atomics.notify(gateView, 0);
    const [writerOutcome, observerOutcome] = await Promise.all([writerResult, observerResult]);

    assert.equal(writerOutcome.ok, true, writerOutcome.error);
    assert.equal(observerOutcome.ok, true, observerOutcome.error);
    assert.deepEqual(observerOutcome.result, writerOutcome.result);
  } finally {
    Atomics.store(gateView, 0, 1);
    Atomics.notify(gateView, 0);
    await Promise.allSettled([delayedWriter?.terminate(), observer?.terminate()]);
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('keeps a published marker usable when temporary cleanup fails', async () => {
  const dataRoot = makeTempRoot();
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  let worker;
  try {
    worker = createResolverWorker({
      dataRoot,
      gate,
      role: 'cleanup-failure',
      scope: makeScope(),
    });
    const outcome = await waitForWorkerMessage(worker, 'result');

    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(existsSync(markerPathFor(outcome.result)), true);
    assert.deepEqual(JSON.parse(readFileSync(markerPathFor(outcome.result), 'utf8')), {
      schemaVersion: 1,
      scopeHash: outcome.result.scopeHash,
    });
  } finally {
    await worker?.terminate();
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
