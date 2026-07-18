import { randomUUID } from 'node:crypto';
import type { AgentId } from '@agent-studio/shared';
import type { DynamicTaskStore } from '../../../../../infrastructure/scheduler/DynamicTaskStore.js';
import type { TaskRunnerV2 } from '../../../../../infrastructure/scheduler/TaskRunnerV2.js';
import type { TaskTemplate } from '../../../../../infrastructure/scheduler/templates/types.js';
import type { ScheduleContinuationMetadata } from '../../../../../infrastructure/scheduler/types.js';
import type { SocketManager } from '../../../../../infrastructure/websocket/index.js';
import type { IMessageStore } from '../../stores/ports/MessageStore.js';
import {
  type AtlasContinuationRun,
  type AtlasContinuationStatus,
  AtlasContinuationStore,
} from './AtlasContinuationStore.js';

export const ATLAS_AGENT_ID = 'oss-maintainer';
export const ATLAS_CONTINUATION_TASK_PREFIX = 'atlas-continuation-';
export const ATLAS_CONTINUATION_MAX_ROUNDS = 8;
export const ATLAS_CONTINUATION_MAX_DURATION_MS = 2 * 60 * 60 * 1000;
export const ATLAS_CONTINUATION_MAX_ERRORS = 2;
export const ATLAS_CONTINUATION_RETRY_DELAY_MS = 30_000;

const ATLAS_CONTINUATION_SOURCE = {
  connector: 'atlas-continuation',
  label: 'Atlas 自动续跑',
  icon: '🔁',
} as const;

export type AtlasCheckpointStatus = 'continue' | 'completed' | 'needs_approval' | 'blocked' | 'failed';

export interface AtlasCheckpointInput {
  status: AtlasCheckpointStatus;
  objective: string;
  checkpoint: string;
  nextStep?: string;
  evidence?: string;
  delayMs: number;
}

export interface AtlasCheckpointActor {
  invocationId: string;
  createdAt: number;
  threadId: string;
  userId: string;
  agentId: AgentId;
}

export interface AtlasContinuationSettlement {
  threadId: string;
  agentId: string;
  userId: string;
  invocationId?: string;
  continuation: ScheduleContinuationMetadata;
  status: 'succeeded' | 'failed' | 'canceled';
}

export interface AtlasContinuationControllerDeps {
  store: AtlasContinuationStore;
  taskRunner: Pick<TaskRunnerV2, 'registerDynamic' | 'unregister'>;
  templateRegistry: { get(id: string): TaskTemplate | null | undefined };
  dynamicTaskStore: Pick<DynamicTaskStore, 'insert' | 'getById' | 'remove'>;
  messageStore: Pick<IMessageStore, 'append'>;
  socketManager: Pick<SocketManager, 'broadcastToRoom'>;
  now?: () => number;
  createRunId?: () => string;
}

export type AtlasCheckpointResult =
  | { outcome: 'scheduled'; run: AtlasContinuationRun; wakeAt: string }
  | { outcome: 'terminal'; run: AtlasContinuationRun }
  | { outcome: 'duplicate'; run: AtlasContinuationRun | null }
  | { outcome: 'conflict'; run: AtlasContinuationRun; reason: string };

export class AtlasContinuationController {
  private readonly now: () => number;
  private readonly createRunId: () => string;

  constructor(private readonly deps: AtlasContinuationControllerDeps) {
    this.now = deps.now ?? Date.now;
    this.createRunId = deps.createRunId ?? randomUUID;
  }

  getLatest(threadId: string): AtlasContinuationRun | null {
    return this.deps.store.getLatest(threadId, ATLAS_AGENT_ID);
  }

  async checkpoint(actor: AtlasCheckpointActor, input: AtlasCheckpointInput): Promise<AtlasCheckpointResult> {
    const now = this.now();
    const latest = this.getLatest(actor.threadId);
    const rejected = this.rejectDuplicateOrStale(actor, latest);
    if (rejected) return rejected;
    if (input.status !== 'continue') return this.finish(actor, input, latest, now);
    return this.continueRun(actor, input, latest, now);
  }

