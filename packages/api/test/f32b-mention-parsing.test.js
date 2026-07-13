/**
 * F32-b: Multi-variant mention parsing tests
 * Tests longest-match-first + token boundary + consumed interval algorithm
 */

import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { agentRegistry, createAgentId } from '@agent-studio/shared';

const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');
const { AgentRegistry } = await import('../dist/domains/agents/services/agents/registry/AgentRegistry.js');
const { ROUTE_CONTROL_TAGS } = await import('../dist/domains/agents/services/context/IntentParser.js');

/** Minimal mock service that yields text + done */
function createMockService(agentId) {
  return {
    agentId: createAgentId(agentId),
    invoke: async function* (prompt) {
      yield { type: 'text', agentId: createAgentId(agentId), content: `[${agentId}] ${prompt}`, timestamp: Date.now() };
      yield { type: 'done', agentId: createAgentId(agentId), timestamp: Date.now() };
    },
  };
}

function createMockRegistry() {
  let counter = 0;
  return {
    create: () => ({ invocationId: `inv-${++counter}`, callbackToken: `tok-${counter}` }),
    verify: async () => ({ ok: false, reason: 'unknown_invocation' }),
  };
}

function createMockMessageStore() {
  const rows = [];
  let seq = 0;
  const sorted = () => rows.slice().sort((a, b) => a.id.localeCompare(b.id));
  return {
    append: (msg) => {
      const stored = { ...msg, id: `msg-${String(++seq).padStart(6, '0')}`, threadId: msg.threadId ?? 'default' };
      rows.push(stored);
      return stored;
    },
    getById: (id) => rows.find((m) => m.id === id) ?? null,
    getRecent: (limit = 50) => sorted().slice(-limit),
    getMentionsFor: () => [],
    getByThread: () => [],
    getByThreadAfter: () => [],
    getByThreadBefore: () => [],
    deleteByThread: () => 0,
  };
}

function createMockThreadStore() {
  const participants = new Map();
  const activity = new Map();
  return {
    get: () => null,
    getParticipants: (threadId) => participants.get(threadId) ?? [],
    addParticipants: (threadId, agents) => {
      const existing = participants.get(threadId) ?? [];
      const merged = [...new Set([...existing, ...agents])];
      participants.set(threadId, merged);
      // Track activity
      const now = Date.now();
      for (const agentId of agents) {
        const key = `${threadId}:${agentId}`;
        const existing = activity.get(key) ?? { lastMessageAt: 0, messageCount: 0 };
        activity.set(key, { lastMessageAt: now, messageCount: existing.messageCount + 1 });
      }
    },
    // F032 P1-2: Return participants with activity
    getParticipantsWithActivity: (threadId) => {
      const agents = participants.get(threadId) ?? [];
      return agents
        .map((agentId) => {
          const key = `${threadId}:${agentId}`;
          const data = activity.get(key) ?? { lastMessageAt: 0, messageCount: 0 };
          return { agentId, lastMessageAt: data.lastMessageAt, messageCount: data.messageCount };
        })
        .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
    },
    updateParticipantActivity: (threadId, agentId) => {
      const agents = participants.get(threadId) ?? [];
      if (!agents.includes(agentId)) {
        participants.set(threadId, [...agents, agentId]);
      }
      const key = `${threadId}:${agentId}`;
      const existing = activity.get(key) ?? { lastMessageAt: 0, messageCount: 0 };
      activity.set(key, { lastMessageAt: Date.now(), messageCount: existing.messageCount + 1 });
    },
    updateLastActive: () => {},
  };
}

// Register variant agents for testing
const variantAgentConfigs = {
  'opus-45': {
    id: createAgentId('opus-45'),
    name: 'opus-45',
    displayName: 'Lead Architect 4.5',
    avatar: '/avatars/opus.png',
    color: { primary: '#9B7EBD', secondary: '#E8DFF5' },
    mentionPatterns: ['@opus-45', '@Lead Architect4.5'],
    provider: 'anthropic',
    defaultModel: 'claude-sonnet-4-5-20250929',
    mcpSupport: true,
    roleDescription: '主架构师',
    personality: '快速',
    roleId: 'lead-architect',
  },
};

// Track whether we registered (for cleanup)
let _registeredVariants = false;

before(() => {
  for (const [id, config] of Object.entries(variantAgentConfigs)) {
    if (!agentRegistry.has(id)) {
      agentRegistry.register(id, config);
      _registeredVariants = true;
    }
  }
});

after(() => {
  // agentRegistry has no unregister API, but since tests run in isolation this is fine
});

