/**
 * Thread API Routes
 * POST   /api/threads     - 创建对话
 * GET    /api/threads      - 列出用户的对话
 * GET    /api/threads/:id  - 获取对话详情
 * PATCH  /api/threads/:id  - 更新标题
 * DELETE /api/threads/:id  - 删除对话
 */

import type { AgentId } from '@agent-studio/shared';
import { agentIdSchema } from '@agent-studio/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { InvocationTracker } from '../domains/agents/services/agents/invocation/InvocationTracker.js';
import type { TaskProgressStore } from '../domains/agents/services/agents/invocation/TaskProgressStore.js';
import {
  aggregateThreadArtifacts,
  collectAllThreadMessages,
} from '../domains/agents/services/agents/routing/thread-artifacts-aggregator.js';
import { resolveBootcampWorkspaceRoot } from '../domains/agents/services/bootcamp/workspace-root.js';
import { AuditEventTypes, getEventAuditLog } from '../domains/agents/services/orchestration/EventAuditLog.js';
import type { IBacklogStore } from '../domains/agents/services/stores/ports/BacklogStore.js';
import type { DeliveryCursorStore } from '../domains/agents/services/stores/ports/DeliveryCursorStore.js';
import type { IDraftStore } from '../domains/agents/services/stores/ports/DraftStore.js';
import type { IMemoryStore } from '../domains/agents/services/stores/ports/MemoryStore.js';
import type { IMessageStore, StoredMessage } from '../domains/agents/services/stores/ports/MessageStore.js';
import type { ITaskStore } from '../domains/agents/services/stores/ports/TaskStore.js';
import type { IThreadReadStateStore } from '../domains/agents/services/stores/ports/ThreadReadStateStore.js';
import type {
  BootcampStateV1,
  ILabelStore,
  IThreadStore,
  Thread,
  ThreadRoutingPolicyV1,
} from '../domains/agents/services/stores/ports/ThreadStore.js';
import { isHiddenInternalTimelineMessage } from '../domains/agents/services/stores/visibility.js';
import { createModuleLogger } from '../infrastructure/logger.js';
import { validateProjectPath } from '../utils/project-path.js';
import { resolveStrictUserId, resolveUserId } from '../utils/request-identity.js';
import { getMultiMentionOrchestrator } from './callback-multi-mention-routes.js';

const log = createModuleLogger('routes/threads');

interface ThreadIndexBuilder {
  markThreadDirty(threadId: string): void;
  flushDirtyThreads?(): number | Promise<number>;
}

interface AutoTitleGeneratorInput {
  thread: Thread;
  messages: StoredMessage[];
  prompt?: string;
}

export interface ThreadsRoutesOptions {
  threadStore: IThreadStore;
  /** Optional: cascade delete messages when thread is deleted */
  messageStore?: IMessageStore;
  /** Optional: cascade delete tasks when thread is deleted */
  taskStore?: ITaskStore;
  /** Optional: cascade delete memory when thread is deleted */
  memoryStore?: IMemoryStore;
  /** Optional: cascade delete delivery cursors when thread is deleted */
  deliveryCursorStore?: DeliveryCursorStore;
  /** Optional: protect active invocations from thread deletion (#35) */
  invocationTracker?: InvocationTracker;
  /** #80: cascade delete streaming drafts */
  draftStore?: IDraftStore;
  /** F045: per-agent task progress snapshot store (Redis-backed when available) */
  taskProgressStore?: TaskProgressStore;
  /** F069: per-user/per-thread read state for unread badge persistence */
  readStateStore?: IThreadReadStateStore;
  /** F095 Phase C: validate backlogItemId on thread creation */
  backlogStore?: IBacklogStore;
  /** B-4: Cascade delete guide session when thread is deleted */
  guideSessionStore?: import('../domains/guides/GuideSessionRepository.js').IGuideSessionStore;
  /** F187: Label store for validating label IDs on thread update */
  labelStore?: ILabelStore;
  /** F102: keep thread evidence search in sync after title-only updates */
  indexBuilder?: ThreadIndexBuilder;
  /** Optional model-backed title generator. Falls back to local extraction when omitted or empty. */
  autoTitleGenerator?: (input: AutoTitleGeneratorInput) => Promise<string | null | undefined>;
  /**
   * F229: Reserved — no longer used by GET /api/threads.
   * createdBy=userId (P1 fix) means threadStore.list(userId) already returns concierge threads;
   * threadKind='concierge' filter handles default exclusion / includeConcierge=true inclusion.
   */
  conciergeThreadService?: import('../domains/concierge/ConciergeThreadService.js').ConciergeThreadService;
}

/** F087: Bootcamp state Zod schema (F171 v2 flow) */
const bootcampPhaseSchema = z.enum([
  'phase-1-intro',
  'phase-2-env-check',
  'phase-3-config-help',
  'phase-4-task-select',
  'phase-5-kickoff',
  'phase-6-design',
  'phase-7-dev',
  'phase-7.5-add-teammate',
  'phase-8-collab',
  'phase-9-complete',
  'phase-10-retro',
  'phase-11-farewell',
]);
const bootcampStateSchema = z
  .object({
    v: z.literal(1),
    phase: bootcampPhaseSchema,
    leadAgent: agentIdSchema().optional(),
    selectedTaskId: z.string().max(50).optional(),
    /** F171: sub-step for add-teammate / farewell console guide overlay.
     *  Free-form string — guide flows evolve and rigid enums cause silent PATCH failures. */
    guideStep: z.string().max(50).nullable().optional(),
    envCheck: z
      .record(z.object({ ok: z.boolean(), version: z.string().optional(), note: z.string().optional() }))
      .optional(),
    advancedFeatures: z.record(z.enum(['available', 'unavailable', 'skipped'])).optional(),
    startedAt: z.number(),
    completedAt: z.number().optional(),
  })
  .strict();

