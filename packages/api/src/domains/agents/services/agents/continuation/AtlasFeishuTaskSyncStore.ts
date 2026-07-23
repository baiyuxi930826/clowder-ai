import type Database from 'better-sqlite3';
import type { AtlasContinuationRun, AtlasContinuationStatus } from './AtlasContinuationStore.js';

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

export interface AtlasFeishuSyncTarget {
  baseToken: string;
  tableId: string;
  url: string | null;
}

export interface AtlasFeishuSyncJob {
  run: AtlasContinuationRun;
  desiredUpdatedAt: number;
  syncedUpdatedAt: number | null;
  recordId: string | null;
  issueSyncedUpdatedAt: number | null;
  issueRecordId: string | null;
  attemptCount: number;
  nextAttemptAt: number;
  lastError: string | null;
  leaseOwner: string | null;
  leaseUntil: number | null;
}

interface RawSyncJob {
  outbox_run_id: string;
  desired_updated_at: number;
  synced_updated_at: number | null;
  record_id: string | null;
  issue_synced_updated_at: number | null;
  issue_record_id: string | null;
  attempt_count: number;
  next_attempt_at: number;
  last_error: string | null;
  lease_owner: string | null;
  lease_until: number | null;
  thread_id: string;
  agent_id: string;
  user_id: string;
  objective: string;
  checkpoint: string;
  next_step: string | null;
  status: AtlasContinuationStatus;
  round: number;
  max_rounds: number;
  error_count: number;
  max_errors: number;
  started_at: number;
  expires_at: number;
  run_updated_at: number;
  pending_task_id: string | null;
  last_checkpoint_invocation_id: string;
}

interface RawTarget {
  base_token: string;
  table_id: string;
  url: string | null;
}

const JOB_SELECT = `
  SELECT
    o.run_id AS outbox_run_id,
    o.desired_updated_at,
    o.synced_updated_at,
    o.record_id,
    o.issue_synced_updated_at,
    o.issue_record_id,
    o.attempt_count,
    o.next_attempt_at,
    o.last_error,
    o.lease_owner,
    o.lease_until,
    r.thread_id,
    r.agent_id,
    r.user_id,
    r.objective,
    r.checkpoint,
    r.next_step,
    r.status,
    r.round,
    r.max_rounds,
    r.error_count,
    r.max_errors,
    r.started_at,
    r.expires_at,
    r.updated_at AS run_updated_at,
    r.pending_task_id,
    r.last_checkpoint_invocation_id
  FROM atlas_feishu_sync_outbox o
  JOIN atlas_continuation_runs r ON r.run_id = o.run_id
`;

export class AtlasFeishuTaskSyncStore {
  constructor(private readonly db: Database.Database) {}

  getTarget(): AtlasFeishuSyncTarget | null {
    const row = this.db
      .prepare('SELECT base_token, table_id, url FROM atlas_feishu_sync_target WHERE singleton_id = 1')
      .get() as RawTarget | undefined;
    return row ? { baseToken: row.base_token, tableId: row.table_id, url: row.url } : null;
  }

  setTarget(target: AtlasFeishuSyncTarget, now: number): 'created' | 'unchanged' | 'changed' {
    return this.db.transaction(() => {
      const current = this.getTarget();
      if (!current) {
        this.db
          .prepare(
            `INSERT INTO atlas_feishu_sync_target
              (singleton_id, base_token, table_id, url, created_at, updated_at)
             VALUES (1, ?, ?, ?, ?, ?)`,
          )
          .run(target.baseToken, target.tableId, target.url, now, now);
        return 'created' as const;
      }
      if (current.baseToken === target.baseToken && current.tableId === target.tableId) {
        this.db
          .prepare('UPDATE atlas_feishu_sync_target SET url = ?, updated_at = ? WHERE singleton_id = 1')
          .run(target.url, now);
        return 'unchanged' as const;
      }
      this.db
        .prepare(
          `UPDATE atlas_feishu_sync_target
           SET base_token = ?, table_id = ?, url = ?, updated_at = ?
           WHERE singleton_id = 1`,
        )
        .run(target.baseToken, target.tableId, target.url, now);
      this.db
        .prepare(
          `UPDATE atlas_feishu_sync_outbox
           SET record_id = NULL,
               synced_updated_at = NULL,
               attempt_count = 0,
               next_attempt_at = 0,
               last_error = NULL,
               lease_owner = NULL,
               lease_until = NULL,
               updated_at = ?`,
        )
        .run(now);
      return 'changed' as const;
    })();
  }

  getIssueTarget(): AtlasFeishuSyncTarget | null {
    const row = this.db
      .prepare('SELECT base_token, table_id, url FROM atlas_feishu_issue_sync_target WHERE singleton_id = 1')
      .get() as RawTarget | undefined;
    return row ? { baseToken: row.base_token, tableId: row.table_id, url: row.url } : null;
  }

