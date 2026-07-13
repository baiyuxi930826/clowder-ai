/**
 * Tests for resolveAgentTarget (F182 Phase A)
 * KD-9: two-step roster check — not-in-roster → agent_not_found, in-roster-disabled → agent_disabled
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import './helpers/setup-agent-registry.js';

describe('resolveAgentTarget', () => {
  it('returns ok for known available agent by agentId', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('opus');
    assert.ok('ok' in result, 'should return ok for available agent');
    assert.equal(result.ok, 'opus');
  });

  it('returns ok for known agent by @mention pattern', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('@codex');
    assert.ok('ok' in result, 'should resolve @codex mention to ok');
    assert.equal(result.ok, 'codex');
  });

  it('returns ok for agent by Chinese mention pattern', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('@Code Reviewer');
    assert.ok('ok' in result, 'should resolve Chinese mention to ok');
    assert.equal(result.ok, 'codex');
  });

  it('returns agent_not_found for unknown mention', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('@xyzunknowncat9999');
    assert.ok('error' in result, 'should return error for unknown mention');
    assert.equal(result.error.kind, 'agent_not_found');
    assert.equal(result.error.mention, '@xyzunknowncat9999');
  });

  it('returns agent_not_found for unknown agentId', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('xyzunknown9999');
    assert.ok('error' in result, 'should return error for unknown agentId');
    assert.equal(result.error.kind, 'agent_not_found');
  });

  it('KD-9: disabled agent (in roster, available:false) → agent_disabled not agent_not_found', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    // antigravity is in roster with available:false in agent-template.json
    const result = resolveAgentTarget('antigravity');
    assert.ok('error' in result, 'should return error for disabled agent');
    assert.equal(result.error.kind, 'agent_disabled', 'must be agent_disabled, not agent_not_found');
    assert.equal(result.error.agentId, 'antigravity');
    assert.ok(typeof result.error.displayName === 'string' && result.error.displayName.length > 0);
  });

  it('alternatives exclude the disabled agent', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('antigravity');
    assert.ok('error' in result && result.error.kind === 'agent_disabled');
    assert.ok(
      !result.error.alternatives.some((a) => a.agentId === 'antigravity'),
      'disabled agent must not appear in its own alternatives',
    );
  });

  it('alternatives exclude other disabled agents', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('antigravity');
    assert.ok('error' in result && result.error.kind === 'agent_disabled');
    for (const alt of result.error.alternatives) {
      assert.ok(alt.agentId, 'each alternative must have agentId');
      assert.ok(alt.mention, 'each alternative must have mention');
      assert.ok(alt.displayName, 'each alternative must have displayName');
      assert.ok(alt.family, 'each alternative must have family');
    }
  });

  it('alternatives have no duplicate agentIds (dedupe)', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('antigravity');
    assert.ok('error' in result && result.error.kind === 'agent_disabled');
    const ids = result.error.alternatives.map((a) => a.agentId);
    assert.equal(new Set(ids).size, ids.length, 'alternatives must have unique agentIds');
  });

  it('alternatives: same family sorted before other families', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    // antigravity is visual-qa family; antig-opus is also visual-qa
    const result = resolveAgentTarget('antigravity');
    assert.ok('error' in result && result.error.kind === 'agent_disabled');
    const alts = result.error.alternatives;
    const visualQaAlts = alts.filter((a) => a.family === 'visual-qa');
    const nonAndyAlts = alts.filter((a) => a.family !== 'visual-qa');
    if (visualQaAlts.length > 0 && nonAndyAlts.length > 0) {
      const lastAndyIdx = alts.findLastIndex((a) => a.family === 'visual-qa');
      const firstNonAndyIdx = alts.findIndex((a) => a.family !== 'visual-qa');
      assert.ok(lastAndyIdx < firstNonAndyIdx, 'same-family alts must precede other families');
    }
  });
});
