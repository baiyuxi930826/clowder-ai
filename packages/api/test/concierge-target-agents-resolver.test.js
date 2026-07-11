/**
 * targetAgents resolver tests (F229 Phase B)
 *
 * Verifies the fail-closed resolution order:
 * 1. Explicit → direct use
 * 2. Thread participants → auto if 1, selection if >1
 * 3. None → selection required
 */

import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it } from 'node:test';

async function loadResolver() {
  const { resolveTargetAgents } = await import('../dist/domains/concierge/concierge-target-agents-resolver.js');
  return resolveTargetAgents;
}

/** Minimal stub deps for tests */
function stubDeps(participants = []) {
  return {
    messageStore: { getByThread: async () => [] },
    threadStore: {
      getParticipants: async () => participants,
    },
  };
}

describe('resolveTargetAgents', () => {
  it('returns explicit agents directly', async () => {
    const resolve = await loadResolver();
    const result = await resolve(['codex', 'opus'], 'thread-1', stubDeps());
    assert.deepStrictEqual(result.targetAgents, ['codex', 'opus']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'explicit');
  });

  it('auto-selects when exactly 1 participant', async () => {
    const resolve = await loadResolver();
    const result = await resolve(undefined, 'thread-1', stubDeps(['codex']));
    assert.deepStrictEqual(result.targetAgents, ['codex']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'participant');
  });

  it('requires selection when >1 participants', async () => {
    const resolve = await loadResolver();
    const result = await resolve(undefined, 'thread-1', stubDeps(['codex', 'opus', 'sonnet']));
    assert.deepStrictEqual(result.targetAgents, ['codex', 'opus', 'sonnet']);
    assert.strictEqual(result.needsSelection, true);
    assert.strictEqual(result.source, 'ambiguous');
  });

  it('requires selection when 0 participants', async () => {
    const resolve = await loadResolver();
    const result = await resolve(undefined, 'thread-1', stubDeps([]));
    assert.deepStrictEqual(result.targetAgents, []);
    assert.strictEqual(result.needsSelection, true);
    assert.strictEqual(result.source, 'none');
  });

  it('requires selection when no threadId', async () => {
    const resolve = await loadResolver();
    const result = await resolve(undefined, undefined, stubDeps());
    assert.deepStrictEqual(result.targetAgents, []);
    assert.strictEqual(result.needsSelection, true);
    assert.strictEqual(result.source, 'none');
  });

  it('explicit agents take priority over participants', async () => {
    const resolve = await loadResolver();
    const result = await resolve(['opus'], 'thread-1', stubDeps(['codex', 'sonnet']));
    assert.deepStrictEqual(result.targetAgents, ['opus']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'explicit');
  });

  it('filters out system participant', async () => {
    const resolve = await loadResolver();
    const result = await resolve(undefined, 'thread-1', stubDeps(['system', 'codex']));
    // Should have 1 non-system participant → auto-select
    assert.deepStrictEqual(result.targetAgents, ['codex']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'participant');
  });
});

// ---------------------------------------------------------------------------
// Cloud P2 fix: explicit agents validation against agentRegistry
// ---------------------------------------------------------------------------
describe('resolveTargetAgents — registry validation (cloud P2)', () => {
  let resolveTargetAgents;
  let agentRegistry;

  before(async () => {
    const resolverMod = await import('../dist/domains/concierge/concierge-target-agents-resolver.js');
    resolveTargetAgents = resolverMod.resolveTargetAgents;
    const sharedMod = await import('@agent-studio/shared');
    agentRegistry = sharedMod.agentRegistry;
  });

  beforeEach(() => {
    // Clear harness-preloaded agents so each test controls its own registry state.
    // Without this, `agentRegistry.register('opus', ...)` throws "already registered"
    // under `pnpm --filter @agent-studio/api test` which preloads the full agent config.
    agentRegistry.reset();
  });

  afterEach(() => {
    agentRegistry.reset();
  });

  it('filters out unknown agentIds when registry is populated', async () => {
    // Register only 'opus' — 'notacat' is hallucinated
    agentRegistry.register('opus', { displayName: 'Opus', clientId: 'anthropic', model: 'claude-opus-4-6' });
    const result = await resolveTargetAgents(['opus', 'notacat'], 'thread-1', stubDeps());
    assert.deepStrictEqual(result.targetAgents, ['opus']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'explicit');
  });

  it('falls through when ALL explicit agents are unknown', async () => {
    agentRegistry.register('opus', { displayName: 'Opus', clientId: 'anthropic', model: 'claude-opus-4-6' });
    // Both explicit agents are invalid → fall through to participant resolution
    const result = await resolveTargetAgents(['notacat', 'fakeid'], 'thread-1', stubDeps(['opus']));
    // Should auto-select from participants since all explicit agents were invalid
    assert.deepStrictEqual(result.targetAgents, ['opus']);
    assert.strictEqual(result.source, 'participant');
  });

  it('passes explicit agents through when registry is empty (unit test guard)', async () => {
    // Registry is empty (reset in afterEach) — should pass all through
    const result = await resolveTargetAgents(['anything', 'goes'], undefined, stubDeps());
    assert.deepStrictEqual(result.targetAgents, ['anything', 'goes']);
    assert.strictEqual(result.needsSelection, false);
    assert.strictEqual(result.source, 'explicit');
  });
});