const createThreadSchema = z
  .object({
    /** Legacy fallback only; preferred identity source is X-Agent-Studio-User header. */
    userId: z.string().min(1).max(100).optional(),
    title: z.string().min(1).max(200).optional(),
    projectPath: z.string().min(1).max(500).optional(),
    /** F32-b Phase 2: Thread-level agent preference (validated against agentRegistry) */
    preferredAgents: z.array(agentIdSchema()).max(10).optional(),
    /** F095 Phase C: Pin thread on creation */
    pinned: z.boolean().optional(),
    /** F095 Phase C: Associate thread with a backlog item at creation */
    backlogItemId: z.string().min(1).max(100).optional(),
    /** F087: Initial bootcamp state */
    bootcampState: bootcampStateSchema.optional(),
  })
  .strict();

const listThreadsSchema = z.object({
  projectPath: z.string().min(1).max(500).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  backlogItemIds: z.string().trim().min(1).max(4000).optional(),
  hasBacklogItemId: z.union([z.boolean(), z.string().trim().min(1).max(8)]).optional(),
  /** F058 Phase G: comma-separated feature IDs to match against thread titles (e.g. "f058,f042") */
  featureIds: z.string().trim().min(1).max(2000).optional(),
  /** F095 Phase D: When true, list soft-deleted threads (trash bin) instead of active threads. */
  deleted: z.union([z.boolean(), z.string().trim().min(1).max(8)]).optional(),
  /**
   * F229: When true, include concierge threads in the list (default: excluded).
   * Used by the concierge surface to load the per-user concierge thread.
   */
  includeConcierge: z.union([z.boolean(), z.string().trim().min(1).max(8)]).optional(),
});

async function resolveCreateThreadProjectPath(
  projectPath: string | undefined,
  bootcampState: BootcampStateV1 | undefined,
): Promise<{ ok: true; projectPath: string | undefined } | { ok: false; statusCode: number; error: string }> {
  if (bootcampState && (!projectPath || projectPath === 'default')) {
    const bootcampWorkspace = await resolveBootcampWorkspaceRoot();
    if (!bootcampWorkspace.ok) {
      return {
        ok: false,
        statusCode: 500,
        error: bootcampWorkspace.error,
      };
    }

    return { ok: true, projectPath: bootcampWorkspace.projectPath };
  }

  if (projectPath && projectPath !== 'default') {
    const validated = await validateProjectPath(projectPath);
    if (!validated) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Invalid projectPath: must be an existing directory under allowed roots',
      };
    }
    return { ok: true, projectPath: validated };
  }

  return { ok: true, projectPath };
}

function parseOptionalBooleanQuery(value: string | boolean | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  const normalized = value.toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
}

export function sanitizeThreadForResponse(thread: Thread, _userId: string): Thread {
  // Cloud Codex P2: strip internal-only fields that should not appear in API responses.
  // pendingContinuation is per-agent/user session state — not client-visible.
  if (thread.pendingContinuation) {
    const { pendingContinuation: _, ...sanitized } = thread;
    return sanitized as Thread;
  }
  return thread;
}

function isConciergeThread(thread: Thread): boolean {
  return thread.threadKind === 'concierge';
}

const threadRoutingRuleSchema = z
  .object({
    avoidAgents: z.array(agentIdSchema()).max(10).optional(),
    preferAgents: z.array(agentIdSchema()).max(10).optional(),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/, 'reason must be single-line')
      .optional(),
    expiresAt: z.number().int().positive().optional(),
  })
  .strict();

const threadRoutingPolicySchema = z
  .object({
    v: z.literal(1),
    scopes: z
      .object({
        review: threadRoutingRuleSchema.optional(),
        architecture: threadRoutingRuleSchema.optional(),
      })
      .partial()
      .optional(),
  })
  .strict();

const updateThreadSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    pinned: z.boolean().optional(),
    favorited: z.boolean().optional(),
    thinkingMode: z.enum(['debug', 'play']).optional(),
    /** F32-b Phase 2: Update thread-level agent preference. Empty array clears. */
    preferredAgents: z.array(agentIdSchema()).max(10).optional(),
    /** F042: Thread-level routing policy by intent/scope. null clears. */
    routingPolicy: threadRoutingPolicySchema.nullable().optional(),
    /** F092: Voice companion mode toggle. */
    voiceMode: z.boolean().optional(),
    /** F087: Update bootcamp state. null clears. */
    bootcampState: bootcampStateSchema.nullable().optional(),
    /** Bubble display overrides: thinking block expand/collapse. */
    bubbleThinking: z.enum(['global', 'expanded', 'collapsed']).optional(),
    /** Bubble display overrides: CLI output block expand/collapse. */
    bubbleCli: z.enum(['global', 'expanded', 'collapsed']).optional(),
    /** F168: Preferred workspace mode for auto-switch on thread open. null clears. */
    preferredWorkspaceMode: z
      .enum(['dev', 'recall', 'schedule', 'tasks', 'community', 'artifacts'])
      .nullable()
      .optional(),
    /** F187: Thread label IDs. */
    labels: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.pinned !== undefined ||
      data.favorited !== undefined ||
      data.thinkingMode !== undefined ||
      data.preferredAgents !== undefined ||
      data.routingPolicy !== undefined ||
      data.voiceMode !== undefined ||
      data.bootcampState !== undefined ||
      data.bubbleThinking !== undefined ||
      data.bubbleCli !== undefined ||
      data.preferredWorkspaceMode !== undefined ||
      data.labels !== undefined,
    {
      message: 'At least one field must be provided',
    },
  );