  private async continueRun(
    actor: AtlasCheckpointActor,
    input: AtlasCheckpointInput,
    latest: AtlasContinuationRun | null,
    now: number,
  ): Promise<AtlasCheckpointResult> {
    const active = latest?.status === 'running' ? latest : null;
    if (active && now >= active.expiresAt) {
      return this.stopAtLimit(actor, input, active, now, 'time limit reached');
    }
    if (active && active.round >= active.maxRounds) {
      return this.stopAtLimit(actor, input, active, now, 'round limit reached');
    }

    const runId = active?.runId ?? this.createRunId();
    const nextRound = (active?.round ?? 0) + 1;
    const run: AtlasContinuationRun = {
      runId,
      threadId: actor.threadId,
      agentId: ATLAS_AGENT_ID,
      userId: actor.userId,
      objective: input.objective,
      checkpoint: withEvidence(input.checkpoint, input.evidence),
      nextStep: input.nextStep ?? null,
      status: 'running',
      round: nextRound,
      maxRounds: active?.maxRounds ?? ATLAS_CONTINUATION_MAX_ROUNDS,
      errorCount: active?.errorCount ?? 0,
      maxErrors: active?.maxErrors ?? ATLAS_CONTINUATION_MAX_ERRORS,
      startedAt: active?.startedAt ?? now,
      expiresAt: active?.expiresAt ?? now + ATLAS_CONTINUATION_MAX_DURATION_MS,
      updatedAt: now,
      pendingTaskId: null,
      lastCheckpointInvocationId: actor.invocationId,
    };
    const scheduled = await this.scheduleWake(run, input.delayMs, active?.pendingTaskId ?? null, 'continue');
    await this.postVisibility(
      scheduled,
      `🔁 Atlas 自动续跑已安排 ${scheduled.round}/${scheduled.maxRounds}：${scheduled.nextStep ?? scheduled.objective}`,
    );
    return {
      outcome: 'scheduled',
      run: scheduled,
      wakeAt: new Date(scheduled.updatedAt + input.delayMs).toISOString(),
    };
  }

  private rejectDuplicateOrStale(
    actor: AtlasCheckpointActor,
    latest: AtlasContinuationRun | null,
  ): AtlasCheckpointResult | null {
    if (latest?.lastCheckpointInvocationId === actor.invocationId) {
      return { outcome: 'duplicate', run: latest };
    }
    if (!latest || actor.createdAt >= latest.updatedAt) return null;
    return {
      outcome: 'conflict',
      run: latest,
      reason: `stale invocation cannot replace continuation state ${latest.status}`,
    };
  }

  async handleInvocationSettled(input: AtlasContinuationSettlement): Promise<void> {
    if (input.continuation.kind !== 'atlas' || input.agentId !== ATLAS_AGENT_ID) return;
    const run = this.deps.store.getByRunId(input.continuation.runId);
    if (!run || run.status !== 'running' || run.round !== input.continuation.round) return;

    const reason = input.status === 'succeeded' ? 'checkpoint_missing' : `invocation_${input.status}`;
    await this.retryOrFail(run, reason);
  }

  async cancelForUserMessage(threadId: string): Promise<AtlasContinuationRun[]> {
    const now = this.now();
    const cancelled: AtlasContinuationRun[] = [];
    for (const run of this.deps.store.getRunningByThread(threadId)) {
      this.cancelPendingTask(run.pendingTaskId);
      const next = {
        ...run,
        status: 'cancelled_by_user' as const,
        pendingTaskId: null,
        updatedAt: now,
      };
      this.deps.store.upsert(next);
      cancelled.push(next);
      await this.postVisibility(next, '⏹ Atlas 自动续跑已取消：检测到新的用户消息，等待按新指令重新判断。');
    }
    return cancelled;
  }

  async reconcile(): Promise<AtlasContinuationRun[]> {
    const now = this.now();
    const stopped: AtlasContinuationRun[] = [];
    for (const run of this.deps.store.getAllRunning()) {
      const taskStillPending = run.pendingTaskId ? this.deps.dynamicTaskStore.getById(run.pendingTaskId) : null;
      if (now < run.expiresAt && taskStillPending) continue;
      this.cancelPendingTask(run.pendingTaskId);
      const next = {
        ...run,
        status: (now >= run.expiresAt ? 'limit_reached' : 'failed') as AtlasContinuationStatus,
        pendingTaskId: null,
        checkpoint:
          now >= run.expiresAt
            ? `${run.checkpoint}\n[controller] time limit reached during startup reconciliation`
            : `${run.checkpoint}\n[controller] pending wake missing during startup reconciliation`,
        updatedAt: now,
      };
      this.deps.store.upsert(next);
      stopped.push(next);
      await this.postVisibility(next, '⛔ Atlas 自动续跑未恢复：pending wake 已丢失或超过时限，已安全停止。');
    }
    return stopped;
  }

