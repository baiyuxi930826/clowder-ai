import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import Fastify from 'fastify';

describe('F240 Phase D /api/callbacks/atlas-continuation', () => {
  let registry;

  beforeEach(async () => {
    const { InvocationRegistry } = await import(
      '../dist/domains/agents/services/agents/invocation/InvocationRegistry.js'
    );
    registry = new InvocationRegistry();
  });

  async function createApp(controller) {
    const { callbacksRoutes } = await import('../dist/routes/callbacks.js');
    const app = Fastify();
    await app.register(callbacksRoutes, {
      registry,
      messageStore: {
        async getMessagesForThread() {
          return [];
        },
      },
      socketManager: {
        broadcastAgentMessage() {},
        getMessages() {
          return [];
        },
      },
      evidenceStore: {
        async store() {},
        async search() {
          return [];
        },
      },
      markerQueue: { enqueue() {} },
      reflectionService: { async run() {} },
      atlasContinuationDeps: { registry, controller },
    });
    return app;
  }

  it('is restricted to the Atlas identity', async () => {
    const controller = { getLatest: () => null, checkpoint: async () => assert.fail('must not run') };
    const app = await createApp(controller);
    const auth = await registry.create('user-1', 'codex', 'thread-1');
    const response = await app.inject({
      method: 'POST',
      url: '/api/callbacks/atlas-continuation',
      headers: headers(auth),
      payload: payload(),
    });
    assert.equal(response.statusCode, 403);
  });

  it('accepts exactly one structured checkpoint per invocation', async () => {
    const calls = [];
    const run = { runId: 'run-1', round: 1, maxRounds: 8, errorCount: 0, maxErrors: 2 };
    const controller = {
      getLatest: () => run,
      async checkpoint(actor, input) {
        calls.push({ actor, input });
        return { outcome: 'scheduled', run, wakeAt: new Date(0).toISOString() };
      },
    };
    const app = await createApp(controller);
    const auth = await registry.create('user-1', 'oss-maintainer', 'thread-1');
    const first = await app.inject({
      method: 'POST',
      url: '/api/callbacks/atlas-continuation',
      headers: headers(auth),
      payload: payload(),
    });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/callbacks/atlas-continuation',
      headers: headers(auth),
      payload: payload(),
    });

    assert.equal(first.statusCode, 200);
    assert.equal(JSON.parse(first.body).scheduled, true);
    assert.equal(duplicate.statusCode, 200);
    assert.equal(JSON.parse(duplicate.body).status, 'duplicate');
    assert.equal(calls.length, 1);
  });

  it('requires nextStep for continue/blocked/needs_approval checkpoints', async () => {
    const controller = { getLatest: () => null, checkpoint: async () => assert.fail('must not run') };
    const app = await createApp(controller);
    const auth = await registry.create('user-1', 'oss-maintainer', 'thread-1');
    const response = await app.inject({
      method: 'POST',
      url: '/api/callbacks/atlas-continuation',
      headers: headers(auth),
      payload: { ...payload(), nextStep: undefined },
    });
    assert.equal(response.statusCode, 400);
  });
});

function headers(auth) {
  return { 'x-invocation-id': auth.invocationId, 'x-callback-token': auth.callbackToken };
}

function payload() {
  return {
    status: 'continue',
    objective: 'finish the task',
    checkpoint: 'inspected current state',
    nextStep: 'implement and test the next slice',
    delayMs: 5_000,
  };
}
