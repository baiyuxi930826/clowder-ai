import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

function writeTempConfig(data) {
  const dir = mkdtempSync(join(tmpdir(), 'antigravity-agent-template-'));
  const path = join(dir, 'agent-template.json');
  writeFileSync(path, JSON.stringify(data));
  return path;
}

describe('Antigravity provider registration', () => {
  test('agent-config-loader accepts antigravity provider', async () => {
    const { loadAgentConfig } = await import('../dist/config/agent-config-loader.js');
    const config = loadAgentConfig(
      writeTempConfig({
        version: 1,
        roles: [
          {
            id: 'frontend-visual',
            agentId: 'antigravity',
            name: 'Antigravity',
            displayName: 'Antigravity',
            avatar: '/avatars/antigravity.png',
            color: { primary: '#0EA5A8', secondary: '#DDF7FA' },
            mentionPatterns: ['@antigravity'],
            roleDescription: 'Visual QA',
            defaultVariantId: 'antigravity-default',
            variants: [
              {
                id: 'antigravity-default',
                clientId: 'antigravity',
                defaultModel: 'gemini-3.1-pro',
                mcpSupport: true,
                cli: { command: 'antigravity', outputFormat: 'stream-json' },
                personality: 'visual',
              },
            ],
          },
        ],
      }),
    );
    const frontendVisual = config.roles.find((role) => role.id === 'frontend-visual');
    assert.ok(frontendVisual, 'frontend-visual role should exist in config');
    assert.ok(frontendVisual.variants.length > 0, 'frontend-visual should have variants');
    assert.equal(frontendVisual.variants[0].clientId, 'antigravity');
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
