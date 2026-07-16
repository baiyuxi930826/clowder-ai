/**
 * F167 C2 AC-C7 — route-serial integration: verdict-no-pass hint emission.
 *
 * Pure detector behavior is covered in `verdict-detect.test.js`. This suite
 * locks the wire-up between route-serial and the detector: when a agent's
 * output contains a review verdict keyword AND has no line-start @mention
 * AND collected tool names include no hold_ball, route-serial appends a
 * connector message with `source.connector === 'verdict-no-pass-hint'`.
 *
 * Scope: verify side effect on messageStore.append. We don't verify chain
 * routing (there IS no next agent — that's the whole point of the warning).
 *
 * Prompt-first, non-blocking. Emission failures inside try/catch must not
 * break routing; that's covered implicitly by the try/catch in route-serial.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { agentRegistry } from '@agent-studio/shared';

let agentRegistryLock = Promise.resolve();

async function withAgentRegistryLock(fn) {
  const previous = agentRegistryLock;
  let release;
  agentRegistryLock = new Promise((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

function createCapturingService(agentId, text) {
  const calls = [];
  return {
    calls,
    async *invoke(prompt) {
      calls.push(prompt);
      yield { type: 'text', agentId, content: text, timestamp: Date.now() };
      yield { type: 'done', agentId, timestamp: Date.now() };
    },
  };
}

/**
 * Mimics a agent that outputs a verdict AND makes a structured MCP routing call
 * (e.g. `agent_studio_post_message` with `targetAgents`). The tool_use event is yielded
 * mid-stream, exactly as providers emit it during real invocations.
 */
function createToolCallingService(agentId, text, toolName, toolInput) {
  const calls = [];
  return {
    calls,
    async *invoke(prompt) {
      calls.push(prompt);
      yield { type: 'text', agentId, content: text, timestamp: Date.now() };
      yield {
        type: 'tool_use',
        agentId,
        toolName,
        toolInput,
        id: `tool-${Date.now()}`,
        timestamp: Date.now(),
      };
      yield { type: 'done', agentId, timestamp: Date.now() };
    },
  };
}

function createMockDeps(services, appendedMessages) {
  let counter = 0;
  return {
    services,
    invocationDeps: {
      registry: {
        create: () => ({ invocationId: `inv-${++counter}`, callbackToken: `tok-${counter}` }),
        verify: async () => ({ ok: false, reason: 'unknown_invocation' }),
      },
      sessionManager: {
        get: async () => undefined,
        getOrCreate: async () => ({}),
        resolveWorkingDirectory: () => '/tmp/test',
      },
      threadStore: null,
      apiUrl: 'http://127.0.0.1:3004',
    },
    messageStore: {
      append: async (msg) => {
        const stored = {
          id: `msg-${++counter}`,
          userId: msg.userId ?? '',
          agentId: msg.agentId ?? null,
          content: msg.content ?? '',
          mentions: msg.mentions ?? [],
          timestamp: msg.timestamp ?? 0,
          source: msg.source,
        };
        appendedMessages.push(stored);
        return stored;
      },
      getById: () => null,
      getRecent: () => [],
      getMentionsFor: () => [],
      getBefore: () => [],
      getByThread: () => [],
      getByThreadAfter: () => [],
      getByThreadBefore: () => [],
    },
  };
}

