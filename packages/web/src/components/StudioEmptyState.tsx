import type { ReactNode } from 'react';
import { StudioStateSurface } from './StudioStateSurface';

interface StudioEmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function StudioEmptyState({ title, description, action, children, className }: StudioEmptyStateProps) {
  return (
    <StudioStateSurface
      state="empty"
      title={title}
      description={description}
      action={action}
      className={className}
    >
      {children}
    </StudioStateSurface>
  );
}
