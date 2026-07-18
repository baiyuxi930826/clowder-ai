import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import Database from 'better-sqlite3';

describe('F240 Phase D AtlasContinuationController', () => {
  let now;
  let db;
  let store;
  let controller;
  let tasks;
  let registered;
  let unregistered;
  let messages;

  beforeEach(async () => {
    const { applyMigrations } = await import('../dist/domains/memory/schema.js');
    const { AtlasContinuationStore } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasContinuationStore.js'
    );
    const { AtlasContinuationController } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasContinuationController.js'
    );
    now = 1_000_000;
    db = new Database(':memory:');
    applyMigrations(db);
    store = new AtlasContinuationStore(db);
    tasks = new Map();
    registered = [];
    unregistered = [];
    messages = [];
    controller = new AtlasContinuationController({
      store,
      taskRunner: {
        registerDynamic(spec, taskId) {
          registered.push({ spec, taskId });
        },
        unregister(taskId) {
          unregistered.push(taskId);
        },
      },
      templateRegistry: {
        get(id) {
          return id === 'reminder' ? { createSpec: (taskId, params) => ({ taskId, params }) } : null;
        },
      },
      dynamicTaskStore: {
        insert(task) {
          tasks.set(task.id, task);
        },
        getById(id) {
          return tasks.get(id) ?? null;
        },
        remove(id) {
          return tasks.delete(id);
        },
      },
      messageStore: {
        append(message) {
          const stored = { id: `msg-${messages.length + 1}`, ...message };
          messages.push(stored);
          return stored;
        },
      },
      socketManager: { broadcastToRoom() {} },
      now: () => now,
      createRunId: () => 'run-1',
    });
  });

  it('schedules the next automatic turn with bounded trusted metadata', async () => {
    const result = await controller.checkpoint(actor('inv-1'), checkpoint());

    assert.equal(result.outcome, 'scheduled');
    assert.equal(result.run.round, 1);
    assert.equal(result.run.maxRounds, 8);
    assert.equal(result.run.maxErrors, 2);
    assert.ok(result.run.pendingTaskId.startsWith('atlas-continuation-run-1-1-'));
    assert.equal(registered.length, 1);
    const task = tasks.get(result.run.pendingTaskId);
    assert.deepEqual(task.params.continuation, { kind: 'atlas', runId: 'run-1', round: 1 });
    assert.equal(task.params.targetAgentId, 'oss-maintainer');
    assert.match(task.params.message, /needs_approval/);
  });

  it('stops without scheduling when the next action needs operator approval', async () => {
    const first = await controller.checkpoint(actor('inv-1'), checkpoint());
    now += 6_000;
    const result = await controller.checkpoint(actor('inv-2'), {
      ...checkpoint(),
      status: 'needs_approval',
      checkpoint: 'local patch and tests are ready',
      nextStep: 'push branch and open PR',
    });

    assert.equal(first.outcome, 'scheduled');
    assert.equal(result.outcome, 'terminal');
    assert.equal(result.run.status, 'needs_approval');
    assert.equal(tasks.size, 0);
    assert.ok(unregistered.includes(first.run.pendingTaskId));
    assert.match(messages.at(-1).content, /等待 operator 审批/);
  });

  it('retries one missing checkpoint, then fails closed at the error limit', async () => {
    const first = await controller.checkpoint(actor('inv-1'), checkpoint());
    const metadata = { kind: 'atlas', runId: first.run.runId, round: 1 };
    now += 10_000;
    await controller.handleInvocationSettled({
      threadId: 'thread-1',
      agentId: 'oss-maintainer',
      userId: 'user-1',
      continuation: metadata,
      status: 'succeeded',
    });
    const afterRetry = store.getByRunId('run-1');
    assert.equal(afterRetry.status, 'running');
    assert.equal(afterRetry.errorCount, 1);
    assert.equal(afterRetry.round, 1);

    now += 31_000;
    await controller.handleInvocationSettled({
      threadId: 'thread-1',
      agentId: 'oss-maintainer',
      userId: 'user-1',
      continuation: metadata,
      status: 'failed',
    });
    const stopped = store.getByRunId('run-1');
    assert.equal(stopped.status, 'failed');
    assert.equal(stopped.errorCount, 2);
    assert.equal(stopped.pendingTaskId, null);
    assert.match(messages.at(-1).content, /熔断/);
  });

  it('cancels a pending run when a new user message supersedes it', async () => {
    const first = await controller.checkpoint(actor('inv-1'), checkpoint());
    now += 1_000;
    const cancelled = await controller.cancelForUserMessage('thread-1');

    assert.equal(cancelled.length, 1);
    assert.equal(cancelled[0].status, 'cancelled_by_user');
    assert.equal(tasks.size, 0);
    assert.ok(unregistered.includes(first.run.pendingTaskId));
  });

  it('fails closed during startup reconciliation when the pending wake is missing', async () => {
    const first = await controller.checkpoint(actor('inv-1'), checkpoint());
    tasks.delete(first.run.pendingTaskId);
    now += 1_000;

    const stopped = await controller.reconcile();

    assert.equal(stopped.length, 1);
    assert.equal(stopped[0].status, 'failed');
    assert.equal(stopped[0].pendingTaskId, null);
    assert.match(stopped[0].checkpoint, /pending wake missing during startup reconciliation/);
    assert.ok(unregistered.includes(first.run.pendingTaskId));
    assert.match(messages.at(-1).content, /已安全停止/);
  });

  it('does not let an older invocation resurrect a completed continuation', async () => {
    const completed = await controller.checkpoint(actor('inv-complete'), {
      ...checkpoint(),
      status: 'completed',
      checkpoint: 'objective completed',
      nextStep: undefined,
    });
    now += 1_000;
    const stale = await controller.checkpoint(
      { ...actor('inv-stale'), createdAt: completed.run.updatedAt - 1 },
      checkpoint(),
    );

    assert.equal(completed.outcome, 'terminal');
    assert.equal(stale.outcome, 'conflict');
    assert.equal(stale.run.status, 'completed');
    assert.equal(registered.length, 0);
  });
});

function actor(invocationId) {
  return {
    invocationId,
    createdAt: 1_000_000,
    threadId: 'thread-1',
    userId: 'user-1',
    agentId: 'oss-maintainer',
  };
}

function checkpoint() {
  return {
    status: 'continue',
    objective: 'finish the scoped implementation',
    checkpoint: 'one slice implemented',
    nextStep: 'run focused tests',
    evidence: 'diff exists',
    delayMs: 5_000,
  };
}
