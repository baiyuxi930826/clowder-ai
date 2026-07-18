import type Database from 'better-sqlite3';

export type AtlasContinuationStatus =
  | 'running'
  | 'completed'
  | 'needs_approval'
  | 'blocked'
  | 'failed'
  | 'cancelled_by_user'
  | 'limit_reached';

export interface AtlasContinuationRun {
  runId: string;
  threadId: string;
  agentId: string;
  userId: string;
  objective: string;
  checkpoint: string;
  nextStep: string | null;
  status: AtlasContinuationStatus;
  /** Number of automatic turns scheduled so far. The operator's initial turn is round 0. */
  round: number;
  maxRounds: number;
  errorCount: number;
  maxErrors: number;
  startedAt: number;
  expiresAt: number;
  updatedAt: number;
  pendingTaskId: string | null;
  lastCheckpointInvocationId: string;
}

interface RawAtlasContinuationRun {
  run_id: string;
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
  updated_at: number;
  pending_task_id: string | null;
  last_checkpoint_invocation_id: string;
}

export class AtlasContinuationStore {
  constructor(private readonly db: Database.Database) {}

  upsert(run: AtlasContinuationRun): void {
    this.db
      .prepare(
        `INSERT INTO atlas_continuation_runs (
           run_id, thread_id, agent_id, user_id, objective, checkpoint, next_step,
           status, round, max_rounds, error_count, max_errors, started_at,
           expires_at, updated_at, pending_task_id, last_checkpoint_invocation_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET
           objective = excluded.objective,
           checkpoint = excluded.checkpoint,
           next_step = excluded.next_step,
           status = excluded.status,
           round = excluded.round,
           max_rounds = excluded.max_rounds,
           error_count = excluded.error_count,
           max_errors = excluded.max_errors,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at,
           pending_task_id = excluded.pending_task_id,
           last_checkpoint_invocation_id = excluded.last_checkpoint_invocation_id`,
      )
      .run(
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

  getByRunId(runId: string): AtlasContinuationRun | null {
    const row = this.db.prepare('SELECT * FROM atlas_continuation_runs WHERE run_id = ?').get(runId) as
      | RawAtlasContinuationRun
      | undefined;
    return row ? toRun(row) : null;
  }

  getLatest(threadId: string, agentId: string): AtlasContinuationRun | null {
    const row = this.db
      .prepare(
        `SELECT * FROM atlas_continuation_runs
         WHERE thread_id = ? AND agent_id = ?
         ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
      )
      .get(threadId, agentId) as RawAtlasContinuationRun | undefined;
    return row ? toRun(row) : null;
  }

  getRunningByThread(threadId: string): AtlasContinuationRun[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM atlas_continuation_runs
         WHERE thread_id = ? AND status = 'running'
         ORDER BY updated_at DESC`,
      )
      .all(threadId) as RawAtlasContinuationRun[];
    return rows.map(toRun);
  }

  getAllRunning(): AtlasContinuationRun[] {
    const rows = this.db
      .prepare("SELECT * FROM atlas_continuation_runs WHERE status = 'running' ORDER BY updated_at DESC")
      .all() as RawAtlasContinuationRun[];
    return rows.map(toRun);
  }
}

function toRun(row: RawAtlasContinuationRun): AtlasContinuationRun {
  return {
    runId: row.run_id,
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
    updatedAt: row.updated_at,
    pendingTaskId: row.pending_task_id,
    lastCheckpointInvocationId: row.last_checkpoint_invocation_id,
  };
}
