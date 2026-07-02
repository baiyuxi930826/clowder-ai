import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { agentRegistry } from '@agent-studio/shared';
import Fastify from 'fastify';
import { loadAgentConfig, toAllAgentConfigs } from '../../dist/config/agent-config-loader.js';

const _allConfigs = toAllAgentConfigs(loadAgentConfig());

describe('GET/PUT /api/config/agent-order (F166)', () => {
  let app;
  let projectRoot;
  const OWNER_ID = 'test-owner-f166';

  before(async () => {
    agentRegistry.reset();
    agentRegistry.register('opus', _allConfigs.opus);
    agentRegistry.register('codex', _allConfigs.codex);
    agentRegistry.register('gemini', _allConfigs.gemini);
    process.env.DEFAULT_OWNER_USER_ID = OWNER_ID;
    projectRoot = await mkdtemp(join(tmpdir(), 'agent-order-route-'));
    const { configRoutes } = await import('../../dist/routes/config.js');
    app = Fastify();
    await app.register(configRoutes, { projectRoot });
    await app.ready();
  });

  after(async () => {
    agentRegistry.reset();
    delete process.env.DEFAULT_OWNER_USER_ID;
    await app?.close();
    await rm(projectRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await rm(join(projectRoot, '.agent-studio'), { recursive: true, force: true });
  });

  it('GET returns empty array when no order saved', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config/agent-order' });
    assert.equal(res.statusCode, 200, `expected 200 but got ${res.statusCode}: ${res.payload}`);
    const body = JSON.parse(res.payload);
    assert.deepEqual(body.agentOrder, []);
  });

  it('PUT by owner persists agentOrder to preferences file', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: ['codex', 'gemini', 'opus'] },
    });
    assert.equal(res.statusCode, 200, `expected 200 but got ${res.statusCode}: ${res.payload}`);
    const body = JSON.parse(res.payload);
    assert.deepEqual(body.agentOrder, ['codex', 'gemini', 'opus']);

    const raw = JSON.parse(await readFile(join(projectRoot, '.agent-studio', 'user-preferences.json'), 'utf-8'));
    assert.deepEqual(raw.agentOrder, ['codex', 'gemini', 'opus']);
  });

  it('GET reflects persisted order after PUT', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: ['gemini', 'opus'] },
    });
    const res = await app.inject({ method: 'GET', url: '/api/config/agent-order' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.payload);
    assert.deepEqual(body.agentOrder, ['gemini', 'opus']);
  });

  it('PUT by non-owner → 403', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': 'guest-user' },
      payload: { agentOrder: ['opus'] },
    });
    assert.equal(res.statusCode, 403, `expected 403 but got ${res.statusCode}: ${res.payload}`);
  });

  it('PUT without user header → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      payload: { agentOrder: ['opus'] },
    });
    assert.equal(res.statusCode, 400);
  });

  it('PUT with unknown agentId → 400', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: ['opus', 'nonexistent-agent'] },
    });
    assert.equal(res.statusCode, 400, `expected 400 but got ${res.statusCode}: ${res.payload}`);
    const body = JSON.parse(res.payload);
    assert.match(body.error, /nonexistent-agent/);
  });

  it('PUT with duplicate agentIds deduplicates (keeps first occurrence)', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: ['codex', 'opus', 'codex', 'gemini', 'opus'] },
    });
    assert.equal(res.statusCode, 200, `expected 200 but got ${res.statusCode}: ${res.payload}`);
    const body = JSON.parse(res.payload);
    assert.deepEqual(body.agentOrder, ['codex', 'opus', 'gemini']);
  });

  it('PUT with empty array clears order', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: ['codex'] },
    });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/config/agent-order',
      headers: { 'x-agent-studio-user': OWNER_ID },
      payload: { agentOrder: [] },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.payload);
    assert.deepEqual(body.agentOrder, []);
  });
});
