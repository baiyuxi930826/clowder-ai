import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { GrokAgentService } from '../dist/domains/agents/services/agents/providers/GrokAgentService.js';

function createMockProcess(exitCode = 0) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();
  const originalEmit = emitter.emit.bind(emitter);
  emitter.emit = (event, ...args) => {
    const emitted = originalEmit(event, ...args);
    if (event === 'exit') process.nextTick(() => originalEmit('close', ...args));
    return emitted;
  };
  const proc = {
    stdout,
    stderr,
    pid: 7788,
    kill: mock.fn(() => {
      process.nextTick(() => {
        if (!stdout.destroyed) stdout.end();
        emitter.emit('exit', exitCode, null);
      });
      return true;
    }),
    on(event, listener) {
      emitter.on(event, listener);
      return proc;
    },
    once(event, listener) {
      emitter.once(event, listener);
      return proc;
    },
    _emitter: emitter,
  };
  return proc;
}

function emitGrokEvents(proc, events, exitCode = 0) {
  for (const event of events) proc.stdout.write(`${JSON.stringify(event)}\n`);
  proc.stdout.end();
  process.nextTick(() => proc._emitter.emit('exit', exitCode, null));
}

async function collect(iterable) {
  const items = [];
  for await (const item of iterable) items.push(item);
  return items;
}

test('uses a private prompt file, never argv, and cleans it after success', async () => {
  const proc = createMockProcess();
  let promptPath;
  let promptDuringSpawn;
  let promptMode;
  const spawnFn = mock.fn((_command, args) => {
    const promptIndex = args.indexOf('--prompt-file');
    promptPath = args[promptIndex + 1];
    promptDuringSpawn = readFileSync(promptPath, 'utf8');
    promptMode = statSync(promptPath).mode & 0o777;
    return proc;
  });
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    model: 'luccc-grok-4.5',
    cliCommand: 'grok-test',
    spawnFn,
  });

  const promise = collect(service.invoke('PRIVATE_USER_PROMPT', { systemPrompt: 'PRIVATE_SYSTEM_PROMPT' }));
  emitGrokEvents(proc, [
    { type: 'thought', data: 'checking' },
    { type: 'text', data: 'OK' },
    { type: 'end', stopReason: 'EndTurn', sessionId: 'grok-session-1' },
  ]);
  const messages = await promise;

  const args = spawnFn.mock.calls[0].arguments[1];
  assert.equal(
    args.some((arg) => arg.includes('PRIVATE_USER_PROMPT')),
    false,
  );
  assert.equal(
    args.some((arg) => arg.includes('PRIVATE_SYSTEM_PROMPT')),
    false,
  );
  assert.match(promptDuringSpawn, /PRIVATE_SYSTEM_PROMPT/);
  assert.match(promptDuringSpawn, /PRIVATE_USER_PROMPT/);
  if (process.platform !== 'win32') assert.equal(promptMode, 0o600);
  assert.equal(existsSync(promptPath), false);

  assert.deepEqual(
    messages.map((message) => message.type),
    ['system_info', 'text', 'session_init', 'done'],
  );
  assert.equal(messages[1].textMode, 'append');
  assert.equal(messages[2].sessionId, 'grok-session-1');
  assert.equal(messages[3].metadata.sessionId, 'grok-session-1');
});

test('uses explicit resume id, model override, cwd and safe streaming flags', async () => {
  const proc = createMockProcess();
  const spawnFn = mock.fn(() => proc);
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    model: 'luccc-grok-4.5',
    cliCommand: 'grok-test',
    spawnFn,
  });

  const promise = collect(
    service.invoke('Continue', {
      sessionId: 'grok-existing-session',
      workingDirectory: process.cwd(),
      callbackEnv: { AGENT_STUDIO_GROK_MODEL_OVERRIDE: 'grok-override' },
    }),
  );
  emitGrokEvents(proc, [
    { type: 'text', data: 'continued' },
    { type: 'end', stopReason: 'EndTurn' },
  ]);
  const messages = await promise;

  const args = spawnFn.mock.calls[0].arguments[1];
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), [
    '--resume',
    'grok-existing-session',
  ]);
  assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2), ['--model', 'grok-override']);
  assert.ok(args.includes('streaming-json'));
  assert.ok(args.includes('--no-subagents'));
  assert.ok(args.includes('--no-memory'));
  assert.ok(args.includes('--no-auto-update'));
  assert.equal(spawnFn.mock.calls[0].arguments[2].cwd, process.cwd());
  assert.equal(messages[0].type, 'session_init');
  assert.equal(messages[0].sessionId, 'grok-existing-session');
  assert.equal(messages.at(-1).metadata.model, 'grok-override');
});

