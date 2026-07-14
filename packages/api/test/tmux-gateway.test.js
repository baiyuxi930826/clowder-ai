import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { closeTmuxGatewayForShutdown, TmuxGateway } from '../dist/domains/terminal/tmux-gateway.js';

function hasTmux() {
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const describeTmux = hasTmux() ? describe : describe.skip;

describe('TmuxGateway lifecycle without a real tmux server', () => {
  it('waits for an admitted self-heal before shutdown and rejects new server operations', async () => {
    const commands = [];
    let rejectNewWindow;
    let markNewWindowStarted;
    const newWindowStarted = new Promise((resolve) => {
      markNewWindowStarted = resolve;
    });
    const runner = {
      async run(args) {
        commands.push(args);
        const command = args[2];
        if (command === 'new-window') {
          markNewWindowStarted();
          return new Promise((_resolve, reject) => {
            rejectNewWindow = reject;
          });
        }
        return { stdout: command === 'display-message' ? '%1' : '' };
      },
      runSync(args) {
        commands.push(args);
      },
    };
    const gateway = new TmuxGateway({ tmuxBin: '/fake/tmux', runner });
    await gateway.ensureServer('race');

    const pane = gateway.createPane('race');
    await newWindowStarted;
    const closing = gateway.closeAll();

    await assert.rejects(gateway.ensureServer('too-late'), /closing/i);
    assert.equal(commands.some((args) => args.at(-1) === 'kill-server'), false);

    rejectNewWindow(Object.assign(new Error('tmux command failed'), { stderr: 'no server running' }));
    assert.equal(await pane, '%1');
    await closing;

    const recreatedAt = commands.findIndex((args) => args[2] === 'new-session');
    const killedAt = commands.findIndex((args) => args.at(-1) === 'kill-server');
    assert.ok(recreatedAt >= 0, 'the admitted operation should finish its self-heal');
    assert.ok(killedAt > recreatedAt, 'shutdown must destroy the server only after self-heal settles');
  });

  it('closeAll destroys every tracked server and is idempotent', async () => {
    const commands = [];
    const runner = {
      async run(args) {
        commands.push(args);
        return { stdout: '' };
      },
      runSync(args) {
        commands.push(args);
      },
    };
    const gateway = new TmuxGateway({ tmuxBin: '/fake/tmux', runner });

    await gateway.ensureServer('shutdown-a');
    await gateway.ensureServer('shutdown-b');
    await gateway.closeAll();
    await gateway.closeAll();

    assert.deepEqual(
      commands.filter((args) => args.at(-1) === 'kill-server'),
      [
        ['-L', 'agentstudio-shutdown-a', 'kill-server'],
        ['-L', 'agentstudio-shutdown-b', 'kill-server'],
      ],
    );
  });

  it('closeAll aggregates unexpected destroy errors, cleans other servers, and retries retained servers', async () => {
    const killAttempts = new Map();
    let denyRetryServer = true;
    const runner = {
      async run() {
        return { stdout: '' };
      },
      runSync(args) {
        const socket = args[1];
        killAttempts.set(socket, (killAttempts.get(socket) ?? 0) + 1);
        if (socket === 'agentstudio-retry' && denyRetryServer) {
          throw new Error('permission denied');
        }
      },
    };
    const gateway = new TmuxGateway({ tmuxBin: '/fake/tmux', runner });
    await gateway.ensureServer('retry');
    await gateway.ensureServer('clean');

    await assert.rejects(
      gateway.closeAll(),
      (error) => error instanceof AggregateError && error.errors.length === 1 && /permission denied/.test(error.errors[0].message),
    );
    assert.equal(killAttempts.get('agentstudio-retry'), 1);
    assert.equal(killAttempts.get('agentstudio-clean'), 1, 'other tracked servers must still be cleaned');

    denyRetryServer = false;
    await gateway.closeAll();
    assert.equal(killAttempts.get('agentstudio-retry'), 2, 'failed server must remain tracked for retry');
    assert.equal(killAttempts.get('agentstudio-clean'), 1, 'successfully destroyed server must not be retried');
  });

  it('killPane ignores only explicit missing targets and propagates runner failures', async () => {
    let failure = new Error('permission denied');
    const runner = {
      async run(args) {
        if (args[2] === 'kill-pane') throw failure;
        return { stdout: '' };
      },
      runSync() {},
    };
    const gateway = new TmuxGateway({ tmuxBin: '/fake/tmux', runner });

    await assert.rejects(gateway.killPane('worktree', '%1'), /permission denied/);

    failure = Object.assign(new Error('tmux command failed'), { stderr: "can't find pane: %1" });
    await assert.doesNotReject(gateway.killPane('worktree', '%1'));
  });

  it('shutdown cleanup retries once and never interrupts the remaining close chain', async () => {
    let attempts = 0;
    const failures = [];
    const succeedsOnRetry = {
      async closeAll() {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary tmux cleanup failure');
      },
    };

    await assert.doesNotReject(
      closeTmuxGatewayForShutdown(succeedsOnRetry, (error, attempt) => failures.push({ error, attempt })),
    );
    assert.equal(attempts, 2);
    assert.deepEqual(failures.map(({ attempt }) => attempt), [1]);

    attempts = 0;
    failures.length = 0;
    const alwaysFails = {
      async closeAll() {
        attempts += 1;
        throw new Error(`persistent tmux cleanup failure ${attempts}`);
      },
    };

    await assert.doesNotReject(
      closeTmuxGatewayForShutdown(alwaysFails, (error, attempt) => failures.push({ error, attempt })),
    );
    assert.equal(attempts, 2);
    assert.deepEqual(failures.map(({ attempt }) => attempt), [1, 2]);
  });

  it('wires tracked tmux cleanup into the API onClose lifecycle', () => {
    const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

    assert.match(
      source,
      /app\.addHook\('onClose', async \(\) => \{\s*await closeTmuxGatewayForShutdown\(tmuxGateway,/,
    );
  });
});

describeTmux('TmuxGateway', () => {
  const TEST_WORKTREE = `test-gw-${Date.now()}`;
  let gateway;

  before(() => {
    gateway = new TmuxGateway();
  });

  after(async () => {
    await gateway.destroyServer(TEST_WORKTREE);
  });

  it('socketName returns agentstudio-prefixed name', () => {
    assert.equal(gateway.socketName('foo'), 'agentstudio-foo');
  });

  it('ensureServer creates tmux server and returns socket name', async () => {
    const sock = await gateway.ensureServer(TEST_WORKTREE);
    assert.equal(sock, `agentstudio-${TEST_WORKTREE}`);
  });

  it('createPane creates a pane and returns pane ID', async () => {
    const paneId = await gateway.createPane(TEST_WORKTREE, {
      cols: 80,
      rows: 24,
      cwd: '/tmp',
    });
    assert.ok(paneId, 'pane ID should be non-empty');
    assert.match(paneId, /^%\d+$/);
  });

  it('createPane recreates the tmux server when the cached server died externally', async () => {
    const initialPaneId = await gateway.createPane(TEST_WORKTREE, { cols: 80, rows: 24, cwd: '/tmp' });
    assert.match(initialPaneId, /^%\d+$/);

    execFileSync(gateway.tmuxBin, ['-L', gateway.socketName(TEST_WORKTREE), 'kill-server'], { stdio: 'ignore' });

    const recoveredPaneId = await gateway.createPane(TEST_WORKTREE, { cols: 80, rows: 24, cwd: '/tmp' });
    assert.match(recoveredPaneId, /^%\d+$/);

    const panes = await gateway.listPanes(TEST_WORKTREE);
    assert.ok(
      panes.some((pane) => pane.paneId === recoveredPaneId),
      'recreated server should expose the new pane',
    );
  });

  it('createPane recovers when a crashed tmux server leaves a stale socket before first use in a fresh gateway', async () => {
    const crashedWorktree = `${TEST_WORKTREE}-crashed`;
    const firstGateway = new TmuxGateway();
    const initialPaneId = await firstGateway.createPane(crashedWorktree, { cols: 80, rows: 24, cwd: '/tmp' });
    assert.match(initialPaneId, /^%\d+$/);

    const sock = firstGateway.socketName(crashedWorktree);
    const serverPid = Number(
      execFileSync(firstGateway.tmuxBin, ['-L', sock, 'display-message', '-p', '#{pid}'], {
        encoding: 'utf8',
      }).trim(),
    );
    assert.ok(serverPid > 0, 'server pid should be available');

    process.kill(serverPid, 'SIGKILL');
    await new Promise((r) => setTimeout(r, 200));

    const freshGateway = new TmuxGateway();
    const recoveredPaneId = await freshGateway.createPane(crashedWorktree, { cols: 80, rows: 24, cwd: '/tmp' });
    assert.match(recoveredPaneId, /^%\d+$/);

    const panes = await freshGateway.listPanes(crashedWorktree);
    assert.ok(
      panes.some((pane) => pane.paneId === recoveredPaneId),
      'fresh gateway should recreate the crashed tmux server and expose the pane',
    );

    await freshGateway.destroyServer(crashedWorktree);
    await firstGateway.destroyServer(crashedWorktree);
  });

  it('listPanes returns at least one pane', async () => {
    const panes = await gateway.listPanes(TEST_WORKTREE);
    assert.ok(panes.length >= 1);
    assert.ok(panes[0].paneId.startsWith('%'));
    assert.ok(panes[0].panePid > 0);
    assert.ok(panes[0].paneWidth > 0);
    assert.ok(panes[0].paneHeight > 0);
  });

  it('resizePane executes without error', async () => {
    const panes = await gateway.listPanes(TEST_WORKTREE);
    const paneId = panes[0].paneId;
    // tmux resize-pane is constrained by window size, so we just verify no throw
    await gateway.resizePane(TEST_WORKTREE, paneId, 60, 20);

    const updated = await gateway.listPanes(TEST_WORKTREE);
    const resized = updated.find((p) => p.paneId === paneId);
    assert.ok(resized, 'pane should still exist after resize');
  });

  it('sendKeys sends command to pane and capturePane reads output', async () => {
    const panes = await gateway.listPanes(TEST_WORKTREE);
    const paneId = panes[0].paneId;

    await gateway.sendKeys(TEST_WORKTREE, paneId, 'echo tmux-gateway-test-marker');
    // Give shell time to process
    await new Promise((r) => setTimeout(r, 600));

    const output = await gateway.capturePane(TEST_WORKTREE, paneId);
    assert.ok(
      output.includes('tmux-gateway-test-marker'),
      `output should contain marker, got: ${output.substring(0, 200)}`,
    );
  });

  it('killPane removes a specific pane', async () => {
    // Re-create server for this test
    await gateway.ensureServer(TEST_WORKTREE);
    const paneId = await gateway.createPane(TEST_WORKTREE, { cols: 80, rows: 24, cwd: '/tmp' });
    const before = await gateway.listPanes(TEST_WORKTREE);
    assert.ok(before.some((p) => p.paneId === paneId));

    await gateway.killPane(TEST_WORKTREE, paneId);
    // Small delay for tmux to process
    await new Promise((r) => setTimeout(r, 100));
    const after = await gateway.listPanes(TEST_WORKTREE);
    assert.ok(!after.some((p) => p.paneId === paneId), 'killed pane should be gone');
  });

  it('killPane on non-existent pane does not throw', async () => {
    await gateway.killPane(TEST_WORKTREE, '%9999');
    // Should not throw
  });

  it('destroyServer kills the tmux server', async () => {
    await gateway.destroyServer(TEST_WORKTREE);
    const panes = await gateway.listPanes(TEST_WORKTREE);
    assert.equal(panes.length, 0);
  });

  it('destroyServer on non-existent server does not throw', async () => {
    await gateway.destroyServer('nonexistent-server-xyz');
    // Should not throw
  });

  it('listPanes on non-existent server returns empty', async () => {
    const panes = await gateway.listPanes('nonexistent-server-xyz');
    assert.deepEqual(panes, []);
  });
});
