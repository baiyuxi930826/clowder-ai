import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(__dirname, '..', '..', '..', 'agent-template.json');

describe('agent-template.json — public roster validation', () => {
  let config;

  test('agent-template.json is valid JSON', () => {
    const raw = readFileSync(configPath, 'utf-8');
    config = JSON.parse(raw);
    assert.ok(config);
  });

  test('public roster omits legacy opencode entry', () => {
    const roster = config.roster;
    assert.equal(roster.opencode, undefined, 'opencode is not part of the public runtime roster');
  });

  test('roles omit legacy tooling-engineer', () => {
    const role = config.roles.find((b) => b.id === 'tooling-engineer');
    assert.equal(role, undefined, 'tooling-engineer is not part of the public runtime roles');
  });

  test('public roster matches the exported runtime roles', () => {
    const runtimeAgentIds = config.roles.map((role) => role.agentId).sort();
    assert.deepEqual(Object.keys(config.roster).sort(), runtimeAgentIds);
  });

  test('role defaults match a public variant', () => {
    for (const role of config.roles) {
      const match = role.variants.find((v) => v.id === role.defaultVariantId);
      assert.ok(match, `defaultVariantId ${role.defaultVariantId} should match a variant`);
    }
  });

  test('agent-config-loader can parse the config without errors', async () => {
    const { loadAgentConfig } = await import('../dist/config/agent-config-loader.js');
    // loadAgentConfig reads from the repo root's agent-template.json
    const result = loadAgentConfig(configPath);
    assert.ok(result.roles.length > 0);
    assert.equal(
      result.roles.some((b) => b.id === 'tooling-engineer'),
      false,
    );
  });
});
