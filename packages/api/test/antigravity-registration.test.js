import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = resolve(__dirname, '..', '..', '..', 'agent-template.json');

describe('Antigravity provider registration', () => {
  test('agent-config-loader accepts antigravity provider', async () => {
    const { loadAgentConfig } = await import('../dist/config/agent-config-loader.js');
    const config = loadAgentConfig(TEMPLATE_PATH);
    const visual-qa = config.roles.find((b) => b.id === 'visual-qa');
    assert.ok(visual-qa, 'visual-qa role should exist in config');
    assert.ok(visual-qa.variants.length > 0, 'visual-qa should have variants');
    assert.equal(visual-qa.variants[0].clientId, 'antigravity');
  });

  test('AntigravityAgentService is importable', async () => {
    const mod = await import('../dist/domains/agents/services/agents/providers/antigravity/AntigravityAgentService.js');
    assert.ok(mod.AntigravityAgentService, 'should export AntigravityAgentService');
  });

  test('AntigravityBridge is importable', async () => {
    const mod = await import('../dist/domains/agents/services/agents/providers/antigravity/AntigravityBridge.js');
    assert.ok(mod.AntigravityBridge, 'should export AntigravityBridge');
  });

  test('antigravity-event-transformer is importable', async () => {
    const mod = await import(
      '../dist/domains/agents/services/agents/providers/antigravity/antigravity-event-transformer.js'
    );
    assert.ok(mod.transformTrajectorySteps, 'should export transformTrajectorySteps');
  });
});
