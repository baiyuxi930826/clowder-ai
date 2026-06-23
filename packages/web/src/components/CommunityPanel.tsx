'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CommunityPanelFilters, TIME_RANGES } from '@/components/CommunityPanelFilters';
import { PR_ICON, TYPE_ICONS } from '@/components/community-panel-icons';
import {
  CommunityStatusPill,
  displayCommunityTitle,
  nextOwnerLabel,
  nextOwnerTone,
  projectionStateLabel,
  projectionStateTone,
} from '@/components/community-panel-status';
import { DirectionCard, type DirectionCardProps } from '@/components/DirectionCard';
import { pushThreadRouteWithHistory } from '@/components/ThreadSidebar/thread-navigation';

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  return `${Math.floor(diff / 86_400_000)}天前`;
}

interface CommunityIssueItem {
  id: string;
  repo: string;
  issueNumber: number;
  issueType: string;
  title: string;
  state: string;
  replyState: string;
  projectionState?: string;
  nextOwner?: string;
  closureWaiver?: { reason?: string; actor?: string; evidence?: string } | null;
  consensusState?: string;
  assignedThreadId: string | null;
  assignedCatId: string | null;
  directionCard: { entries: Array<Record<string, unknown>>; consensus?: Record<string, unknown> } | null;
  updatedAt: number;
}

interface PrBoardItem {
  taskId: string;
  threadId?: string | null;
  title: string;
  status: string;
  group: string;
  projectionState?: string;
  nextOwner?: string;
  closureWaiver?: { reason?: string; actor?: string; evidence?: string } | null;
  prNumber?: number | null;
  ownerCatId?: string | null;
  author?: string;
  replyState?: string;
  updatedAt: number;
}

interface BoardData {
  repo: string;
  issues: CommunityIssueItem[];
  prItems: PrBoardItem[];
}

interface CommunityRepoCatalogResponse {
  repos?: string[];
  defaultRepo?: string | null;
}

const ISSUE_SECTIONS = [
  { key: 'unreplied', label: '未回复' },
  { key: 'discussing', label: '讨论中' },
  { key: 'pending-decision', label: '待决策' },
  { key: 'accepted', label: '已接受' },
  { key: 'declined', label: '已拒绝' },
  { key: 'closed', label: '已关闭' },
] as const;

const PR_SECTIONS = [
  { key: 'unreplied', label: 'PR 未回复' },
  { key: 'replied', label: 'PR 已回复' },
  { key: 'has-new-activity', label: '有新动态' },
  { key: 'merged', label: '已合入' },
  { key: 'closed', label: '已关闭' },
] as const;

const ISSUE_STATE_COLORS: Record<string, string> = {
  unreplied: 'text-cafe-accent',
  discussing: 'text-cafe-crosspost',
  'pending-decision': 'text-conn-amber-text',
  accepted: 'text-conn-green-text',
  declined: 'text-cafe-muted',
  closed: 'text-gray-400',
};

const PR_GROUP_COLORS: Record<string, string> = {
  unreplied: 'text-cafe-accent',
  replied: 'text-conn-green-text',
  'has-new-activity': 'text-conn-amber-text',
  merged: 'text-conn-green-text',
  closed: 'text-gray-400',
};

const AUTO_REFRESH_MS = 5 * 60 * 1000;

const PROJECTION_ISSUE_STATE_MAP: Record<string, string> = {
  new: 'unreplied',
  triaged: 'discussing',
  routed: 'discussing',
  in_progress: 'discussing',
  awaiting_external: 'discussing',
  needs_info: 'discussing',
  fixed: 'closed',
  reported: 'closed',
  closed: 'closed',
  declined: 'declined',
};

const PROJECTION_OVERRIDE_STATES = new Set([
  'routed',
  'in_progress',
  'awaiting_external',
  'needs_info',
  'fixed',
  'reported',
  'closed',
  'declined',
]);

async function readResponseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body?.error === 'string' && body.error.trim()) return body.error.trim();
  } catch {
    /* fall back to status text */
  }
  return `${fallback} (${response.status})`;
}

function isProjectionOnlyIssue(item: Pick<CommunityIssueItem, 'id' | 'repo' | 'issueNumber' | 'title'>): boolean {
  return item.id === `issue:${item.repo}#${item.issueNumber}` && item.title.trim().length === 0;
}

function issueDisplayState(
  item: Pick<CommunityIssueItem, 'id' | 'repo' | 'issueNumber' | 'title' | 'state' | 'projectionState'>,
): string {
  if (!item.projectionState) return item.state;
  if (item.projectionState === 'triaged' && item.state === 'pending-decision') return item.state;
  if (!PROJECTION_OVERRIDE_STATES.has(item.projectionState)) return item.state;
  return PROJECTION_ISSUE_STATE_MAP[item.projectionState] ?? item.state;
}

