/**
 * @not-found feedback regression
 *
 * Bug (docs/bug-report/2026-05-29-invocation-stale-active-recovery §3.2 Thread 1 trigger):
 *   When user sends "@kimi 你来做" but kimi is disabled/not-in-roster:
 *   - `resolveAgentTarget` → agent_not_found error → routing_warnings populated
 *   - AgentRouter.resolveTargets finds no valid mentions → falls back to default agent
 *   - User gets NO feedback that @kimi was not found → confusion (opus answers unexpectedly)
 *
 * Fix: resolveTargetsAndIntent returns routing_warnings alongside targetAgents/intent/hasMentions.
 * Callers (messages.ts) can use this to emit a user-visible warning.
 *
 * RED → GREEN after modifying AgentRouter.resolveTargetsAndIntent to expose routing_warnings
 */

import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAgentId } from '@agent-studio/shared';

const { AgentRouter } = await import('../dist/domains/agents/services/agents/routing/AgentRouter.js');
const { AgentRegistry } = await import('../dist/domains/agents/services/agents/registry/AgentRegistry.js');

function createMockService(agentId) {
  return {
    agentId: createAgentId(agentId),
    async *invoke(prompt) {
      yield { type: 'text', agentId: createAgentId(agentId), content: `[${agentId}] ${prompt}`, timestamp: Date.now() };
      yield { type: 'done', agentId: createAgentId(agentId), timestamp: Date.now() };
    },
  };
}

let counter = 0;
function createMockRegistry() {
  return {
    create: () => ({ invocationId: `inv-${++counter}`, callbackToken: `tok-${counter}` }),
    verify: async () => ({ ok: false, reason: 'unknown_invocation' }),
  };
}

function createMockMessageStore() {
  return {
    append: (msg) => ({ ...msg, id: `msg-${++counter}` }),
    getById: () => null,
    getRecent: () => [],
    getMentionsFor: () => [],
    getByThread: () => [],
    getByThreadAfter: () => [],
    getByThreadBefore: () => [],
  };
}

function buildRouter() {
  const agentRegistry = new AgentRegistry();
  agentRegistry.register('opus', createMockService('opus'));
  agentRegistry.register('codex', createMockService('codex'));
  // NOTE: 'kimi' is intentionally NOT registered

  return new AgentRouter({
    agentRegistry,
    registry: createMockRegistry(),
    messageStore: createMockMessageStore(),
  });
}

describe('AgentRouter.resolveTargetsAndIntent: routing_warnings for not-found agents', () => {
  it('returns routing_warnings field (at minimum an empty array)', async () => {
    const router = buildRouter();
    const result = await router.resolveTargetsAndIntent('help me', 'thread-1');

    // RED: currently resolveTargetsAndIntent does not return routing_warnings
    assert.ok(
      'routing_warnings' in result,
      `resolveTargetsAndIntent must return a routing_warnings field. Got keys: ${Object.keys(result).join(', ')}`,
    );
    assert.ok(Array.isArray(result.routing_warnings), 'routing_warnings must be an array');
  });

  it('returns empty routing_warnings for a valid @opus mention', async () => {
    const router = buildRouter();
    const result = await router.resolveTargetsAndIntent('@opus please review this', 'thread-1');

    assert.ok('routing_warnings' in result, 'routing_warnings field must exist');
    assert.deepEqual(result.routing_warnings, [], 'No warnings when @opus is valid');
    assert.deepEqual(result.targetAgents.map(String), ['opus'], 'targetAgents should be opus for @opus mention');
  });

  it('returns agent_not_found routing_warning for an unknown line-start handle', async () => {
    const router = buildRouter();

    // @missing-agent is NOT in agent-template.json → matches no registered agent pattern → unknown handle.
    // (The earlier version used @kimi, but kimi IS in agent-template.json — so @kimi matched a real
    //  pattern via the main loop and never exercised the unknown path. Combined with the old
    //  Array.isArray-only assertion, that was a double false-green. @missing-agent guarantees the
    //  unknown-handle path codex flagged in P2.)
    const result = await router.resolveTargetsAndIntent('@missing-agent 你来做这个', 'thread-1');

    assert.ok('routing_warnings' in result, 'routing_warnings field must exist');
    assert.ok(
      result.routing_warnings.length > 0,
      'unknown line-start @handle must produce a routing_warning, not silently fall back to default agent',
    );
    assert.equal(result.routing_warnings[0]?.kind, 'agent_not_found', 'warning kind must be agent_not_found');
  });

  it('preserves warning for role-handle without service when another group mention matches (#826 P2)', async () => {
    const router = buildRouter();

    // "dare" (roleId: runtime-engineer) is registered in agentRegistry but NOT in agentRegistry,
    // so @all-runtime-engineer has no service-backed pattern in parseGroupMentions.
    // When a different group mention (@thread) matches first, parseMentionsRaw generates
    // a agent_not_found warning for @all-runtime-engineer. That warning must NOT be suppressed —
    // the user should know @all-runtime-engineer did not route anywhere.
    const result = await router.resolveTargetsAndIntent('@thread\n@all-runtime-engineer hi', 'thread-1');

    const runtimeEngineerWarning = result.routing_warnings.find(
      (w) => w.kind === 'agent_not_found' && w.mention.toLowerCase().includes('all-runtime-engineer'),
    );
    assert.ok(
      runtimeEngineerWarning,
      `expected agent_not_found warning for unroutable @all-runtime-engineer role handle, got warnings: ${JSON.stringify(result.routing_warnings)}`,
    );
  });

  it('preserves warning for role with service but all agents unavailable (#826 maintainer re-review)', async () => {
    // "antigravity" (roleId: visual-qa) has available:false in agent-template.json.
    // Register a service for it so it's service-backed but unavailable.
    const agentRegistry = new AgentRegistry();
    agentRegistry.register('opus', createMockService('opus'));
    agentRegistry.register('codex', createMockService('codex'));
    agentRegistry.register('antigravity', createMockService('antigravity'));

    const router = new AgentRouter({
      agentRegistry,
      registry: createMockRegistry(),
      messageStore: createMockMessageStore(),
    });

    // antigravity has a service but available:false → isRoutableAgent returns false.
    // @all-visual-qa should NOT be suppressed — user should know the role didn't route.
    const result = await router.resolveTargetsAndIntent('@thread\n@all-visual-qa hi', 'thread-1');

    const visualQaWarning = result.routing_warnings.find(
      (w) => w.kind === 'agent_not_found' && w.mention.toLowerCase().includes('visual-qa'),
    );
    assert.ok(
      visualQaWarning,
      `expected agent_not_found warning for unavailable @all-visual-qa role, got warnings: ${JSON.stringify(result.routing_warnings)}`,
    );
  });
});
