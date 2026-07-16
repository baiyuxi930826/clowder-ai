/**
 * F32-a Mock Agent Integration Test
 *
 * Verifies that a dynamically registered fourth agent ("mock-agent") works
 * through the entire system: agentRegistry, AgentRegistry, agentIdSchema(),
 * route schemas, config lookups, and AgentRouter routing.
 *
 * This is the primary verification of F32-a's design goal:
 * "A new agent can be plugged in via runtime registration, not hardcoding."
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

// Shared registry + helpers
import { agentRegistry } from '@agent-studio/shared';
import './helpers/setup-agent-registry.js';

/** Mock agent config (similar structure to built-in agents) */
const MOCK_CAT_CONFIG = {
  id: 'mock-agent',
  name: 'Mock Agent',
  displayName: '模拟智能体',
  nickname: null,
  color: '#888888',
  clientId: 'mock',
  defaultModel: 'mock-v1',
  mentionPatterns: ['@mock-agent', '@模拟智能体'],
  mcpSupport: false,
  roleDescription: 'A mock agent for testing dynamic registration',
  personality: 'Test personality',
};

describe('F32-a Mock Agent Integration', () => {
  beforeEach(() => {
    // Register mock agent (safe if already registered from a previous run)
    if (!agentRegistry.has('mock-agent')) {
      agentRegistry.register('mock-agent', MOCK_CAT_CONFIG);
    }
  });

  afterEach(() => {
    // Don't reset — other tests in the suite share the registry
  });

  // ── AgentRegistry ───────────────────────────────────────────

  describe('AgentRegistry: mock-agent registration', () => {
    test('mock-agent is registered and retrievable', () => {
      assert.ok(agentRegistry.has('mock-agent'));
      const entry = agentRegistry.getOrThrow('mock-agent');
      assert.equal(entry.config.displayName, '模拟智能体');
      assert.equal(entry.config.clientId, 'mock');
    });

    test('getAllIds includes mock-agent alongside built-in agents', () => {
      const ids = agentRegistry.getAllIds();
      assert.ok(ids.includes('opus'), 'should include opus');
      assert.ok(ids.includes('codex'), 'should include codex');
      assert.ok(ids.includes('gemini'), 'should include gemini');
      assert.ok(ids.includes('mock-agent'), 'should include mock-agent');
    });

    test('getAllConfigs includes mock-agent', () => {
      const configs = agentRegistry.getAllConfigs();
      assert.ok('mock-agent' in configs);
      assert.equal(configs['mock-agent'].displayName, '模拟智能体');
    });

    test('tryGet returns undefined for unregistered agent', () => {
      assert.equal(agentRegistry.tryGet('nonexistent'), undefined);
    });

    test('getOrThrow throws for unregistered agent', () => {
      assert.throws(() => agentRegistry.getOrThrow('nonexistent'), /Unknown agent ID/);
    });

    test('duplicate registration throws', () => {
      assert.throws(() => agentRegistry.register('mock-agent', MOCK_CAT_CONFIG), /already registered/i);
    });
  });

  // ── agentIdSchema ───────────────────────────────────────────

  describe('agentIdSchema: dynamic validation', () => {
    test('accepts registered mock-agent', async () => {
      const { agentIdSchema } = await import('@agent-studio/shared');
      const schema = agentIdSchema();
      const result = schema.safeParse('mock-agent');
      assert.ok(result.success, 'mock-agent should be valid');
    });

    test('accepts built-in agents', async () => {
      const { agentIdSchema } = await import('@agent-studio/shared');
      const schema = agentIdSchema();
      for (const id of ['opus', 'codex', 'gemini']) {
        const result = schema.safeParse(id);
        assert.ok(result.success, `${id} should be valid`);
      }
    });

    test('rejects unregistered agent', async () => {
      const { agentIdSchema } = await import('@agent-studio/shared');
      const schema = agentIdSchema();
      const result = schema.safeParse('nonexistent-agent');
      assert.ok(!result.success, 'nonexistent-agent should be invalid');
      assert.match(result.error.message, /Unknown agent ID/);
    });
  });

  // ── AgentRegistry ─────────────────────────────────────────

  describe('AgentRegistry: mock-agent service', () => {
    test('registers and retrieves mock agent service', async () => {
      const { AgentRegistry } = await import('../dist/domains/agents/services/agents/registry/AgentRegistry.js');
      const agentRegistry = new AgentRegistry();

      // Mock AgentService (minimal interface)
      const mockService = {
        invoke: async function* () {
          yield { type: 'text', agentId: 'mock-agent', content: 'Hello from mock-agent!' };
          yield { type: 'done', agentId: 'mock-agent' };
        },
      };

      agentRegistry.register('mock-agent', mockService);

      assert.ok(agentRegistry.has('mock-agent'));
      assert.strictEqual(agentRegistry.get('mock-agent'), mockService);
    });

    test('get() throws for unregistered agent', async () => {
      const { AgentRegistry } = await import('../dist/domains/agents/services/agents/registry/AgentRegistry.js');
      const agentRegistry = new AgentRegistry();
      assert.throws(() => agentRegistry.get('nonexistent'), /No AgentService registered/);
    });
  });

  // ── Config lookups ────────────────────────────────────────

  describe('Config lookups for mock-agent', () => {
    test('getAgentContextBudget returns fallback for mock-agent', async () => {
      const { getAgentContextBudget } = await import('../dist/config/agent-budgets.js');
      const budget = getAgentContextBudget('mock-agent');
      assert.ok(budget.maxPromptTokens > 0, 'should have positive maxPromptTokens');
      assert.ok(budget.maxMessages > 0, 'should have positive maxMessages');
    });

    test('getSealConfig returns global fallback for mock-agent (unknown provider)', async () => {
      // F33 Phase 2: seal-thresholds.ts merged into session-strategy.ts
      const { getSealConfig } = await import('../dist/config/session-strategy.js');
      const config = getSealConfig('mock-agent');
      // mock-agent has provider='mock' which has no entry in DEFAULT_SEAL_BY_PROVIDER,
      // so it falls back to GLOBAL_DEFAULT
      assert.ok(config.sealThreshold > 0, 'should have positive sealThreshold');
      assert.ok(config.warnThreshold > 0, 'should have positive warnThreshold');
      assert.ok(config.turnBudget > 0, 'should have positive turnBudget');
    });

    test('getAgentModel returns registry model for mock-agent', async () => {
      const { getAgentModel } = await import('../dist/config/agent-models.js');
      // F32-a: getAgentModel now falls back to agentRegistry for dynamic agents
      const model = getAgentModel('mock-agent');
      assert.equal(model, 'mock-v1', 'should return mock-agent defaultModel from registry');
    });

    test('getAgentModel still throws for completely unknown agent', async () => {
      const { getAgentModel } = await import('../dist/config/agent-models.js');
      assert.throws(() => getAgentModel('nonexistent-agent'), /No model configured/);
    });
  });

  // ── SystemPromptBuilder ───────────────────────────────────

  describe('SystemPromptBuilder with mock-agent', () => {
    test('buildStaticIdentity includes mock-agent identity', async () => {
      const { buildStaticIdentity } = await import('../dist/domains/agents/services/context/SystemPromptBuilder.js');
      const { createAgentId } = await import('@agent-studio/shared');
      const identity = buildStaticIdentity(createAgentId('mock-agent'));
      assert.ok(identity.includes('模拟智能体'), 'should include display name');
      assert.ok(identity.includes('mock'), 'should include provider');
    });

    test('buildInvocationContext includes mock-agent teammates', async () => {
      const { buildInvocationContext } = await import('../dist/domains/agents/services/context/SystemPromptBuilder.js');
      const { createAgentId } = await import('@agent-studio/shared');
      const context = buildInvocationContext({
        agentId: createAgentId('opus'),
        mode: 'independent',
        teammates: [createAgentId('mock-agent')],
        mcpAvailable: false,
      });
      assert.ok(context.includes('模拟智能体'), 'should list mock-agent as teammate');
    });
  });

  // ── A2A mention detection ─────────────────────────────────

  describe('A2A mentions detect mock-agent', () => {
    test('parseA2AMentions detects @模拟智能体', async () => {
      const { parseA2AMentions } = await import('../dist/domains/agents/services/agents/routing/a2a-mentions.js');
      const { createAgentId } = await import('@agent-studio/shared');
      const mentions = parseA2AMentions('@模拟智能体 请确认这个改动', createAgentId('opus'));
      assert.ok(
        mentions.some((m) => m === 'mock-agent'),
        'should detect mock-agent',
      );
    });

    test('parseA2AMentions detects @mock-agent', async () => {
      const { parseA2AMentions } = await import('../dist/domains/agents/services/agents/routing/a2a-mentions.js');
      const { createAgentId } = await import('@agent-studio/shared');
      const mentions = parseA2AMentions('@mock-agent please review', createAgentId('opus'));
      assert.ok(
        mentions.some((m) => m === 'mock-agent'),
        'should detect mock-agent',
      );
    });
  });

  // ── ContextAssembler ──────────────────────────────────────

  describe('ContextAssembler with mock-agent messages', () => {
    test('formatMessage uses mock-agent display name', async () => {
      const { formatMessage } = await import('../dist/domains/agents/services/context/ContextAssembler.js');
      const msg = {
        id: 'msg-1',
        userId: 'user-1',
        agentId: 'mock-agent',
        content: '你好世界',
        mentions: [],
        timestamp: new Date('2026-02-18T12:00:00Z').getTime(),
        threadId: 'thread-1',
        origin: 'stream',
      };
      const formatted = formatMessage(msg);
      assert.ok(formatted.includes('模拟智能体'), 'should use mock-agent display name');
      assert.ok(formatted.includes('你好世界'), 'should include content');
    });
  });

  // ── Agents API route ────────────────────────────────────────

  describe('/api/agents route includes mock-agent', () => {
    test('GET /api/agents returns mock-agent in list', async () => {
      const Fastify = (await import('fastify')).default;
      const { agentsRoutes } = await import('../dist/routes/agents.js');

      const app = Fastify();
      await app.register(agentsRoutes);

      const res = await app.inject({ method: 'GET', url: '/api/agents' });
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      const mockEntry = body.agents.find((c) => c.id === 'mock-agent');
      assert.ok(mockEntry, 'mock-agent should be in agents list');
      assert.equal(mockEntry.displayName, '模拟智能体');
    });

    test('GET /api/agents/:id/status returns mock-agent status', async () => {
      const Fastify = (await import('fastify')).default;
      const { agentsRoutes } = await import('../dist/routes/agents.js');

      const app = Fastify();
      await app.register(agentsRoutes);

      const res = await app.inject({ method: 'GET', url: '/api/agents/mock-agent/status' });
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      assert.equal(body.id, 'mock-agent');
      assert.equal(body.displayName, '模拟智能体');
    });
  });

  // ── Capabilities route ──────────────────────────────────

  describe('/api/capabilities includes mock-agent', () => {
    test('GET /api/capabilities returns board items with mock-agent in agents map', async () => {
      const Fastify = (await import('fastify')).default;
      const { capabilitiesRoutes } = await import('../dist/routes/capabilities.js');

      const app = Fastify();
      await app.register(capabilitiesRoutes);

      const res = await app.inject({
        method: 'GET',
        url: '/api/capabilities',
        headers: { 'x-agent-studio-user': 'test-user' },
      });
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      // F041 re-open: response is now { items, agentFamilies, projectPath }
      assert.ok(Array.isArray(body.items), 'response.items should be an array');
      assert.ok(typeof body.projectPath === 'string', 'response.projectPath should be a string');
      // Each MCP item's agents map should include mock-agent with a boolean
      for (const item of body.items) {
        if (item.type === 'mcp') {
          assert.ok('mock-agent' in item.agents, 'MCP items should include mock-agent in agents map');
        }
      }
    });
  });

  // ── Memory publish route ────────────────────────────────

  describe('memory-publish accepts mock-agent as actor', () => {
    test('POST /api/memory/publish accepts mock-agent actor', async () => {
      const Fastify = (await import('fastify')).default;
      const { memoryPublishRoutes } = await import('../dist/routes/memory-publish.js');

      // Minimal in-memory governance store mock
      const entries = new Map();
      const governanceStore = {
        get: (id) => entries.get(id),
        create: (id, actor) => {
          const entry = { id, status: 'draft', actor };
          entries.set(id, entry);
          return entry;
        },
        transition: (id, _action, actor) => {
          const entry = entries.get(id);
          entry.status = 'in_review';
          entry.actor = actor;
          return entry;
        },
      };

      const app = Fastify();
      await app.register(memoryPublishRoutes, { governanceStore });

      const res = await app.inject({
        method: 'POST',
        url: '/api/memory/publish',
        payload: {
          entryId: 'test-entry-1',
          action: 'submit_review',
          actor: 'mock-agent',
        },
      });
      assert.equal(res.statusCode, 200, `expected 200 but got ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      assert.equal(body.entryId, 'test-entry-1');
    });

    test('POST /api/memory/publish rejects unregistered agent as actor', async () => {
      const Fastify = (await import('fastify')).default;
      const { memoryPublishRoutes } = await import('../dist/routes/memory-publish.js');

      const governanceStore = {
        get: () => undefined,
        create: () => ({ id: 'x', status: 'draft' }),
        transition: () => ({ id: 'x', status: 'in_review' }),
      };

      const app = Fastify();
      await app.register(memoryPublishRoutes, { governanceStore });

      const res = await app.inject({
        method: 'POST',
        url: '/api/memory/publish',
        payload: {
          entryId: 'test-entry-2',
          action: 'submit_review',
          actor: 'nonexistent-agent',
        },
      });
      assert.equal(res.statusCode, 400, 'unregistered agent should be rejected');
    });
  });
});
