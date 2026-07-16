import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agentRegistry } from '@agent-studio/shared';
import Fastify from 'fastify';
import {
  _resetCachedConfig,
  clearRuntimeDefaultAgentId,
  getDefaultAgentId,
  getOwnerUserId,
  hasRuntimeDefaultAgentOverride,
  loadAgentConfig,
  setRuntimeDefaultAgentId,
  toAllAgentConfigs,
} from '../dist/config/agent-config-loader.js';

const REPO_TEMPLATE_PATH = fileURLToPath(new URL('../../../agent-template.json', import.meta.url));
const _allConfigs = toAllAgentConfigs(loadAgentConfig(REPO_TEMPLATE_PATH));
const testTemplateDir = mkdtempSync(join(tmpdir(), 'default-agent-config-template-'));
const testTemplatePath = join(testTemplateDir, 'agent-template.json');
cpSync(REPO_TEMPLATE_PATH, testTemplatePath);

function resetDefaultAgentTestState(ownerUserId) {
  process.env.AGENT_TEMPLATE_PATH = testTemplatePath;
  if (ownerUserId === undefined) delete process.env.DEFAULT_OWNER_USER_ID;
  else process.env.DEFAULT_OWNER_USER_ID = ownerUserId;
  delete process.env.DEFAULT_AGENT_ID;
  clearRuntimeDefaultAgentId();
  _resetCachedConfig();
  agentRegistry.reset();
  for (const [id, config] of Object.entries(_allConfigs)) {
    agentRegistry.register(id, config);
  }
}

after(() => {
  clearRuntimeDefaultAgentId();
  delete process.env.DEFAULT_AGENT_ID;
  delete process.env.DEFAULT_OWNER_USER_ID;
  rmSync(testTemplateDir, { recursive: true, force: true });
});

describe('getDefaultAgentId runtime override (F154 AC-A4)', () => {
  let originalDefault;
  before(() => {
    resetDefaultAgentTestState();
    originalDefault = getDefaultAgentId();
  });
  after(() => {
    clearRuntimeDefaultAgentId();
  });

  it('returns roles[0] by default', () => {
    const id = getDefaultAgentId();
    assert.ok(id, 'should return a agentId');
    assert.equal(id, originalDefault);
  });

  it('returns runtime override when set', () => {
    setRuntimeDefaultAgentId('codex');
    assert.equal(getDefaultAgentId(), 'codex');
  });

  it('falls back to roles[0] after clear', () => {
    setRuntimeDefaultAgentId('codex');
    clearRuntimeDefaultAgentId();
    assert.equal(getDefaultAgentId(), originalDefault);
  });

  it('setRuntimeDefaultAgentId overwrites previous override', () => {
    setRuntimeDefaultAgentId('codex');
    setRuntimeDefaultAgentId('gemini');
    assert.equal(getDefaultAgentId(), 'gemini');
    clearRuntimeDefaultAgentId();
  });

  it('ignores runtime override when the agent is unavailable', () => {
    agentRegistry.reset();
    agentRegistry.register('opus', _allConfigs.opus);
    agentRegistry.register('antigravity', _allConfigs.antigravity);
    setRuntimeDefaultAgentId('antigravity');

    assert.notEqual(getDefaultAgentId(), 'antigravity', 'should not use unavailable runtime override');
    assert.equal(hasRuntimeDefaultAgentOverride(), false, 'unavailable runtime override should not be reported active');

    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
  });
});

describe('getOwnerUserId fallback', () => {
  it('returns DEFAULT_OWNER_USER_ID when set', () => {
    const orig = process.env.DEFAULT_OWNER_USER_ID;
    try {
      process.env.DEFAULT_OWNER_USER_ID = 'you';
      assert.equal(getOwnerUserId(), 'you');
    } finally {
      if (orig === undefined) delete process.env.DEFAULT_OWNER_USER_ID;
      else process.env.DEFAULT_OWNER_USER_ID = orig;
    }
  });

  it('falls back to default-user when env not set', () => {
    const orig = process.env.DEFAULT_OWNER_USER_ID;
    try {
      delete process.env.DEFAULT_OWNER_USER_ID;
      assert.equal(getOwnerUserId(), 'default-user');
    } finally {
      if (orig !== undefined) process.env.DEFAULT_OWNER_USER_ID = orig;
    }
  });
});

