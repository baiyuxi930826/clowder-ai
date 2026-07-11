/**
 * F229 P1 fix — ConciergeRoutingInterceptor unit tests
 *
 * Verifies prepareConciergeContext returns the right shape for concierge threads
 * and is a no-op for normal threads / missing store.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Dynamic import so we can test ESM with --test
const { prepareConciergeContext, conciergeContextForAgent } = await import(
  '../dist/domains/concierge/ConciergeRoutingInterceptor.js'
);

const MOCK_CONFIG = {
  enabled: true,
  skin: 'studio-mark-v1',
  displayName: '任务球',
  personaTone: '温暖、简短',
  dutyAgentProfileId: 'gemini35',
  proactivePolicy: 'quiet-badge',
  muted: false,
};

const mockStore = {
  get: async (_userId) => MOCK_CONFIG,
  put: async () => {},
};

describe('prepareConciergeContext', () => {
  it('returns empty object when thread is null', async () => {
    const result = await prepareConciergeContext(null, 'user-1', mockStore);
    assert.deepStrictEqual(result, {});
  });

  it('returns empty object when thread has no threadKind', async () => {
    const thread = { id: 'thread-1', userId: 'user-1' };
    const result = await prepareConciergeContext(thread, 'user-1', mockStore);
    assert.deepStrictEqual(result, {});
  });

  it('returns empty object when thread is a different kind', async () => {
    const thread = { id: 'thread-1', userId: 'user-1', threadKind: 'other' };
    const result = await prepareConciergeContext(thread, 'user-1', mockStore);
    assert.deepStrictEqual(result, {});
  });

  it('returns empty object when store is undefined', async () => {
    const thread = { id: 'thread-1', userId: 'user-1', threadKind: 'concierge' };
    const result = await prepareConciergeContext(thread, 'user-1', undefined);
    assert.deepStrictEqual(result, {});
  });

  it('returns threadKind + conciergeConfig when thread.threadKind === concierge and store is provided', async () => {
    const thread = { id: 'thread-1', userId: 'user-1', threadKind: 'concierge' };
    const result = await prepareConciergeContext(thread, 'user-1', mockStore);
    assert.strictEqual(result.threadKind, 'concierge');
    assert.deepStrictEqual(result.conciergeConfig, MOCK_CONFIG);
  });

  it('calls store.get with the provided userId', async () => {
    let capturedUserId = null;
    const capturingStore = {
      get: async (userId) => {
        capturedUserId = userId;
        return MOCK_CONFIG;
      },
      put: async () => {},
    };
    const thread = { id: 'thread-1', userId: 'user-1', threadKind: 'concierge' };
    await prepareConciergeContext(thread, 'captured-user', capturingStore);
    assert.strictEqual(capturedUserId, 'captured-user');
  });
});

describe('conciergeContextForAgent', () => {
  const ctx = {
    threadKind: 'concierge',
    conciergeConfig: { ...MOCK_CONFIG, dutyAgentProfileId: 'gemini35' },
  };
  const emptyCtx = {};

  it('returns empty when ctx has no conciergeConfig (normal thread)', () => {
    assert.deepStrictEqual(conciergeContextForAgent(emptyCtx, 'gemini35'), {});
  });

  it('returns full ctx when agentId matches dutyAgentProfileId', () => {
    const result = conciergeContextForAgent(ctx, 'gemini35');
    assert.strictEqual(result.threadKind, 'concierge');
    assert.deepStrictEqual(result.conciergeConfig, ctx.conciergeConfig);
  });

  it('returns empty when agentId does NOT match dutyAgentProfileId', () => {
    assert.deepStrictEqual(conciergeContextForAgent(ctx, 'opus47'), {});
  });

  it('returns empty when agentId is empty string', () => {
    assert.deepStrictEqual(conciergeContextForAgent(ctx, ''), {});
  });
});
