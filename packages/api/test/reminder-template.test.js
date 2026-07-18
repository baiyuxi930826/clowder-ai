import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { SCHEDULER_TRIGGER_PREFIX } from '@agent-studio/shared';
import { reminderTemplate } from '../dist/infrastructure/scheduler/templates/reminder.js';

describe('reminderTemplate', () => {
  it('gate returns run:true with thread workItem when deliveryThreadId set', async () => {
    const spec = reminderTemplate.createSpec('rem-1', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: '喝水提醒' },
      deliveryThreadId: 'th-abc',
    });
    const result = await spec.admission.gate({ taskId: 'rem-1', lastRunAt: null, tickCount: 1 });
    assert.equal(result.run, true);
    assert.equal(result.workItems[0].subjectKey, 'thread-th-abc');
    assert.equal(result.workItems[0].signal, '喝水提醒');
  });

  it('gate returns run:false when no deliveryThreadId', async () => {
    const spec = reminderTemplate.createSpec('rem-2', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: 'test' },
      deliveryThreadId: null,
    });
    const result = await spec.admission.gate({ taskId: 'rem-2', lastRunAt: null, tickCount: 1 });
    assert.equal(result.run, false);
  });

  it('execute calls deliver with message content and threadId', async () => {
    const deliverMock = mock.fn(async () => 'msg-1');
    const triggerMock = { trigger: mock.fn() };
    const spec = reminderTemplate.createSpec('rem-3', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: '喝水提醒' },
      deliveryThreadId: 'th-abc',
    });
    await spec.run.execute('喝水提醒', 'thread-th-abc', {
      assignedAgentId: 'opus',
      deliver: deliverMock,
      invokeTrigger: triggerMock,
    });
    assert.equal(deliverMock.mock.calls.length, 1);
    const arg = deliverMock.mock.calls[0].arguments[0];
    assert.equal(arg.content, `${SCHEDULER_TRIGGER_PREFIX} 喝水提醒`);
    assert.equal(arg.threadId, 'th-abc');
    assert.equal(arg.agentId, undefined);
    assert.equal(arg.extra.scheduler.hiddenTrigger, true);
  });

  it('deliver payload stays agent-agnostic when assignedAgentId is null', async () => {
    const deliverMock = mock.fn(async () => 'msg-2');
    const spec = reminderTemplate.createSpec('rem-4', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: 'test' },
      deliveryThreadId: 'th-xyz',
    });
    await spec.run.execute('test', 'thread-th-xyz', {
      assignedAgentId: null,
      deliver: deliverMock,
    });
    assert.equal(deliverMock.mock.calls[0].arguments[0].agentId, undefined);
  });

  it('keeps trigger visible when invokeTrigger is unavailable', async () => {
    const deliverMock = mock.fn(async () => 'msg-visible');
    const spec = reminderTemplate.createSpec('rem-visible', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: '看得见的提醒' },
      deliveryThreadId: 'th-visible',
    });
    await spec.run.execute('看得见的提醒', 'thread-th-visible', {
      assignedAgentId: 'opus',
      deliver: deliverMock,
    });
    assert.equal(deliverMock.mock.calls[0].arguments[0].extra, undefined);
  });

  it('execute throws when deliver is not available', async () => {
    const spec = reminderTemplate.createSpec('rem-5', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: { message: 'test' },
      deliveryThreadId: 'th-xyz',
    });
    await assert.rejects(
      () => spec.run.execute('test', 'thread-th-xyz', { assignedAgentId: null }),
      /deliver not available/,
    );
  });

  it('execute uses targetAgentId param over assignedAgentId fallback', async () => {
    const deliverMock = mock.fn(async () => 'msg-target');
    const triggerMock = { trigger: mock.fn() };
    const spec = reminderTemplate.createSpec('rem-target', {
      trigger: { type: 'interval', ms: 180_000 },
      params: { message: '巡查新闻', targetAgentId: 'gpt52' },
      deliveryThreadId: 'th-target',
    });
    await spec.run.execute('巡查新闻', 'thread-th-target', {
      assignedAgentId: null,
      deliver: deliverMock,
      invokeTrigger: triggerMock,
    });
    // invokeTrigger should be called with gpt52, not opus
    assert.equal(triggerMock.trigger.mock.calls.length, 1);
    assert.equal(triggerMock.trigger.mock.calls[0].arguments[1], 'gpt52');
  });

  it('execute falls back to assignedAgentId when no targetAgentId', async () => {
    const deliverMock = mock.fn(async () => 'msg-assigned');
    const triggerMock = { trigger: mock.fn() };
    const spec = reminderTemplate.createSpec('rem-assigned', {
      trigger: { type: 'interval', ms: 180_000 },
      params: { message: '巡查新闻' },
      deliveryThreadId: 'th-assigned',
    });
    await spec.run.execute('巡查新闻', 'thread-th-assigned', {
      assignedAgentId: 'sonnet',
      deliver: deliverMock,
      invokeTrigger: triggerMock,
    });
    assert.equal(triggerMock.trigger.mock.calls[0].arguments[1], 'sonnet');
  });

  it('uses default message when param is empty', async () => {
    const deliverMock = mock.fn(async () => 'msg-3');
    const spec = reminderTemplate.createSpec('rem-6', {
      trigger: { type: 'cron', expression: '0 9 * * *' },
      params: {},
      deliveryThreadId: 'th-abc',
    });
    const result = await spec.admission.gate({ taskId: 'rem-6', lastRunAt: null, tickCount: 1 });
    assert.equal(result.run, true);
    assert.equal(result.workItems[0].signal, '定时提醒');
    await spec.run.execute('定时提醒', 'thread-th-abc', {
      assignedAgentId: 'opus',
      deliver: deliverMock,
    });
    assert.equal(deliverMock.mock.calls[0].arguments[0].content, `${SCHEDULER_TRIGGER_PREFIX} 定时提醒`);
  });
});