describe('PUT /api/config/default-agent works without DEFAULT_OWNER_USER_ID', () => {
  let app;

  before(async () => {
    resetDefaultAgentTestState();
    const { configRoutes } = await import('../dist/routes/config.js');
    app = Fastify();
    await app.register(configRoutes);
    await app.ready();
  });

  after(async () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    await app?.close();
  });

  it('default-user can change default agent when env not configured', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': 'default-user' },
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 200, `expected 200 but got ${res.statusCode}: ${res.payload}`);
    assert.equal(getDefaultAgentId(), 'codex');
    clearRuntimeDefaultAgentId();
  });
});

describe('PUT /api/config/default-agent network guard (#794)', () => {
  let app;

  before(async () => {
    resetDefaultAgentTestState();
    const { configRoutes } = await import('../dist/routes/config.js');
    app = Fastify();
    await app.register(configRoutes);
    await app.ready();
  });

  after(async () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    delete process.env.DEFAULT_OWNER_USER_ID;
    await app?.close();
  });

  it('rejects non-loopback when owner is NOT configured', async () => {
    delete process.env.DEFAULT_OWNER_USER_ID;
    const before = getDefaultAgentId();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': 'default-user' },
      payload: { agentId: 'codex' },
      remoteAddress: '192.168.1.100',
    });
    assert.equal(res.statusCode, 403, 'non-loopback default-agent write without owner must be 403');
    assert.equal(getDefaultAgentId(), before, 'default agent must not change on rejection');
  });

  it('rejects proxy-forwarded loopback when owner is NOT configured', async () => {
    delete process.env.DEFAULT_OWNER_USER_ID;
    const before = getDefaultAgentId();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: {
        'x-agent-studio-user': 'default-user',
        'x-forwarded-for': '203.0.113.50',
      },
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 403, 'proxy-forwarded loopback default-agent write must be 403');
    assert.equal(getDefaultAgentId(), before, 'default agent must not change on rejection');
  });

  it('allows non-loopback when owner IS configured and matches', async () => {
    process.env.DEFAULT_OWNER_USER_ID = 'the-owner';
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': 'the-owner' },
      payload: { agentId: 'codex' },
      remoteAddress: '192.168.1.100',
    });
    assert.equal(res.statusCode, 200, 'non-loopback with matching owner should pass network guard');
    clearRuntimeDefaultAgentId();
    delete process.env.DEFAULT_OWNER_USER_ID;
  });
});

describe('getDefaultAgentId reads DEFAULT_AGENT_ID env (baiyuxi-agent-studio#543)', () => {
  before(() => {
    resetDefaultAgentTestState();
  });

  after(() => {
    clearRuntimeDefaultAgentId();
    delete process.env.DEFAULT_AGENT_ID;
  });

  it('returns DEFAULT_AGENT_ID when set and no runtime override', () => {
    clearRuntimeDefaultAgentId();
    process.env.DEFAULT_AGENT_ID = 'gemini';
    assert.equal(getDefaultAgentId(), 'gemini');
    delete process.env.DEFAULT_AGENT_ID;
  });

  it('runtime override takes priority over DEFAULT_AGENT_ID env', () => {
    process.env.DEFAULT_AGENT_ID = 'gemini';
    setRuntimeDefaultAgentId('codex');
    assert.equal(getDefaultAgentId(), 'codex');
    clearRuntimeDefaultAgentId();
    delete process.env.DEFAULT_AGENT_ID;
  });

  it('ignores DEFAULT_AGENT_ID when it references an unknown agent', () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    agentRegistry.register('opus', _allConfigs.opus);
    agentRegistry.register('codex', _allConfigs.codex);
    process.env.DEFAULT_AGENT_ID = 'not-a-agent';
    const result = getDefaultAgentId();
    assert.notEqual(result, 'not-a-agent', 'should not return unknown agentId from env');
    delete process.env.DEFAULT_AGENT_ID;
    agentRegistry.reset();
  });

  it('ignores DEFAULT_AGENT_ID when the agent is unavailable or unknown', () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    agentRegistry.register('opus', _allConfigs.opus);
    process.env.DEFAULT_AGENT_ID = 'antigravity';

    assert.notEqual(getDefaultAgentId(), 'antigravity', 'should not use unavailable env default');

    delete process.env.DEFAULT_AGENT_ID;
    agentRegistry.reset();
  });
});

