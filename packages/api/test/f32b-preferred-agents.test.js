/**
 * F32-b Phase 2: Thread-level preferredAgents tests
 *
 * Tests:
 * 1. ThreadStore (memory): updatePreferredAgents set/clear/get
 * 2. AgentRouter: preferredAgents routing fallback chain
 * 3. threads.ts route validation (agentIdSchema on preferredAgents)
 */

import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import { migrateRouterOpts } from './helpers/agent-registry-helpers.js';

// ── Mock factories ────────────────────────────────────

function createMockRegistry() {
  let counter = 0;
  return {
    create: () => ({
      invocationId: `inv-${++counter}`,
      callbackToken: `tok-${counter}`,
    }),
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
    getBefore: () => [],
    getByThread: (threadId, limit = 50) =>
      sorted()
        .filter((m) => m.threadId === threadId)
        .slice(-limit),
    getByThreadAfter: () => [],
    getByThreadBefore: () => [],
    deleteByThread: () => 0,
    _rows: rows,
  };
}

function createMockAgentService(agentId, responseText = 'Hello from mock') {
  const invoke = mock.fn(async function* (_prompt, options) {
    const sessionId = options?.sessionId ?? `${agentId}-session-new`;
    yield { type: 'session_init', agentId, sessionId, timestamp: Date.now() };
    yield { type: 'text', agentId, content: responseText, timestamp: Date.now() };
    yield { type: 'done', agentId, timestamp: Date.now() };
  });
  return { invoke };
}

/**
 * Mock thread store with preferredAgents support.
 * @param {Object} opts - { preferredAgents?: Record<string, string[]>, participants?: Record<string, string[]> }
 */
function createMockThreadStoreWithPreferred(opts = {}) {
  const preferredAgents = { ...opts.preferredAgents };
  const participants = { ...opts.participants };
  const activity = {};
  return {
    create: (userId, title, projectPath) => ({
      id: 'thread_mock',
      projectPath: projectPath ?? 'default',
      title: title ?? null,
      createdBy: userId,
      participants: [],
      lastActiveAt: Date.now(),
      createdAt: Date.now(),
    }),
    get: (threadId) => ({
      id: threadId,
      projectPath: 'default',
      title: null,
      createdBy: 'system',
      participants: participants[threadId] ?? [],
      preferredAgents: preferredAgents[threadId],
      lastActiveAt: Date.now(),
      createdAt: Date.now(),
    }),
    list: () => [],
    listByProject: () => [],
    addParticipants: (threadId, agentIds) => {
      if (!participants[threadId]) participants[threadId] = [];
      const now = Date.now();
      for (const agentId of agentIds) {
        if (!participants[threadId].includes(agentId)) participants[threadId].push(agentId);
        const key = `${threadId}:${agentId}`;
        const existing = activity[key] ?? { lastMessageAt: 0, messageCount: 0 };
        activity[key] = { lastMessageAt: now, messageCount: existing.messageCount + 1 };
      }
    },
    getParticipants: (threadId) => participants[threadId] ?? [],
    // F032 P1-2: Return participants with activity
    getParticipantsWithActivity: (threadId) => {
      const agents = participants[threadId] ?? [];
      return agents
        .map((agentId) => {
          const key = `${threadId}:${agentId}`;
          const data = activity[key] ?? { lastMessageAt: 0, messageCount: 0 };
          return { agentId, lastMessageAt: data.lastMessageAt, messageCount: data.messageCount };
        })
        .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
    },
    updateParticipantActivity: (threadId, agentId) => {
      if (!participants[threadId]) participants[threadId] = [];
      if (!participants[threadId].includes(agentId)) {
        participants[threadId].push(agentId);
      }
      const key = `${threadId}:${agentId}`;
      const existing = activity[key] ?? { lastMessageAt: 0, messageCount: 0 };
      activity[key] = { lastMessageAt: Date.now(), messageCount: existing.messageCount + 1 };
    },
    consumeMentionRoutingFeedback: () => null,
    updateLastActive: () => {},
    updatePreferredAgents: (threadId, agentIds) => {
      if (agentIds.length > 0) {
        preferredAgents[threadId] = agentIds;
      } else {
        delete preferredAgents[threadId];
      }
    },
    delete: () => true,
    _preferredAgents: preferredAgents,
    _participants: participants,
  };
}

// ── ThreadStore (memory) tests ────────────────────────

describe('ThreadStore preferredAgents (memory)', () => {
  test('updatePreferredAgents sets and retrieves preferred agents', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { createAgentId } = await import('@agent-studio/shared');

    const store = new ThreadStore();
    const thread = store.create('user-1', 'test');
    store.updatePreferredAgents(thread.id, [createAgentId('codex')]);

    const updated = store.get(thread.id);
    assert.deepEqual(updated.preferredAgents, [createAgentId('codex')]);
  });

  test('updatePreferredAgents with empty array clears preference', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { createAgentId } = await import('@agent-studio/shared');

    const store = new ThreadStore();
    const thread = store.create('user-1', 'test');
    store.updatePreferredAgents(thread.id, [createAgentId('codex')]);
    store.updatePreferredAgents(thread.id, []);

    const updated = store.get(thread.id);
    assert.equal(updated.preferredAgents, undefined);
  });

  test('updatePreferredAgents supports multiple agents', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { createAgentId } = await import('@agent-studio/shared');

    const store = new ThreadStore();
    const thread = store.create('user-1', 'test');
    store.updatePreferredAgents(thread.id, [createAgentId('codex'), createAgentId('gemini')]);

    const updated = store.get(thread.id);
    assert.deepEqual(updated.preferredAgents, [createAgentId('codex'), createAgentId('gemini')]);
  });
});

