// @ts-check
/**
 * F128 explicit intent override behaviour (砚砚 PR #809 round-5 — P1 + P2).
 *
 * The agent-driven @-chain is the DEFAULT for F128 approve dispatch — wake
 * `preferredAgents[0]`, let agents hand off via line-start @-mentions in their
 * own replies. But explicit user intent tags (`#ideate` / `#execute`) in
 * the raw initialMessage are escape hatches and must override:
 *
 *   - `#ideate` + multi preferredAgents → wake all in parallel AND suppress
 *     the serial chain protocol in the enriched header (otherwise the
 *     runtime wakes parallel while the message tells agents to behave
 *     serially — direct contradiction).
 *
 *   - `#execute` + preferredAgents=[] + multi router-resolved targets →
 *     preserve all targets as serial multi-agent execution (silently
 *     collapsing to the first resolved target would discard explicit
 *     user intent).
 *
 * Lives separately from proposal-chain-protocol.test.js (which owns the
 * default chain protocol injection contract) to honor the AC-X1 ≤350-line
 * file cap and to keep "mode-aware dispatch" as its own readable unit.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import './helpers/setup-agent-registry.js';
import { createProposalTestContext } from './helpers/proposal-test-harness.js';

describe('F128 explicit intent override (round-5)', () => {
  test('explicit `#ideate` + multiple preferredAgents: suppress chain protocol (parallel agents must NOT be told to hand off serially)', async () => {
    // 砚砚 PR #809 round-5 P1: enrichWithParentThreadHeader used to inject
    // the serial chain protocol whenever preferredAgents was non-empty. But
    // dispatch's explicit-`#ideate` branch wakes ALL preferredAgents in
    // parallel — so every woken agent would receive a message saying "Server
    // only woke me as the first agent, I should hand off serially with
    // line-start @-mention". The runtime wakes parallel; the message tells
    // them to behave serially. Direct contradiction → unnecessary handoffs
    // + duplicate report-back. Fix: detect explicit `#ideate` from raw
    // initialMessage in enrich, omit chain protocol in parallel mode.
    const { InvocationQueue } = await import('../dist/domains/agents/services/agents/invocation/InvocationQueue.js');
    const invocationQueue = new InvocationQueue();
    const router = {
      async resolveTargetsAndIntent() {
        return { targetAgents: [], intent: { intent: 'ideate' }, hasMentions: false };
      },
    };
    const queueProcessor = {
      async processNext() {
        return { started: true };
      },
    };
    const ctx = await createProposalTestContext({
      routerOverride: router,
      invocationQueueOverride: invocationQueue,
      queueProcessorOverride: queueProcessor,
    });
    const source = await ctx.threadStore.create('alice', 'Source');
    const { proposalId } = JSON.parse(
      (
        await ctx.propose({
          userId: 'alice',
          threadId: source.id,
          body: {
            initialMessage: '#ideate 大家分别说说自己的看法',
            preferredAgents: ['kimi', 'gemini', 'codex'],
            // F128: report-back owner is named only for final-only/state-transitions (C-Y6).
            // This test pins that parallel reporter contract explicitly.
            reportingMode: 'final-only',
          },
        })
      ).body,
    );

    const res = await ctx.approve('alice', proposalId);
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const entries = invocationQueue.list(body.threadId, 'alice');
    assert.equal(entries.length, 1);
    const enqueued = entries[0].content;

    // Runtime behaviour: dispatch wakes ALL preferredAgents in parallel.
    assert.deepEqual(
      entries[0].targetAgents,
      ['kimi', 'gemini', 'codex'],
      'explicit #ideate must wake all preferredAgents in parallel',
    );
    assert.equal(entries[0].intent, 'ideate', 'intent must be ideate (parallel)');

    // Message contract: agents receive the main thread header but NOT the
    // serial chain protocol section (woken in parallel, not as a chain).
    assert.ok(enqueued.includes('## 主 Thread'), 'main thread header still present (skill Step 5c report-back)');
    assert.ok(!enqueued.includes('## 接力链路'), 'serial chain protocol section MUST be suppressed for parallel mode');
    assert.ok(
      !enqueued.includes('Server 只 wake 了'),
      'must NOT tell parallel agents that only the first agent was woken',
    );
    assert.ok(
      !enqueued.includes('行首独立一行'),
      'must NOT instruct parallel agents to hand off with line-start @-mention',
    );

    // 砚砚 round-6 P1: parallel mode must NOT inherit the default "最后一棒智能体
    // reports back" rule, because there IS no "last agent" — all agents reply
    // simultaneously and the report-back owner becomes undefined. Either no
    // one cross-posts (lost report) or everyone does (duplicate reports).
    // Fix: parallel mode pins preferredAgents[0] (card order ground truth) as
    // the explicit synthesizer + reporter; other parallel agents reply but
    // must NOT cross_post to avoid duplicate reports.
    assert.ok(
      !enqueued.includes('最后一棒智能体'),
      'parallel mode must NOT inherit the "last agent reports back" rule — there is no last agent',
    );
    assert.ok(enqueued.includes('report-back owner'), 'parallel mode must inject an explicit report-back owner line');
    // Find the report-back owner line and assert it names preferredAgents[0]=kimi.
    const ownerLineMatch = enqueued.match(/report-back owner[^\n]*/);
    assert.ok(ownerLineMatch, 'must find the report-back owner line');
    assert.ok(
      ownerLineMatch[0].includes('kimi'),
      `report-back owner must be preferredAgents[0]=kimi; got line: ${ownerLineMatch[0]}`,
    );
    // The other parallel agents must be told NOT to cross_post themselves
    // (otherwise we get duplicate cross-posts — the original "没人回报主
    // thread" symptom, just flipped to "everyone reports").
    assert.ok(
      enqueued.includes('不要') && enqueued.includes('agent_studio_cross_post_message'),
      'must explicitly tell non-reporter parallel agents NOT to cross_post (prevents duplicate reports)',
    );
  });

  test('explicit `#execute` + preferredAgents=[] + multi-target raw: preserve all targets (do not silently collapse to first)', async () => {
    // 砚砚 PR #809 round-5 P2: previously dispatch fell through to
    // `firstCandidate = preferredAgents?.[0] ?? resolved.targetAgents[0]` for
    // anything that wasn't explicit `#ideate`. So a raw initialMessage like
    // `#execute @kimi @gemini @codex` with no preferredAgents override would
    // silently wake only the first router-resolved target — discarding the
    // user's explicit multi-target intent. Fix: explicit `#execute` with
    // empty preferredAgents and multiple resolved targets preserves all of
    // them as serial multi-agent execution (the F088 router contract for
    // `#execute` outside F128-specific override).
    const { InvocationQueue } = await import('../dist/domains/agents/services/agents/invocation/InvocationQueue.js');
    const invocationQueue = new InvocationQueue();
    const router = {
      async resolveTargetsAndIntent() {
        // Simulate real router: raw `#execute @kimi @gemini @codex` →
        // resolved.targetAgents = [kimi, gemini, codex].
        return { targetAgents: ['kimi', 'gemini', 'codex'], intent: { intent: 'execute' }, hasMentions: true };
      },
    };
    const queueProcessor = {
      async processNext() {
        return { started: true };
      },
    };
    const ctx = await createProposalTestContext({
      routerOverride: router,
      invocationQueueOverride: invocationQueue,
      queueProcessorOverride: queueProcessor,
    });
    const source = await ctx.threadStore.create('alice', 'Source');
    const { proposalId } = JSON.parse(
      (
        await ctx.propose({
          userId: 'alice',
          threadId: source.id,
          body: {
            initialMessage: '#execute @kimi @gemini @codex 一起办这个事',
            preferredAgents: [],
          },
        })
      ).body,
    );

    const res = await ctx.approve('alice', proposalId);
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const entries = invocationQueue.list(body.threadId, 'alice');
    assert.equal(entries.length, 1);

    assert.deepEqual(
      entries[0].targetAgents,
      ['kimi', 'gemini', 'codex'],
      'explicit #execute + preferredAgents=[] + multi-target raw must preserve all router-resolved targets',
    );
    assert.equal(entries[0].intent, 'execute', 'intent stays execute (serial multi-agent, not parallel ideation)');
  });
});
