// @ts-check
/**
 * F128 Phase Y — reportingMode dispatch in enrichWithParentThreadHeader.
 *
 * Unit-level coverage of the 4 reporting modes (none / final-only /
 * state-transitions / blocking-ack) and the two orthogonality guards the
 * design discussion locked in (spec docs/features/F128 Phase Y):
 *
 *  - C-Y5: explicit `none` must NOT tell agents to 回到主 Thread (the old hard-wired
 *    report-back text is exactly what Phase Y split by mode).
 *  - C-Y6: `#ideate` (wake dimension) is ORTHOGONAL to reportingMode
 *    (report dimension). `#ideate + none` must NOT name a report-back owner.
 *
 * Phase AA superseded the default: no reportingMode arg now means final-only.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import './helpers/setup-agent-registry.js';
import { enrichWithParentThreadHeader } from '../dist/routes/proposal-enrich-header.js';

const SRC = 'thread_src1';
const TITLE = 'Parent Topic';
// AgentId is a branded type; pass plain string ids through an `any` cast.
const SOLO = /** @type {any} */ (['opus']);
const PAIR = /** @type {any} */ (['opus', 'codex']);

describe('F128 Phase Y — enrichWithParentThreadHeader reportingMode', () => {
  // AC-AA1: Phase AA supersedes Phase Y default. Default is now 'final-only'.
  test('default (no reportingMode) → final-only report-back (AC-AA1, supersedes AC-Y6)', () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi');
    assert.ok(out.includes('## 主 Thread'), 'parent-thread header still injected');
    assert.ok(out.includes('final-only'), 'AC-AA1: default must be final-only, not none/autonomous');
    assert.ok(out.includes('回到主 Thread'), 'default final-only serial chain tail returns to main thread');
    assert.ok(out.includes('agent_studio_cross_post_message'), 'final-only reports via cross_post');
  });

  test("reportingMode='none' explicit → autonomous, no forced return", () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi', null, undefined, 'none');
    assert.ok(out.includes('autonomous') || out.includes('无强制回报'));
    assert.ok(!out.includes('回到主 Thread'), 'C-Y5');
  });

  test("reportingMode='final-only' serial → last agent reports summary once", () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi', null, undefined, 'final-only');
    assert.ok(out.includes('final-only'), 'mode label present');
    assert.ok(out.includes('最后一棒'), 'serial final-only points at last agent');
    assert.ok(out.includes('agent_studio_cross_post_message'), 'final-only reports via cross_post');
    assert.ok(out.includes('回到主 Thread'), 'serial chain tail returns to main thread when not none');
  });

  test("reportingMode='final-only' parallel (#ideate) → reporter owner = first agent", () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, PAIR, '#ideate go', null, undefined, 'final-only');
    assert.ok(out.includes('final-only'));
    assert.ok(
      out.includes('report-back owner') || out.includes('综合所有并行'),
      'parallel final-only names a reporter owner',
    );
    assert.ok(!out.includes('接力链路'), 'parallel mode does NOT inject the serial chain section');
  });

  test("reportingMode='state-transitions' → phase boundary reporting", () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi', null, undefined, 'state-transitions');
    assert.ok(out.includes('state-transitions'));
    assert.ok(out.includes('phase boundary') || out.includes('阶段'), 'mentions phase boundary');
  });

  test("reportingMode='blocking-ack' → BLOCKING + hold_ball, downstream holds", () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi', null, undefined, 'blocking-ack');
    assert.ok(out.includes('blocking-ack'));
    assert.ok(out.includes('[BLOCKING]'), 'blocking-ack tells downstream to send [BLOCKING] request');
    assert.ok(out.includes('agent_studio_hold_ball'), 'C-Y3: downstream holds via hold_ball');
  });

  test('C-Y6: #ideate + none → NO reporter owner injected (orthogonality)', () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, PAIR, '#ideate go', null, undefined, 'none');
    assert.ok(
      !out.includes('report-back owner') && !out.includes('综合所有并行'),
      'C-Y6: #ideate + none must NOT name a report-back owner',
    );
    assert.ok(out.includes('autonomous') || out.includes('无强制回报'), 'still autonomous');
  });
});

