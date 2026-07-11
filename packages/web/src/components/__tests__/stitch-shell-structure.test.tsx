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
vi.mock('../ThreadSidebar', () => ({ ThreadSidebar: () => <aside data-testid="stitch-mission-sidebar" /> }));
vi.mock('../workspace/FloatingPresentationSurfaceHost', () => ({ FloatingPresentationSurfaceHost: () => null }));
vi.mock('../concierge/ConciergeHost', () => ({ ConciergeHost: () => null }));
vi.mock('../workspace/ResizeHandle', () => ({ ResizeHandle: () => null }));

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
    expect(container.querySelector('[data-studio-region="mission-sidebar"]')).toBeTruthy();
    expect(container.querySelector('[data-studio-region="workspace"]')).toBeTruthy();
  });
});