// ── AgentRouter preferredAgents routing tests ───────────

describe('AgentRouter preferredAgents routing', () => {
  test('routes to preferredAgents when no @mention and thread has preference', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');
    const mockGeminiService = createMockAgentService('gemini', 'Gemini response');

    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-1': ['codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        geminiService: mockGeminiService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-1')) {
      messages.push(msg);
    }

    // Should route to codex (preferredAgents), not opus (default)
    assert.equal(mockCodexService.invoke.mock.callCount(), 1);
    assert.equal(mockClaudeService.invoke.mock.callCount(), 0);
    assert.equal(mockGeminiService.invoke.mock.callCount(), 0);
  });

  test('@mention overrides preferredAgents', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');
    const mockGeminiService = createMockAgentService('gemini', 'Gemini response');

    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-2': ['codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        geminiService: mockGeminiService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', '@gemini help me', 'thread-2')) {
      messages.push(msg);
    }

    // @gemini overrides preferredAgents=['codex']
    assert.equal(mockGeminiService.invoke.mock.callCount(), 1);
    assert.equal(mockCodexService.invoke.mock.callCount(), 0);
    assert.equal(mockClaudeService.invoke.mock.callCount(), 0);
  });

  test('falls back to healthy participants before non-participant preferredAgents', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');
    const mockGeminiService = createMockAgentService('gemini', 'Gemini response');

    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-3': ['gemini'] },
      participants: { 'thread-3': ['opus', 'codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        geminiService: mockGeminiService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-3')) {
      messages.push(msg);
    }

    // #1148 + #267: preferredAgents only scopes candidates when there is no
    // healthy participant to continue with. A non-participant preferred agent
    // should not displace existing healthy participants.
    assert.equal(mockClaudeService.invoke.mock.callCount(), 1);
    assert.equal(mockCodexService.invoke.mock.callCount(), 0);
    assert.equal(mockGeminiService.invoke.mock.callCount(), 0);
  });

  test('invalid preferredAgents (unregistered) are filtered out, falls back to participants', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');

    // 'nonexistent' is not a registered service
    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-4': ['nonexistent'] },
      participants: { 'thread-4': ['codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-4')) {
      messages.push(msg);
    }

    // 'nonexistent' filtered out → falls back to participants=['codex']
    assert.equal(mockCodexService.invoke.mock.callCount(), 1);
    assert.equal(mockClaudeService.invoke.mock.callCount(), 0);
  });

  // R5 P1-1 regression: prototype chain keys like 'toString' must not pass filter
  test('prototype chain key (toString) in preferredAgents is filtered out', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');

    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-proto': ['toString'] },
      participants: { 'thread-proto': ['codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-proto')) {
      messages.push(msg);
    }

    // 'toString' should NOT pass filter → falls back to participants=['codex']
    assert.equal(mockCodexService.invoke.mock.callCount(), 1);
    assert.equal(mockClaudeService.invoke.mock.callCount(), 0);
    // No agent_error messages
    assert.equal(messages.filter((m) => m.type === 'error').length, 0);
  });

  // R5 P1-2 regression: duplicate agentIds must be deduped — agent invoked only once
  test('duplicate agentIds in preferredAgents invokes agent only once', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');

    const threadStore = createMockThreadStoreWithPreferred({
      preferredAgents: { 'thread-dup': ['codex', 'codex'] },
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-dup')) {
      messages.push(msg);
    }

    // codex should be invoked exactly once despite duplicate in preferredAgents
    assert.equal(mockCodexService.invoke.mock.callCount(), 1);
    assert.equal(mockClaudeService.invoke.mock.callCount(), 0);
  });

  // Cloud P1 regression: non-array preferredAgents from corrupted Redis data must not crash
  test('non-array preferredAgents (corrupted data) falls through gracefully', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');

    // Simulate corrupted Redis data: preferredAgents is an object instead of array
    const threadStore = createMockThreadStoreWithPreferred({});
    const originalGet = threadStore.get.bind(threadStore);
    threadStore.get = (threadId) => {
      const thread = originalGet(threadId);
      // Inject non-array value to simulate corrupted Redis hydration
      thread.preferredAgents = {};
      return thread;
    };

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-corrupt')) {
      messages.push(msg);
    }

    // Corrupted preferredAgents should be treated as empty → default agent (opus)
    assert.equal(mockClaudeService.invoke.mock.callCount(), 1);
    assert.equal(mockCodexService.invoke.mock.callCount(), 0);
    assert.equal(messages.filter((m) => m.type === 'error').length, 0);
  });

  test('empty preferredAgents falls through to default agent', async () => {
    const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');

    const mockClaudeService = createMockAgentService('opus', 'Opus response');
    const mockCodexService = createMockAgentService('codex', 'Codex response');

    const threadStore = createMockThreadStoreWithPreferred({
      // No preferredAgents, no participants for thread-5
    });

    const router = new AgentRouter(
      await migrateRouterOpts({
        claudeService: mockClaudeService,
        codexService: mockCodexService,
        registry: createMockRegistry(),
        messageStore: createMockMessageStore(),
        threadStore,
      }),
    );

    const messages = [];
    for await (const msg of router.route('user-1', 'Hello!', 'thread-5')) {
      messages.push(msg);
    }

    // No preferredAgents, no participants → falls back to default (opus)
    assert.equal(mockClaudeService.invoke.mock.callCount(), 1);
    assert.equal(mockCodexService.invoke.mock.callCount(), 0);
  });
});
