if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import fastifyCookie from '@fastify/cookie';
import Fastify from 'fastify';

const { sessionAuthPlugin, sessionRoute } = await import('../dist/infrastructure/session-auth.js');

const previousOwner = process.env.DEFAULT_OWNER_USER_ID;

afterEach(() => {
  if (previousOwner === undefined) delete process.env.DEFAULT_OWNER_USER_ID;
  else process.env.DEFAULT_OWNER_USER_ID = previousOwner;
});

async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(fastifyCookie);
  await app.register(sessionAuthPlugin);
  await app.register(sessionRoute);
  return app;
}

test('GET /api/session mints default-user when no owner is configured', async () => {
  delete process.env.DEFAULT_OWNER_USER_ID;
  const app = await buildApp();
  const res = await app.inject({ method: 'GET', url: '/api/session' });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).userId, 'default-user');
  await app.close();
});

test('GET /api/session mints DEFAULT_OWNER_USER_ID when configured', async () => {
  process.env.DEFAULT_OWNER_USER_ID = 'baiyuxi';
  const app = await buildApp();
  const res = await app.inject({ method: 'GET', url: '/api/session' });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).userId, 'baiyuxi');
  await app.close();
});
