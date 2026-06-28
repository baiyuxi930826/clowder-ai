const PROJECTION_STATE_LABELS: Record<string, string> = {
  new: '新建',
  triaged: '已分诊',
  routed: '已路由',
  in_progress: '处理中',
  awaiting_external: '等外部回复',
  needs_info: '需补信息',
  fixed: '已修复',
  reported: '已回报',
  closed: '已关闭',
  declined: '已拒绝',
};

const PROJECTION_STATE_TONES: Record<string, string> = {
  new: 'bg-cafe-accent/10 text-cafe-accent',
  triaged: 'bg-cafe-crosspost/10 text-cafe-crosspost',
  routed: 'bg-cafe-interactive/10 text-cafe-interactive',
  in_progress: 'bg-cafe-crosspost/10 text-cafe-crosspost',
  awaiting_external: 'bg-conn-amber-bg text-conn-amber-text',
  needs_info: 'bg-conn-amber-bg text-conn-amber-text',
  fixed: 'bg-conn-green-bg text-conn-green-text',
  reported: 'bg-cafe-interactive/10 text-cafe-interactive',
  closed: 'bg-cafe-surface-elevated text-cafe-muted',
  declined: 'bg-cafe-surface-elevated text-cafe-muted',
};

const NEXT_OWNER_LABELS: Record<string, string> = {
  role: '下一棒: 系统猫',
  external_author: '下一棒: 外部作者',
  ci: '下一棒: CI',
  cvo: '下一棒: co-creator',
};

const NEXT_OWNER_TONES: Record<string, string> = {
  role: 'bg-cafe-crosspost/10 text-cafe-crosspost',
  external_author: 'bg-conn-amber-bg text-conn-amber-text',
  ci: 'bg-cafe-interactive/10 text-cafe-interactive',
  cvo: 'bg-cafe-accent/10 text-cafe-accent',
};

function pillClassName(tone: string): string {
  return `inline-flex items-center rounded-full px-1.5 py-0.5 text-micro font-medium ${tone}`;
}

export function projectionStateLabel(state?: string | null): string | null {
  if (!state) return null;
  return PROJECTION_STATE_LABELS[state] ?? state;
}

export function projectionStateTone(state?: string | null): string {
  if (!state) return 'bg-cafe-surface-elevated text-cafe-muted';
  return PROJECTION_STATE_TONES[state] ?? 'bg-cafe-surface-elevated text-cafe-muted';
}

export function nextOwnerLabel(owner?: string | null): string | null {
  if (!owner || owner === 'none') return null;
  return NEXT_OWNER_LABELS[owner] ?? `下一棒: ${owner}`;
}

export function nextOwnerTone(owner?: string | null): string {
  if (!owner) return 'bg-cafe-surface-elevated text-cafe-muted';
  return NEXT_OWNER_TONES[owner] ?? 'bg-cafe-surface-elevated text-cafe-muted';
}

export function displayCommunityTitle(kind: 'issue' | 'pr', title: string | null | undefined): {
  text: string;
  isPlaceholder: boolean;
} {
  const normalized = title?.trim() ?? '';
  if (normalized) return { text: normalized, isPlaceholder: false };
  return {
    text: kind === 'issue' ? '等待 GitHub issue 标题同步' : '等待 GitHub PR 标题同步',
    isPlaceholder: true,
  };
}

export function CommunityStatusPill({
  label,
  tone,
  testId,
}: {
  label: string;
  tone: string;
  testId?: string;
}) {
  return (
    <span data-testid={testId} className={pillClassName(tone)}>
      {label}
    </span>
  );
}
