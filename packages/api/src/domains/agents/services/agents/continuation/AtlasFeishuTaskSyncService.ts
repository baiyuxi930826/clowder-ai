import type { LarkActionService } from '../../../../../infrastructure/enterprise/LarkActionService.js';
import type { AtlasContinuationRun, AtlasContinuationStatus } from './AtlasContinuationStore.js';
import { type AtlasFeishuSyncTarget, AtlasFeishuTaskSyncStore } from './AtlasFeishuTaskSyncStore.js';

const DEFAULT_BASE_NAME = 'Atlas 任务台账';
const DEFAULT_TABLE_NAME = 'Atlas 任务';
const DEFAULT_LEASE_MS = 2 * 60_000;
const DEFAULT_DRAIN_LIMIT = 100;
const ISSUE_UNIQUE_KEY_FIELD = '唯一键';

const ALL_STATUSES: AtlasContinuationStatus[] = [
  'running',
  'completed',
  'needs_approval',
  'blocked',
  'failed',
  'cancelled_by_user',
  'limit_reached',
];

export const ATLAS_FEISHU_TASK_FIELDS: Array<Record<string, unknown>> = [
  { type: 'text', name: '任务目标', description: 'Atlas 任务目标（主字段）' },
  { type: 'text', name: '任务ID', description: 'Atlas continuation run_id，幂等业务键' },
  {
    type: 'select',
    name: '状态',
    multiple: false,
    options: ALL_STATUSES.map((name) => ({ name })),
  },
  { type: 'text', name: '当前进度' },
  { type: 'text', name: '下一步' },
  { type: 'text', name: '会话ID' },
  { type: 'text', name: '用户ID' },
  { type: 'number', name: '当前轮次', style: { type: 'plain', precision: 0 } },
  { type: 'number', name: '最大轮次', style: { type: 'plain', precision: 0 } },
  { type: 'number', name: '错误次数', style: { type: 'plain', precision: 0 } },
  { type: 'datetime', name: '启动时间', style: { format: 'yyyy-MM-dd HH:mm' } },
  { type: 'datetime', name: '更新时间', style: { format: 'yyyy-MM-dd HH:mm' } },
  { type: 'datetime', name: '到期时间', style: { format: 'yyyy-MM-dd HH:mm' } },
  { type: 'text', name: '待执行调度ID' },
  { type: 'checkbox', name: '是否终态' },
];

type AtlasFeishuActionService = Pick<
  LarkActionService,
  'isAvailable' | 'createBase' | 'listBaseTables' | 'createBaseTable' | 'searchBaseRecords' | 'upsertBaseRecord'
>;

interface SyncLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface AtlasFeishuTaskSyncServiceDeps {
  store: AtlasFeishuTaskSyncStore;
  actionService: AtlasFeishuActionService;
  log: SyncLogger;
  identity: 'user' | 'bot';
  explicitTarget?: AtlasFeishuSyncTarget;
  issueTarget?: AtlasFeishuSyncTarget;
  existingBaseToken?: string;
  intervalMs: number;
  now?: () => number;
  workerId?: string;
  leaseMs?: number;
}

export interface AtlasFeishuDrainResult {
  synced: number;
  failed: number;
}

export class AtlasFeishuTaskSyncService {
  private readonly now: () => number;
  private readonly workerId: string;
  private readonly leaseMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private drainInFlight: Promise<AtlasFeishuDrainResult> | null = null;

  constructor(private readonly deps: AtlasFeishuTaskSyncServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.workerId = deps.workerId ?? `atlas-feishu-${process.pid}`;
    this.leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
  }

