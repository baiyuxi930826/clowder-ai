import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => vi.fn());

vi.mock('@/components/ThreadSidebar/thread-navigation', () => ({
  pushThreadRouteWithHistory: vi.fn(),
}));

vi.mock('@/stores/chatStore', () => ({
  useChatStore: (selector: (s: Record<string, unknown>) => unknown) => selector({}),
}));

import { CommunityPanel } from '@/components/CommunityPanel';

const FIVE_PASS = [
  { id: 'Q1', result: 'PASS' },
  { id: 'Q2', result: 'PASS' },
  { id: 'Q3', result: 'PASS' },
  { id: 'Q4', result: 'PASS' },
  { id: 'Q5', result: 'PASS' },
] as const;

const MOCK_BOARD = {
  repo: 'test/repo',
  issues: [
    {
      id: 'iss-unassigned',
      repo: 'test/repo',
      issueNumber: 50,
      issueType: 'feature',
      title: 'Add dark mode',
      state: 'unreplied',
      replyState: 'unreplied',
      assignedThreadId: null,
      assignedCatId: null,
      updatedAt: Date.now(),
    },
    {
      id: 'iss-assigned',
      repo: 'test/repo',
      issueNumber: 42,
      issueType: 'bug',
      title: 'Fix login',
      state: 'discussing',
      replyState: 'replied',
      assignedThreadId: 'thread-abc',
      assignedCatId: 'opus',
      updatedAt: Date.now(),
    },
  ],
  prItems: [],
};

describe('CommunityPanel dispatch (B5)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => MOCK_BOARD,
      } as Response;
    });
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    vi.restoreAllMocks();
  });

  it('shows dispatch button only for unreplied issues', async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const dispatchBtns = container.querySelectorAll('[data-testid^="dispatch-btn-"]');
    expect(dispatchBtns.length).toBe(1);
    expect(dispatchBtns[0].getAttribute('data-testid')).toBe('dispatch-btn-iss-unassigned');
  });

  it('clicking dispatch button calls POST /api/community-issues/:id/dispatch', async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    fetchSpy.mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      if (String(url).includes('/dispatch')) {
        return {
          ok: true,
          json: async () => ({ ...MOCK_BOARD.issues[0], state: 'discussing' }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => MOCK_BOARD,
      } as Response;
    });

    const btn = container.querySelector('[data-testid="dispatch-btn-iss-unassigned"]') as HTMLButtonElement;
    await React.act(async () => {
      btn.click();
    });

    const dispatchCall = fetchSpy.mock.calls.find(
      (c: unknown[]) => typeof c[0] === 'string' && c[0].includes('/dispatch'),
    );
    expect(dispatchCall).toBeTruthy();
    expect(dispatchCall![0]).toContain('/api/community-issues/iss-unassigned/dispatch');
    expect((dispatchCall![1] as RequestInit)?.method).toBe('POST');
  });

  it('clicking accept routes /resolve with the assigned catId', async () => {
    fetchSpy.mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      if (String(url).includes('/resolve')) {
        return {
          ok: true,
          json: async () => ({ ok: true }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          repo: 'test/repo',
          issues: [
            {
              id: 'iss-pending',
              repo: 'test/repo',
              issueNumber: 51,
              issueType: 'feature',
              title: 'Add keyboard shortcuts',
              state: 'pending-decision',
              replyState: 'replied',
              assignedThreadId: 'thread-review',
              assignedCatId: 'opus',
              directionCard: {
                entries: [
                  {
                    catId: 'narrator-cat',
                    verdict: 'WELCOME',
                    questions: FIVE_PASS,
                    authoredByRole: 'narrator',
                    routeRecommendation: { kind: 'existing-thread', threadId: 'thread-community-ops' },
                  },
                ],
              },
              updatedAt: Date.now(),
            },
          ],
          prItems: [],
        }),
      } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const issueRow = container.querySelector('[data-testid="issue-row-iss-pending"]') as HTMLElement;
    expect(issueRow).toBeTruthy();

    await React.act(async () => {
      issueRow.click();
      await new Promise((r) => setTimeout(r, 10));
    });

    const acceptButton = container.querySelector('[data-testid="btn-accept-iss-pending"]') as HTMLButtonElement;
    expect(acceptButton).toBeTruthy();

    await React.act(async () => {
      acceptButton.click();
      await new Promise((r) => setTimeout(r, 10));
    });

    const resolveCall = fetchSpy.mock.calls.find(
      (c: unknown[]) => typeof c[0] === 'string' && c[0].includes('/api/community-issues/iss-pending/resolve'),
    );
    expect(resolveCall).toBeTruthy();
    expect((resolveCall![1] as RequestInit)?.method).toBe('POST');
    expect(JSON.parse(String((resolveCall![1] as RequestInit)?.body))).toEqual({
      decision: 'accepted',
      catId: 'opus',
      routeRecommendation: { kind: 'existing-thread', threadId: 'thread-community-ops' },
    });
  });
});
