/**
 * F32-b: getAgentModel dynamic env key tests
 */

import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { getAgentModel, getAllAgentModels } = await import('../dist/config/agent-models.js');

describe('F32-b: getAgentModel dynamic env key', () => {
  it('resolves default model from agentRegistry', () => {
    // agentRegistry is populated by setup-agent-registry.js from runtime config
    const model = getAgentModel('opus');
    assert.ok(typeof model === 'string');
    assert.ok(model.length > 0);
  });

  it('env var takes highest priority (AGENT_OPUS_MODEL)', () => {
    const saved = process.env.AGENT_OPUS_MODEL;
    process.env.AGENT_OPUS_MODEL = 'test-model-override';
    try {
      assert.equal(getAgentModel('opus'), 'test-model-override');
    } finally {
      if (saved === undefined) delete process.env.AGENT_OPUS_MODEL;
      else process.env.AGENT_OPUS_MODEL = saved;
    }
  });

  it('hyphenated agentId generates correct env key (AGENT_OPUS_45_MODEL)', () => {
    const saved = process.env.AGENT_OPUS_45_MODEL;
    process.env.AGENT_OPUS_45_MODEL = 'sonnet-override';
    try {
      assert.equal(getAgentModel('opus-45'), 'sonnet-override');
    } finally {
      if (saved === undefined) delete process.env.AGENT_OPUS_45_MODEL;
      else process.env.AGENT_OPUS_45_MODEL = saved;
    }
  });

  it('throws for unknown agent (no env, no registry entry)', () => {
    assert.throws(() => getAgentModel('nonexistent-agent-xyz'), /No model configured/);
  });

  it('getAllAgentModels returns models for all registered agents', () => {
    const all = getAllAgentModels();
    assert.ok(all.opus);
    assert.ok(all.codex);
    assert.ok(all.gemini);
  });
});
