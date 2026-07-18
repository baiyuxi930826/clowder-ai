import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import Database from 'better-sqlite3';

describe('F240 Phase D AtlasContinuationStore', () => {
  let db;
  let store;

  beforeEach(async () => {
    const { applyMigrations } = await import('../dist/domains/memory/schema.js');
    const { AtlasContinuationStore } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasContinuationStore.js'
    );
    db = new Database(':memory:');
    applyMigrations(db);
    store = new AtlasContinuationStore(db);
  });

  it('preserves history while returning the latest run for a thread/agent slot', () => {
    store.upsert(
      makeRun({ runId: 'run-old', updatedAt: 10, status: 'completed', lastCheckpointInvocationId: 'inv-old' }),
    );
    store.upsert(
      makeRun({ runId: 'run-new', updatedAt: 20, status: 'running', lastCheckpointInvocationId: 'inv-new' }),
    );

    assert.equal(store.getLatest('thread-1', 'oss-maintainer').runId, 'run-new');
    assert.deepEqual(
      store.getRunningByThread('thread-1').map((run) => run.runId),
      ['run-new'],
    );
  });

  it('updates one run without overwriting its earlier sibling', () => {
    const oldRun = makeRun({
      runId: 'run-old',
      updatedAt: 10,
      status: 'completed',
      lastCheckpointInvocationId: 'inv-old',
    });
    const active = makeRun({
      runId: 'run-active',
      updatedAt: 20,
      status: 'running',
      lastCheckpointInvocationId: 'inv-active',
    });
    store.upsert(oldRun);
    store.upsert(active);
    store.upsert({ ...active, round: 2, checkpoint: 'round two', updatedAt: 30 });

    assert.equal(store.getByRunId('run-active').round, 2);
    assert.equal(store.getByRunId('run-old').status, 'completed');
  });
});

function makeRun(overrides = {}) {
  return {
    runId: 'run-1',
    threadId: 'thread-1',
    agentId: 'oss-maintainer',
    userId: 'user-1',
    objective: 'finish the scoped task',
    checkpoint: 'implemented one slice',
    nextStep: 'run tests',
    status: 'running',
    round: 1,
    maxRounds: 8,
    errorCount: 0,
    maxErrors: 2,
    startedAt: 1,
    expiresAt: 7_200_001,
    updatedAt: 1,
    pendingTaskId: 'atlas-continuation-task-1',
    lastCheckpointInvocationId: 'inv-1',
    ...overrides,
  };
}
