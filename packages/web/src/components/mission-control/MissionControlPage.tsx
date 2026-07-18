'use client';

import type {
  AgentId,
  BacklogItem,
  ExternalProject,
  MissionHubSelfClaimScope,
  ThreadPhase,
} from '@agent-studio/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useExternalProjectStore } from '@/stores/externalProjectStore';
import { useMissionControlStore } from '@/stores/missionControlStore';
import { apiFetch } from '@/utils/api-client';
import { StudioStateSurface } from '../StudioStateSurface';
import { DependencyGraphTab } from './DependencyGraphTab';
import { ExternalProjectTab } from './ExternalProjectTab';
import { extractFeatureId } from './FeatureBirdEyePanel';
import { FeatureRowList } from './FeatureRowList';
import { ImportProjectModal } from './ImportProjectModal';
import { QuickCreateForm } from './QuickCreateForm';
import { SuggestionDrawer } from './SuggestionDrawer';
import { ThreadSituationPanel } from './ThreadSituationPanel';
import { WorkflowSopPanel } from './WorkflowSopPanel';

interface BacklogListResponse {
  items?: BacklogItem[];
}

interface SelfClaimPolicyResponse {
  scopes?: Record<string, MissionHubSelfClaimScope>;
}

interface ThreadSituationSummary {
  id: string;
  title?: string;
  lastActiveAt: number;
  participants: AgentId[];
  backlogItemId?: string;
}

interface ThreadListResponse {
  threads?: ThreadSituationSummary[];
}

type SelfClaimPolicyBlocker = 'once' | 'thread' | null;

const CONTENT_SURFACE_CLASS = 'studio-page-surface px-5 py-6 md:px-9 md:py-8';

function detectSelfClaimPolicyBlocker(rawError: string): SelfClaimPolicyBlocker {
  if (rawError.includes('Self-claim once policy already consumed')) return 'once';
  if (rawError.includes('Self-claim thread policy blocked')) return 'thread';
  return null;
}