  setIssueTarget(target: AtlasFeishuSyncTarget, now: number): 'created' | 'unchanged' | 'changed' {
    return this.db.transaction(() => {
      const current = this.getIssueTarget();
      if (!current) {
        this.db
          .prepare(
            `INSERT INTO atlas_feishu_issue_sync_target
              (singleton_id, base_token, table_id, url, created_at, updated_at)
             VALUES (1, ?, ?, ?, ?, ?)`,
          )
          .run(target.baseToken, target.tableId, target.url, now, now);
        return 'created' as const;
      }
      if (current.baseToken === target.baseToken && current.tableId === target.tableId) {
        this.db
          .prepare('UPDATE atlas_feishu_issue_sync_target SET url = ?, updated_at = ? WHERE singleton_id = 1')
          .run(target.url, now);
        return 'unchanged' as const;
      }
      this.db
        .prepare(
          `UPDATE atlas_feishu_issue_sync_target
           SET base_token = ?, table_id = ?, url = ?, updated_at = ?
           WHERE singleton_id = 1`,
        )
        .run(target.baseToken, target.tableId, target.url, now);
      this.db
        .prepare(
          `UPDATE atlas_feishu_sync_outbox
           SET issue_record_id = NULL,
               issue_synced_updated_at = NULL,
               attempt_count = 0,
               next_attempt_at = 0,
               last_error = NULL,
               lease_owner = NULL,
               lease_until = NULL,
               updated_at = ?`,
        )
        .run(now);
      return 'changed' as const;
    })();
  }

  getJob(runId: string): AtlasFeishuSyncJob | null {
    const row = this.db.prepare(`${JOB_SELECT} WHERE o.run_id = ?`).get(runId) as RawSyncJob | undefined;
    return row ? toJob(row) : null;
  }

  claimNext(now: number, leaseOwner: string, leaseMs: number, issueSyncEnabled = false): AtlasFeishuSyncJob | null {
    return this.db.transaction(() => {
      const candidate = this.db
        .prepare(
          `SELECT run_id FROM atlas_feishu_sync_outbox
           WHERE (
               synced_updated_at IS NULL
               OR desired_updated_at > synced_updated_at
               OR (? = 1 AND (issue_synced_updated_at IS NULL OR desired_updated_at > issue_synced_updated_at))
             )
             AND next_attempt_at <= ?
             AND (lease_until IS NULL OR lease_until <= ?)
           ORDER BY desired_updated_at ASC, run_id ASC
           LIMIT 1`,
        )
        .get(issueSyncEnabled ? 1 : 0, now, now) as { run_id: string } | undefined;
      if (!candidate) return null;
      const changed = this.db
        .prepare(
          `UPDATE atlas_feishu_sync_outbox
           SET lease_owner = ?, lease_until = ?
           WHERE run_id = ? AND (lease_until IS NULL OR lease_until <= ?)`,
        )
        .run(leaseOwner, now + leaseMs, candidate.run_id, now);
      if (changed.changes !== 1) return null;
      return this.getJob(candidate.run_id);
    })();
  }

  acknowledge(
    runId: string,
    leaseOwner: string,
    snapshotUpdatedAt: number,
    recordId: string,
    now: number,
    issueRecordId?: string,
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE atlas_feishu_sync_outbox
         SET synced_updated_at = CASE
               WHEN synced_updated_at IS NULL OR synced_updated_at < ? THEN ?
               ELSE synced_updated_at
             END,
             record_id = ?,
             issue_synced_updated_at = CASE
               WHEN ? IS NULL THEN issue_synced_updated_at
               WHEN issue_synced_updated_at IS NULL OR issue_synced_updated_at < ? THEN ?
               ELSE issue_synced_updated_at
             END,
             issue_record_id = CASE WHEN ? IS NULL THEN issue_record_id ELSE ? END,
             attempt_count = 0,
             next_attempt_at = 0,
             last_error = NULL,
             lease_owner = NULL,
             lease_until = NULL,
             updated_at = ?
         WHERE run_id = ? AND lease_owner = ?`,
      )
      .run(
        snapshotUpdatedAt,
        snapshotUpdatedAt,
        recordId,
        issueRecordId ?? null,
        snapshotUpdatedAt,
        snapshotUpdatedAt,
        issueRecordId ?? null,
        issueRecordId ?? null,
        now,
        runId,
        leaseOwner,
      );
    return result.changes === 1;
  }

  fail(runId: string, leaseOwner: string, _snapshotUpdatedAt: number, error: string, now: number): boolean {
    const current = this.getJob(runId);
    if (!current || current.leaseOwner !== leaseOwner) return false;
    const attemptCount = current.attemptCount + 1;
    const backoffMs = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attemptCount - 1, 8));
    const result = this.db
      .prepare(
        `UPDATE atlas_feishu_sync_outbox
         SET attempt_count = ?,
             next_attempt_at = ?,
             last_error = ?,
             lease_owner = NULL,
             lease_until = NULL,
             updated_at = ?
         WHERE run_id = ? AND lease_owner = ?`,
      )
      .run(attemptCount, now + backoffMs, error.slice(0, 1_000), now, runId, leaseOwner);
    return result.changes === 1;
  }
}

function toJob(row: RawSyncJob): AtlasFeishuSyncJob {
  return {
    run: {
      runId: row.outbox_run_id,
      threadId: row.thread_id,
      agentId: row.agent_id,
      userId: row.user_id,
      objective: row.objective,
      checkpoint: row.checkpoint,
      nextStep: row.next_step,
      status: row.status,
      round: row.round,
      maxRounds: row.max_rounds,
      errorCount: row.error_count,
      maxErrors: row.max_errors,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      updatedAt: row.run_updated_at,
      pendingTaskId: row.pending_task_id,
      lastCheckpointInvocationId: row.last_checkpoint_invocation_id,
    },
    desiredUpdatedAt: row.desired_updated_at,
    syncedUpdatedAt: row.synced_updated_at,
    recordId: row.record_id,
    issueSyncedUpdatedAt: row.issue_synced_updated_at,
    issueRecordId: row.issue_record_id,
    attemptCount: row.attempt_count,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    leaseOwner: row.lease_owner,
    leaseUntil: row.lease_until,
  };
}