  private async finish(
    actor: AtlasCheckpointActor,
    input: AtlasCheckpointInput,
    latest: AtlasContinuationRun | null,
    now: number,
  ): Promise<AtlasCheckpointResult> {
    const active = latest?.status === 'running' ? latest : null;
    const status = input.status as Exclude<AtlasContinuationStatus, 'running' | 'cancelled_by_user' | 'limit_reached'>;
    const run: AtlasContinuationRun = {
      runId: active?.runId ?? this.createRunId(),
      threadId: actor.threadId,
      agentId: ATLAS_AGENT_ID,
      userId: actor.userId,
      objective: input.objective,
      checkpoint: withEvidence(input.checkpoint, input.evidence),
      nextStep: input.nextStep ?? null,
      status,
      round: active?.round ?? 0,
      maxRounds: active?.maxRounds ?? ATLAS_CONTINUATION_MAX_ROUNDS,
      errorCount: active?.errorCount ?? 0,
      maxErrors: active?.maxErrors ?? ATLAS_CONTINUATION_MAX_ERRORS,
      startedAt: active?.startedAt ?? now,
      expiresAt: active?.expiresAt ?? now + ATLAS_CONTINUATION_MAX_DURATION_MS,
      updatedAt: now,
      pendingTaskId: null,
      lastCheckpointInvocationId: actor.invocationId,
    };
    this.deps.store.upsert(run);
    this.cancelPendingTask(active?.pendingTaskId ?? null);
    await this.postVisibility(run, terminalVisibility(run));
    return { outcome: 'terminal', run };
  }

  private async stopAtLimit(
    actor: AtlasCheckpointActor,
    input: AtlasCheckpointInput,
    active: AtlasContinuationRun,
    now: number,
    reason: string,
  ): Promise<AtlasCheckpointResult> {
    this.cancelPendingTask(active.pendingTaskId);
    const run: AtlasContinuationRun = {
      ...active,
      objective: input.objective,
      checkpoint: `${withEvidence(input.checkpoint, input.evidence)}\n[controller] ${reason}`,
      nextStep: input.nextStep ?? null,
      status: 'limit_reached',
      pendingTaskId: null,
      updatedAt: now,
      lastCheckpointInvocationId: actor.invocationId,
    };
    this.deps.store.upsert(run);
    await this.postVisibility(run, `⛔ Atlas 自动续跑已达上限（${reason}），等待用户决定是否继续。`);
    return { outcome: 'conflict', run, reason };
  }

  private async retryOrFail(run: AtlasContinuationRun, reason: string): Promise<void> {
    const now = this.now();
    const errorCount = run.errorCount + 1;
    if (errorCount >= run.maxErrors || now >= run.expiresAt) {
      this.cancelPendingTask(run.pendingTaskId);
      const failed: AtlasContinuationRun = {
        ...run,
        status: now >= run.expiresAt ? 'limit_reached' : 'failed',
        errorCount,
        pendingTaskId: null,
        checkpoint: `${run.checkpoint}\n[controller] ${reason}`,
        updatedAt: now,
      };
      this.deps.store.upsert(failed);
      await this.postVisibility(failed, `⛔ Atlas 自动续跑熔断：${reason}（${errorCount}/${run.maxErrors}）。`);
      return;
    }

    const retry = { ...run, errorCount, updatedAt: now };
    const scheduled = await this.scheduleWake(retry, ATLAS_CONTINUATION_RETRY_DELAY_MS, run.pendingTaskId, reason);
    await this.postVisibility(
      scheduled,
      `↻ Atlas 第 ${run.round} 轮未提交有效 checkpoint（${reason}），将在一次受限重试后继续。`,
    );
  }