const autoTitleSchema = z
  .object({
    prompt: z.string().trim().max(1000).optional(),
  })
  .strict();

const titleListMarkerPrefixPattern = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/u;

function normalizeTitleText(input: string): string {
  return input
    .replace(titleListMarkerPrefixPattern, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\[[^\]]+\]\([^)]+\)/g, (match) => match.replace(/^\[|\]\([^)]+\)$/g, ''))
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(^|\s)@[a-zA-Z0-9_\-\u4e00-\u9fff]+/g, ' ')
    .replace(/[#"*_`>|~]/g, ' ')
    .replace(/[，。！？；：、,.!?;:()[\]{}<>]/g, (char, offset, text) =>
      char === '.' && /\d/.test(text.at(offset - 1) ?? '') && /\d/.test(text.at(offset + 1) ?? '') ? '.' : ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

interface AutoTitleCandidate {
  text: string;
  message: StoredMessage;
}

function stripTitleLeadIn(input: string): string {
  return input
    .replace(/^(?:我\s*)?(?:需要|想要|希望|要|想|请|帮我|帮忙|麻烦)\s*/u, '')
    .replace(/^(?:在|给|把|为)\s*/u, '')
    .replace(/^(?:这个|那个|一个|一下)\s*/u, '')
    .trim();
}

function compactTitleSpacing(input: string): string {
  const tokens = input.split(/\s+/).filter(Boolean);
  return tokens.reduce((title, token) => {
    if (!title) return token;
    const previous = title.at(-1) ?? '';
    const next = token.at(0) ?? '';
    const needsSpace = /[A-Za-z0-9]/.test(previous) || /[A-Za-z0-9]/.test(next);
    return `${title}${needsSpace ? ' ' : ''}${token}`;
  }, '');
}

function compactThreadTitle(input: string): string {
  const normalized = normalizeTitleText(input)
    .replace(/重新命名/g, '重命名')
    .replace(/自动重新/g, '自动')
    .replace(/根据(?:我给出的)?提示词(?:和|与)?/g, '')
    .replace(/整个(?:会话|对话)?任务内容/g, '会话内容')
    .replace(/总结(?:出|一个)?/g, '')
    .replace(/改出(?:一个)?/g, '');
  const compacted = compactTitleSpacing(normalized);
  const stripped = stripTitleLeadIn(compacted);
  const title = stripped || compacted;
  return title.length > 32 ? title.slice(0, 32) : title;
}

function compactGeneratedThreadTitle(input: string): string {
  const firstTitleLine =
    input
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? input;
  const titleLine = firstTitleLine
    .replace(/^(?:#{1,6}\s*|[*-]\s+|\d+[.)]\s+)/u, '')
    .replace(/^(?:title|标题|建议标题)\s*[:：]\s*/iu, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/gu, '')
    .trim();
  return compactThreadTitle(titleLine);
}

interface PromptScoringTerms {
  positive: string[];
  negative: string[];
}

function collectPromptTerms(input: string): string[] {
  const normalized = normalizeTitleText(input).toLowerCase();
  const terms = new Set<string>();
  for (const term of normalized.match(/[a-z][a-z0-9_-]{1,}/gi) ?? []) {
    terms.add(term.toLowerCase());
  }
  for (const chunk of normalized.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    if (chunk.length <= 4) {
      terms.add(chunk);
      continue;
    }
    for (let size = 2; size <= 4; size += 1) {
      for (let index = 0; index <= chunk.length - size; index += 1) {
        const term = chunk.slice(index, index + size);
        if (!/^(?:根据|生成|命名|标题|会话|内容|简洁|突出|保留|以内|任务|这个|那个)$/.test(term)) {
          terms.add(term);
        }
      }
    }
  }
  return Array.from(terms).slice(0, 40);
}

function extractPromptTerms(prompt: string | undefined): PromptScoringTerms {
  if (!prompt) return { positive: [], negative: [] };
  const negativeFragments = prompt.match(/(?:不要|别|不必|无需|避免|不要突出|不要强调)[^，。！？；,.!?;]*/g) ?? [];
  const negative = new Set(negativeFragments.flatMap(collectPromptTerms));
  const positive = collectPromptTerms(prompt).filter((term) => !negative.has(term));
  return { positive, negative: Array.from(negative) };
}

function chooseAutoTitleSource(messages: StoredMessage[], prompt?: string): string {
  const delivered = messages.filter((message) => !message.deletedAt && !message._tombstone && message.content.trim());
  const promptTerms = extractPromptTerms(prompt);
  const candidates: AutoTitleCandidate[] = [];
  for (const message of delivered) {
    const lines = message.content
      .split(/[\r\n。！？.!?]+/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    candidates.push(...lines.map((line) => ({ text: line, message })));
  }
  candidates.sort((a, b) => {
    const aScore = scoreTitleCandidate(a.text, promptTerms, a.message);
    const bScore = scoreTitleCandidate(b.text, promptTerms, b.message);
    if (aScore !== bScore) return bScore - aScore;
    return Math.abs(28 - a.text.length) - Math.abs(28 - b.text.length);
  });
  return candidates[0]?.text ?? '';
}

function autoTitleMessageOrderTime(message: StoredMessage): number {
  return message.deliveredAt ?? message.timestamp;
}

function isAutoTitleBootstrapContextMessage(message: StoredMessage): boolean {
  const content = message.content.trimStart();
  return (
    /^\[导航\]/u.test(content) ||
    /^\[Session (?:Continuity|Recall)\b/u.test(content) ||
    /^(?:#+\s*)?Dispatch Mission Context\b/u.test(content) ||
    /^\[对话历史(?:增量)?(?:[\s\]-]|$)/u.test(content)
  );
}

function isUsableAutoTitleMessage(message: StoredMessage): boolean {
  return (
    !message.deletedAt &&
    !message._tombstone &&
    !isHiddenInternalTimelineMessage(message) &&
    !isAutoTitleBootstrapContextMessage(message) &&
    message.content.trim().length > 0
  );
}

function prepareAutoTitleMessages(messages: StoredMessage[]): StoredMessage[] {
  return messages.filter(isUsableAutoTitleMessage).sort((a, b) => {
    const timeDelta = autoTitleMessageOrderTime(a) - autoTitleMessageOrderTime(b);
    if (timeDelta !== 0) return timeDelta;
    return a.id.localeCompare(b.id);
  });
}

function scoreTitleCandidate(
  candidate: string,
  promptTerms: PromptScoringTerms = { positive: [], negative: [] },
  message?: StoredMessage,
): number {
  const normalizedCandidate = normalizeTitleText(candidate).toLowerCase();
  const acknowledgementOnly = isAcknowledgementOnlyAutoTitleCandidate(normalizedCandidate);
  let score = 0;
  if (!message?.agentId && !acknowledgementOnly) score += 14;
  else if (message?.agentId) score -= 3;
  if (/自动|重命名|命名|标题|菜单|按钮/.test(candidate)) score += 6;
  if (/实现|新增|修复|设计|整理|调研|分析|review|测试/i.test(candidate)) score += 3;
  if (acknowledgementOnly) score -= 10;
  if (isProcessAutoTitleCandidate(candidate, message)) score -= 24;
  for (const term of promptTerms.positive) {
    if (term && normalizedCandidate.includes(term)) score += 4;
  }
  for (const term of promptTerms.negative) {
    if (term && normalizedCandidate.includes(term)) score -= 8;
  }
  if (candidate.length >= 8 && candidate.length <= 80) score += 2;
  if (/^(?:请|根据|要求|命名要)/.test(candidate)) score -= 3;
  return score;
}

function isAcknowledgementOnlyAutoTitleCandidate(normalizedCandidate: string): boolean {
  return /^(?:继续|好的|好|ok|okay|收到|明白|是|嗯)$/i.test(normalizedCandidate);
}

function isProcessAutoTitleCandidate(candidate: string, message?: StoredMessage): boolean {
  const hasBulletPrefix = titleListMarkerPrefixPattern.test(candidate);
  const markerCandidate = hasBulletPrefix ? candidate.replace(titleListMarkerPrefixPattern, '') : candidate;
  const normalizedCandidate = normalizeTitleText(markerCandidate).toLowerCase();
  const isAgentAuthored = Boolean(message?.agentId);
  const hasProcessStatusPrefix =
    /^(?:what|why|tradeoff|open questions|next action|verification|worktree|branch|head|base)\s*[:：-]/i.test(
      markerCandidate,
    ) || /^(?:结论|当前|下一步|关键发现|实现细节|红灯|提交后|自检证据)[:：]/u.test(markerCandidate);
  return (
    (hasBulletPrefix && isAgentAuthored) ||
    hasProcessStatusPrefix ||
    (isAgentAuthored &&
      (/\b(?:review|merge|merged|pr|commit|worktree|branch|head|base)\b/i.test(markerCandidate) ||
        /(?:持久化|脏标记|放行|未合入|合入|复核结论|不能视为完成|下一轮实现|代码 review)/u.test(
          markerCandidate,
        ) ||
        /(?:thread title|evidence index|dirty\/flush|node_modules|pnpm|tsc|vitest)/i.test(normalizedCandidate)))
  );
}

function buildAutoThreadTitle(thread: Thread, messages: StoredMessage[], prompt?: string): string | null {
  const selected = chooseAutoTitleSource(messages, prompt);
  if (!selected) return null;
  const title = compactThreadTitle(selected);
  if (title) return title;
  return compactThreadTitle(thread.title ?? '') || (thread.id === 'default' ? '大厅' : '未命名对话');
}

async function generateAutoThreadTitle(
  opts: ThreadsRoutesOptions,
  thread: Thread,
  messages: StoredMessage[],
  prompt?: string,
): Promise<string | null> {
  if (opts.autoTitleGenerator) {
    try {
      const generated = await opts.autoTitleGenerator({ thread, messages, prompt });
      const title = generated ? compactGeneratedThreadTitle(generated) : '';
      if (title) return title;
    } catch (err) {
      log.warn({ err, threadId: thread.id }, 'auto title generator failed, falling back to local extraction');
    }
  }
  return buildAutoThreadTitle(thread, messages, prompt);
}

async function refreshThreadTitleIndex(indexBuilder: ThreadIndexBuilder | undefined, threadId: string) {
  try {
    indexBuilder?.markThreadDirty(threadId);
    await indexBuilder?.flushDirtyThreads?.();
  } catch (err) {
    log.warn({ err, threadId }, 'failed to refresh thread evidence index after title update');
  }
}

export const threadsRoutes: FastifyPluginAsync<ThreadsRoutesOptions> = async (app, opts) => {
  const { threadStore, messageStore, taskProgressStore, taskStore } = opts;

  // POST /api/threads - 创建对话
  app.post('/api/threads', async (request, reply) => {
    const parseResult = createThreadSchema.safeParse(request.body);
    if (!parseResult.success) {
      reply.status(400);
      return { error: 'Invalid request body', details: parseResult.error.issues };
    }

    const {
      userId: legacyUserId,
      title,
      projectPath,
      preferredAgents,
      pinned,
      backlogItemId,
      bootcampState,
    } = parseResult.data;
    const userId = resolveUserId(request, { fallbackUserId: legacyUserId });
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required (session cookie or X-Agent-Studio-User header)' };
    }

    const resolvedProjectPath = await resolveCreateThreadProjectPath(projectPath, bootcampState as BootcampStateV1);
    if (!resolvedProjectPath.ok) {
      reply.status(resolvedProjectPath.statusCode);
      return { error: resolvedProjectPath.error };
    }

    let thread: Thread = await threadStore.create(userId, title, resolvedProjectPath.projectPath);

    // F32-b Phase 2: Set preferred agents if provided at creation time
    if (preferredAgents && preferredAgents.length > 0) {
      await threadStore.updatePreferredAgents(thread.id, preferredAgents as AgentId[]);
    }

    // F095 Phase C: Pin thread on creation
    if (pinned) {
      await threadStore.updatePin(thread.id, true);
    }

    // F095 Phase C: Link backlog item on creation (validate existence first)
    if (backlogItemId) {
      if (opts.backlogStore) {
        const item = await opts.backlogStore.get(backlogItemId, userId);
        if (!item) {
          reply.status(400);
          return { error: 'Invalid backlogItemId: backlog item not found or not owned by user' };
        }
      }
      await threadStore.linkBacklogItem(thread.id, backlogItemId);
    }

    // Re-fetch if any post-create mutations applied
    if ((preferredAgents && preferredAgents.length > 0) || pinned || backlogItemId) {
      thread = (await threadStore.get(thread.id)) ?? thread;
    }

    // F087: Set bootcamp state if provided at creation time
    if (bootcampState) {
      await threadStore.updateBootcampState(thread.id, bootcampState as BootcampStateV1);
      thread = (await threadStore.get(thread.id)) ?? thread;
    }

    reply.status(201);
    return sanitizeThreadForResponse(thread, userId);
  });

  // GET /api/threads - 列出用户的对话
  app.get('/api/threads', async (request, reply) => {
    const parseResult = listThreadsSchema.safeParse(request.query);
    if (!parseResult.success) {
      return { threads: [] };
    }

    const {
      projectPath,
      q,
      backlogItemIds,
      hasBacklogItemId: hasBacklogItemIdRaw,
      featureIds,
      deleted: deletedRaw,
      includeConcierge: includeConciergeRaw,
    } = parseResult.data;
    const hasBacklogItemId = parseOptionalBooleanQuery(hasBacklogItemIdRaw);
    const showDeleted = parseOptionalBooleanQuery(deletedRaw);
    const includeConcierge = parseOptionalBooleanQuery(includeConciergeRaw);
    const userId = resolveUserId(request, { defaultUserId: 'default-user' });
    if (!userId) return { threads: [] };

    // F095 Phase D: Return soft-deleted threads when deleted=true
    if (showDeleted) {
      let deletedThreads = (await threadStore.listDeleted(userId)).map((thread) =>
        sanitizeThreadForResponse(thread, userId),
      );
      // F229: Apply the same concierge exclusion to the trash view.
      // Without this, a soft-deleted concierge thread appears in the default trash list;
      // after /api/concierge/thread creates a replacement and the old thread is restored,
      // two live concierge threads can exist for the same user.
      if (!includeConcierge) {
        deletedThreads = deletedThreads.filter((t) => !isConciergeThread(t));
      }
      return { threads: deletedThreads };
    }

    let threads = projectPath ? await threadStore.listByProject(userId, projectPath) : await threadStore.list(userId);
    threads = threads.map((thread) => sanitizeThreadForResponse(thread, userId));

    // F229: Exclude concierge threads from default sidebar listing.
    // createdBy=userId (P1 fix) means threadStore.list(userId) includes concierge threads;
    // threadKind='concierge' is the filter signal at this route layer.
    // includeConcierge=true opt-in exposes them (used by the concierge surface itself).
    if (!includeConcierge) {
      threads = threads.filter((t) => !isConciergeThread(t));
    }

    // F058 Phase G: Match threads by feature IDs in titles
    if (featureIds) {
      const ids = featureIds
        .split(',')
        .map((id) => id.trim().toLowerCase())
        .filter((id) => /^f\d{2,4}$/i.test(id));
      if (ids.length > 50) {
        reply.status(400);
        return { error: 'Too many featureIds (max 50)' };
      }
      if (ids.length > 0) {
        // Build fuzzy regex per feature ID:
        // f066 matches: f066, f66, F 066, feat66, feat 066, feature66, feature 066, etc.
        const patternsByCanonical = new Map<string, RegExp>();
        for (const fid of ids) {
          const num = Number.parseInt(fid.slice(1), 10);
          // (?:f(?:eat(?:ure)?)?) matches: f, feat, feature
          // \s* allows optional space between prefix and number
          // 0* allows optional leading zeros
          // (?!\d) prevents matching f661 when looking for f66
          patternsByCanonical.set(fid.toUpperCase(), new RegExp(`(?:f(?:eat(?:ure)?)?)\\s*0*${num}(?!\\d)`, 'i'));
        }
        const threadsByFeature: Record<
          string,
          Array<{ id: string; title: string | null; lastActiveAt: number; participants: AgentId[] }>
        > = {};
        for (const thread of threads) {
          const title = thread.title ?? '';
          for (const [canonical, pattern] of patternsByCanonical) {
            if (pattern.test(title)) {
              const arr = threadsByFeature[canonical] ?? [];
              arr.push({
                id: thread.id,
                title: thread.title,
                lastActiveAt: thread.lastActiveAt,
                participants: thread.participants,
              });
              threadsByFeature[canonical] = arr;
            }
          }
        }
        return { threadsByFeature };
      }
    }

    const requestedBacklogIds = backlogItemIds
      ? new Set(
          backlogItemIds
            .split(',')
            .map((id) => id.trim())
            .filter((id) => id.length > 0),
        )
      : null;

    if (requestedBacklogIds && requestedBacklogIds.size > 50) {
      reply.status(400);
      return { error: 'Too many backlogItemIds (max 50)' };
    }

    if (requestedBacklogIds && requestedBacklogIds.size > 0) {
      threads = threads.filter((thread) => {
        const linkedBacklogId = thread.backlogItemId;
        return !!linkedBacklogId && requestedBacklogIds.has(linkedBacklogId);
      });
    } else if (hasBacklogItemId === true) {
      threads = threads.filter((thread) => !!thread.backlogItemId);
    }

    if (q) {
      const needle = q.toLowerCase();
      threads = threads.filter((thread) => {
        const title = (thread.title ?? '').toLowerCase();
        const fallback = (thread.id === 'default' ? '大厅' : '未命名对话').toLowerCase();
        const project = (thread.projectPath ?? '').toLowerCase();
        return title.includes(needle) || fallback.includes(needle) || project.includes(needle) || thread.id === q;
      });
    }

    // F069: Hydrate unread summaries from read state store
    if (opts.readStateStore && messageStore && threads.length > 0) {
      const summaries = await opts.readStateStore.getUnreadSummaries(
        userId,
        threads.map((t) => t.id),
        messageStore,
      );
      const summaryMap = new Map(summaries.map((s) => [s.threadId, s]));
      return {
        threads: threads.map((t) => {
          const s = summaryMap.get(t.id);
          return { ...t, unreadCount: s?.unreadCount ?? 0, hasUserMention: s?.hasUserMention ?? false };
        }),
      };
    }

    return { threads };
  });

  // GET /api/threads/:id - 获取对话详情
  app.get('/api/threads/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const thread = await threadStore.get(id);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }
    const userId = resolveUserId(request, { defaultUserId: 'default-user' }) ?? 'default-user';
    return sanitizeThreadForResponse(thread, userId);
  });

  // POST /api/threads/:id/auto-title - Generate an editable title candidate from thread content.
  app.post('/api/threads/:id/auto-title', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parseResult = autoTitleSchema.safeParse(request.body ?? {});
    if (!parseResult.success) {
      reply.status(400);
      return { error: 'Invalid request body', details: parseResult.error.issues };
    }

    const thread = await threadStore.get(id);
    if (!thread || thread.deletedAt) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    const userId = resolveStrictUserId(request);
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    if (thread.createdBy !== userId) {
      reply.status(403);
      return { error: 'Access denied' };
    }

    if (!messageStore) {
      reply.status(501);
      return { error: 'Message store not available' };
    }

    const messages = prepareAutoTitleMessages(await collectAllThreadMessages(messageStore, id, userId));
    if (messages.length === 0) {
      reply.status(400);
      return { error: 'Thread has no messages to summarize' };
    }

    const title = await generateAutoThreadTitle(opts, thread, messages, parseResult.data.prompt);
    if (!title) {
      reply.status(400);
      return { error: 'Thread has no messages to summarize' };
    }

    return { title };
  });

  // PATCH /api/threads/:id - 更新标题/置顶/收藏
  app.patch('/api/threads/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parseResult = updateThreadSchema.safeParse(request.body);
    if (!parseResult.success) {
      reply.status(400);
      return { error: 'Invalid request body', details: parseResult.error.issues };
    }

    const thread = await threadStore.get(id);
    if (!thread || thread.deletedAt) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    const {
      title,
      pinned,
      favorited,
      thinkingMode,
      preferredAgents,
      routingPolicy,
      voiceMode,
      bootcampState,
      bubbleThinking,
      bubbleCli,
      preferredWorkspaceMode,
      labels,
    } = parseResult.data;
    if (title !== undefined) {
      await threadStore.updateTitle(id, title);
      await refreshThreadTitleIndex(opts.indexBuilder, id);
    }
    if (pinned !== undefined) await threadStore.updatePin(id, pinned);
    if (favorited !== undefined) await threadStore.updateFavorite(id, favorited);
    if (thinkingMode !== undefined) await threadStore.updateThinkingMode(id, thinkingMode);
    if (preferredAgents !== undefined) await threadStore.updatePreferredAgents(id, preferredAgents as AgentId[]);
    if (routingPolicy !== undefined) {
      await threadStore.updateRoutingPolicy(id, routingPolicy as ThreadRoutingPolicyV1 | null);
    }
    if (voiceMode !== undefined) await threadStore.updateVoiceMode(id, voiceMode);
    if (bootcampState !== undefined) {
      await threadStore.updateBootcampState(id, bootcampState as BootcampStateV1 | null);
    }
    if (bubbleThinking !== undefined) await threadStore.updateBubbleDisplay(id, 'bubbleThinking', bubbleThinking);
    if (bubbleCli !== undefined) await threadStore.updateBubbleDisplay(id, 'bubbleCli', bubbleCli);
    if (preferredWorkspaceMode !== undefined) {
      await threadStore.updatePreferredWorkspaceMode(id, preferredWorkspaceMode);
    }
    if (labels !== undefined) {
      if (labels.length > 0 && opts.labelStore) {
        const userId = resolveUserId(request) ?? 'default-user';
        const userLabels = await opts.labelStore.list(userId);
        const validIds = new Set(userLabels.map((l) => l.id));
        const invalid = labels.filter((lid) => !validIds.has(lid));
        if (invalid.length > 0) {
          reply.status(400);
          return { error: 'Invalid label IDs', invalidIds: invalid };
        }
      }
      await threadStore.updateLabels(id, labels);
    }

    const updated = await threadStore.get(id);
    if (!updated) {
      reply.status(404);
      return { error: 'Thread not found' };
    }
    const patchUserId = resolveUserId(request, { defaultUserId: 'default-user' }) ?? 'default-user';
    return sanitizeThreadForResponse(updated, patchUserId);
  });

  // DELETE /api/threads/:id - 删除对话 (with cascade delete)
  app.delete('/api/threads/:id', async (request, reply) => {
    const { id } = request.params as { id: string };

    // Protect active invocations from deletion (#35)
    // Atomic: guardDelete checks has() + marks "deleting" in one synchronous tick.
    // While guard is held, start() returns pre-aborted controller for this thread.
    const guard = opts.invocationTracker?.guardDelete(id);
    // Also check multi-mention dispatches (P1-2: they run outside InvocationTracker)
    const hasMMDispatches = getMultiMentionOrchestrator().hasActiveDispatches(id);
    if ((guard && !guard.acquired) || hasMMDispatches) {
      if (guard?.acquired) guard.release(); // Release tracker guard if we're blocking on MM
      reply.status(409);
      return {
        error: 'Agent 正在工作中',
        detail: '请等待 Agent 完成当前任务后再删除对话',
        code: 'ACTIVE_INVOCATION',
      };
    }

    try {
      const thread = await threadStore.get(id);

      // F095 Phase G + F192 livefix: Protect system threads from casual deletion.
      // Covers both IM Hub (connectorHubState) and eval domain (systemKind) threads.
      // Requires explicit ?force=true query param to proceed.
      if (thread?.connectorHubState || thread?.systemKind) {
        const { force } = request.query as { force?: string };
        if (force !== 'true') {
          reply.status(403);
          return {
            error: 'System thread protected',
            detail: '系统级 thread 需要确认才能删除',
            code: 'SYSTEM_THREAD_PROTECTED',
          };
        }
      }

      // F095 Phase D: Soft-delete instead of hard delete — data preserved for trash bin
      const deleted = await threadStore.softDelete(id);
      if (!deleted) {
        reply.status(400);
        return { error: 'Cannot delete this thread' };
      }

      // B-4: Cascade delete guide session to prevent stale sessions on deleted threads
      void opts.guideSessionStore?.delete(id).catch(() => {});

      // I-2: Audit thread deletion for traceability (best-effort, don't block response)
      const userId = resolveUserId(request, {});
      void getEventAuditLog()
        .append({
          threadId: id,
          type: AuditEventTypes.THREAD_DELETED,
          data: {
            deletedBy: userId ?? 'unknown',
            threadTitle: thread?.title ?? null,
            projectPath: thread?.projectPath ?? null,
            softDelete: true,
          },
        })
        .catch((err) => {
          log.warn({ err, threadId: id }, 'Audit log warning');
        });

      reply.status(204);
      return;
    } finally {
      guard?.release();
    }
  });

  // F095 Phase D: POST /api/threads/:id/restore — restore a soft-deleted thread
  app.post<{ Params: { id: string } }>('/api/threads/:id/restore', async (request, reply) => {
    const { id } = request.params;
    const thread = await threadStore.get(id);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    if (isConciergeThread(thread)) {
      reply.status(400);
      return {
        error: 'Concierge threads cannot be restored through the generic trash endpoint; use /api/concierge/thread',
      };
    }

    const restored = await threadStore.restore(id);
    if (!restored) {
      reply.status(400);
      return { error: 'Thread is not deleted' };
    }

    const updated = await threadStore.get(id);
    if (!updated) return { error: 'Thread not found after restore' };
    const restoreUserId = resolveUserId(request, { defaultUserId: 'default-user' }) ?? 'default-user';
    return sanitizeThreadForResponse(updated, restoreUserId);
  });

  // F045: GET /api/threads/:threadId/task-progress — task progress snapshot for page refresh persistence
  app.get<{ Params: { threadId: string } }>('/api/threads/:threadId/task-progress', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    const { threadId } = request.params;
    const thread = await threadStore.get(threadId);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    if (thread.createdBy !== userId && thread.createdBy !== 'system') {
      reply.status(403);
      return { error: 'Access denied' };
    }

    const snapshot = taskProgressStore ? await taskProgressStore.getThreadSnapshots(threadId) : {};
    return { threadId, taskProgress: snapshot };
  });

  // F232: GET /api/threads/:threadId/artifacts — aggregate thread products (rich blocks + PR tasks + file ledger)
  app.get<{ Params: { threadId: string } }>('/api/threads/:threadId/artifacts', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    const { threadId } = request.params;
    const thread = await threadStore.get(threadId);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    if (thread.createdBy !== userId && thread.createdBy !== 'system') {
      reply.status(403);
      return { error: 'Access denied' };
    }

    // P1 fix (砚砚 review): 分页扫全量消息，getByThread 默认 limit=50 会吞掉 >50 条 thread 的早期产物
    const messages = messageStore ? await collectAllThreadMessages(messageStore, threadId, userId) : [];
    const allTasks = taskStore ? await taskStore.listByThread(threadId) : [];
    // F232 P1 (cloud review): system thread（createdBy='system'，shared default thread）任何认证用户
    // 都通过上面的 access guard，但 PR tracking task 带注册者 userId（user-specific）。必须按 userId 过滤，
    // 否则 shared system thread 上 Alice 会看到 Bob 的 PR titles/refs。messages 已由
    // collectAllThreadMessages(userId) scoped；ledger 是 thread 级产物记录（updatedBy=agent/'user'，非
    // user 私有数据），无需过滤。
    const prTasks = allTasks.filter((t) => t.kind === 'pr_tracking' && t.userId === userId);
    const mem = await threadStore.getThreadMemory(threadId);
    // P1 fix (砚砚 review): ledger 含 file/plan/feature-doc 文档产物（F148 类型），不止 file；都映射为面板 file 类，不静默丢
    const fileLedger = (mem?.recentArtifacts ?? []).filter(
      (a) => a.type === 'file' || a.type === 'plan' || a.type === 'feature-doc',
    );
    const artifacts = aggregateThreadArtifacts({ messages, prTasks, fileLedger });
    return { threadId, artifacts };
  });

  // F232 Phase B: GET /api/artifacts — global artifact aggregation across all user threads (AC-B1, AC-B2).
  // Iterates all threads calling aggregateThreadArtifacts() per thread (reuses Phase A pipeline).
  app.get('/api/artifacts', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    const userThreads = await threadStore.list(userId);

    // Parallel aggregation across all threads (AC-B2: reuse pipeline)
    const perThread = await Promise.all(
      userThreads.map(async (thread) => {
        const messages = messageStore ? await collectAllThreadMessages(messageStore, thread.id, userId) : [];
        const allTasks = taskStore ? await taskStore.listByThread(thread.id) : [];
        const prTasks = allTasks.filter((t) => t.kind === 'pr_tracking' && t.userId === userId);
        const mem = await threadStore.getThreadMemory(thread.id);
        const fileLedger = (mem?.recentArtifacts ?? []).filter(
          (a) => a.type === 'file' || a.type === 'plan' || a.type === 'feature-doc',
        );
        const artifacts = aggregateThreadArtifacts({ messages, prTasks, fileLedger });
        return artifacts.map((a) => ({
          ...a,
          threadId: thread.id,
          threadTitle: thread.title ?? thread.id,
        }));
      }),
    );

    // Flatten + sort descending by createdAt
    let all = perThread.flat().sort((a, b) => b.createdAt - a.createdAt);

    // F232 Phase B: server-side query param filtering (AC-B1)
    const { type, agent, q } = request.query as { type?: string; agent?: string; q?: string };
    if (type) {
      all = all.filter((a) => a.type === type);
    }
    if (agent) {
      // Normalize null agentId → '—' sentinel (same as client-side extractAgentChips)
      all = all.filter((a) => (a.agentId ?? '—') === agent);
    }
    if (q) {
      // Normalize: Fastify may expose duplicate ?q= as array; take first element
      const qStr = Array.isArray(q) ? q[0] : q;
      if (typeof qStr === 'string') {
        const lower = qStr.toLowerCase();
        all = all.filter((a) => a.name && a.name.toLowerCase().includes(lower));
      }
    }

    return { artifacts: all, total: all.length };
  });

  // F35: PATCH /api/threads/:id/reveal — reveal all whispers in a thread
  app.patch<{ Params: { id: string } }>('/api/threads/:id/reveal', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    const { id } = request.params;
    const thread = await threadStore.get(id);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    // Default thread is system-owned; allow any authenticated user to reveal.
    if (thread.createdBy !== userId && thread.createdBy !== 'system') {
      reply.status(403);
      return { error: 'Only the thread owner can reveal whispers' };
    }

    if (!messageStore) {
      reply.status(501);
      return { error: 'Message store not available' };
    }

    const revealed = await messageStore.revealWhispers(id, userId);
    return { revealed };
  });

  // F072: POST /api/threads/read/mark-all — mark all threads as read
  app.post('/api/threads/read/mark-all', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    if (!opts.readStateStore || !messageStore) {
      reply.status(501);
      return { error: 'Read state store or message store not available' };
    }

    const threads = await threadStore.list(userId);
    let advancedCount = 0;

    for (const thread of threads) {
      const messages = await messageStore.getByThread(thread.id);
      if (messages.length === 0) continue;
      const latestId = messages[messages.length - 1]?.id;
      const advanced = await opts.readStateStore.ack(userId, thread.id, latestId);
      if (advanced) advancedCount++;
    }

    return { advancedCount, totalThreads: threads.length };
  });

  // F069: PATCH /api/threads/:id/read — mark thread as read up to messageId
  const readAckSchema = z.object({
    upToMessageId: z.string().min(1).max(100),
  });

  app.patch<{ Params: { id: string } }>('/api/threads/:id/read', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    if (!opts.readStateStore) {
      reply.status(501);
      return { error: 'Read state store not available' };
    }

    const { id } = request.params;
    const thread = await threadStore.get(id);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    const parseResult = readAckSchema.safeParse(request.body);
    if (!parseResult.success) {
      reply.status(400);
      return { error: 'Invalid request body', details: parseResult.error.issues };
    }

    // P1-3: Validate upToMessageId belongs to this thread
    if (messageStore) {
      const msg = await messageStore.getById(parseResult.data.upToMessageId);
      if (!msg || msg.threadId !== id) {
        reply.status(400);
        return { error: 'upToMessageId does not belong to this thread' };
      }
    }

    const advanced = await opts.readStateStore.ack(userId, id, parseResult.data.upToMessageId);
    return { advanced };
  });

  // F069-R5: POST /api/threads/:id/read/latest — ack to latest real message server-side.
  // Eliminates frontend timing races: the server finds the latest message and acks it
  // in one atomic operation, so the client never needs to guess which ID to send.
  app.post<{ Params: { id: string } }>('/api/threads/:id/read/latest', async (request, reply) => {
    const userId = resolveUserId(request, {});
    if (!userId) {
      reply.status(401);
      return { error: 'Identity required' };
    }

    if (!opts.readStateStore) {
      reply.status(501);
      return { error: 'Read state store not available' };
    }

    if (!messageStore) {
      reply.status(501);
      return { error: 'Message store not available' };
    }

    const { id } = request.params;
    const thread = await threadStore.get(id);
    if (!thread) {
      reply.status(404);
      return { error: 'Thread not found' };
    }

    const messages = await messageStore.getByThread(id, 1);
    if (messages.length === 0) {
      return { advanced: false, reason: 'no messages' };
    }

    const latestId = messages[messages.length - 1]?.id;
    const advanced = await opts.readStateStore.ack(userId, id, latestId);
    return { advanced, messageId: latestId };
  });
};