function formatMissionHubError(rawError: string): string {
  const blocker = detectSelfClaimPolicyBlocker(rawError);
  if (blocker === 'once') {
    return 'Self-claim 被 once 策略阻断：该角色的自领额度已用完。';
  }
  if (blocker === 'thread') {
    return 'Self-claim 被 thread 策略阻断：该角色已有 active lease 线程，请先释放或回收。';
  }
  return rawError;
}

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Request failed: ${response.status}`;
  } catch {
    return `Request failed: ${response.status}`;
  }
}

export function MissionControlPage() {
  const threadSituationRequestSeq = useRef(0);
  const [selfClaimScopes, setSelfClaimScopes] = useState<Record<string, MissionHubSelfClaimScope>>({});
  const [selfClaimPolicyBlocker, setSelfClaimPolicyBlocker] = useState<SelfClaimPolicyBlocker>(null);
  const [threadsByBacklogId, setThreadsByBacklogId] = useState<Record<string, ThreadSituationSummary>>({});
  const [threadCountByFeature, setThreadCountByFeature] = useState<Record<string, number>>({});
  const [threadsByFeatureId, setThreadsByFeatureId] = useState<Record<string, ThreadSituationSummary[]>>({});
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<'suggestion' | 'sop' | 'threads'>('suggestion');
  const {
    items,
    loading,
    submitting,
    selectedItemId,
    selectedPhase,
    error,
    setItems,
    setLoading,
    setSubmitting,
    setSelectedItemId,
    setSelectedPhase,
    setError,
  } = useMissionControlStore();

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch('/api/backlog/items');
      if (!response.ok) throw new Error(await parseError(response));
      const body = (await response.json()) as BacklogListResponse;
      setItems(body.items ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载 backlog 失败');
    } finally {
      setLoading(false);
    }
  }, [setError, setItems, setLoading]);

  const loadSelfClaimScopes = useCallback(async () => {
    try {
      const response = await apiFetch('/api/backlog/self-claim-policy');
      if (!response.ok) throw new Error(await parseError(response));
      const body = (await response.json()) as SelfClaimPolicyResponse;
      setSelfClaimScopes(body.scopes ?? {});
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载 self-claim policy 失败');
    }
  }, [setError]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  useEffect(() => {
    void loadSelfClaimScopes();
  }, [loadSelfClaimScopes]);

  useEffect(() => {
    if (items.length === 0) {
      if (selectedItemId) setSelectedItemId(null);
      return;
    }
    if (!selectedItemId || !items.some((item) => item.id === selectedItemId)) {
      setSelectedItemId(items[0].id);
    }
  }, [items, selectedItemId, setSelectedItemId]);

  const selectedItem = useMemo(() => items.find((item) => item.id === selectedItemId) ?? null, [items, selectedItemId]);

  const dispatchedItems = useMemo(() => items.filter((item) => item.status === 'dispatched'), [items]);
  const dispatchedBacklogIds = useMemo(() => dispatchedItems.map((item) => item.id), [dispatchedItems]);

  /** F058 Phase G: unique feature IDs from all items for thread title search */
  const uniqueFeatureIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of items) {
      const fid = extractFeatureId(item.tags);
      if (fid !== 'Untagged') ids.add(fid);
    }
    return [...ids];
  }, [items]);

  const loadThreadSituations = useCallback(async (backlogItemIds: string[]) => {
    const requestSeq = ++threadSituationRequestSeq.current;
    if (backlogItemIds.length === 0) {
      setThreadsByBacklogId({});
      setThreadsLoading(false);
      return;
    }

    setThreadsLoading(true);
    try {
      const response = await apiFetch(`/api/threads?backlogItemIds=${encodeURIComponent(backlogItemIds.join(','))}`);
      if (!response.ok) throw new Error(await parseError(response));
      const body = (await response.json()) as ThreadListResponse;
      const backlogItemIdSet = new Set(backlogItemIds);
      const next: Record<string, ThreadSituationSummary> = {};
      for (const thread of body.threads ?? []) {
        if (!thread.backlogItemId || !backlogItemIdSet.has(thread.backlogItemId)) continue;
        next[thread.backlogItemId] = thread;
      }
      if (requestSeq !== threadSituationRequestSeq.current) return;
      setThreadsByBacklogId(next);
    } catch {
      if (requestSeq !== threadSituationRequestSeq.current) return;
      setThreadsByBacklogId({});
    } finally {
      if (requestSeq !== threadSituationRequestSeq.current) return;
      setThreadsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadThreadSituations(dispatchedBacklogIds);
  }, [dispatchedBacklogIds, loadThreadSituations]);

  /** F058 Phase G: Fetch thread counts by feature ID from title matching (chunked to respect 50-ID limit) */
  useEffect(() => {
    if (uniqueFeatureIds.length === 0) {
      setThreadCountByFeature({});
      setThreadsByFeatureId({});
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const CHUNK_SIZE = 50;
        const mergedCounts: Record<string, number> = {};
        const mergedThreads: Record<string, ThreadSituationSummary[]> = {};
        for (let i = 0; i < uniqueFeatureIds.length; i += CHUNK_SIZE) {
          if (controller.signal.aborted) return;
          const chunk = uniqueFeatureIds.slice(i, i + CHUNK_SIZE);
          const response = await apiFetch(`/api/threads?featureIds=${encodeURIComponent(chunk.join(','))}`, {
            signal: controller.signal,
          });
          if (!response.ok || controller.signal.aborted) return;
          const body = (await response.json()) as { threadsByFeature?: Record<string, ThreadSituationSummary[]> };
          for (const [fid, threads] of Object.entries(body.threadsByFeature ?? {})) {
            mergedCounts[fid] = (mergedCounts[fid] ?? 0) + threads.length;
            mergedThreads[fid] = [...(mergedThreads[fid] ?? []), ...threads];
          }
        }
        if (!controller.signal.aborted) {
          setThreadCountByFeature(mergedCounts);
          setThreadsByFeatureId(mergedThreads);
        }
      } catch {
        // ignore abort / network errors
      }
    })();
    return () => controller.abort();
  }, [uniqueFeatureIds]);

  const withSubmitGuard = useCallback(
    async (task: () => Promise<void>) => {
      setSubmitting(true);
      setSelfClaimPolicyBlocker(null);
      setError(null);
      try {
        await task();
      } catch (submitError) {
        const rawError = submitError instanceof Error ? submitError.message : '请求失败';
        setSelfClaimPolicyBlocker(detectSelfClaimPolicyBlocker(rawError));
        setError(formatMissionHubError(rawError));
      } finally {
        setSubmitting(false);
      }
    },
    [setError, setSubmitting],
  );

  const handleCreate = useCallback(
    async (payload: { title: string; summary: string; priority: BacklogItem['priority']; tags: string[] }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch('/api/backlog/items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error(await parseError(response));
        const created = (await response.json()) as BacklogItem;
        setSelectedItemId(created.id);
        await loadItems();
      }),
    [loadItems, setSelectedItemId, withSubmitGuard],
  );

  const handleSuggest = useCallback(
    async (payload: { itemId: string; agentId: string; why: string; plan: string; requestedPhase: ThreadPhase }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/suggest-claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: payload.agentId,
            why: payload.why,
            plan: payload.plan,
            requestedPhase: payload.requestedPhase,
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleApprove = useCallback(
    async (payload: { itemId: string; threadPhase: ThreadPhase }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/decide-claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: 'approve',
            threadPhase: payload.threadPhase,
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleReject = useCallback(
    async (payload: { itemId: string; note?: string }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/decide-claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: 'reject',
            ...(payload.note ? { note: payload.note } : {}),
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleSelfClaim = useCallback(
    async (payload: { itemId: string; agentId: string; why: string; plan: string; requestedPhase: ThreadPhase }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/self-claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: payload.agentId,
            why: payload.why,
            plan: payload.plan,
            requestedPhase: payload.requestedPhase,
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleAcquireLease = useCallback(
    async (payload: { itemId: string; agentId: string; ttlMs?: number }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/lease/acquire`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: payload.agentId,
            ...(payload.ttlMs ? { ttlMs: payload.ttlMs } : {}),
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleHeartbeatLease = useCallback(
    async (payload: { itemId: string; agentId: string; ttlMs?: number }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/lease/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: payload.agentId,
            ...(payload.ttlMs ? { ttlMs: payload.ttlMs } : {}),
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleReleaseLease = useCallback(
    async (payload: { itemId: string; agentId?: string }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/lease/release`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(payload.agentId ? { agentId: payload.agentId } : {}),
          }),
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleReclaimLease = useCallback(
    async (payload: { itemId: string }) =>
      withSubmitGuard(async () => {
        const response = await apiFetch(`/api/backlog/items/${encodeURIComponent(payload.itemId)}/lease/reclaim`, {
          method: 'POST',
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  const handleImportFromDocs = useCallback(
    async () =>
      withSubmitGuard(async () => {
        const response = await apiFetch('/api/backlog/import-active-features', {
          method: 'POST',
        });
        if (!response.ok) throw new Error(await parseError(response));
        await loadItems();
      }),
    [loadItems, withSubmitGuard],
  );

  // Status summary counts
  const pendingCount = useMemo(
    () => items.filter((i) => i.status === 'suggested' || i.status === 'approved').length,
    [items],
  );
  const activeCount = useMemo(() => items.filter((i) => i.status === 'dispatched').length, [items]);
  const doneCount = useMemo(() => items.filter((i) => i.status === 'done').length, [items]);

  // Tab state (string allows project IDs as tab values)
  const [activeTab, setActiveTab] = useState<string>('features');
  const [showImportModal, setShowImportModal] = useState(false);
  const { projects, setProjects, setActiveProjectId } = useExternalProjectStore();

  const loadExternalProjects = useCallback(async () => {
    try {
      const res = await apiFetch('/api/external-projects');
      if (res.ok) {
        const body = (await res.json()) as { projects: ExternalProject[] };
        setProjects(body.projects);
      }
    } catch {
      /* ignore */
    }
  }, [setProjects]);

  useEffect(() => {
    void loadExternalProjects();
  }, [loadExternalProjects]);

  // Sync active project
  const activeProject = useMemo(() => projects.find((p) => p.id === activeTab) ?? null, [projects, activeTab]);
  useEffect(() => {
    setActiveProjectId(activeProject?.id ?? null);
  }, [activeProject, setActiveProjectId]);

  return (
    <div className="flex min-h-full bg-[var(--console-app-surface)]">
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className={`${CONTENT_SURFACE_CLASS} flex min-h-full flex-col`} data-testid="mission-content-surface">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-bold text-studio">Mission Hub</h1>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleImportFromDocs()}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--console-card-bg)] px-3 py-1.5 text-xs font-medium text-studio-secondary shadow-[0_1px_3px_rgba(43,33,26,0.06)] transition-colors hover:bg-[var(--console-hover-bg)] disabled:opacity-40"
                data-testid="mc-import-docs"
              >
                导入 Backlog
              </button>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--console-card-bg)] px-3 py-1.5 text-xs font-medium text-studio-secondary shadow-[0_1px_3px_rgba(43,33,26,0.06)] transition-colors hover:bg-[var(--console-hover-bg)]"
                data-testid="mc-import-project"
              >
                + 导入项目
              </button>
            </div>
          </header>

          {showImportModal && (
            <ImportProjectModal
              onClose={() => setShowImportModal(false)}
              onImported={() => void loadExternalProjects()}
            />
          )}

          <div className="mt-4 flex console-divider-b">
            <button
              type="button"
              onClick={() => setActiveTab('features')}
              className={`px-5 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === 'features'
                  ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                  : 'text-studio-muted hover:text-studio-secondary hover:bg-[var(--console-hover-bg)]'
              }`}
              data-testid="mc-tab-features"
            >
              功能列表
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('dependencies')}
              className={`px-5 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === 'dependencies'
                  ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                  : 'text-studio-muted hover:text-studio-secondary hover:bg-[var(--console-hover-bg)]'
              }`}
              data-testid="mc-tab-dependencies"
            >
              依赖全景
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveTab(p.id)}
                className={`px-5 py-2.5 text-sm font-semibold transition-colors ${
                  activeTab === p.id
                    ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                    : 'text-studio-muted hover:bg-[var(--console-hover-bg)]'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-5 console-divider-b py-2.5">
            <StatusDot
              color="bg-studio-status-degraded"
              label={`${pendingCount} 待审批`}
              textColor="text-[var(--semantic-warning-text)]"
            />
            <StatusDot
              color="bg-studio-status-active"
              label={`${activeCount} 执行中`}
              textColor="text-[var(--semantic-info-text)]"
            />
            <StatusDot
              color="bg-studio-status-healthy"
              label={`${doneCount} 已完成`}
              textColor="text-[var(--semantic-success-text)]"
            />
          </div>

          {error && items.length > 0 && (
            <div
              className="mt-3 rounded-xl border border-conn-red-ring bg-conn-red-bg px-3 py-2 text-xs text-[var(--semantic-error-text)]"
              data-testid="mc-error"
              role="alert"
            >
              {error}
            </div>
          )}

          <div className="min-h-0 flex-1 pt-4">
            {loading && items.length === 0 ? (
              <div>
                <span className="sr-only">加载 backlog 中...</span>
                <StudioStateSurface
                  state="loading"
                  title="正在加载任务台"
                  description="正在同步 Backlog、执行线程和审批状态。"
                />
              </div>
            ) : error && items.length === 0 ? (
              <div data-testid="mc-error" role="alert">
                <StudioStateSurface
                  state="error"
                  title="任务台暂时不可用"
                  description={error}
                  action={
                    <button type="button" onClick={() => void loadItems()}>
                      重新加载
                    </button>
                  }
                />
              </div>
            ) : activeProject ? (
              <ExternalProjectTab project={activeProject} />
            ) : activeTab === 'features' ? (
              <div className="grid min-h-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
                <div className="space-y-4">
                  <QuickCreateForm disabled={submitting} onCreate={handleCreate} />
                  <FeatureRowList
                    items={items}
                    threadsByBacklogId={threadsByBacklogId}
                    threadCountByFeature={threadCountByFeature}
                    threadsByFeatureId={threadsByFeatureId}
                    selectedItemId={selectedItemId}
                    onSelectItem={setSelectedItemId}
                  />
                </div>

                <div className="flex min-h-0 flex-col">
                  <div className="flex console-divider-b">
                    <button
                      type="button"
                      className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                        rightPanelTab === 'suggestion'
                          ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                          : 'text-studio-muted hover:bg-[var(--console-hover-bg)]'
                      }`}
                      onClick={() => setRightPanelTab('suggestion')}
                      data-testid="mc-right-tab-suggestion"
                    >
                      建议详情
                    </button>
                    <button
                      type="button"
                      className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                        rightPanelTab === 'sop'
                          ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                          : 'text-studio-muted hover:bg-[var(--console-hover-bg)]'
                      }`}
                      onClick={() => setRightPanelTab('sop')}
                      data-testid="mc-right-tab-sop"
                    >
                      SOP
                    </button>
                    <button
                      type="button"
                      className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                        rightPanelTab === 'threads'
                          ? 'rounded-lg bg-[var(--console-active-bg)] text-studio'
                          : 'text-studio-muted hover:bg-[var(--console-hover-bg)]'
                      }`}
                      onClick={() => setRightPanelTab('threads')}
                      data-testid="mc-right-tab-threads"
                    >
                      线程态势
                    </button>
                  </div>
                  <div className="flex-1 overflow-auto">
                    {rightPanelTab === 'suggestion' && (
                      <SuggestionDrawer
                        item={selectedItem}
                        submitting={submitting}
                        selectedPhase={selectedPhase}
                        selfClaimScopes={selfClaimScopes}
                        selfClaimPolicyBlocker={selfClaimPolicyBlocker}
                        onChangePhase={setSelectedPhase}
                        onSuggest={handleSuggest}
                        onApprove={handleApprove}
                        onReject={handleReject}
                        onSelfClaim={handleSelfClaim}
                        onAcquireLease={handleAcquireLease}
                        onHeartbeatLease={handleHeartbeatLease}
                        onReleaseLease={handleReleaseLease}
                        onReclaimLease={handleReclaimLease}
                      />
                    )}
                    {rightPanelTab === 'sop' && <WorkflowSopPanel backlogItemId={selectedItemId} />}
                    {rightPanelTab === 'threads' && (
                      <ThreadSituationPanel
                        dispatchedItems={dispatchedItems}
                        loading={threadsLoading}
                        threadsByBacklogId={threadsByBacklogId}
                        threadsByFeatureId={threadsByFeatureId}
                      />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <DependencyGraphTab items={items} />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function StatusDot({ color, label, textColor }: { color: string; label: string; textColor: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${color}`} />
      <span className={`text-xs font-medium ${textColor}`}>{label}</span>
    </span>
  );
}