  async ensureTarget(): Promise<AtlasFeishuSyncTarget> {
    if (this.deps.explicitTarget) {
      this.deps.store.setTarget(this.deps.explicitTarget, this.now());
      return this.deps.explicitTarget;
    }
    const existing = this.deps.store.getTarget();
    if (this.deps.existingBaseToken) {
      if (existing?.baseToken === this.deps.existingBaseToken) return existing;
      if (!(await this.deps.actionService.isAvailable())) {
        throw new Error('lark-cli unavailable; Atlas task table was not attached to the existing Base');
      }
      const tables = await this.deps.actionService.listBaseTables({
        appToken: this.deps.existingBaseToken,
        identity: this.deps.identity,
      });
      const exact = tables.filter((table) => table.name === DEFAULT_TABLE_NAME);
      if (exact.length > 1) {
        throw new Error(`multiple ${DEFAULT_TABLE_NAME} tables exist in configured Base`);
      }
      const table =
        exact[0] ??
        (await this.deps.actionService.createBaseTable({
          appToken: this.deps.existingBaseToken,
          name: DEFAULT_TABLE_NAME,
          fields: ATLAS_FEISHU_TASK_FIELDS,
          identity: this.deps.identity,
        }));
      const target = {
        baseToken: this.deps.existingBaseToken,
        tableId: table.tableId,
        url: `https://feishu.cn/base/${this.deps.existingBaseToken}?table=${table.tableId}`,
      };
      this.deps.store.setTarget(target, this.now());
      this.deps.log.info(
        { tableId: target.tableId, reused: Boolean(exact[0]) },
        '[AtlasFeishuSync] attached Atlas task table to configured Base',
      );
      return target;
    }
    if (existing) return existing;
    if (!(await this.deps.actionService.isAvailable())) {
      throw new Error('lark-cli unavailable; Atlas Feishu task sync target was not created');
    }
    const base = await this.deps.actionService.createBase({
      name: DEFAULT_BASE_NAME,
      tableName: DEFAULT_TABLE_NAME,
      fields: ATLAS_FEISHU_TASK_FIELDS,
      timeZone: 'Asia/Shanghai',
      identity: this.deps.identity,
    });
    if (!base.tableId) {
      throw new Error('Atlas Feishu Base creation returned no table ID');
    }
    const target = { baseToken: base.appToken, tableId: base.tableId, url: base.url };
    this.deps.store.setTarget(target, this.now());
    this.deps.log.info({ tableId: target.tableId }, '[AtlasFeishuSync] created dedicated Atlas task Base');
    return target;
  }

  drainOnce(limit = DEFAULT_DRAIN_LIMIT): Promise<AtlasFeishuDrainResult> {
    if (this.drainInFlight) return this.drainInFlight;
    const pending = this.drain(limit).finally(() => {
      if (this.drainInFlight === pending) this.drainInFlight = null;
    });
    this.drainInFlight = pending;
    return pending;
  }