describe('PUT /api/config/default-agent persists to .env (baiyuxi-agent-studio#543)', () => {
  let app;
  const OWNER_ID = 'persist-test-owner';
  let tmpEnvPath;

  before(async () => {
    const { writeFileSync } = await import('node:fs');
    const tmpDir = mkdtempSync(join(tmpdir(), 'agent-env-'));
    tmpEnvPath = join(tmpDir, '.env');
    writeFileSync(tmpEnvPath, '', 'utf8');

    resetDefaultAgentTestState(OWNER_ID);
    const { configRoutes } = await import('../dist/routes/config.js');
    app = Fastify();
    await app.register(configRoutes, { envFilePath: tmpEnvPath });
    await app.ready();
  });

  after(async () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    delete process.env.DEFAULT_OWNER_USER_ID;
    delete process.env.DEFAULT_AGENT_ID;
    await app?.close();
  });

  it('PUT writes DEFAULT_AGENT_ID to .env file', async () => {
    const { readFileSync } = await import('node:fs');
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 200);
    const envContent = readFileSync(tmpEnvPath, 'utf8');
    assert.ok(
      envContent.includes('DEFAULT_AGENT_ID=codex'),
      `expected DEFAULT_AGENT_ID=codex in .env, got: ${envContent}`,
    );
  });

  it('PUT with null removes DEFAULT_AGENT_ID from .env', async () => {
    const { readFileSync } = await import('node:fs');
    await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: 'codex' },
    });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: null },
    });
    assert.equal(res.statusCode, 200);
    const envContent = readFileSync(tmpEnvPath, 'utf8');
    assert.ok(!envContent.includes('DEFAULT_AGENT_ID'), `expected no DEFAULT_AGENT_ID in .env, got: ${envContent}`);
  });
});

describe('PUT /api/config/default-agent atomicity (cloud review P1)', () => {
  let app;
  const OWNER_ID = 'atomicity-test-owner';

  before(async () => {
    resetDefaultAgentTestState(OWNER_ID);
    const { configRoutes } = await import('../dist/routes/config.js');
    app = Fastify();
    // Point envFilePath to a non-existent directory → writeFileSync will throw
    await app.register(configRoutes, { envFilePath: '/nonexistent-dir/no-such/.env' });
    await app.ready();
  });

  after(async () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    delete process.env.DEFAULT_OWNER_USER_ID;
    await app?.close();
  });

  it('does not mutate runtime state when persist fails', async () => {
    const before = getDefaultAgentId();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: 'codex' },
    });
    assert.ok(res.statusCode >= 500, `expected 5xx but got ${res.statusCode}`);
    assert.equal(getDefaultAgentId(), before, 'runtime default should not change when persist fails');
  });

  it('does not mutate runtime state when clearing with persist failure', async () => {
    setRuntimeDefaultAgentId('codex');
    const before = getDefaultAgentId();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: null },
    });
    assert.ok(res.statusCode >= 500, `expected 5xx but got ${res.statusCode}`);
    assert.equal(getDefaultAgentId(), before, 'runtime default should not change when persist fails');
    clearRuntimeDefaultAgentId();
  });
});

describe('GET/PUT /api/config/default-agent (F154 AC-A4)', () => {
  let app;
  const OWNER_ID = 'test-owner-123';

  before(async () => {
    resetDefaultAgentTestState(OWNER_ID);
    const { configRoutes } = await import('../dist/routes/config.js');
    app = Fastify();
    await app.register(configRoutes);
    await app.ready();
  });

  after(async () => {
    clearRuntimeDefaultAgentId();
    agentRegistry.reset();
    delete process.env.DEFAULT_OWNER_USER_ID;
    await app?.close();
  });

  it('GET returns current default agent', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config/default-agent' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.payload);
    assert.ok(body.agentId, 'should return agentId');
    assert.equal(body.isOverride, false);
  });

  it('PUT by owner sets default agent → 200', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(getDefaultAgentId(), 'codex');
  });

  it('GET reflects override after PUT', async () => {
    setRuntimeDefaultAgentId('codex');
    const res = await app.inject({ method: 'GET', url: '/api/config/default-agent' });
    const body = JSON.parse(res.payload);
    assert.equal(body.agentId, 'codex');
    assert.equal(body.isOverride, true);
    clearRuntimeDefaultAgentId();
  });

  it('PUT by non-owner → 403', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': 'guest-user' },
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 403);
  });

  it('PUT without user header → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      payload: { agentId: 'codex' },
    });
    assert.equal(res.statusCode, 400);
  });

  it('PUT rejects unavailable agentId → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: 'antigravity' },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.payload, /unknown|unavailable/i);
    assert.notEqual(getDefaultAgentId(), 'antigravity');
  });

  it('PUT with empty agentId → clears override', async () => {
    setRuntimeDefaultAgentId('codex');
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/default-agent',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentId: null },
    });
    assert.equal(res.statusCode, 200);
    // Should fall back to roles[0]
    assert.notEqual(getDefaultAgentId(), 'codex');
  });
});
