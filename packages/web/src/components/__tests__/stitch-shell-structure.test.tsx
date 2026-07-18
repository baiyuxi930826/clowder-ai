import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/thread/mission-01',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/useIsDesktop', () => ({ useIsDesktop: () => true }));
vi.mock('@/stores/sidebarStore', () => ({
  initSidebarWidth: () => {},
  useSidebarStore: () => ({
    isOpen: true,
    width: 280,
    close: () => {},
    handleResize: () => {},
    resetWidth: () => {},
  }),
}));
vi.mock('../ActivityBar', () => ({ ActivityBar: () => <nav data-testid="stitch-activity-rail" /> }));
vi.mock('../ThreadSidebar', () => ({
  ThreadSidebar: ({ className }: { className?: string }) => (
    <aside data-testid="stitch-mission-sidebar" className={className} />
  ),
}));
vi.mock('../workspace/FloatingPresentationSurfaceHost', () => ({ FloatingPresentationSurfaceHost: () => null }));
vi.mock('../concierge/ConciergeHost', () => ({ ConciergeHost: () => null }));

import { AppShell } from '../AppShell';

describe('Stitch Mission Console shell', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  it('uses the approved rail, mission sidebar, and workspace structure instead of the legacy flex shell', () => {
    React.act(() => {
      root.render(
        <AppShell>
          <main data-testid="workspace-content">workspace</main>
        </AppShell>,
      );
    });

    expect(container.querySelector('[data-studio-layout="stitch"]')).toBeTruthy();
    expect(container.querySelector('[data-design-generation="workbench-2026"]')).toBeTruthy();
    expect(container.querySelector('[data-studio-sidebar-width="compact"]')).toBeTruthy();
    expect(container.querySelector('[data-sidebar-visible="true"]')).toBeTruthy();
    expect(container.querySelector('[data-studio-region="activity-rail"]')).toBeTruthy();
    const missionSidebar = container.querySelector('[data-studio-region="mission-sidebar"]');
    expect(missionSidebar).toBeTruthy();
    expect(missionSidebar?.className).toContain('flex');
    expect(missionSidebar?.className).toContain('items-stretch');
    expect(container.querySelector('[data-studio-region="workspace"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="stitch-mission-sidebar"]')?.className).toContain('flex-1');
    expect(container.querySelector('[role="separator"][aria-label="左侧对话栏分隔条"]')).toBeTruthy();
  });
});
