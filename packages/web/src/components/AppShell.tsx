'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useLayoutEffect } from 'react';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { initSidebarWidth, useSidebarStore } from '@/stores/sidebarStore';
import { ActivityBar } from './ActivityBar';
import { ConciergeHost } from './concierge/ConciergeHost';
import { ThreadSidebar } from './ThreadSidebar';
import { FloatingPresentationSurfaceHost } from './workspace/FloatingPresentationSurfaceHost';
import { ResizeHandle } from './workspace/ResizeHandle';

const CHROMELESS_ROUTES = ['/story-export', '/pixel-brawl', '/showcase'];

const SIDEBAR_HIDDEN_ROUTES = ['/settings', '/marketplace', '/signals', '/memory', '/mission'];

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  return (
    <Suspense fallback={children}>
      <AppShellContent>{children}</AppShellContent>
    </Suspense>
  );
}

function AppShellContent({ children }: AppShellProps) {
  const pathname = usePathname() ?? '/';
  const searchParams = useSearchParams();
  const isExport = searchParams.get('export') === 'true';
  const { isOpen, width, close, handleResize, resetWidth } = useSidebarStore();
  const isDesktop = useIsDesktop();

  useLayoutEffect(() => {
    initSidebarWidth();
  }, []);

  if (isExport || CHROMELESS_ROUTES.some((r) => pathname.startsWith(r))) {
    return <>{children}</>;
  }

  const showSidebar = isOpen && isDesktop && !SIDEBAR_HIDDEN_ROUTES.some((r) => pathname.startsWith(r));

  return (
    <div
      className="console-shell studio-app-frame stitch-console-shell"
      data-studio-layout="stitch"
      data-design-generation="workbench-2026"
      data-studio-sidebar-width="compact"
      data-sidebar-visible={showSidebar ? 'true' : 'false'}
    >
      <div className="stitch-activity-rail" data-studio-region="activity-rail">
        <Suspense fallback={<div className="h-full w-12" aria-hidden="true" />}>
          <ActivityBar />
        </Suspense>
      </div>
      {showSidebar && (
        <section
          className="stitch-mission-sidebar flex items-stretch"
          data-studio-region="mission-sidebar"
          style={{ width }}
        >
          <ThreadSidebar onClose={close} className="h-full min-w-0 flex-1" />
          <ResizeHandle
            direction="horizontal"
            label="左侧对话栏"
            onResize={handleResize}
            onCollapse={close}
            onDoubleClick={resetWidth}
            showLine={false}
          />
        </section>
      )}
      <main className="studio-main-canvas stitch-workspace" data-studio-region="workspace">
        {children}
      </main>
      {/* F226: presentation surface floating window — mounted at AppShell root (outside route
          children) so the float survives both workspace mode-tab switches AND full-page route
          changes (/memory, /settings, /mission-hub). KD-1. */}
      <FloatingPresentationSurfaceHost />
      {/* F229: concierge ball + panel — root-level mount for INV-6 route survival.
          z-30 (ball) < z-[35] (presentation surface). */}
      {!pathname.startsWith('/settings') && <ConciergeHost />}
    </div>
  );
}
