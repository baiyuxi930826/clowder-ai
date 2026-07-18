import { SCHEDULER_TRIGGER_PREFIX } from '@agent-studio/shared';
import type { ScheduleContinuationMetadata, TaskSpec_P1 } from '../types.js';
import type { DynamicTaskParams, TaskTemplate } from './types.js';

/** Reminder template — fires on schedule, wakes a agent to handle the reminder in-thread */
export const reminderTemplate: TaskTemplate = {
  templateId: 'reminder',
  label: '定时提醒',
  category: 'system',
  description: '按设定时间唤醒 Agent 处理提醒（Agent 会根据内容自主行动）',
  subjectKind: 'none',
  defaultTrigger: { type: 'cron', expression: '0 9 * * *' },
  paramSchema: {
    message: { type: 'string', required: true, description: '提醒内容' },
    targetAgentId: { type: 'string', required: false, description: '唤醒哪个智能体处理（默认当前注册的智能体）' },
  },
  createSpec(instanceId: string, p: DynamicTaskParams): TaskSpec_P1 {
    const message = (p.params.message as string) || '定时提醒';
    const targetAgentId = (p.params.targetAgentId as string) || null;
    const triggerUserId = (p.params.triggerUserId as string) || 'default-user';
    const threadId = p.deliveryThreadId;
    // F167 Phase M (codex P1): pre-fire defer activation is hold_ball-specific.
    // Gate on the `hold-ball-` instanceId prefix — callback-hold-ball-routes mints those
    // ids, while public /api/schedule/tasks only mints `dyn-*` (schedule.ts:417), so a
    // forged deferWhileThreadBusy on a dyn-* reminder cannot activate pre-fire defer.
    // Defer tuning (interval/maxDefers) is NOT read from public params — it uses
    // TaskRunnerV2 internal defaults — so a deferIntervalMs:0 + huge maxDefers churn
    // attack via /api/schedule/tasks is structurally impossible.
    const trustedDeferredWake = instanceId.startsWith('hold-ball-') || instanceId.startsWith('atlas-continuation-');
    const deferWhileThreadBusy = p.params.deferWhileThreadBusy === true && trustedDeferredWake;
    const continuation =
      instanceId.startsWith('atlas-continuation-') && isScheduleContinuationMetadata(p.params.continuation)
        ? p.params.continuation
        : undefined;
    return {
      id: instanceId,
      profile: 'awareness',
      trigger: p.trigger,
      ...(deferWhileThreadBusy && threadId
        ? {
            firePolicy: {
              deferWhileThreadBusy: true,
              threadId,
              // Atlas continuation is a two-hour bounded controller. Keep its
              // wake out of the generic queue while the thread is busy so the
              // settlement metadata is never detached from the invocation.
              ...(continuation ? { deferIntervalMs: 30_000, maxDefers: 240 } : {}),
            },
          }
        : {}),
      admission: {
        async gate() {
          if (!threadId) return { run: false, reason: 'no deliveryThreadId' };
          return { run: true, workItems: [{ signal: message, subjectKey: `thread-${threadId}` }] };
        },
      },
      run: {
        overlap: 'skip',
        timeoutMs: 30_000,
        async execute(_signal, subjectKey, ctx) {
          if (!ctx.deliver) throw new Error('deliver not available');
          const tid = subjectKey.startsWith('thread-') ? subjectKey.slice(7) : subjectKey;
          const agentId = targetAgentId ?? ctx.assignedAgentId ?? 'opus';
          const content = `${SCHEDULER_TRIGGER_PREFIX} ${message}`;

          // Store trigger message first → real messageId for InvocationRecord + retry
          const messageId = await ctx.deliver({
            threadId: tid,
            content,
            userId: 'scheduler',
            ...(ctx.invokeTrigger ? { extra: { scheduler: { hiddenTrigger: true } } } : {}),
          });

          // Wake a agent to act on the trigger message
          if (ctx.invokeTrigger) {
            try {
              void Promise.resolve(
                ctx.invokeTrigger.trigger(tid, agentId, triggerUserId, content, messageId, undefined, {
                  sourceCategory: 'scheduled',
                  ...(continuation ? { continuation } : {}),
                }),
              ).catch(() => {});
            } catch {
              // Best-effort: sync trigger throw should not fail the reminder
            }
          }
        },
      },
      state: { runLedger: 'sqlite' },
      outcome: { whenNoSignal: 'drop' },
      enabled: () => true,
      display: {
        label: message.slice(0, 30),
        category: 'system',
        description: message,
        subjectKind: 'none',
      },
    };
  },
};

function isScheduleContinuationMetadata(value: unknown): value is ScheduleContinuationMetadata {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ScheduleContinuationMetadata>;
  return (
    candidate.kind === 'atlas' &&
    typeof candidate.runId === 'string' &&
    candidate.runId.length > 0 &&
    Number.isInteger(candidate.round) &&
    (candidate.round ?? 0) > 0
  );
}
