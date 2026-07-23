import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';

describe('F240 Phase E AtlasFeishuTaskSyncService', () => {
  it('projects every Atlas lifecycle status into stable Base fields', async () => {
    const { projectAtlasRunToBaseFields } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncService.js'
    );
    for (const status of [
      'running',
      'completed',
      'needs_approval',
      'blocked',
      'failed',
      'cancelled_by_user',
      'limit_reached',
    ]) {
      const fields = projectAtlasRunToBaseFields(makeRun({ status }));
      assert.equal(fields['任务ID'], 'run-1');
      assert.equal(fields['状态'], status);
      assert.equal(fields['是否终态'], status !== 'running');
      assert.equal(fields['启动时间'], '1970-01-01 08:00:01');
      assert.equal(fields['更新时间'], '1970-01-01 08:00:02');
    }
  });

  it('creates and persists a dedicated Base target with the complete task schema', async () => {
    const fixture = await createFixture();
    try {
      const target = await fixture.service.ensureTarget();

      assert.equal(target.baseToken, 'base-created');
      assert.equal(target.tableId, 'table-created');
      assert.equal(fixture.action.createCalls.length, 1);
      const create = fixture.action.createCalls[0];
      assert.equal(create.name, 'Atlas 任务台账');
      assert.equal(create.tableName, 'Atlas 任务');
      assert.ok(create.fields.some((field) => field.name === '任务ID' && field.type === 'text'));
      assert.ok(create.fields.some((field) => field.name === '状态' && field.type === 'select'));
      assert.deepEqual(fixture.store.getTarget(), target);
      const serializedLogs = JSON.stringify(fixture.logs);
      assert.doesNotMatch(serializedLogs, /base-created/);
      assert.doesNotMatch(serializedLogs, /https:\/\/feishu\.cn\/base\//);
    } finally {
      fixture.db.close();
    }
  });

  it('creates or reuses an Atlas task table inside a configured existing Base', async () => {
    const fixture = await createFixture({ existingBaseToken: 'hermes-base' });
    try {
      const target = await fixture.service.ensureTarget();

      assert.deepEqual(target, {
        baseToken: 'hermes-base',
        tableId: 'table-created',
        url: 'https://feishu.cn/base/hermes-base?table=table-created',
      });
      assert.equal(fixture.action.createCalls.length, 0);
      assert.equal(fixture.action.listTableCalls.length, 1);
      assert.equal(fixture.action.createTableCalls.length, 1);
      assert.equal(fixture.action.createTableCalls[0].name, 'Atlas 任务');
      assert.ok(fixture.action.createTableCalls[0].fields.some((field) => field.name === '任务ID'));

      await fixture.service.ensureTarget();
      assert.equal(fixture.action.createTableCalls.length, 1);
    } finally {
      fixture.db.close();
    }
  });

  it('reuses one exact Atlas task table after a create-success crash', async () => {
    const fixture = await createFixture({
      existingBaseToken: 'hermes-base',
      tables: [{ tableId: 'table-existing', name: 'Atlas 任务' }],
    });
    try {
      const target = await fixture.service.ensureTarget();

      assert.equal(target.tableId, 'table-existing');
      assert.equal(fixture.action.createTableCalls.length, 0);
    } finally {
      fixture.db.close();
    }
  });

  it('backfills a run by exact Run ID lookup and creates one remote row', async () => {
    const fixture = await createFixture({ explicitTarget: { baseToken: 'base-1', tableId: 'table-1', url: null } });
    try {
      insertRun(fixture.db, makeRun());
      const result = await fixture.service.drainOnce();

      assert.deepEqual(result, { synced: 1, failed: 0 });
      assert.equal(fixture.action.searchCalls.length, 1);
      assert.equal(fixture.action.searchCalls[0].keyword, 'run-1');
      assert.equal(fixture.action.upsertCalls.length, 1);
      assert.equal(fixture.action.upsertCalls[0].recordId, undefined);
      assert.equal(fixture.action.upsertCalls[0].fields['状态'], 'running');
      const job = fixture.store.getJob('run-1');
      assert.equal(job.recordId, 'rec-created');
      assert.equal(job.syncedUpdatedAt, 2_000);
    } finally {
      fixture.db.close();
    }
  });

  it('mirrors every Atlas run into the configured Issue table without matching curated issue keys', async () => {
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-primary', url: null },
      issueTarget: { baseToken: 'base-1', tableId: 'table-issues', url: null },
      upsertResultByTableId: {
        'table-primary': { recordId: 'rec-primary', created: true },
        'table-issues': { recordId: 'rec-issue', created: true },
      },
    });
    try {
      insertRun(fixture.db, makeRun());
      const result = await fixture.service.drainOnce();

      assert.deepEqual(result, { synced: 1, failed: 0 });
      assert.equal(fixture.action.searchCalls.length, 2);
      assert.equal(fixture.action.searchCalls[0].tableId, 'table-primary');
      assert.equal(fixture.action.searchCalls[1].tableId, 'table-issues');
      assert.equal(fixture.action.searchCalls[1].keyword, 'atlas-run:run-1');
      assert.deepEqual(fixture.action.searchCalls[1].searchFields, ['唯一键']);
      const issueWrite = fixture.action.upsertCalls.find((call) => call.tableId === 'table-issues');
      assert.equal(issueWrite.fields['贡献任务'], 'finish the scoped task');
      assert.equal(issueWrite.fields['唯一键'], 'atlas-run:run-1');
      assert.equal(issueWrite.fields['任务类型'], 'Atlas线上任务');
      assert.equal(issueWrite.fields['审核状态'], 'running');
      assert.equal(issueWrite.fields['是否需要跟进'], true);
      assert.equal(issueWrite.fields['贡献归属'], 'Atlas 在线 Agent');
      const job = fixture.store.getJob('run-1');
      assert.equal(job.recordId, 'rec-primary');
      assert.equal(job.issueRecordId, 'rec-issue');
      assert.equal(job.issueSyncedUpdatedAt, 2_000);
    } finally {
      fixture.db.close();
    }
  });

  it('does not advance either local revision when the secondary write fails', async () => {
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-primary', url: null },
      issueTarget: { baseToken: 'base-1', tableId: 'table-issues', url: null },
      upsertErrorByTableId: {
        'table-issues': new Error('secondary unavailable'),
      },
    });
    try {
      insertRun(fixture.db, makeRun());
      const result = await fixture.service.drainOnce();

      assert.deepEqual(result, { synced: 0, failed: 1 });
      const job = fixture.store.getJob('run-1');
      assert.equal(job.recordId, null);
      assert.equal(job.syncedUpdatedAt, null);
      assert.equal(job.issueRecordId, null);
      assert.equal(job.issueSyncedUpdatedAt, null);
      assert.match(job.lastError, /secondary unavailable/);
    } finally {
      fixture.db.close();
    }
  });

  it('retries a secondary create-success crash by updating the same exact row', async () => {
    const options = {
      explicitTarget: { baseToken: 'base-1', tableId: 'table-primary', url: null },
      issueTarget: { baseToken: 'base-1', tableId: 'table-issues', url: null },
      upsertResultByTableId: {
        'table-primary': { recordId: 'rec-primary', created: true },
        'table-issues': { recordId: 'rec-issue', created: true },
      },
    };
    const fixture = await createFixture(options);
    const acknowledge = fixture.store.acknowledge.bind(fixture.store);
    try {
      insertRun(fixture.db, makeRun());
      fixture.store.acknowledge = () => false;
      assert.deepEqual(await fixture.service.drainOnce(), { synced: 0, failed: 1 });

      fixture.store.acknowledge = acknowledge;
      options.searchResultByTableId = {
        'table-primary': {
          recordIds: ['rec-primary'],
          records: [{ recordId: 'rec-primary', fields: { 任务ID: 'run-1' } }],
          hasMore: false,
        },
        'table-issues': {
          recordIds: ['rec-issue'],
          records: [{ recordId: 'rec-issue', fields: { 唯一键: 'atlas-run:run-1' } }],
          hasMore: false,
        },
      };
      fixture.db.prepare("UPDATE atlas_feishu_sync_outbox SET next_attempt_at = 0 WHERE run_id = 'run-1'").run();

      assert.deepEqual(await fixture.service.drainOnce(), { synced: 1, failed: 0 });
      const issueWrites = fixture.action.upsertCalls.filter((call) => call.tableId === 'table-issues');
      assert.equal(issueWrites.length, 2);
      assert.equal(issueWrites[1].recordId, 'rec-issue');
      assert.equal(fixture.store.getJob('run-1').issueRecordId, 'rec-issue');
    } finally {
      fixture.db.close();
    }
  });

  it('fails closed before any write when duplicate exact atlas-run rows exist', async () => {
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-primary', url: null },
      issueTarget: { baseToken: 'base-1', tableId: 'table-issues', url: null },
      searchResultByTableId: {
        'table-issues': {
          recordIds: ['rec-a', 'rec-b'],
          records: [
            { recordId: 'rec-a', fields: { 唯一键: 'atlas-run:run-1' } },
            { recordId: 'rec-b', fields: { 唯一键: 'atlas-run:run-1' } },
          ],
          hasMore: false,
        },
      },
    });
    try {
      insertRun(fixture.db, makeRun());
      const result = await fixture.service.drainOnce();

      assert.deepEqual(result, { synced: 0, failed: 1 });
      assert.equal(fixture.action.upsertCalls.length, 0);
      assert.match(fixture.store.getJob('run-1').lastError, /duplicate exact Feishu Issue rows/i);
    } finally {
      fixture.db.close();
    }
  });

  it('recovers a create-success crash by updating the exact existing Run ID row', async () => {
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-1', url: null },
      searchResult: {
        recordIds: ['rec-existing'],
        records: [{ recordId: 'rec-existing', fields: { 任务ID: 'run-1' } }],
        hasMore: false,
      },
    });
    try {
      insertRun(fixture.db, makeRun());
      await fixture.service.drainOnce();

      assert.equal(fixture.action.upsertCalls.length, 1);
      assert.equal(fixture.action.upsertCalls[0].recordId, 'rec-existing');
      assert.equal(fixture.store.getJob('run-1').recordId, 'rec-existing');
    } finally {
      fixture.db.close();
    }
  });

  it('fails closed on duplicate exact Run ID rows and leaves Atlas state unchanged', async () => {
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-1', url: null },
      searchResult: {
        recordIds: ['rec-a', 'rec-b'],
        records: [
          { recordId: 'rec-a', fields: { 任务ID: 'run-1' } },
          { recordId: 'rec-b', fields: { 任务ID: 'run-1' } },
        ],
        hasMore: false,
      },
    });
    try {
      insertRun(fixture.db, makeRun({ status: 'needs_approval' }));
      const result = await fixture.service.drainOnce();

      assert.deepEqual(result, { synced: 0, failed: 1 });
      assert.equal(fixture.action.upsertCalls.length, 0);
      assert.match(fixture.store.getJob('run-1').lastError, /duplicate/i);
      assert.equal(
        fixture.db.prepare("SELECT status FROM atlas_continuation_runs WHERE run_id = 'run-1'").get().status,
        'needs_approval',
      );
    } finally {
      fixture.db.close();
    }
  });

  it('coalesces concurrent drain requests into one serial remote write', async () => {
    let releaseSearch;
    const searchGate = new Promise((resolve) => {
      releaseSearch = resolve;
    });
    const fixture = await createFixture({
      explicitTarget: { baseToken: 'base-1', tableId: 'table-1', url: null },
      searchGate,
    });
    try {
      insertRun(fixture.db, makeRun());
      const first = fixture.service.drainOnce();
      const second = fixture.service.drainOnce();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(fixture.action.searchCalls.length, 1);

      releaseSearch();
      const [a, b] = await Promise.all([first, second]);
      assert.deepEqual(a, { synced: 1, failed: 0 });
      assert.deepEqual(b, a);
      assert.equal(fixture.action.upsertCalls.length, 1);
    } finally {
      fixture.db.close();
    }
  });
});