  async start(): Promise<void> {
    if (this.timer) return;
    await this.runSafely();
    this.timer = setInterval(() => void this.runSafely(), this.deps.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  private async runSafely(): Promise<void> {
    try {
      await this.drainOnce();
    } catch (error) {
      this.deps.log.warn({ error: safeError(error) }, '[AtlasFeishuSync] drain unavailable; backlog retained');
    }
  }

  private async drain(limit: number): Promise<AtlasFeishuDrainResult> {
    const target = await this.ensureTarget();
    const issueTarget = this.deps.issueTarget ? this.ensureIssueTarget(this.deps.issueTarget) : undefined;
    let synced = 0;
    let failed = 0;
    for (let index = 0; index < limit; index++) {
      const claimed = this.deps.store.claimNext(this.now(), this.workerId, this.leaseMs, Boolean(issueTarget));
      if (!claimed) break;
      try {
        // Resolve both exact rows before either remote write. A duplicate in
        // either table must fail closed without partially mutating the other.
        const existingRecordId = await this.findPrimaryRecordId(target, claimed.run);
        const existingIssueRecordId = issueTarget
          ? await this.findIssueRecordId(issueTarget, claimed.run)
          : undefined;
        const recordId = await this.writePrimaryOne(target, claimed.run, existingRecordId);
        const issueRecordId = issueTarget
          ? await this.writeIssueOne(issueTarget, claimed.run, existingIssueRecordId)
          : undefined;
        if (
          !this.deps.store.acknowledge(
            claimed.run.runId,
            this.workerId,
            claimed.desiredUpdatedAt,
            recordId,
            this.now(),
            issueRecordId,
          )
        ) {
          throw new Error(`lost outbox lease while acknowledging run ${claimed.run.runId}`);
        }
        synced++;
      } catch (error) {
        failed++;
        this.deps.store.fail(claimed.run.runId, this.workerId, claimed.desiredUpdatedAt, safeError(error), this.now());
        this.deps.log.warn(
          { runId: claimed.run.runId, error: safeError(error) },
          '[AtlasFeishuSync] task mirror failed; retry scheduled',
        );
      }
    }
    if (synced > 0 || failed > 0) {
      this.deps.log.info({ synced, failed }, '[AtlasFeishuSync] drain complete');
    }
    return { synced, failed };
  }

  private ensureIssueTarget(target: AtlasFeishuSyncTarget): AtlasFeishuSyncTarget {
    this.deps.store.setIssueTarget(target, this.now());
    return target;
  }

  private async findPrimaryRecordId(
    target: AtlasFeishuSyncTarget,
    run: AtlasContinuationRun,
  ): Promise<string | undefined> {
    const found = await this.deps.actionService.searchBaseRecords({
      appToken: target.baseToken,
      tableId: target.tableId,
      keyword: run.runId,
      searchFields: ['任务ID'],
      selectFields: ['任务ID'],
      limit: 10,
      identity: this.deps.identity,
    });
    if (found.hasMore) {
      throw new Error(`duplicate check for Atlas run ${run.runId} was truncated`);
    }
    const exact = found.records.filter((record) => record.fields['任务ID'] === run.runId);
    if (exact.length > 1) {
      throw new Error(`duplicate exact Feishu rows for Atlas run ${run.runId}`);
    }
    return exact[0]?.recordId;
  }

  private async writePrimaryOne(
    target: AtlasFeishuSyncTarget,
    run: AtlasContinuationRun,
    recordId: string | undefined,
  ): Promise<string> {
    const result = await this.deps.actionService.upsertBaseRecord({
      appToken: target.baseToken,
      tableId: target.tableId,
      ...(recordId ? { recordId } : {}),
      fields: projectAtlasRunToBaseFields(run),
      identity: this.deps.identity,
    });
    return result.recordId;
  }

  private async findIssueRecordId(
    target: AtlasFeishuSyncTarget,
    run: AtlasContinuationRun,
  ): Promise<string | undefined> {
    const uniqueKey = `atlas-run:${run.runId}`;
    const found = await this.deps.actionService.searchBaseRecords({
      appToken: target.baseToken,
      tableId: target.tableId,
      keyword: uniqueKey,
      searchFields: [ISSUE_UNIQUE_KEY_FIELD],
      selectFields: [ISSUE_UNIQUE_KEY_FIELD],
      limit: 10,
      identity: this.deps.identity,
    });
    if (found.hasMore) {
      throw new Error(`duplicate check for Atlas Issue row ${uniqueKey} was truncated`);
    }
    const exact = found.records.filter((record) => record.fields[ISSUE_UNIQUE_KEY_FIELD] === uniqueKey);
    if (exact.length > 1) {
      throw new Error(`duplicate exact Feishu Issue rows for ${uniqueKey}`);
    }
    return exact[0]?.recordId;
  }

  private async writeIssueOne(
    target: AtlasFeishuSyncTarget,
    run: AtlasContinuationRun,
    recordId: string | undefined,
  ): Promise<string> {
    const result = await this.deps.actionService.upsertBaseRecord({
      appToken: target.baseToken,
      tableId: target.tableId,
      ...(recordId ? { recordId } : {}),
      fields: projectAtlasRunToIssueFields(run),
      identity: this.deps.identity,
    });
    return result.recordId;
  }
}

export function projectAtlasRunToBaseFields(run: AtlasContinuationRun): Record<string, unknown> {
  return {
    任务目标: run.objective,
    任务ID: run.runId,
    状态: run.status,
    当前进度: run.checkpoint,
    下一步: run.nextStep,
    会话ID: run.threadId,
    用户ID: run.userId,
    当前轮次: run.round,
    最大轮次: run.maxRounds,
    错误次数: run.errorCount,
    启动时间: formatShanghaiTime(run.startedAt),
    更新时间: formatShanghaiTime(run.updatedAt),
    到期时间: formatShanghaiTime(run.expiresAt),
    待执行调度ID: run.pendingTaskId,
    是否终态: run.status !== 'running',
  };
}

export function projectAtlasRunToIssueFields(run: AtlasContinuationRun): Record<string, unknown> {
  return {
    贡献任务: run.objective,
    唯一键: `atlas-run:${run.runId}`,
    任务类型: 'Atlas线上任务',
    审核状态: run.status,
    最新维护者动态: run.checkpoint,
    下一步: run.nextStep,
    来源Grok会话: run.threadId,
    最后刷新: formatShanghaiTime(run.updatedAt),
    是否需要跟进: ['running', 'needs_approval', 'blocked', 'failed', 'limit_reached'].includes(run.status),
    贡献归属: 'Atlas 在线 Agent',
  };
}

function formatShanghaiTime(timestamp: number): string {
  return new Date(timestamp + 8 * 60 * 60 * 1_000).toISOString().slice(0, 19).replace('T', ' ');
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