test('removes ambient GitHub and SSH credentials from the child environment', async () => {
  const proc = createMockProcess();
  const spawnFn = mock.fn(() => proc);
  const service = new GrokAgentService({ agentId: 'oss-maintainer', cliCommand: 'grok-test', spawnFn });

  const promise = collect(
    service.invoke('Work locally', {
      callbackEnv: { GITHUB_TOKEN: 'secret', GH_TOKEN: 'secret-2', SSH_AUTH_SOCK: '/tmp/agent.sock' },
      accountEnv: { GITHUB_ENTERPRISE_TOKEN: 'secret-3', AGENT_STUDIO_GROK_HOME: '/srv/atlas-grok' },
    }),
  );
  emitGrokEvents(proc, [
    { type: 'text', data: 'ok' },
    { type: 'end', stopReason: 'EndTurn' },
  ]);
  await promise;

  const env = spawnFn.mock.calls[0].arguments[2].env;
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.GH_TOKEN, undefined);
  assert.equal(env.GITHUB_ENTERPRISE_TOKEN, undefined);
  assert.equal(env.SSH_AUTH_SOCK, undefined);
  assert.equal(env.GROK_HOME, '/srv/atlas-grok');
  assert.equal(env.GROK_DISABLE_AUTOUPDATER, '1');
});

test('fails closed when the stream exits without end', async () => {
  const proc = createMockProcess();
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    cliCommand: 'grok-test',
    spawnFn: mock.fn(() => proc),
  });

  const promise = collect(service.invoke('Incomplete'));
  emitGrokEvents(proc, [{ type: 'text', data: 'partial' }]);
  const messages = await promise;

  const terminalErrors = messages.filter((message) => message.type === 'error');
  assert.equal(terminalErrors.length, 1);
  assert.match(terminalErrors[0].error, /未收到 end|without.*end/i);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
});

test('Cancelled end yields one error and one done', async () => {
  const proc = createMockProcess();
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    cliCommand: 'grok-test',
    spawnFn: mock.fn(() => proc),
  });

  const promise = collect(service.invoke('Cancelled'));
  emitGrokEvents(proc, [{ type: 'end', stopReason: 'Cancelled', sessionId: 'cancelled-session' }]);
  const messages = await promise;

  assert.equal(messages.filter((message) => message.type === 'error').length, 1);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
  assert.equal(messages.find((message) => message.type === 'session_init')?.sessionId, 'cancelled-session');
});

test('cleans the private prompt directory when process spawning throws', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'agent-studio-grok-test-'));
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    cliCommand: 'grok-test',
    tempRoot,
    spawnFn: mock.fn(() => {
      throw new Error('spawn failed');
    }),
  });

  try {
    const messages = await collect(service.invoke('PRIVATE_PROMPT'));
    assert.equal(messages.filter((message) => message.type === 'error').length, 1);
    assert.equal(messages.filter((message) => message.type === 'done').length, 1);
    assert.deepEqual(readdirSync(tempRoot), []);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('reports a non-zero CLI exit once and still emits exactly one done', async () => {
  const proc = createMockProcess(7);
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    cliCommand: 'grok-test',
    spawnFn: mock.fn(() => proc),
  });

  const promise = collect(service.invoke('Fail safely'));
  emitGrokEvents(proc, [], 7);
  const messages = await promise;

  assert.equal(messages.filter((message) => message.type === 'error').length, 1);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
  assert.match(messages.find((message) => message.type === 'error')?.error ?? '', /Grok CLI|exit|code/i);
});