  private async scheduleWake(
    run: AtlasContinuationRun,
    delayMs: number,
    priorTaskId: string | null,
    reason: string,
  ): Promise<AtlasContinuationRun> {
    const template = this.deps.templateRegistry.get('reminder');
    if (!template) throw new Error('reminder template not found');
    const now = this.now();
    const fireAt = now + delayMs;
    const taskId = `${ATLAS_CONTINUATION_TASK_PREFIX}${run.runId}-${run.round}-${now}`;
    const message =
      `Atlas 自动续跑 ${run.round}/${run.maxRounds}（${reason}）。目标：${run.objective}。` +
      `当前 checkpoint：${run.checkpoint}。下一步：${run.nextStep ?? '重新评估并执行最小可验证步骤'}。` +
      '先读取当前真实状态再执行；本轮结束前必须调用 atlas-continuation 提交且只提交一次结构化 checkpoint。' +
      '公开 Issue、评论、push、PR 没有 operator 明确批准时必须使用 needs_approval，禁止继续调度。';
    const continuation: ScheduleContinuationMetadata = { kind: 'atlas', runId: run.runId, round: run.round };
    const taskParams = {
      trigger: { type: 'once' as const, fireAt },
      params: {
        message,
        targetAgentId: ATLAS_AGENT_ID,
        triggerUserId: run.userId,
        deferWhileThreadBusy: true,
        continuation,
      },
      deliveryThreadId: run.threadId,
    };
    const spec = template.createSpec(taskId, taskParams);
    this.deps.dynamicTaskStore.insert({
      id: taskId,
      templateId: 'reminder',
      trigger: taskParams.trigger,
      params: taskParams.params,
      display: {
        label: `Atlas 自动续跑 ${run.round}/${run.maxRounds}`,
        category: 'system',
        description: message.slice(0, 100),
      },
      deliveryThreadId: run.threadId,
      enabled: true,
      createdBy: `atlas-continuation:${run.runId}`,
      createdAt: new Date(now).toISOString(),
    });
    try {
      this.deps.taskRunner.registerDynamic(spec, taskId);
      const scheduled = { ...run, pendingTaskId: taskId, updatedAt: now };
      this.deps.store.upsert(scheduled);
      if (priorTaskId && priorTaskId !== taskId) this.cancelPendingTask(priorTaskId);
      return scheduled;
    } catch (error) {
      this.deps.dynamicTaskStore.remove(taskId);
      throw error;
    }
  }

  private cancelPendingTask(taskId: string | null): void {
    if (!taskId?.startsWith(ATLAS_CONTINUATION_TASK_PREFIX)) return;
    try {
      this.deps.taskRunner.unregister(taskId);
    } catch {
      // The once-task may already have fired and retired itself.
    }
    this.deps.dynamicTaskStore.remove(taskId);
  }

  private async postVisibility(run: AtlasContinuationRun, content: string): Promise<void> {
    try {
      const source = {
        ...ATLAS_CONTINUATION_SOURCE,
        meta: { runId: run.runId, round: run.round, status: run.status },
      };
      const stored = await this.deps.messageStore.append({
        userId: 'system',
        agentId: null,
        content,
        mentions: [],
        timestamp: this.now(),
        threadId: run.threadId,
        source,
      });
      this.deps.socketManager.broadcastToRoom(`thread:${run.threadId}`, 'connector_message', {
        threadId: run.threadId,
        message: {
          id: stored.id,
          type: 'connector',
          content: stored.content,
          source,
          timestamp: stored.timestamp,
        },
      });
    } catch {
      // Visibility is best-effort; state + scheduler commit remain authoritative.
    }
  }
}

function withEvidence(checkpoint: string, evidence?: string): string {
  return evidence ? `${checkpoint}\nEvidence: ${evidence}` : checkpoint;
}

function terminalVisibility(run: AtlasContinuationRun): string {
  const tail = run.nextStep ? ` 下一步：${run.nextStep}` : '';
  switch (run.status) {
    case 'completed':
      return `✅ Atlas 自动续跑完成：${run.checkpoint}${tail}`;
    case 'needs_approval':
      return `⏸ Atlas 自动续跑等待 operator 审批：${run.checkpoint}${tail}`;
    case 'blocked':
      return `⏸ Atlas 自动续跑被外部条件阻塞：${run.checkpoint}${tail}`;
    case 'failed':
      return `⛔ Atlas 自动续跑失败：${run.checkpoint}${tail}`;
    default:
      return `Atlas 自动续跑状态：${run.status}`;
  }
}