describe('reminderTemplate firePolicy activation guard (F167 Phase M — codex P1)', () => {
  const FUTURE = 9_999_999_999_000;

  it('does NOT activate firePolicy for non-hold-ball dyn-* task even if params forge deferWhileThreadBusy', () => {
    // /api/schedule/tasks generates dyn-* ids + accepts arbitrary params (schedule.ts:417).
    // A forged deferWhileThreadBusy must NOT activate pre-fire defer on a public reminder.
    const spec = reminderTemplate.createSpec('dyn-1748000000-abc123', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: { message: 'forged', deferWhileThreadBusy: true },
      deliveryThreadId: 'th-forge',
    });
    assert.equal(spec.firePolicy, undefined, 'forged dyn-* reminder must NOT get firePolicy');
  });

  it('activates firePolicy only for hold-ball-* instanceId with deferWhileThreadBusy', () => {
    const spec = reminderTemplate.createSpec('hold-ball-1748000000-abc123', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: { message: 'wake', deferWhileThreadBusy: true },
      deliveryThreadId: 'th-hold',
    });
    assert.ok(spec.firePolicy, 'hold-ball-* + deferWhileThreadBusy gets firePolicy');
    assert.equal(spec.firePolicy.deferWhileThreadBusy, true);
    assert.equal(spec.firePolicy.threadId, 'th-hold');
  });

  it('activates firePolicy and forwards trusted metadata for atlas-continuation-* wake tasks', async () => {
    const calls = [];
    const continuation = { kind: 'atlas', runId: 'run-1', round: 2 };
    const spec = reminderTemplate.createSpec('atlas-continuation-run-1-2', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: {
        message: 'continue Atlas work',
        targetAgentId: 'oss-maintainer',
        triggerUserId: 'user-1',
        deferWhileThreadBusy: true,
        continuation,
      },
      deliveryThreadId: 'th-atlas',
    });
    assert.ok(spec.firePolicy);
    assert.equal(spec.firePolicy.deferIntervalMs, 30_000);
    assert.equal(spec.firePolicy.maxDefers, 240);
    await spec.run.execute('continue Atlas work', 'thread-th-atlas', {
      assignedAgentId: 'oss-maintainer',
      deliver: async () => 'message-1',
      invokeTrigger: { trigger: async (...args) => calls.push(args) },
    });
    assert.deepEqual(calls[0][6].continuation, continuation);
  });

  it('does not forward forged continuation metadata from dyn-* reminders', async () => {
    const calls = [];
    const spec = reminderTemplate.createSpec('dyn-forged-atlas', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: {
        message: 'forged',
        targetAgentId: 'oss-maintainer',
        deferWhileThreadBusy: true,
        continuation: { kind: 'atlas', runId: 'forged', round: 99 },
      },
      deliveryThreadId: 'th-forged',
    });
    await spec.run.execute('forged', 'thread-th-forged', {
      assignedAgentId: 'oss-maintainer',
      deliver: async () => 'message-1',
      invokeTrigger: { trigger: async (...args) => calls.push(args) },
    });
    assert.equal(spec.firePolicy, undefined);
    assert.equal(calls[0][6].continuation, undefined);
  });

  it('ignores caller-supplied deferIntervalMs/maxDefers (no churn injection via public params)', () => {
    // deferIntervalMs:0 + huge maxDefers would cause 0ms re-arm churn on a busy thread.
    // Defer tuning must come from TaskRunnerV2 internal defaults, never public params.
    const spec = reminderTemplate.createSpec('hold-ball-1748000000-xyz', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: { message: 'wake', deferWhileThreadBusy: true, deferIntervalMs: 0, maxDefers: 999999 },
      deliveryThreadId: 'th-hold2',
    });
    assert.ok(spec.firePolicy);
    assert.equal(spec.firePolicy.deferIntervalMs, undefined, 'deferIntervalMs must not be readable from public params');
    assert.equal(spec.firePolicy.maxDefers, undefined, 'maxDefers must not be readable from public params');
  });

  it('does not set firePolicy when deferWhileThreadBusy is absent', () => {
    const spec = reminderTemplate.createSpec('hold-ball-1748000000-nodefer', {
      trigger: { type: 'once', fireAt: FUTURE },
      params: { message: 'wake' },
      deliveryThreadId: 'th-nodefer',
    });
    assert.equal(spec.firePolicy, undefined);
  });
});
