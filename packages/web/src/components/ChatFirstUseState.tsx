import type { ReactNode } from 'react';
import { StudioEmptyState } from './StudioEmptyState';

interface ChatFirstUseStateProps {
  readonly hasAgents: boolean;
  readonly bootcampCount: number;
  readonly onStart: () => void;
  readonly hideAction?: boolean;
  readonly children?: ReactNode;
}

export function ChatFirstUseState({
  hasAgents,
  bootcampCount,
  onStart,
  hideAction = false,
  children,
}: ChatFirstUseStateProps) {
  const title = hasAgents ? '发起第一个协作任务' : '建立你的 Agent 协作台';
  const description = hasAgents
    ? '使用 @成员名 分配任务，工作台会把讨论、执行进度和结果收拢在同一条任务线上。'
    : '先创建第一个能力通道，再把真实任务交给 Agent 团队执行。';
  const actionLabel = hasAgents
    ? bootcampCount > 0
      ? `查看 ${bootcampCount} 个新手工作流`
      : '查看 Agent 新手工作流'
    : '创建第一个能力通道';

  return (
    <StudioEmptyState
      title={title}
      description={description}
      className="mx-auto mt-10"
      action={
        hideAction ? undefined : (
          <button type="button" onClick={onStart} data-testid="empty-state-bootcamp">
            {actionLabel}
          </button>
        )
      }
    >
      {children}
    </StudioEmptyState>
  );
}