async function createFixture(options = {}) {
  const { applyMigrations } = await import('../dist/domains/memory/schema.js');
  const { AtlasFeishuTaskSyncStore } = await import(
    '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncStore.js'
  );
  const { AtlasFeishuTaskSyncService } = await import(
    '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncService.js'
  );
  const db = new Database(':memory:');
  applyMigrations(db);
  const store = new AtlasFeishuTaskSyncStore(db);
  const action = new MockActionService(options);
  const logs = [];
  const capture = (...args) => logs.push(args);
  const log = { info: capture, warn: capture, error: capture };
  const service = new AtlasFeishuTaskSyncService({
    store,
    actionService: action,
    log,
    identity: 'user',
    explicitTarget: options.explicitTarget,
    issueTarget: options.issueTarget,
    existingBaseToken: options.existingBaseToken,
    now: () => 10_000,
    workerId: 'worker-test',
    intervalMs: 60_000,
  });
  return { db, store, action, service, logs };
}

class MockActionService {
  constructor(options) {
    this.options = options;
  }
  createCalls = [];
  listTableCalls = [];
  createTableCalls = [];
  searchCalls = [];
  upsertCalls = [];

  async isAvailable() {
    return true;
  }

  async createBase(opts) {
    this.createCalls.push(opts);
    return {
      appToken: 'base-created',
      tableId: 'table-created',
      name: opts.name,
      url: 'https://feishu.cn/base/base-created',
    };
  }

