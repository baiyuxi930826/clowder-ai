import type { ReactNode } from 'react';

export type StudioSurfaceState = 'loading' | 'empty' | 'error';

interface StudioStateSurfaceProps {
  readonly state: StudioSurfaceState;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function StudioStateSurface({
  state,
  title,
  description,
  action,
  children,
  className,
}: StudioStateSurfaceProps) {
  return (
    <section
      data-state={state}
      className={`studio-state-surface studio-state-${state}${className ? ` ${className}` : ''}`}
      aria-live={state === 'loading' ? 'polite' : undefined}
      role={state === 'error' ? 'alert' : undefined}
    >
      <div className="studio-state-mark" aria-hidden="true">
        {state === 'loading' ? <span className="studio-state-spinner" /> : state === 'error' ? '!' : '+'}
      </div>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-studio">{title}</h2>
        {description && (
          <p className="mt-1 break-words text-sm leading-6 text-studio-secondary [overflow-wrap:anywhere]">
            {description}
          </p>
        )}
        {children && <div className="mt-4">{children}</div>}
        {action && <div className="studio-state-action mt-5">{action}</div>}
      </div>
    </section>
  );
}
