import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

/** In-memory Redis mock with GET/SET/DEL */
function createMockRedis() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value, exToken, ttl) {
      store.set(key, { value, exToken, ttl });
      return 'OK';
    },
    async del(...keys) {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count++;
      }
      return count;
    },
  };
}

describe('ReconciliationDedup', () => {
  let redis;
  let dedup;

  beforeEach(async () => {
    const { ReconciliationDedup } = await import(
      '../dist/infrastructure/connectors/github-repo-event/ReconciliationDedup.js'
    );
    redis = createMockRedis();
    dedup = new ReconciliationDedup(redis);
  });

  it('returns false for a new item', async () => {
    const result = await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 42);
    assert.equal(result, false);
  });

  it('returns true after markNotified', async () => {
    await dedup.markNotified('baiyuxi930826/agent-studio', 'pr', 42);
    const result = await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 42);
    assert.equal(result, true);
  });

  it('tracks PRs and Issues independently', async () => {
    await dedup.markNotified('baiyuxi930826/agent-studio', 'pr', 10);
    assert.equal(await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 10), true);
    assert.equal(await dedup.isNotified('baiyuxi930826/agent-studio', 'issue', 10), false);
  });

  it('tracks repos independently', async () => {
    await dedup.markNotified('baiyuxi930826/agent-studio', 'pr', 5);
    assert.equal(await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 5), true);
    assert.equal(await dedup.isNotified('baiyuxi930826/baiyuxi-agent-studio', 'pr', 5), false);
  });

  it('uses correct key prefix', async () => {
    await dedup.markNotified('baiyuxi930826/agent-studio', 'pr', 99);
    assert.ok(redis.store.has('f141:notified:baiyuxi930826/agent-studio#pr-99'));
  });

  it('tracks repo baseline independently from item notifications', async () => {
    assert.equal(await dedup.isBaselineEstablished('baiyuxi930826/agent-studio'), false);

    await dedup.markBaselineEstablished('baiyuxi930826/agent-studio');

    assert.equal(await dedup.isBaselineEstablished('baiyuxi930826/agent-studio'), true);
    assert.equal(await dedup.isBaselineEstablished('baiyuxi930826/baiyuxi-agent-studio'), false);
    assert.equal(await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 99), false);
  });

  it('stores notified markers without TTL', async () => {
    await dedup.markNotified('baiyuxi930826/agent-studio', 'issue', 100);
    const entry = redis.store.get('f141:notified:baiyuxi930826/agent-studio#issue-100');

    assert.equal(entry.value, '1');
    assert.equal(entry.exToken, undefined);
    assert.equal(entry.ttl, undefined);
  });

  it('stores baseline markers without TTL', async () => {
    await dedup.markBaselineEstablished('baiyuxi930826/agent-studio');
    const entry = redis.store.get('f141:baseline:baiyuxi930826/agent-studio');

    assert.equal(entry.value, '1');
    assert.equal(entry.exToken, undefined);
    assert.equal(entry.ttl, undefined);
  });

  it('migrates old TTL markers to persistent markers when observed', async () => {
    await redis.set('f141:notified:baiyuxi930826/agent-studio#pr-101', '1', 'EX', 604800);

    assert.equal(await dedup.isNotified('baiyuxi930826/agent-studio', 'pr', 101), true);
    const entry = redis.store.get('f141:notified:baiyuxi930826/agent-studio#pr-101');
    assert.equal(entry.value, '1');
    assert.equal(entry.exToken, undefined);
    assert.equal(entry.ttl, undefined);
  });
});
