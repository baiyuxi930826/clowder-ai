import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { AgentPaneRegistry } from '../dist/domains/terminal/agent-pane-registry.js';
import { createTmuxSpawnOverride } from '../dist/domains/terminal/tmux-agent-spawner.js';
import { TmuxGateway } from '../dist/domains/terminal/tmux-gateway.js';

function hasTmux() {
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const describeTmux = hasTmux() ? describe : describe.skip;

async function collect(iterable) {
  const values = [];
  for await (const value of iterable) values.push(value);
  return values;
}

describe('createTmuxSpawnOverride timing without a real tmux server', () => {
  const gateway = { ensureServer: async () => {} };

  it('skips pane metadata and parse errors, then records the first valid NDJSON event only', async () => {
    const timings = [];
    const clockValues = [1_000, 1_015];
    const now = () => {
      const value = clockValues.shift();
      assert.notEqual(value, undefined, 'tmux timing clock must stop after the first valid event');
      return value;
    };
    const spawnInTmux = async function* () {
      yield { __tmuxPaneCreated: true, paneId: '%1', worktreeId: 'worktree' };
      yield { __parseError: true, line: 'not-json', error: 'invalid' };
      yield { type: 'message', text: 'first' };
      yield { type: 'message', text: 'second' };
      return { paneId: '%1' };
    };
    const override = createTmuxSpawnOverride('worktree', 'inv-1', 'user-1', gateway, undefined, {
      spawnInTmux,
      timing: { now, onTiming: (timing) => timings.push(timing) },
    });

    const events = await collect(override({ command: 'test-cli', args: [] }));

    assert.equal(events.length, 4, 'override must preserve its existing stream contract');
    assert.deepEqual(timings, [{ hadEvent: true, timeToFirstEventMs: 15 }]);
  });

  it('uses non-empty plainText activity from the tmux transport as TTFE', async () => {
    const timings = [];
    const clockValues = [2_000, 2_040];
    const spawnInTmux = async function* (_options, deps) {
      yield { __tmuxPaneCreated: true, paneId: '%2', worktreeId: 'worktree' };
      deps.timingObserver.recordEvent();
      yield {
        __cliPlainText: true,
        stdout: 'plain output',
        stderr: '',
        exitCode: 0,
        signal: null,
        command: 'test-cli',
      };
      return { paneId: '%2' };
    };
    const override = createTmuxSpawnOverride('worktree', 'inv-2', 'user-1', gateway, undefined, {
      spawnInTmux,
      timing: {
        now: () => clockValues.shift(),
        onTiming: (timing) => timings.push(timing),
      },
    });

    await collect(override({ command: 'test-cli', args: [], outputMode: 'plainText' }));

    assert.deepEqual(timings, [{ hadEvent: true, timeToFirstEventMs: 40 }]);
  });

  it('returns the inner generator and reports no event when the consumer stops at pane metadata', async () => {
    const timings = [];
    let cleaned = false;
    const spawnInTmux = async function* () {
      try {
        yield { __tmuxPaneCreated: true, paneId: '%3', worktreeId: 'worktree' };
        yield { type: 'message' };
      } finally {
        cleaned = true;
      }
    };
    const override = createTmuxSpawnOverride('worktree', 'inv-3', 'user-1', gateway, undefined, {
      spawnInTmux,
      timing: { now: () => 3_000, onTiming: (timing) => timings.push(timing) },
    });

    for await (const _event of override({ command: 'test-cli', args: [] })) break;

    assert.equal(cleaned, true, 'consumer return must close the active tmux transport generator');
    assert.deepEqual(timings, [{ hadEvent: false }]);
  });

  it('reports hadEvent=false when tmux server initialization throws', async () => {
    const timings = [];
    const failingGateway = {
      ensureServer: async () => {
        throw new Error('tmux initialization failed');
      },
    };
    const override = createTmuxSpawnOverride('worktree', 'inv-4', 'user-1', failingGateway, undefined, {
      spawnInTmux: async function* () {},
      timing: { onTiming: (timing) => timings.push(timing) },
    });

    await assert.rejects(collect(override({ command: 'test-cli', args: [] })), /tmux initialization failed/);
    assert.deepEqual(timings, [{ hadEvent: false }]);
  });
});

describeTmux('createTmuxSpawnOverride', () => {
  const WORKTREE = `test-override-${Date.now()}`;
  let gateway;
  let registry;

  before(() => {
    gateway = new TmuxGateway();
    registry = new AgentPaneRegistry();
  });

  after(async () => {
    await gateway.destroyServer(WORKTREE);
  });

  it('override yields events and registers pane in AgentPaneRegistry', async () => {
    const invocationId = 'override-inv-1';
    const override = createTmuxSpawnOverride(WORKTREE, invocationId, 'test-user', gateway, registry);

    const events = [];
    for await (const event of override({
      command: '/bin/sh',
      args: ['-c', 'echo \'{"type":"hello"}\''],
    })) {
      events.push(event);
    }

    const paneEvent = events.find((e) => e.__tmuxPaneCreated);
    assert.ok(paneEvent, 'should yield __tmuxPaneCreated');

    const pane = registry.getByInvocation(invocationId);
    assert.ok(pane, 'pane should be registered');
    assert.equal(pane.worktreeId, WORKTREE);
    assert.equal(pane.status, 'running');
  });

  it('override works without AgentPaneRegistry', async () => {
    const override = createTmuxSpawnOverride(WORKTREE, 'override-inv-2', 'test-user', gateway);

    const events = [];
    for await (const event of override({
      command: '/bin/sh',
      args: ['-c', 'echo \'{"type":"ok"}\''],
    })) {
      events.push(event);
    }

    const jsonEvents = events.filter((e) => e.type === 'ok');
    assert.equal(jsonEvents.length, 1);
  });
});
