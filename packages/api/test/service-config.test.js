import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

const originalAgentStudioHome = process.env.AGENT_STUDIO_HOME;
const originalServicesConfig = process.env.AGENT_STUDIO_SERVICES_CONFIG;

const { setServiceConfig } = await import('../dist/domains/services/service-config.js');

afterEach(() => {
  if (originalAgentStudioHome === undefined) delete process.env.AGENT_STUDIO_HOME;
  else process.env.AGENT_STUDIO_HOME = originalAgentStudioHome;
  if (originalServicesConfig === undefined) delete process.env.AGENT_STUDIO_SERVICES_CONFIG;
  else process.env.AGENT_STUDIO_SERVICES_CONFIG = originalServicesConfig;
});

describe('service config storage', () => {
  it('defaults services.json to AGENT_STUDIO_HOME', () => {
    const agentStudioHome = mkdtempSync(join(tmpdir(), 'agent-studio-config-home-'));
    delete process.env.AGENT_STUDIO_SERVICES_CONFIG;
    process.env.AGENT_STUDIO_HOME = agentStudioHome;
    try {
      setServiceConfig('whisper-stt', { enabled: true, installed: true });

      const configPath = join(agentStudioHome, 'services.json');
      assert.equal(existsSync(configPath), true);
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      assert.equal(parsed['whisper-stt'].enabled, true);
      assert.equal(parsed['whisper-stt'].installed, true);
    } finally {
      rmSync(agentStudioHome, { recursive: true, force: true });
    }
  });
});
