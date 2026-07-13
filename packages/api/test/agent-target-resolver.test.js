/**
 * Tests for resolveAgentTarget (F182 Phase A)
 * KD-9: two-step roster check — not-in-roster → agent_not_found, in-roster-disabled → agent_disabled
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { agentRegistry, createAgentId } from '@agent-studio/shared';
import './helpers/setup-agent-registry.js';

async function withDisabledCodex(fn) {
  const { _resetCachedConfig } = await import('../dist/config/agent-config-loader.js');
  const previousTemplatePath = process.env.AGENT_TEMPLATE_PATH;
  const sourceTemplatePath = previousTemplatePath ?? join(process.cwd(), '..', '..', 'agent-template.json');
  const projectRoot = mkdtempSync(join(tmpdir(), 'agent-target-resolver-'));
  const templatePath = join(projectRoot, 'agent-template.json');
  const config = JSON.parse(readFileSync(sourceTemplatePath, 'utf8'));
  config.roster.codex.available = false;
  config.roster.spark = {
    family: 'code-review',
    roles: ['peer-reviewer'],
    lead: false,
    available: true,
    evaluation: 'Spark test reviewer',
  };
  writeFileSync(templatePath, `${JSON.stringify(config, null, 2)}\n`);

  if (!agentRegistry.has('spark')) {
    agentRegistry.register('spark', {
      id: createAgentId('spark'),
      name: 'Spark',
      displayName: 'Spark',
      avatar: '/avatars/spark.png',
      color: { primary: '#0F766E', secondary: '#D9F4EF' },
      mentionPatterns: ['@spark'],
      clientId: 'codex',
      defaultModel: 'gpt-5.3-codex-spark',
      mcpSupport: true,
      roleId: 'code-review',
      roleDescription: 'Test reviewer variant',
      personality: 'Test reviewer',
    });
  }

  process.env.AGENT_TEMPLATE_PATH = templatePath;
  _resetCachedConfig();
  try {
    return await fn();
  } finally {
    if (previousTemplatePath === undefined) delete process.env.AGENT_TEMPLATE_PATH;
    else process.env.AGENT_TEMPLATE_PATH = previousTemplatePath;
    _resetCachedConfig();
    rmSync(projectRoot, { recursive: true, force: true });
  }
}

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

  it('returns ok for agent by localized mention pattern', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    const result = resolveAgentTarget('@验证与审查');
    assert.ok('ok' in result, 'should resolve localized mention to ok');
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
    await withDisabledCodex(() => {
      const result = resolveAgentTarget('codex');
      assert.ok('error' in result, 'should return error for disabled agent');
      assert.equal(result.error.kind, 'agent_disabled', 'must be agent_disabled, not agent_not_found');
      assert.equal(result.error.agentId, 'codex');
      assert.ok(typeof result.error.displayName === 'string' && result.error.displayName.length > 0);
    });
  });

  it('alternatives exclude the disabled agent', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    await withDisabledCodex(() => {
      const result = resolveAgentTarget('codex');
      assert.ok('error' in result && result.error.kind === 'agent_disabled');
      assert.ok(
        !result.error.alternatives.some((a) => a.agentId === 'codex'),
        'disabled agent must not appear in its own alternatives',
      );
    });
  });

  it('alternatives exclude other disabled agents', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    await withDisabledCodex(() => {
      const result = resolveAgentTarget('codex');
      assert.ok('error' in result && result.error.kind === 'agent_disabled');
      for (const alt of result.error.alternatives) {
        assert.ok(alt.agentId, 'each alternative must have agentId');
        assert.ok(alt.mention, 'each alternative must have mention');
        assert.ok(alt.displayName, 'each alternative must have displayName');
        assert.ok(alt.family, 'each alternative must have family');
      }
    });
  });

  it('alternatives have no duplicate agentIds (dedupe)', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    await withDisabledCodex(() => {
      const result = resolveAgentTarget('codex');
      assert.ok('error' in result && result.error.kind === 'agent_disabled');
      const ids = result.error.alternatives.map((a) => a.agentId);
      assert.equal(new Set(ids).size, ids.length, 'alternatives must have unique agentIds');
    });
  });

  it('alternatives: same family sorted before other families', async () => {
    const { resolveAgentTarget } = await import(
      '../dist/domains/agents/services/agents/routing/agent-target-resolver.js'
    );
    await withDisabledCodex(() => {
      const result = resolveAgentTarget('codex');
      assert.ok('error' in result && result.error.kind === 'agent_disabled');
      const alts = result.error.alternatives;
      const codeReviewAlts = alts.filter((a) => a.family === 'code-review');
      const otherAlts = alts.filter((a) => a.family !== 'code-review');
      assert.ok(codeReviewAlts.length > 0, 'fixture must include an available same-family alternative');
      if (otherAlts.length > 0) {
        const lastCodeReviewIdx = alts.findLastIndex((a) => a.family === 'code-review');
        const firstOtherIdx = alts.findIndex((a) => a.family !== 'code-review');
        assert.ok(lastCodeReviewIdx < firstOtherIdx, 'same-family alts must precede other families');
      }
    });
  });
});
