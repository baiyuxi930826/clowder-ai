import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(__dirname, '..', '..', '..', 'agent-template.json');

describe('agent-template.json — Nora (opencode) validation', () => {
  let config;

  test('agent-template.json is valid JSON', () => {
    const raw = readFileSync(configPath, 'utf-8');
    config = JSON.parse(raw);
    assert.ok(config);
  });

  test('roster includes opencode entry', () => {
    const roster = config.roster;
    assert.ok(roster.opencode, 'opencode should be in roster');
    assert.strictEqual(roster.opencode.family, 'tooling-engineer');
    assert.ok(roster.opencode.roles.includes('coding'));
  });

  test('roles includes tooling-engineer', () => {
    const role = config.roles.find((b) => b.id === 'tooling-engineer');
    assert.ok(role, 'tooling-engineer role should exist');
    assert.strictEqual(role.agentId, 'opencode');
    assert.strictEqual(role.name, 'Nora');
    assert.ok(role.mentionPatterns.includes('@opencode'));
    assert.ok(role.mentionPatterns.includes('@Nora'));
  });

  test('opencode-default variant has correct clientId and model', () => {
    const role = config.roles.find((b) => b.id === 'tooling-engineer');
    const variant = role.variants.find((v) => v.id === 'opencode-default');
    assert.ok(variant, 'opencode-default variant should exist');
    assert.strictEqual(variant.clientId, 'opencode');
    assert.strictEqual(variant.defaultModel, 'claude-opus-4-6');
    assert.strictEqual(variant.mcpSupport, true);
  });

  test('defaultVariantId matches a variant', () => {
    const role = config.roles.find((b) => b.id === 'tooling-engineer');
    const match = role.variants.find((v) => v.id === role.defaultVariantId);
    assert.ok(match, `defaultVariantId ${role.defaultVariantId} should match a variant`);
  });

  test('agent-config-loader can parse the config without errors', async () => {
    const { loadAgentConfig } = await import('../dist/config/agent-config-loader.js');
    // loadAgentConfig reads from the repo root's agent-template.json
    const result = loadAgentConfig(configPath);
    assert.ok(result.roles.length > 0);
    const goldenChinchilla = result.roles.find((b) => b.id === 'tooling-engineer');
    assert.ok(goldenChinchilla, 'tooling-engineer should be parsed');
  });
});
