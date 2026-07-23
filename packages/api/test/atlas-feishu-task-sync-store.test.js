import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';

describe('F240 Phase E AtlasFeishuTaskSyncStore', () => {
  it('V28 backfills existing Atlas runs and trigger-enqueues later state changes', async () => {
    const { applyMigrations, CURRENT_SCHEMA_VERSION } = await import('../dist/domains/memory/schema.js');
    const db = createV27Database();
    try {
      insertRun(db, { runId: 'run-before-v28', updatedAt: 10 });

      applyMigrations(db);

      assert.ok(CURRENT_SCHEMA_VERSION >= 28);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM atlas_feishu_sync_outbox').get().count, 1);
      assert.equal(
        db.prepare("SELECT desired_updated_at FROM atlas_feishu_sync_outbox WHERE run_id = 'run-before-v28'").get()
          .desired_updated_at,
        10,
      );

      db.prepare("UPDATE atlas_continuation_runs SET status = 'completed', updated_at = 20 WHERE run_id = ?").run(
        'run-before-v28',
      );
      const queued = db.prepare("SELECT * FROM atlas_feishu_sync_outbox WHERE run_id = 'run-before-v28'").get();
      assert.equal(queued.desired_updated_at, 20);
      assert.equal(queued.next_attempt_at, 0);
    } finally {
      db.close();
    }
  });

  it('V29 rolls back a partial migration and succeeds after the conflicting schema is repaired', async () => {
    const { applyMigrations } = await import('../dist/domains/memory/schema.js');
    const db = new Database(':memory:');
    try {
      applyMigrations(db);
      db.exec(`
        DELETE FROM schema_version WHERE version = 29;
        DROP TABLE atlas_feishu_issue_sync_target;
        DROP TRIGGER atlas_feishu_sync_ai;
        DROP TRIGGER atlas_feishu_sync_au;
        ALTER TABLE atlas_feishu_sync_outbox RENAME TO atlas_feishu_sync_outbox_v29;
        CREATE TABLE atlas_feishu_sync_outbox (
          run_id TEXT PRIMARY KEY REFERENCES atlas_continuation_runs(run_id) ON DELETE CASCADE,
          desired_updated_at INTEGER NOT NULL,
          synced_updated_at INTEGER,
          record_id TEXT,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          lease_owner TEXT,
          lease_until INTEGER,
          updated_at INTEGER NOT NULL,
          issue_record_id TEXT
        );
        DROP TABLE atlas_feishu_sync_outbox_v29;
      `);

      assert.throws(() => applyMigrations(db), /duplicate column name/i);
      assert.equal(
        db
          .prepare("SELECT COUNT(*) AS count FROM pragma_table_info('atlas_feishu_sync_outbox') WHERE name = ?")
          .get('issue_synced_updated_at').count,
        0,
      );
      assert.equal(
        db
          .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get('atlas_feishu_issue_sync_target').count,
        0,
      );
      assert.equal(db.prepare('SELECT MAX(version) AS version FROM schema_version').get().version, 28);

      db.exec(`
        ALTER TABLE atlas_feishu_sync_outbox RENAME TO atlas_feishu_sync_outbox_conflict;
        CREATE TABLE atlas_feishu_sync_outbox (
          run_id TEXT PRIMARY KEY REFERENCES atlas_continuation_runs(run_id) ON DELETE CASCADE,
          desired_updated_at INTEGER NOT NULL,
          synced_updated_at INTEGER,
          record_id TEXT,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          lease_owner TEXT,
          lease_until INTEGER,
          updated_at INTEGER NOT NULL
        );
        DROP TABLE atlas_feishu_sync_outbox_conflict;
      `);
      applyMigrations(db);

      const columns = db.prepare("SELECT name FROM pragma_table_info('atlas_feishu_sync_outbox')").all();
      assert.ok(columns.some((column) => column.name === 'issue_synced_updated_at'));
      assert.ok(columns.some((column) => column.name === 'issue_record_id'));
      assert.equal(db.prepare('SELECT MAX(version) AS version FROM schema_version').get().version, 29);
    } finally {
      db.close();
    }
  });

  it('leases one pending row to only one worker until the lease expires', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-lease', updatedAt: 10 });

      const first = store.claimNext(100, 'worker-a', 50);
      const competing = store.claimNext(100, 'worker-b', 50);
      const afterExpiry = store.claimNext(151, 'worker-b', 50);

      assert.equal(first.run.runId, 'run-lease');
      assert.equal(competing, null);
      assert.equal(afterExpiry.run.runId, 'run-lease');
      assert.equal(afterExpiry.leaseOwner, 'worker-b');
    } finally {
      db.close();
    }
  });

  it('acknowledges only the mirrored snapshot and leaves a newer state pending', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-race', updatedAt: 10 });
      const claimed = store.claimNext(100, 'worker-a', 50);
      db.prepare("UPDATE atlas_continuation_runs SET checkpoint = 'newer', updated_at = 20 WHERE run_id = ?").run(
        'run-race',
      );

      assert.equal(store.acknowledge('run-race', 'worker-a', claimed.desiredUpdatedAt, 'rec-1', 110), true);
      const job = store.getJob('run-race');
      assert.equal(job.recordId, 'rec-1');
      assert.equal(job.syncedUpdatedAt, 10);
      assert.equal(job.desiredUpdatedAt, 20);
      assert.equal(store.claimNext(111, 'worker-b', 50).run.checkpoint, 'newer');
    } finally {
      db.close();
    }
  });

  it('keeps a second mutation pending when updated_at is unchanged within one millisecond', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-same-ms', updatedAt: 10 });
      const first = store.claimNext(100, 'worker-a', 50);
      assert.equal(first.desiredUpdatedAt, 10);
      assert.equal(store.acknowledge('run-same-ms', 'worker-a', first.desiredUpdatedAt, 'rec-1', 101), true);

      db.prepare(
        "UPDATE atlas_continuation_runs SET checkpoint = 'same millisecond', updated_at = 10 WHERE run_id = ?",
      ).run('run-same-ms');

      const second = store.claimNext(102, 'worker-b', 50);
      assert.equal(second.run.checkpoint, 'same millisecond');
      assert.ok(second.desiredUpdatedAt > first.desiredUpdatedAt);
    } finally {
      db.close();
    }
  });

  it('requeues a failed row with bounded backoff without changing the Atlas run', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-fail', updatedAt: 10, status: 'blocked' });
      const claimed = store.claimNext(100, 'worker-a', 50);

      assert.equal(store.fail('run-fail', 'worker-a', claimed.desiredUpdatedAt, 'scope denied', 110), true);
      const job = store.getJob('run-fail');
      assert.equal(job.attemptCount, 1);
      assert.equal(job.lastError, 'scope denied');
      assert.ok(job.nextAttemptAt > 110);
      assert.equal(
        db.prepare("SELECT status FROM atlas_continuation_runs WHERE run_id = 'run-fail'").get().status,
        'blocked',
      );
    } finally {
      db.close();
    }
  });

  it('changing the Base target clears stale remote IDs and requeues all rows', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-target', updatedAt: 10 });
      store.setTarget({ baseToken: 'base-a', tableId: 'table-a', url: 'https://feishu.cn/base/a' }, 100);
      const claimed = store.claimNext(101, 'worker-a', 50);
      store.acknowledge('run-target', 'worker-a', claimed.desiredUpdatedAt, 'rec-a', 102);

      assert.equal(
        store.setTarget({ baseToken: 'base-b', tableId: 'table-b', url: 'https://feishu.cn/base/b' }, 200),
        'changed',
      );
      const job = store.getJob('run-target');
      assert.equal(job.recordId, null);
      assert.equal(job.syncedUpdatedAt, null);
      assert.equal(store.claimNext(201, 'worker-b', 50).run.runId, 'run-target');
    } finally {
      db.close();
    }
  });

  it('tracks an Issue-table target independently and backfills only its delivery state', async () => {
    const { store, db } = await createStore();
    try {
      insertRun(db, { runId: 'run-issue-target', updatedAt: 10 });
      store.setTarget({ baseToken: 'base-a', tableId: 'table-primary', url: null }, 100);
      store.setIssueTarget({ baseToken: 'base-a', tableId: 'table-issue-a', url: null }, 100);
      const claimed = store.claimNext(101, 'worker-a', 50, true);
      assert.equal(
        store.acknowledge('run-issue-target', 'worker-a', claimed.desiredUpdatedAt, 'rec-primary', 102, 'rec-issue-a'),
        true,
      );

      const synced = store.getJob('run-issue-target');
      assert.equal(synced.recordId, 'rec-primary');
      assert.equal(synced.syncedUpdatedAt, 10);
      assert.equal(synced.issueRecordId, 'rec-issue-a');
      assert.equal(synced.issueSyncedUpdatedAt, 10);
      assert.equal(store.claimNext(103, 'worker-b', 50, true), null);

      assert.equal(store.setIssueTarget({ baseToken: 'base-a', tableId: 'table-issue-b', url: null }, 200), 'changed');
      const requeued = store.getJob('run-issue-target');
      assert.equal(requeued.recordId, 'rec-primary');
      assert.equal(requeued.syncedUpdatedAt, 10);
      assert.equal(requeued.issueRecordId, null);
      assert.equal(requeued.issueSyncedUpdatedAt, null);
      assert.equal(store.claimNext(201, 'worker-c', 50, false), null);
      assert.equal(store.claimNext(201, 'worker-c', 50, true).run.runId, 'run-issue-target');
    } finally {
      db.close();
    }
  });
});