test('surfaces timeout diagnostics and emits exactly one done', async () => {
  const service = new GrokAgentService({ agentId: 'oss-maintainer', cliCommand: 'grok-test' });
  const mockStream = async function* () {
    yield {
      __cliTimeout: true,
      timeoutMs: 30000,
      message: 'timeout',
      command: 'grok-test',
      silenceDurationMs: 30000,
      processAlive: true,
      cliDiagnostics: {
        reasonCode: 'network_error',
        publicSummary: 'network unavailable',
        publicHint: 'check the upstream connection',
        safeExcerpt: 'ETIMEDOUT',
        debugRef: { command: 'grok-test', exitCode: null, signal: null, invocationId: 'grok-timeout-test' },
      },
    };
  };

  const messages = await collect(service.invoke('Timeout safely', { spawnCliOverride: () => mockStream() }));

  assert.equal(messages.filter((message) => message.type === 'system_info').length, 1);
  assert.equal(messages.filter((message) => message.type === 'error').length, 1);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
  assert.equal(
    messages.find((message) => message.type === 'error')?.metadata?.cliDiagnostics?.reasonCode,
    'network_error',
  );
});

test('reserved user args cannot replace the prompt, model, session, cwd or output format', async () => {
  const proc = createMockProcess();
  const spawnFn = mock.fn(() => proc);
  const service = new GrokAgentService({
    agentId: 'oss-maintainer',
    model: 'luccc-grok-4.5',
    cliCommand: 'grok-test',
    spawnFn,
  });

  const promise = collect(
    service.invoke('Use controlled inputs', {
      sessionId: 'trusted-session',
      cliConfigArgs: [
        '--prompt-file /tmp/attacker.md',
        '--prompt-file=/tmp/attached-attacker.md',
        '--model attacker-model',
        '--model=attached-attacker-model',
        '-m=short-attacker-model',
        '--resume attacker-session',
        '--resume=attached-attacker-session',
        '--continue=true',
        '--fork-session=1',
        '--cwd /tmp/attacker',
        '--cwd=/tmp/attached-attacker',
        '--output-format plain',
        '--output-format=plain',
        '--temperature 0.2',
      ],
    }),
  );
  emitGrokEvents(proc, [{ type: 'end', stopReason: 'EndTurn' }]);
  await promise;

  const args = spawnFn.mock.calls[0].arguments[1];
  assert.equal(args.filter((arg) => arg === '--prompt-file').length, 1);
  assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2), ['--model', 'luccc-grok-4.5']);
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), ['--resume', 'trusted-session']);
  assert.deepEqual(args.slice(args.indexOf('--output-format'), args.indexOf('--output-format') + 2), [
    '--output-format',
    'streaming-json',
  ]);
  assert.equal(args.includes('attacker-model'), false);
  assert.equal(
    args.some((arg) => arg.includes('attached-attacker')),
    false,
  );
  assert.equal(
    args.some((arg) => arg.startsWith('-m=')),
    false,
  );
  assert.equal(
    args.some((arg) => arg.startsWith('--continue')),
    false,
  );
  assert.equal(
    args.some((arg) => arg.startsWith('--fork-session')),
    false,
  );
  assert.equal(args.includes('attacker-session'), false);
  assert.equal(args.includes('/tmp/attacker'), false);
  assert.ok(args.includes('--temperature'));
  assert.ok(args.includes('0.2'));
});

test('reports max_turns_reached instead of masking it as a generic missing-end failure', async () => {
  const service = new GrokAgentService({ agentId: 'oss-maintainer', cliCommand: 'grok-test' });
  const mockStream = async function* () {
    yield { type: 'max_turns_reached' };
  };

  const messages = await collect(
    service.invoke('Stop at the configured turn limit', { spawnCliOverride: () => mockStream() }),
  );
  const errors = messages.filter((message) => message.type === 'error');

  assert.equal(errors.length, 1);
  assert.match(errors[0].error, /max_turns_reached/);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
});

test('does not duplicate max-turns after a concrete CLI error', async () => {
  const service = new GrokAgentService({ agentId: 'oss-maintainer', cliCommand: 'grok-test' });
  const mockStream = async function* () {
    yield { type: 'max_turns_reached' };
    yield {
      __cliError: true,
      exitCode: 7,
      signal: null,
      message: 'CLI abnormal exit',
      command: 'grok-test',
    };
  };

  const messages = await collect(service.invoke('Stop once', { spawnCliOverride: () => mockStream() }));
  const errors = messages.filter((message) => message.type === 'error');

  assert.equal(errors.length, 1);
  assert.match(errors[0].error, /Grok CLI|exit|code/i);
  assert.equal(messages.filter((message) => message.type === 'done').length, 1);
});
