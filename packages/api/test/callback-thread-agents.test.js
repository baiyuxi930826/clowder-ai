/**
 * GET /api/callbacks/thread-agents — callback-authenticated thread agents discovery
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import Fastify from 'fastify';

function stubRegistry(records = new Map()) {
  return {
    verify: async (invocationId, callbackToken) => {
      const record = records.get(invocationId);
      if (!record) return { ok: false, reason: 'unknown_invocation' };
      if (record.callbackToken !== callbackToken) {
        return { ok: false, reason: 'invalid_token' };
      }
      return { ok: true, record };
    },
  };
}

function stubThreadStore(threads = new Map(), participants = new Map()) {
  return {
    get: async (id) => threads.get(id) ?? null,
    getParticipantsWithActivity: async (id) => participants.get(id) ?? [],
  };
}

describe('GET /api/callbacks/thread-agents', () => {
  let app;

  afterEach(async () => {
    if (app) await app.close();
  });

  async function setup({ records, threads, participants, services = new Map() } = {}) {
    const { registerCallbackThreadAgentsRoutes } = await import('../dist/routes/callback-thread-agents-routes.js');
    const { registerCallbackAuthHook } = await import('../dist/routes/callback-auth-prehandler.js');
    app = Fastify();
    registerCallbackAuthHook(app, stubRegistry(records ?? new Map()));
    registerCallbackThreadAgentsRoutes(app, {
      threadStore: stubThreadStore(threads, participants),
      agentRegistry: { getAllEntries: () => services },
    });
    await app.ready();
    return app;
  }

  it('returns 401 when auth headers are missing', async () => {
    await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/callbacks/thread-agents',
    });
    assert.equal(res.statusCode, 401);
  });

  it('returns 401 for invalid callback credentials', async () => {
    await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/callbacks/thread-agents',
      headers: { 'x-invocation-id': 'bad', 'x-callback-token': 'bad' },
    });
    assert.equal(res.statusCode, 401);
  });

  it('returns 404 when thread does not exist', async () => {
    const records = new Map([
      ['inv-1', { invocationId: 'inv-1', callbackToken: 'tok-1', threadId: 't-gone', agentId: 'opus' }],
    ]);
    await setup({ records });

    const res = await app.inject({
      method: 'GET',
      url: '/api/callbacks/thread-agents',
      headers: { 'x-invocation-id': 'inv-1', 'x-callback-token': 'tok-1' },
    });
    assert.equal(res.statusCode, 404);
  });

  it('returns participants and categorization for valid request', async () => {
    const records = new Map([
      ['inv-1', { invocationId: 'inv-1', callbackToken: 'tok-1', threadId: 't-1', agentId: 'opus' }],
    ]);
    const threads = new Map([['t-1', { id: 't-1' }]]);
    const participants = new Map([
      ['t-1', [{ agentId: 'opus', lastMessageAt: 1000, messageCount: 5, lastResponseHealthy: true }]],
    ]);
    const services = new Map([['opus', {}]]);

    await setup({ records, threads, participants, services });
    const res = await app.inject({
      method: 'GET',
      url: '/api/callbacks/thread-agents',
      headers: { 'x-invocation-id': 'inv-1', 'x-callback-token': 'tok-1' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.threadId, 't-1');
    assert.equal(body.participants.length, 1);
    assert.equal(body.participants[0].agentId, 'opus');
    assert.equal(body.participants[0].messageCount, 5);
    assert.equal(body.participants[0].lastResponseHealthy, true);
    // Categorization: opus is participant + has service → routableNow
    assert.equal(body.routableNow.length, 1);
    assert.equal(body.routableNow[0].agentId, 'opus');
    assert.deepEqual(body.routableNotJoined, []);
    // notRoutable may include unavailable agents from the global agentRegistry
    // (e.g. antigravity has available:false in the current roster).
    // Verify no unexpected routable agents appear there.
    const notRoutableAgentIds = body.notRoutable.map((c) => c.agentId);
    assert.ok(
      notRoutableAgentIds.every((id) => id !== 'opus'),
      'opus must not appear in notRoutable',
    );
  });

  it('returns 400 when invocation has no threadId', async () => {
    const records = new Map([
      ['inv-1', { invocationId: 'inv-1', callbackToken: 'tok-1', threadId: '', agentId: 'opus' }],
    ]);
    await setup({ records });

    const res = await app.inject({
      method: 'GET',
      url: '/api/callbacks/thread-agents',
      headers: { 'x-invocation-id': 'inv-1', 'x-callback-token': 'tok-1' },
    });
    assert.equal(res.statusCode, 400);
  });
});