async function createStore() {
  const { applyMigrations } = await import('../dist/domains/memory/schema.js');
  const { AtlasFeishuTaskSyncStore } = await import(
    '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncStore.js'
  );
  const db = new Database(':memory:');
  applyMigrations(db);
  return { db, store: new AtlasFeishuTaskSyncStore(db) };
}

function createV27Database() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    INSERT INTO schema_version (version, applied_at) VALUES (27, '2026-07-22T00:00:00.000Z');
    CREATE TABLE atlas_continuation_runs (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      objective TEXT NOT NULL,
      checkpoint TEXT NOT NULL,
      next_step TEXT,
      status TEXT NOT NULL,
      round INTEGER NOT NULL,
      max_rounds INTEGER NOT NULL,
      error_count INTEGER NOT NULL,
      max_errors INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      pending_task_id TEXT,
      last_checkpoint_invocation_id TEXT NOT NULL
    );
  `);
  return db;
}

function insertRun(db, overrides = {}) {
  const run = {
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
    lastCheckpointInvocationId: `inv-${overrides.runId ?? '1'}`,
    ...overrides,
  };
  db.prepare(
    `INSERT INTO atlas_continuation_runs (
      run_id, thread_id, agent_id, user_id, objective, checkpoint, next_step, status,
      round, max_rounds, error_count, max_errors, started_at, expires_at, updated_at,
      pending_task_id, last_checkpoint_invocation_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    run.runId,
    run.threadId,
    run.agentId,
    run.userId,
    run.objective,
    run.checkpoint,
    run.nextStep,
    run.status,
    run.round,
    run.maxRounds,
    run.errorCount,
    run.maxErrors,
    run.startedAt,
    run.expiresAt,
    run.updatedAt,
    run.pendingTaskId,
    run.lastCheckpointInvocationId,
  );
}
