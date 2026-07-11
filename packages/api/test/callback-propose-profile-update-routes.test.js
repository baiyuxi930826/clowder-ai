import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import Fastify from 'fastify';

// F231 Phase C Task3: agent-side propose-profile-update callback route.
// Pins the current primer as beforeContent + baseContentHash (P1-2 optimistic-lock base),
// derives targetPath from the authenticated agent (no user-supplied path → no escape),
// enforces INV-6 (primer only), and appends the confirmation card.
describe('callback propose-profile-update route', () => {
  let profileDir;
  let app;
  let registry;
  let store;
  let messageStore;
  let writeMod;

  const seedPrimer = (content, agentId = 'opus') => {
    writeFileSync(join(profileDir, 'relationship', `${agentId}-primer.md`), content, 'utf8');
  };

  const propose = async ({ userId = 'alice', agentId = 'opus', threadId = 'thread_1', body }) => {
    const { invocationId, callbackToken } = await registry.create(userId, agentId, threadId);
    return app.inject({
      method: 'POST',
      url: '/api/callbacks/propose-profile-update',
      headers: {
        'x-invocation-id': invocationId,
        'x-callback-token': callbackToken,
        'content-type': 'application/json',
      },
      payload: body,
    });
  };

  beforeEach(async () => {
    profileDir = mkdtempSync(join(tmpdir(), 'f231-propose-'));
    mkdirSync(join(profileDir, 'relationship'), { recursive: true });
    const routeMod = await import('../dist/routes/callback-propose-profile-update-routes.js');
    const RegMod = await import('../dist/domains/agents/services/agents/invocation/InvocationRegistry.js');
    const StoreMod = await import('../dist/domains/agents/services/stores/ports/ProfileUpdateProposalStore.js');
    const MsgMod = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const authMod = await import('../dist/routes/callback-auth-prehandler.js');
    writeMod = await import('../dist/domains/agents/services/profile/writeProfileUpdate.js');

    registry = new RegMod.InvocationRegistry();
    store = new StoreMod.InMemoryProfileUpdateProposalStore();
    messageStore = new MsgMod.MessageStore();
    const socketManager = { emitToUser() {}, broadcastToRoom() {} };
    app = Fastify();
    authMod.registerCallbackAuthHook(app, registry); // sets request.callbackAuth (proposal-test-harness gets this via full callbacksRoutes)
    routeMod.registerCallbackProposeProfileUpdateRoutes(app, {
      registry,
      proposalStore: store,
      messageStore,
      socketManager,
      profileDir,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    rmSync(profileDir, { recursive: true, force: true });
  });

  it('happy path: pins current primer as beforeContent + baseContentHash, creates pending + card', async () => {
    seedPrimer('OLD primer');
    const res = await propose({
      body: { afterContent: 'NEW primer', rationale: 'landy likes blue', signalKind: 'agent-declared' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.status, 'pending');
    const proposal = store.get(body.proposalId);
    assert.equal(proposal.beforeContent, 'OLD primer');
    assert.equal(proposal.baseContentHash, writeMod.hashContent('OLD primer'));
    assert.equal(proposal.afterContent, 'NEW primer');
    assert.equal(proposal.targetPath, join('relationship', 'opus-primer.md'));
    assert.equal(proposal.targetLayer, 'primer');
    assert.equal(proposal.sourceAgentId, 'opus');
    assert.equal(proposal.signalProvenance.kind, 'agent-declared');
    assert.ok(proposal.cardMessageId, 'card appended + marker set');
    const msgs = await messageStore.getByThread('thread_1', 50);
    assert.ok(
      msgs.some((m) => (m.extra?.rich?.blocks ?? []).some((b) => b.id === `profile-update-${body.proposalId}`)),
      'confirmation card present in source thread',
    );
  });

  it('absent primer → beforeContent empty, baseContentHash = hash("")', async () => {
    const res = await propose({ body: { afterContent: 'FIRST', rationale: 'init', signalKind: 'agent-declared' } });
    assert.equal(res.statusCode, 200);
    const proposal = store.get(JSON.parse(res.body).proposalId);
    assert.equal(proposal.beforeContent, '');
    assert.equal(proposal.baseContentHash, writeMod.hashContent(''));
  });

  it('INV-6: targetLayer capsule rejected (400 — AC-C1 primer only)', async () => {
    seedPrimer('OLD');
    const res = await propose({
      body: { afterContent: 'X', rationale: 'r', signalKind: 'agent-declared', targetLayer: 'capsule' },
    });
    assert.equal(res.statusCode, 400);
  });

  it('stale invocation → stale_ignored (no proposal created)', async () => {
    seedPrimer('OLD');
    const first = await registry.create('alice', 'opus', 'thread_1');
    await registry.create('alice', 'opus', 'thread_1'); // supersede first
    const res = await app.inject({
      method: 'POST',
      url: '/api/callbacks/propose-profile-update',
      headers: {
        'x-invocation-id': first.invocationId,
        'x-callback-token': first.callbackToken,
        'content-type': 'application/json',
      },
      payload: { afterContent: 'X', rationale: 'r', signalKind: 'agent-declared' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).status, 'stale_ignored');
  });

  it('idempotent on clientRequestId (same proposalId, deduped)', async () => {
    seedPrimer('OLD');
    const body = { afterContent: 'X', rationale: 'r', signalKind: 'agent-declared', clientRequestId: 'req-1' };
    const r1 = await propose({ body });
    const r2 = await propose({ body });
    assert.equal(JSON.parse(r1.body).proposalId, JSON.parse(r2.body).proposalId);
    assert.equal(JSON.parse(r2.body).deduped, true);
  });

  it('dedup loser returns retryable until the confirmation card is visible', async () => {
    seedPrimer('OLD');
    const existingProposalId = 'profile_update_pending_no_card';
    store.reserveDedup('alice', 'req-invisible', existingProposalId);
    store.create({
      proposalId: existingProposalId,
      sourceThreadId: 'thread_1',
      sourceInvocationId: 'inv_1',
      sourceAgentId: 'opus',
      targetLayer: 'primer',
      targetPath: join('relationship', 'opus-primer.md'),
      beforeContent: 'OLD',
      baseContentHash: writeMod.hashContent('OLD'),
      afterContent: 'X',
      rationale: 'r',
      signalProvenance: { kind: 'agent-declared', sourceThreadId: 'thread_1' },
      createdBy: 'alice',
    });

    const res = await propose({
      body: { afterContent: 'X', rationale: 'r', signalKind: 'agent-declared', clientRequestId: 'req-invisible' },
    });

    assert.equal(res.statusCode, 503);
    const body = JSON.parse(res.body);
    assert.equal(body.proposalId, existingProposalId);
    assert.equal(body.retryable, true);
    assert.match(body.error, /card.*visible|visible.*card/i);
  });

  it('dedup self-heals a visible card even after more than 500 newer messages', async () => {
    seedPrimer('OLD');
    const existingProposalId = 'profile_update_old_visible_card';
    store.reserveDedup('alice', 'req-old-visible', existingProposalId);
    store.create({
      proposalId: existingProposalId,
      sourceThreadId: 'thread_1',
      sourceInvocationId: 'inv_1',
      sourceAgentId: 'opus',
      targetLayer: 'primer',
      targetPath: join('relationship', 'opus-primer.md'),
      beforeContent: 'OLD',
      baseContentHash: writeMod.hashContent('OLD'),
      afterContent: 'X',
      rationale: 'r',
      signalProvenance: { kind: 'agent-declared', sourceThreadId: 'thread_1' },
      createdBy: 'alice',
    });
    const cardMessage = await messageStore.append({
      userId: 'alice',
      agentId: 'opus',
      content: 'visible profile update card',
      mentions: [],
      timestamp: Date.now(),
      threadId: 'thread_1',
      extra: {
        rich: {
          v: 1,
          blocks: [{ id: `profile-update-${existingProposalId}`, kind: 'card', v: 1, title: 'Profile update' }],
        },
      },
    });
    for (let i = 0; i < 600; i += 1) {
      await messageStore.append({
        userId: 'alice',
        agentId: null,
        content: `newer ${i}`,
        mentions: [],
        timestamp: Date.now() + i + 1,
        threadId: 'thread_1',
      });
    }

    const res = await propose({
      body: { afterContent: 'X', rationale: 'r', signalKind: 'agent-declared', clientRequestId: 'req-old-visible' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.proposalId, existingProposalId);
    assert.equal(body.deduped, true);
    assert.equal(store.get(existingProposalId).cardMessageId, cardMessage.id);
  });
});