describe('F128 Phase AA — routing credentials in report-back headers', () => {
  test('AC-AA6: final-only serial header includes sourceThreadId + source handle routing (AC-AA6)', () => {
    const out = enrichWithParentThreadHeader(
      'hi',
      SRC,
      TITLE,
      SOLO,
      'hi',
      null,
      undefined,
      'final-only',
      // Phase AA: sourceAgentHandle for routing credentials
      '@proposer-agent',
    );
    assert.ok(
      out.includes('targetAgents') || out.includes('@proposer-agent'),
      'AC-AA6: final-only report-back must include routing credentials (targetAgents or @handle)',
    );
    assert.ok(
      out.includes(SRC),
      'AC-AA6: report-back header must reference sourceThreadId so agents know where to cross-post',
    );
    // P1-3: routing must be copyable — actual agentId, not placeholder
    assert.ok(
      out.includes('targetAgents: ["proposer-agent"]'),
      'P1-3: targetAgents must contain actual agentId (proposer-agent), not a placeholder',
    );
    assert.ok(!out.includes('["..."]'), 'P1-3: output must not contain non-copyable ["..."] placeholder');
  });

  test('AC-AA6: state-transitions header includes routing credentials', () => {
    const out = enrichWithParentThreadHeader(
      'hi',
      SRC,
      TITLE,
      SOLO,
      'hi',
      null,
      undefined,
      'state-transitions',
      '@proposer-agent',
    );
    assert.ok(
      out.includes('targetAgents') || out.includes('@proposer-agent'),
      'AC-AA6: state-transitions report-back must include routing credentials',
    );
  });

  test('AC-AA6: blocking-ack header includes routing credentials', () => {
    const out = enrichWithParentThreadHeader(
      'hi',
      SRC,
      TITLE,
      SOLO,
      'hi',
      null,
      undefined,
      'blocking-ack',
      '@proposer-agent',
    );
    assert.ok(
      out.includes('targetAgents') || out.includes('@proposer-agent'),
      'AC-AA6: blocking-ack report-back must include routing credentials',
    );
  });

  test('AC-AA7: none/autonomous header reminds about targetAgents for voluntary cross-posts', () => {
    const out = enrichWithParentThreadHeader('hi', SRC, TITLE, SOLO, 'hi', null, undefined, 'none', '@proposer-agent');
    assert.ok(
      out.includes('targetAgents') || out.includes('@proposer-agent'),
      'AC-AA7: even none mode must remind agents to use targetAgents or @handle when cross-posting',
    );
  });

  test('AC-AA6: serial chain final step includes routing credentials', () => {
    const out = enrichWithParentThreadHeader(
      'hi',
      SRC,
      TITLE,
      PAIR,
      'hi',
      null,
      undefined,
      'final-only',
      '@proposer-agent',
    );
    // The chain final step should tell the last agent to target the source agent
    assert.ok(
      out.includes('targetAgents') || out.includes('@proposer-agent'),
      'AC-AA6: serial chain final step must have routing credentials for cross-post',
    );
    // P1-3: chain routing hint must also be copyable
    assert.ok(
      out.includes('"proposer-agent"'),
      'P1-3: chain final step routing hint must contain actual agentId, not placeholder',
    );
  });

  test('P1-3: no ["..."] placeholder anywhere in output when sourceAgentHandle is provided', () => {
    // Pin the contract: every reporting mode + chain must emit copyable routing.
    for (const mode of /** @type {const} */ (['none', 'final-only', 'state-transitions', 'blocking-ack'])) {
      const out = enrichWithParentThreadHeader('hi', SRC, TITLE, PAIR, 'hi', null, undefined, mode, '@source-agent');
      assert.ok(
        !out.includes('["..."]'),
        `P1-3: ${mode} output must not contain non-copyable ["..."] placeholder; got:\n${out}`,
      );
      // When sourceAgentHandle is provided, the actual agentId must appear
      assert.ok(
        out.includes('source-agent'),
        `P1-3: ${mode} output must reference actual source agentId "source-agent"`,
      );
    }
  });
});