describe('F32-b: parseMentions (longest-match-first)', () => {
  /** Create a router with variant services registered */
  async function createVariantRouter() {
    const agentRegistry = new AgentRegistry();
    agentRegistry.register('opus', createMockService('opus'));
    agentRegistry.register('codex', createMockService('codex'));
    agentRegistry.register('gemini', createMockService('gemini'));
    agentRegistry.register('opus-45', createMockService('opus-45'));

    return new AgentRouter({
      agentRegistry,
      registry: createMockRegistry(),
      messageStore: createMockMessageStore(),
      threadStore: createMockThreadStore(),
    });
  }

  it('line-start @opus-45 routes to opus-45 only, not both opus and opus-45', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('@opus-45 帮我写个函数', 'test-thread');
    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['opus-45']);
  });

  it('line-start @opus routes to opus only, not opus-45', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('@opus 帮我看看', 'test-thread');
    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['opus']);
  });

  it('multiple line-start mentions → two distinct targets', async () => {
    const router = await createVariantRouter();
    const { targetAgents } = await router.resolveTargetsAndIntent('@opus\n@opus-45 一起来讨论', 'test-thread');
    assert.equal(targetAgents.length, 2);
    assert.ok(targetAgents.map(String).includes('opus'));
    assert.ok(targetAgents.map(String).includes('opus-45'));
  });

  it('line-start @Lead Architect4.5 routes to opus-45 (Chinese variant mention)', async () => {
    const router = await createVariantRouter();
    const { targetAgents } = await router.resolveTargetsAndIntent('@Lead Architect4.5 来帮忙', 'test-thread');
    assert.deepEqual(targetAgents.map(String), ['opus-45']);
  });

  it('token boundary: line-start @opus-45x does not match (no boundary after)', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('@opus-45x 不是智能体', 'test-thread');
    assert.equal(hasMentions, false);
    // Should fall through to default (opus) since no valid mention found
    assert.deepEqual(targetAgents.map(String), ['opus']);
  });

  it('token boundary: line-start @opus-45, (with comma) matches', async () => {
    const router = await createVariantRouter();
    const { targetAgents } = await router.resolveTargetsAndIntent('@opus-45，帮我看看代码', 'test-thread');
    assert.deepEqual(targetAgents.map(String), ['opus-45']);
  });

  it('preserves first-occurrence ordering', async () => {
    const router = await createVariantRouter();
    const { targetAgents } = await router.resolveTargetsAndIntent('@codex\n@opus 来看看', 'test-thread');
    assert.deepEqual(targetAgents.map(String), ['codex', 'opus']);
  });

  it('earliest position wins when same agent has short+long alias (cloud P1 regression)', async () => {
    const router = await createVariantRouter();
    // @Ethan (short alias, early) → opus, @codex (mid), @Lead Architect (long alias, late) → opus
    // Longest-first processing sees @Lead Architect first (later position), but opus should
    // resolve to the earliest occurrence (@Ethan at position 0), not the longest match.
    const { targetAgents } = await router.resolveTargetsAndIntent(
      '@Ethan\n@codex\n@Lead Architect 的方案',
      'test-thread',
    );
    // opus should come first (earliest mention), codex second
    assert.deepEqual(targetAgents.map(String), ['opus', 'codex']);
  });

  it('bracket delimiters after a line-start mention count as token boundary (cloud P2 regression)', async () => {
    const router = await createVariantRouter();
    // @codex) — parenthesis after mention should be a valid boundary
    const r1 = await router.resolveTargetsAndIntent('@codex)', 'test-thread');
    assert.deepEqual(r1.targetAgents.map(String), ['codex']);

    // @Lead Architect] — square bracket
    const r2 = await router.resolveTargetsAndIntent('@Lead Architect]', 'test-thread');
    assert.deepEqual(r2.targetAgents.map(String), ['opus']);

    // @opus> — angle bracket
    const r3 = await router.resolveTargetsAndIntent('@opus>', 'test-thread');
    assert.deepEqual(r3.targetAgents.map(String), ['opus']);
  });

  it('CJK fullwidth brackets after a line-start mention count as token boundary (R3 P1 regression)', async () => {
    const router = await createVariantRouter();
    // @codex） — fullwidth parenthesis
    const r1 = await router.resolveTargetsAndIntent('@codex）', 'test-thread');
    assert.deepEqual(r1.targetAgents.map(String), ['codex']);

    // @Code Reviewer】 — fullwidth square bracket
    const r2 = await router.resolveTargetsAndIntent('@Code Reviewer】', 'test-thread');
    assert.deepEqual(r2.targetAgents.map(String), ['codex']);

    // @opus》 — fullwidth angle bracket
    const r3 = await router.resolveTargetsAndIntent('@opus》', 'test-thread');
    assert.deepEqual(r3.targetAgents.map(String), ['opus']);

    // @Lead Architect」 — corner bracket (common in Japanese/traditional Chinese)
    const r4 = await router.resolveTargetsAndIntent('@Lead Architect」', 'test-thread');
    assert.deepEqual(r4.targetAgents.map(String), ['opus']);
  });

  it('quoted @mentions are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    const content =
      '我花了一下午手动复制粘贴："@Lead Architect，你的设计稿好了，传给Code Reviewer review 一下。""@Code Reviewer，上面那个设计你看一下。""@Frontend Designer，交互部分你也出个方案？"';

    const { targetAgents, hasMentions, routing_warnings } = await router.resolveTargetsAndIntent(
      content,
      'test-thread',
    );

    assert.equal(hasMentions, false);
    assert.deepEqual(targetAgents.map(String), ['opus']);
    assert.deepEqual(routing_warnings, []);
  });

  it('quoted prose @mentions are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    for (const content of [
      '他说：“请 @codex 看看这个实现。” 正文里没有召唤',
      "他说 'please @codex review this' 正文里没有召唤",
    ]) {
      const { targetAgents, hasMentions, routing_warnings } = await router.resolveTargetsAndIntent(
        content,
        'test-thread',
      );

      assert.equal(hasMentions, false, content);
      assert.deepEqual(targetAgents.map(String), ['opus'], content);
      assert.deepEqual(routing_warnings, [], content);
    }
  });

  it('user inline @codex routes to codex instead of default or last-replier fallback', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('请 @codex 看看这个', 'test-thread');

    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['codex']);
  });

  it('word apostrophes do not make real inline @mentions inert', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(
      "it's @codex's turn to review",
      'test-thread',
    );

    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['codex']);
  });

  it('user inline mentions preserve first-occurrence ordering', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(
      '请 @codex 和 @opus-45 一起看这个',
      'test-thread',
    );

    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['codex', 'opus-45']);
  });

  it('email-like inline @handles are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(
      '请发到 foo@codex.com 归档',
      'test-thread',
    );

    assert.equal(hasMentions, false);
    assert.deepEqual(targetAgents.map(String), ['opus']);
  });

  it('domain-suffixed inline @handles are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    for (const content of [
      '请发到 张三@codex.com 归档',
      '请发到 dev+@codex.com 归档',
      '域名是 @codex.com',
      '请发到 张三@ghostcat.com 归档',
      '请发到 dev+@ghostcat.com 归档',
    ]) {
      const { targetAgents, hasMentions, routing_warnings } = await router.resolveTargetsAndIntent(
        content,
        'test-thread',
      );

      assert.equal(hasMentions, false, content);
      assert.deepEqual(targetAgents.map(String), ['opus'], content);
      assert.deepEqual(routing_warnings, [], content);
    }
  });

  it('bare URL path @tokens are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    for (const content of [
      '链接是 github.com/@codex/repo',
      '链接是 x.com/@codex',
      '链接是（github.com/@codex/repo）',
      '链接是【x.com/@codex】',
      '链接是（www.example.com/@codex）',
    ]) {
      const { targetAgents, hasMentions, routing_warnings } = await router.resolveTargetsAndIntent(
        content,
        'test-thread',
      );

      assert.equal(hasMentions, false, content);
      assert.deepEqual(targetAgents.map(String), ['opus'], content);
      assert.deepEqual(routing_warnings, [], content);
    }
  });

  it('inline-code @mentions are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(
      '请检查 `@codex` 这个示例 token',
      'test-thread',
    );

    assert.equal(hasMentions, false);
    assert.deepEqual(targetAgents.map(String), ['opus']);
  });

  it('CRLF blockquote @mentions are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    const content = [
      'line 1',
      'line 2',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      '> 引用靠近行尾 @codex',
      '正文继续',
    ].join('\r\n');
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(content, 'test-thread');

    assert.equal(hasMentions, false);
    assert.deepEqual(targetAgents.map(String), ['opus']);
  });

  it('quoted group @mentions are inert user text, not routing targets', async () => {
    const router = await createVariantRouter();
    const crlfBlockquote = [
      'line 1',
      'line 2',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      '> @all',
      '正文继续',
    ].join('\r\n');
    for (const content of ['> @all', '```\n@thread\n```', crlfBlockquote]) {
      const { targetAgents, hasMentions, routing_warnings } = await router.resolveTargetsAndIntent(
        content,
        'test-thread',
      );

      assert.equal(hasMentions, false, content);
      assert.deepEqual(targetAgents.map(String), ['opus'], content);
      assert.deepEqual(routing_warnings, [], content);
    }
  });

  it('markdown-prefixed group @mentions still route', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('- @all 大家看一下', 'test-thread');

    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String).sort(), ['codex', 'gemini', 'opus', 'opus-45']);
  });

  it('markdown-prefixed line-start mention still routes', async () => {
    const router = await createVariantRouter();
    const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent('- @codex 看一下', 'test-thread');

    assert.equal(hasMentions, true);
    assert.deepEqual(targetAgents.map(String), ['codex']);
  });

  it('all IntentParser route-control tags allow line-start mention routing', async () => {
    const router = await createVariantRouter();

    for (const tag of ROUTE_CONTROL_TAGS) {
      const { targetAgents, hasMentions } = await router.resolveTargetsAndIntent(
        `#${tag} @codex 看一下`,
        `test-thread-${tag}`,
      );

      assert.equal(hasMentions, true, `#${tag} should preserve route-line @mention routing`);
      assert.deepEqual(targetAgents.map(String), ['codex']);
    }
  });
});