  async listBaseTables(opts) {
    this.listTableCalls.push(opts);
    return this.options.tables ?? [];
  }

  async createBaseTable(opts) {
    this.createTableCalls.push(opts);
    return { tableId: 'table-created', name: opts.name };
  }

  async searchBaseRecords(opts) {
    this.searchCalls.push(opts);
    if (this.options.searchGate) await this.options.searchGate;
    if (this.options.searchResultByTableId?.[opts.tableId]) {
      return this.options.searchResultByTableId[opts.tableId];
    }
    return this.options.searchResult ?? { recordIds: [], records: [], hasMore: false };
  }

  async upsertBaseRecord(opts) {
    this.upsertCalls.push(opts);
    if (this.options.upsertErrorByTableId?.[opts.tableId]) {
      throw this.options.upsertErrorByTableId[opts.tableId];
    }
    if (this.options.upsertResultByTableId?.[opts.tableId]) {
      return this.options.upsertResultByTableId[opts.tableId];
    }
    return { recordId: opts.recordId ?? 'rec-created', created: !opts.recordId };
  }
}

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
    startedAt: 1_000,
    expiresAt: 7_201_000,
    updatedAt: 2_000,
    pendingTaskId: 'atlas-continuation-task-1',
    lastCheckpointInvocationId: 'inv-1',
    ...overrides,
  };
}

function insertRun(db, run) {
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