function SectionHeader({
  label,
  count,
  color,
  collapsed,
  onToggle,
}: {
  label: string;
  count: number;
  color: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-cafe-surface-elevated/50 transition-colors"
    >
      <span className={`text-xs font-semibold ${color}`}>{label}</span>
      <span className="text-micro text-cafe-muted bg-cafe-surface-elevated rounded-full px-1.5 py-0.5">{count}</span>
      <span className="ml-auto text-micro text-cafe-muted">{collapsed ? '▸' : '▾'}</span>
    </button>
  );
}

function IssueRow({
  item,
  expanded,
  onNavigate,
  onDispatch,
  onToggleExpand,
  onResolve,
}: {
  item: CommunityIssueItem;
  expanded: boolean;
  onNavigate: (threadId: string) => void;
  onDispatch: (issueId: string) => void;
  onToggleExpand: (issueId: string) => void;
  onResolve: (
    issueId: string,
    decision: 'accepted' | 'declined',
    opts?: {
      catId?: string;
      routeRecommendation?: { kind: string; threadId?: string };
    },
  ) => Promise<void>;
}) {
  const projectionOnly = isProjectionOnlyIssue(item);
  const displayState = issueDisplayState(item);
  const color = ISSUE_STATE_COLORS[displayState] ?? 'text-cafe-muted';
  const icon = TYPE_ICONS[item.issueType] ?? TYPE_ICONS.question;
  const { text: displayTitle, isPlaceholder } = displayCommunityTitle('issue', item.title);
  const projectionLabel = projectionStateLabel(item.projectionState);
  const nextOwner = nextOwnerLabel(item.nextOwner);
  const hasDirectionCard =
    displayState === 'pending-decision' &&
    item.directionCard?.entries?.some((e: Record<string, unknown>) => e.authoredByRole === 'narrator');
  const handleClick = () => {
    if (hasDirectionCard) {
      onToggleExpand(item.id);
    } else if (item.assignedThreadId) {
      onNavigate(item.assignedThreadId);
    }
  };
  return (
    <>
      <div
        data-testid={`issue-row-${item.id}`}
        onClick={handleClick}
        className={`flex items-center gap-2 px-3 py-1.5 hover:bg-cafe-surface-elevated/30 text-xs transition-colors ${
          expanded ? 'bg-cafe-surface-elevated/50 border-l-2 border-l-cafe-accent' : ''
        } ${item.assignedThreadId || hasDirectionCard ? 'cursor-pointer' : 'cursor-default opacity-70'}`}
      >
        <span className={color}>{icon}</span>
        <a
          href={`https://github.com/${item.repo}/issues/${item.issueNumber}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-cafe-muted text-micro hover:text-cafe-accent hover:underline"
        >
          #{item.issueNumber}
        </a>
        <div className="min-w-0 flex-1">
          <span data-testid={`issue-title-${item.id}`} className="block truncate text-cafe-secondary">
            {displayTitle}
          </span>
          {(isPlaceholder || projectionLabel || nextOwner || item.closureWaiver) && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              {isPlaceholder && (
                <CommunityStatusPill
                  testId={`issue-projection-only-${item.id}`}
                  label="projection-only"
                  tone="bg-cafe-surface-elevated text-cafe-muted"
                />
              )}
              {projectionLabel && (
                <CommunityStatusPill
                  testId={`issue-projection-state-${item.id}`}
                  label={projectionLabel}
                  tone={projectionStateTone(item.projectionState)}
                />
              )}
              {nextOwner && (
                <CommunityStatusPill
                  testId={`issue-next-owner-${item.id}`}
                  label={nextOwner}
                  tone={nextOwnerTone(item.nextOwner)}
                />
              )}
              {item.closureWaiver && (
                <CommunityStatusPill label="免回报关闭" tone="bg-cafe-surface-elevated text-cafe-muted" />
              )}
            </div>
          )}
        </div>
        {item.assignedCatId && <span className="text-micro text-cafe-accent/60">{item.assignedCatId}</span>}
        <span className="text-micro text-cafe-muted">{relativeTime(item.updatedAt)}</span>
        {displayState === 'unreplied' && !projectionOnly && (
          <button
            type="button"
            data-testid={`dispatch-btn-${item.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onDispatch(item.id);
            }}
            className="text-xs text-cafe-crosspost bg-cafe-crosspost/10 px-1.5 py-0.5 rounded hover:bg-cafe-crosspost/20 transition-colors"
          >
            发送给系统猫
          </button>
        )}
        {item.replyState === 'unreplied' && displayState !== 'unreplied' && (
          <span className="text-xs text-cafe-accent bg-cafe-accent/10 px-1 rounded">未回复</span>
        )}
      </div>
      {expanded && hasDirectionCard && item.directionCard && (
        <DirectionCard
          issueId={item.id}
          directionCard={item.directionCard as unknown as DirectionCardProps['directionCard']}
          onResolve={(issueId, decision, opts) =>
            onResolve(issueId, decision, {
              ...opts,
              catId: item.assignedCatId ?? undefined,
            })
          }
        />
      )}
    </>
  );
}