async function loadRealRoster() {
  const { loadAgentConfig, toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
  const runtimeConfigs = toAllAgentConfigs(loadAgentConfig());
  agentRegistry.reset();
  for (const [id, config] of Object.entries(runtimeConfigs)) {
    agentRegistry.register(id, config);
  }
}

async function runRoute(text, threadId) {
  return withAgentRegistryLock(async () => {
    const original = agentRegistry.getAllConfigs();
    await loadRealRoster();
    const appended = [];
    try {
      const { routeSerial } = await import('../dist/domains/agents/services/agents/routing/route-serial.js');
      const opusService = createCapturingService('opus', text);
      // codex stub — needed when the opus output routes the ball to @codex.
      // Emits a terminal reply with no further @mention so the chain ends there.
      const codexService = createCapturingService('codex', 'ack, no further action.');
      const deps = createMockDeps({ opus: opusService, codex: codexService }, appended);
      for await (const _ of routeSerial(deps, ['opus'], 'verdict test', 'user1', threadId, {
        thinkingMode: 'play',
      })) {
      }
      return { appended, opusCalls: opusService.calls };
    } finally {
      agentRegistry.reset();
      for (const [id, config] of Object.entries(original)) {
        agentRegistry.register(id, config);
      }
    }
  });
}

async function runRouteWithTool(text, threadId, toolName, toolInput) {
  return withAgentRegistryLock(async () => {
    const original = agentRegistry.getAllConfigs();
    await loadRealRoster();
    const appended = [];
    try {
      const { routeSerial } = await import('../dist/domains/agents/services/agents/routing/route-serial.js');
      const opusService = createToolCallingService('opus', text, toolName, toolInput);
      const codexService = createCapturingService('codex', 'ack, no further action.');
      const deps = createMockDeps({ opus: opusService, codex: codexService }, appended);
      for await (const _ of routeSerial(deps, ['opus'], 'verdict test', 'user1', threadId, {
        thinkingMode: 'play',
      })) {
      }
      return { appended };
    } finally {
      agentRegistry.reset();
      for (const [id, config] of Object.entries(original)) {
        agentRegistry.register(id, config);
      }
    }
  });
}

describe('F167 C2 AC-C7: route-serial verdict-no-pass hint emission', () => {
  test('LGTM with no @mention + no hold_ball → emits verdict-no-pass-hint', async () => {
    const { appended } = await runRoute('LGTM, all tests pass', 'thread-vh-1');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.ok(hint, 'must append a message whose source.connector === verdict-no-pass-hint');
    assert.equal(hint.userId, 'system');
    assert.equal(hint.agentId, null);
    assert.match(hint.content, /传球|hold_ball/);
    assert.equal(hint.source.icon, '🏓');
    assert.equal(hint.source.meta.presentation, 'system_notice');
  });

  test('Chinese verdict (修改建议) with no @ + no hold_ball → emits hint', async () => {
    const { appended } = await runRoute('修改建议：重命名 foo → bar', 'thread-vh-2');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.ok(hint, 'Chinese verdict must also trigger the hint');
  });

  test('verdict + line-start @mention → NO hint (ball was passed)', async () => {
    const { appended } = await runRoute('LGTM\n@codex review 一下', 'thread-vh-3');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'line-start @ means ball was routed — hint must not fire');
  });

  test('plain chatter with no verdict keyword → NO hint', async () => {
    const { appended } = await runRoute('let me think about this more', 'thread-vh-4');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'no verdict keyword → hint must not fire');
  });

  test('verdict + agent_studio_post_message.targetAgents → NO hint (structured MCP ball-pass)', async () => {
    const { appended } = await runRouteWithTool('LGTM, review done', 'thread-vh-5', 'agent_studio_post_message', {
      content: 'review done',
      targetAgents: ['codex'],
    });
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'structured post_message.targetAgents must exempt the hint');
  });

  test('verdict + agent_studio_multi_mention.targets → NO hint', async () => {
    const { appended } = await runRouteWithTool('修改建议：拆分这个函数', 'thread-vh-6', 'agent_studio_multi_mention', {
      targets: ['codex', 'gemini'],
      question: 'review this',
      callbackTo: 'opus',
    });
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'structured multi_mention.targets must exempt the hint');
  });

  test('verdict + post_message WITHOUT targetAgents → hint fires (passive post, not routing)', async () => {
    // Calling post_message without targetAgents is just posting to the thread — it doesn't
    // route the ball to any specific agent. Hint should still fire.
    const { appended } = await runRouteWithTool('LGTM, check is done', 'thread-vh-7', 'agent_studio_post_message', {
      content: 'done',
    });
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.ok(hint, 'post_message without targetAgents does not constitute routing → hint fires');
  });

  test('provider-prefixed tool name (mcp__agent-studio__agent_studio_post_message) + targetAgents → NO hint', async () => {
    const { appended } = await runRouteWithTool('LGTM', 'thread-vh-8', 'mcp__agent-studio__agent_studio_post_message', {
      targetAgents: ['codex'],
    });
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'provider-wrapped tool names must still match structured routing');
  });

  test('long post_message payload with targetAgents still suppresses hint', async () => {
    const { appended } = await runRouteWithTool('LGTM, review done', 'thread-vh-9', 'agent_studio_post_message', {
      content: 'x'.repeat(400),
      targetAgents: ['codex'],
    });
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(
      hint,
      undefined,
      'structured routing must be read from raw toolInput, not truncated StoredToolEvent.detail',
    );
  });

  test('verdict + line-start @co-creator → NO hint (砚砚 GPT-5.5 fix 2026-04-25)', async () => {
    // Regression lock: agent ending its review/summary with line-start co-creator
    // mention (legitimate escalation to user) was triggering false-positive
    // verdict-no-pass-hint because parseA2AMentions only returns agent handles. Fix:
    // route-serial now also calls detectUserMention and passes hasCoCreatorLineStartMention.
    //
    // NOTE: test fixture's coCreator config is `{mentionPatterns: ['@co-creator']}` +
    // defaults `['@co-creator', '@co-creator']`. Production agent-config.json adds
    // ['@co-creator', '@co-creator', '@co-creator']; the same code path covers all configured patterns.
    const { appended } = await runRoute('放行延续到 abc12345。\n\n@co-creator', 'thread-vh-10');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'line-start co-creator mention is a legitimate exit; no hint');
  });

  test('verdict + line-start @co-creator (CJK co-creator) → NO hint', async () => {
    const { appended } = await runRoute('LGTM\n\n@co-creator 已确认', 'thread-vh-11');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.equal(hint, undefined, 'CJK co-creator handle co-creator is also a legitimate exit');
  });

  test('verdict + inline @co-creator (NOT line-start) + no other exit → hint fires (control)', async () => {
    // Negative control: inline (mid-line) co-creator mention doesn't count as
    // line-start exit. Hint should still fire.
    const { appended } = await runRoute('LGTM, ask @co-creator to confirm later please', 'thread-vh-12');
    const hint = appended.find((m) => m.source?.connector === 'verdict-no-pass-hint');
    assert.ok(hint, 'inline (mid-line) co-creator mention is not a line-start exit; hint must fire');
  });
});
