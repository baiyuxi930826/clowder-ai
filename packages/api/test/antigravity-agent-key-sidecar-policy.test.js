import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

describe('Antigravity agent-key sidecar provisioning policy', () => {
  test('memory backend does not provision the global sidecar by default', async () => {
    const { shouldProvisionAntigravityAgentKeySidecar } = await import(
      '../dist/domains/agents/services/agents/agent-key/antigravity-agent-key-sidecar-policy.js'
    );

    const result = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'memory',
      env: {},
    });

    assert.equal(result, false);
  });

  test('Redis backend does not provision the global sidecar unless this process owns it', async () => {
    const { shouldProvisionAntigravityAgentKeySidecar } = await import(
      '../dist/domains/agents/services/agents/agent-key/antigravity-agent-key-sidecar-policy.js'
    );

    const result = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'redis',
      env: {},
    });

    assert.equal(result, false);
  });

  test('Redis backend provisions the sidecar when the process explicitly owns the global sidecar', async () => {
    const { shouldProvisionAntigravityAgentKeySidecar } = await import(
      '../dist/domains/agents/services/agents/agent-key/antigravity-agent-key-sidecar-policy.js'
    );

    const result = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'redis',
      env: { AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR: '1' },
    });

    assert.equal(result, true);
  });

  test('memory backend requires global owner plus explicit local degraded opt-in', async () => {
    const { shouldProvisionAntigravityAgentKeySidecar } = await import(
      '../dist/domains/agents/services/agents/agent-key/antigravity-agent-key-sidecar-policy.js'
    );

    const withoutMemoryOptIn = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'memory',
      env: { AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR: '1' },
    });

    assert.equal(withoutMemoryOptIn, false);

    const result = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'memory',
      env: {
        AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR: '1',
        AGENT_STUDIO_AGENT_KEY_ALLOW_MEMORY_SIDECAR: '1',
      },
    });

    assert.equal(result, true);
  });

  test('disable flag overrides explicit global owner', async () => {
    const { shouldProvisionAntigravityAgentKeySidecar } = await import(
      '../dist/domains/agents/services/agents/agent-key/antigravity-agent-key-sidecar-policy.js'
    );

    const result = shouldProvisionAntigravityAgentKeySidecar({
      backendKind: 'redis',
      env: {
        AGENT_STUDIO_PROVISION_GLOBAL_SIDECAR: '1',
        AGENT_STUDIO_AGENT_KEY_SIDECAR_DISABLED: '1',
      },
    });

    assert.equal(result, false);
  });
});