function PrRow({
  item,
  repo,
  onNavigate,
}: {
  item: PrBoardItem;
  repo: string;
  onNavigate: (threadId: string) => void;
}) {
  const color = PR_GROUP_COLORS[item.group] ?? 'text-cafe-muted';
  const { text: displayTitle, isPlaceholder } = displayCommunityTitle('pr', item.title);
  const projectionLabel = projectionStateLabel(item.projectionState);
  const nextOwner = nextOwnerLabel(item.nextOwner);
  const handleClick = () => {
    if (item.threadId) onNavigate(item.threadId);
  };
  return (
    <div
      data-testid={`pr-row-${item.taskId}`}
      onClick={handleClick}
      className={`flex items-center gap-2 px-3 py-1.5 hover:bg-cafe-surface-elevated/30 text-xs ${item.threadId ? 'cursor-pointer' : 'cursor-default opacity-70'}`}
    >
      <span className={color}>{PR_ICON}</span>
      {item.prNumber != null && (
        <a
          href={`https://github.com/${repo}/pull/${item.prNumber}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-cafe-muted text-micro hover:text-cafe-accent hover:underline"
        >
          #{item.prNumber}
        </a>
      )}
      <div className="min-w-0 flex-1">
        <span data-testid={`pr-title-${item.taskId}`} className="block truncate text-cafe-secondary">
          {displayTitle}
        </span>
        {(isPlaceholder || projectionLabel || nextOwner || item.closureWaiver) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            {isPlaceholder && (
              <CommunityStatusPill
                testId={`pr-projection-only-${item.taskId}`}
                label="projection-only"
                tone="bg-cafe-surface-elevated text-cafe-muted"
              />
            )}
            {projectionLabel && (
              <CommunityStatusPill
                testId={`pr-projection-state-${item.taskId}`}
                label={projectionLabel}
                tone={projectionStateTone(item.projectionState)}
              />
            )}
            {nextOwner && (
              <CommunityStatusPill
                testId={`pr-next-owner-${item.taskId}`}
                label={nextOwner}
                tone={nextOwnerTone(item.nextOwner)}
              />
            )}
            {item.closureWaiver && (
              <CommunityStatusPill label="免回报关闭" tone="bg-cafe-surface-elevated text-cafe-muted" />
            )}
          </div>
        )}
      </div>
      {item.author && <span className="text-micro text-cafe-muted">@{item.author}</span>}
      {item.ownerCatId && <span className="text-micro text-cafe-accent/60">{item.ownerCatId}</span>}
      <span className="text-micro text-cafe-muted">{relativeTime(item.updatedAt)}</span>
    </div>
  );
}

export function CommunityPanel({ threadId }: { threadId?: string }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [draftRepo, setDraftRepo] = useState('');
  const [activeRepo, setActiveRepo] = useState('');
  const [collapsedIssues, setCollapsedIssues] = useState<Record<string, boolean>>({
    accepted: true,
    declined: true,
  });
  const [collapsedPrs, setCollapsedPrs] = useState<Record<string, boolean>>({
    merged: true,
    closed: true,
  });
  const [stateFilter, setStateFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [timeRange, setTimeRange] = useState('all');
  const [repos, setRepos] = useState<string[]>([]);
  const [expandedIssue, setExpandedIssue] = useState<string | null>(null);
  const activeRepoRef = useRef('');

  useEffect(() => {
    activeRepoRef.current = activeRepo;
  }, [activeRepo]);

  const requestBoard = useCallback(async (selectedRepo: string) => {
    try {
      const res = await fetch(`/api/community-board?repo=${encodeURIComponent(selectedRepo)}`);
      if (res.ok) {
        setBoard(await res.json());
        setError(null);
        setLastSyncedAt(Date.now());
      } else {
        setError(await readResponseError(res, '社区看板加载失败'));
      }
    } catch {
      setError('社区看板刷新失败，保留上次数据。');
    }
  }, []);

  const fetchBoard = useCallback(
    async (repoOverride?: string) => {
      const selectedRepo = (repoOverride ?? activeRepoRef.current).trim();
      if (!selectedRepo) return;
      setLoading(true);
      try {
        await requestBoard(selectedRepo);
      } finally {
        setLoading(false);
      }
    },
    [requestBoard],
  );

  const commitDraftRepo = useCallback(() => {
    const selectedRepo = draftRepo.trim();
    if (!selectedRepo) return null;
    setDraftRepo(selectedRepo);
    activeRepoRef.current = selectedRepo;
    setActiveRepo((currentRepo) => (currentRepo === selectedRepo ? currentRepo : selectedRepo));
    return selectedRepo;
  }, [draftRepo]);

  const handleRepoCommit = useCallback(() => {
    const selectedRepo = commitDraftRepo();
    if (!selectedRepo) return;
    void fetchBoard(selectedRepo);
  }, [commitDraftRepo, fetchBoard]);

  const handleSync = useCallback(async () => {
    const selectedRepo = commitDraftRepo();
    if (!selectedRepo) return;
    setLoading(true);
    try {
      const responses = await Promise.all([
        fetch(`/api/community-issues/sync?repo=${encodeURIComponent(selectedRepo)}`, { method: 'POST' }),
        fetch(`/api/community-issues/sync-prs?repo=${encodeURIComponent(selectedRepo)}`, { method: 'POST' }),
      ]);
      const failures = await Promise.all(
        responses.map(async (response, index) => {
          if (response.ok) return null;
          const fallback = index === 0 ? 'Issue 同步失败' : 'PR 同步失败';
          return readResponseError(response, fallback);
        }),
      );
      const messages = failures.filter((message): message is string => Boolean(message));
      if (messages.length > 0) {
        setError(messages.join('；'));
        return;
      }
      await requestBoard(selectedRepo);
    } catch {
      setError('社区同步失败，保留上次数据。');
    } finally {
      setLoading(false);
    }
  }, [commitDraftRepo, requestBoard]);

  useEffect(() => {
    void fetchBoard();
    const timer = setInterval(() => {
      void fetchBoard();
    }, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [fetchBoard]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/community-repos')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CommunityRepoCatalogResponse | null) => {
        if (cancelled) return;
        const defaultRepo = data?.defaultRepo?.trim() ?? '';
        const suggestedRepos = (data?.repos ?? []).map((entry) => entry.trim()).filter(Boolean);
        const nextRepos = [...new Set([defaultRepo, ...suggestedRepos].filter(Boolean))];
        const nextActiveRepo = defaultRepo || nextRepos[0] || '';
        const hasCommittedRepo = Boolean(activeRepoRef.current.trim());
        setRepos(nextRepos);
        setDraftRepo((currentRepo) => currentRepo || nextActiveRepo);
        if (!hasCommittedRepo) {
          setActiveRepo((currentRepo) => currentRepo || nextActiveRepo);
          activeRepoRef.current = nextActiveRepo;
          void fetchBoard(nextActiveRepo);
        }
      })
      .catch(() => {
        if (!cancelled) setError('仓库列表加载失败，请手动输入 owner/repo。');
      });
    return () => {
      cancelled = true;
    };
  }, [fetchBoard]);

  const dispatchIssue = useCallback(
    async (issueId: string) => {
      try {
        const res = await fetch(`/api/community-issues/${issueId}/dispatch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId }),
        });
        if (res.ok) fetchBoard();
      } catch {
        /* ignore */
      }
    },
    [fetchBoard, threadId],
  );

  const navigateToThread = useCallback((threadId: string) => {
    pushThreadRouteWithHistory(threadId, window);
  }, []);

  const toggleExpand = useCallback((issueId: string) => {
    setExpandedIssue((prev) => (prev === issueId ? null : issueId));
  }, []);

  const resolveIssue = useCallback(
    async (
      issueId: string,
      decision: 'accepted' | 'declined',
      opts?: {
        catId?: string;
        routeRecommendation?: { kind: string; threadId?: string };
      },
    ) => {
      try {
        const res = await fetch(`/api/community-issues/${issueId}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            catId: opts?.catId,
            routeRecommendation: opts?.routeRecommendation,
          }),
        });
        if (res.ok) {
          setExpandedIssue(null);
          fetchBoard();
        }
      } catch {
        /* network error */
      }
    },
    [fetchBoard],
  );

  const filteredIssues = (board?.issues ?? []).filter((i) => {
    if (stateFilter !== 'all' && issueDisplayState(i) !== stateFilter) return false;
    if (catFilter !== 'all' && i.assignedCatId !== catFilter) return false;
    if (timeRange !== 'all' && TIME_RANGES[timeRange]) {
      if (i.updatedAt < Date.now() - TIME_RANGES[timeRange]) return false;
    }
    return true;
  });
  const issuesByState = (state: string) => filteredIssues.filter((i) => issueDisplayState(i) === state);

  const uniqueCats = [...new Set((board?.issues ?? []).map((i) => i.assignedCatId).filter(Boolean) as string[])];

  const prsByGroup = (group: string) => board?.prItems.filter((p) => p.group === group) ?? [];

  const summaryUnreplied = issuesByState('unreplied').length;
  const summaryPendingDecision = issuesByState('pending-decision').length;
  const summaryPrActivity = prsByGroup('has-new-activity').length;

  return (
    <div className="flex flex-col h-full min-h-0">
      <CommunityPanelFilters
        repos={repos}
        repo={draftRepo}
        onRepoChange={setDraftRepo}
        onRepoCommit={handleRepoCommit}
        stateFilter={stateFilter}
        onStateFilterChange={setStateFilter}
        catFilter={catFilter}
        onCatFilterChange={setCatFilter}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        uniqueCats={uniqueCats}
        loading={loading}
        onSync={handleSync}
      />

      {/* Stats */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-micro text-cafe-muted border-b border-cafe-subtle/20">
        <span data-testid="community-summary-unreplied">待回复 {summaryUnreplied}</span>
        <span data-testid="community-summary-pending-decision">待决策 {summaryPendingDecision}</span>
        <span data-testid="community-summary-pr-activity">PR 新动态 {summaryPrActivity}</span>
        {lastSyncedAt && <span data-testid="community-last-sync">最近更新 {relativeTime(lastSyncedAt)}</span>}
        {loading && <span className="text-cafe-crosspost">同步中...</span>}
      </div>
      {error && (
        <div
          data-testid="community-error-banner"
          className="border-b border-cafe-subtle/20 bg-conn-red-bg px-3 py-2 text-xs text-conn-red-text"
        >
          {error}
        </div>
      )}

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {!board && !loading ? (
          <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
            <h3 className="text-sm font-semibold text-cafe-secondary mb-1">社区管理看板</h3>
            <p className="text-xs text-cafe-muted leading-relaxed">
              输入或选择仓库地址后点击同步，查看社区 issue 和 PR 状态。
            </p>
          </div>
        ) : (
          <>
            {/* Issues */}
            <div className="border-b border-cafe-subtle/20">
              <div className="px-3 py-1.5 text-micro font-bold text-cafe-muted uppercase tracking-wider">Issues</div>
              {ISSUE_SECTIONS.map((sec) => {
                const items = issuesByState(sec.key);
                const isCollapsed = collapsedIssues[sec.key] ?? false;
                return (
                  <div key={sec.key}>
                    <SectionHeader
                      label={sec.label}
                      count={items.length}
                      color={ISSUE_STATE_COLORS[sec.key] ?? 'text-cafe-muted'}
                      collapsed={isCollapsed}
                      onToggle={() => setCollapsedIssues((p) => ({ ...p, [sec.key]: !p[sec.key] }))}
                    />
                    {!isCollapsed &&
                      items.map((item) => (
                        <IssueRow
                          key={item.id}
                          item={item}
                          expanded={expandedIssue === item.id}
                          onNavigate={navigateToThread}
                          onDispatch={dispatchIssue}
                          onToggleExpand={toggleExpand}
                          onResolve={resolveIssue}
                        />
                      ))}
                  </div>
                );
              })}
            </div>

            {/* PRs */}
            <div>
              <div className="px-3 py-1.5 text-micro font-bold text-cafe-muted uppercase tracking-wider">
                Pull Requests
              </div>
              {PR_SECTIONS.map((sec) => {
                const items = prsByGroup(sec.key);
                const isCollapsed = collapsedPrs[sec.key] ?? false;
                return (
                  <div key={sec.key}>
                    <SectionHeader
                      label={sec.label}
                      count={items.length}
                      color={PR_GROUP_COLORS[sec.key] ?? 'text-cafe-muted'}
                      collapsed={isCollapsed}
                      onToggle={() => setCollapsedPrs((p) => ({ ...p, [sec.key]: !p[sec.key] }))}
                    />
                    {!isCollapsed &&
                      items.map((item) => (
                        <PrRow
                          key={item.taskId}
                          item={item}
                          repo={board?.repo ?? activeRepo}
                          onNavigate={navigateToThread}
                        />
                      ))}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
