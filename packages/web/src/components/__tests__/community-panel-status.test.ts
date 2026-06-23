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

describe('CommunityPanel status surfaces', () => {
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
    vi.restoreAllMocks();
  });

  it('renders projection status, next-owner badges, and placeholders for projection-only items', async () => {
    const now = Date.now();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          repo: 'test/repo',
          issues: [
            {
              id: 'issue:test/repo#77',
              repo: 'test/repo',
              issueNumber: 77,
              issueType: 'question',
              title: '',
              state: 'unreplied',
              replyState: 'unreplied',
              projectionState: 'awaiting_external',
              nextOwner: 'external_author',
              assignedThreadId: null,
              assignedCatId: null,
              updatedAt: now,
            },
          ],
          prItems: [
            {
              taskId: 'pr:test/repo#88',
              threadId: null,
              title: '',
              status: 'open',
              group: 'has-new-activity',
              projectionState: 'fixed',
              nextOwner: 'ci',
              prNumber: 88,
              updatedAt: now,
            },
          ],
        }),
      } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    const issueTitle = container.querySelector('[data-testid="issue-title-issue:test/repo#77"]');
    expect(issueTitle?.textContent).toContain('等待 GitHub issue 标题同步');
    expect(container.querySelector('[data-testid="issue-projection-only-issue:test/repo#77"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="issue-projection-state-issue:test/repo#77"]')?.textContent).toContain(
      '等外部回复',
    );
    expect(container.querySelector('[data-testid="issue-next-owner-issue:test/repo#77"]')?.textContent).toContain(
      '下一棒: 外部作者',
    );

    const prTitle = container.querySelector('[data-testid="pr-title-pr:test/repo#88"]');
    expect(prTitle?.textContent).toContain('等待 GitHub PR 标题同步');
    expect(container.querySelector('[data-testid="pr-projection-state-pr:test/repo#88"]')?.textContent).toContain(
      '已修复',
    );
    expect(container.querySelector('[data-testid="pr-next-owner-pr:test/repo#88"]')?.textContent).toContain(
      '下一棒: CI',
    );

    expect(container.querySelector('[data-testid="dispatch-btn-issue:test/repo#77"]')).toBeNull();
    expect(container.querySelector('[data-testid="community-summary-unreplied"]')?.textContent).toContain('待回复 0');
    expect(container.querySelector('[data-testid="community-summary-pr-activity"]')?.textContent).toContain(
      'PR 新动态 1',
    );
  });

  it('uses canonical projection state for legacy-backed post-routing issues without breaking pending decisions', async () => {
    const now = Date.now();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          repo: 'test/repo',
          issues: [
            {
              id: 'issue-legacy-routed',
              repo: 'test/repo',
              issueNumber: 91,
              issueType: 'bug',
              title: 'Wait for reporter reply',
              state: 'accepted',
              replyState: 'unreplied',
              projectionState: 'awaiting_external',
              nextOwner: 'external_author',
              assignedThreadId: 'thread-91',
              assignedCatId: 'codex',
              updatedAt: now,
            },
            {
              id: 'issue-legacy-pending',
              repo: 'test/repo',
              issueNumber: 92,
              issueType: 'question',
              title: 'Need owner decision',
              state: 'pending-decision',
              replyState: 'replied',
              projectionState: 'triaged',
              nextOwner: 'cvo',
              assignedThreadId: 'thread-92',
              assignedCatId: 'codex',
              updatedAt: now,
            },
            {
              id: 'issue-legacy-accepted',
              repo: 'test/repo',
              issueNumber: 93,
              issueType: 'question',
              title: 'Accepted before canonical route event',
              state: 'accepted',
              replyState: 'replied',
              projectionState: 'triaged',
              nextOwner: 'role',
              assignedThreadId: 'thread-93',
              assignedCatId: null,
              updatedAt: now,
            },
            {
              id: 'issue-legacy-declined',
              repo: 'test/repo',
              issueNumber: 94,
              issueType: 'question',
              title: 'Declined before canonical decline event',
              state: 'declined',
              replyState: 'replied',
              projectionState: 'triaged',
              nextOwner: 'cvo',
              assignedThreadId: 'thread-94',
              assignedCatId: null,
              updatedAt: now,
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
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(container.textContent).toMatch(/讨论中\s*1/);
    expect(container.textContent).toMatch(/待决策\s*1/);
    expect(container.textContent).toMatch(/已接受\s*1/);
    expect(container.textContent).toMatch(/已拒绝\s*1/);
    expect(container.querySelector('[data-testid="dispatch-btn-issue-legacy-routed"]')).toBeNull();
  });

  it('keeps accepted and declined legacy decisions visible when projection is still pre-routing', async () => {
    const now = Date.now();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          repo: 'test/repo',
          issues: [
            {
              id: 'issue-legacy-accepted',
              repo: 'test/repo',
              issueNumber: 93,
              issueType: 'feature',
              title: 'Accepted before projector catches up',
              state: 'accepted',
              replyState: 'replied',
              projectionState: 'triaged',
              nextOwner: 'none',
              assignedThreadId: 'thread-93',
              assignedCatId: null,
              updatedAt: now,
            },
            {
              id: 'issue-legacy-declined',
              repo: 'test/repo',
              issueNumber: 94,
              issueType: 'question',
              title: 'Declined before projector catches up',
              state: 'declined',
              replyState: 'replied',
              projectionState: 'triaged',
              nextOwner: 'none',
              assignedThreadId: 'thread-94',
              assignedCatId: null,
              updatedAt: now,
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
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(container.textContent).toMatch(/已接受\s*1/);
    expect(container.textContent).toMatch(/已拒绝\s*1/);
    expect(container.textContent).not.toMatch(/讨论中\s*2/);
    expect(container.querySelector('[data-testid="dispatch-btn-issue-legacy-accepted"]')).toBeNull();
    expect(container.querySelector('[data-testid="dispatch-btn-issue-legacy-declined"]')).toBeNull();
  });

  it('shows sync failures without clearing the last successful refresh marker', async () => {
    const now = Date.now();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/community-repos')) {
          return {
            ok: true,
            json: async () => ({ defaultRepo: 'test/repo', repos: ['test/repo'] }),
          } as Response;
        }
        if (url.includes('/api/community-board')) {
          return {
            ok: true,
            json: async () => ({
              repo: 'test/repo',
              issues: [
                {
                  id: 'iss-1',
                  repo: 'test/repo',
                  issueNumber: 42,
                  issueType: 'bug',
                  title: 'Fix login bug',
                  state: 'discussing',
                  replyState: 'replied',
                  assignedThreadId: 'thread-abc',
                  assignedCatId: 'opus',
                  updatedAt: now,
                },
              ],
              prItems: [],
            }),
          } as Response;
        }
        if (url.includes('/api/community-issues/sync') && init?.method === 'POST') {
          return {
            ok: false,
            status: 503,
            json: async () => ({ error: 'issue sync unavailable' }),
          } as Response;
        }
        if (url.includes('/api/community-issues/sync-prs') && init?.method === 'POST') {
          return {
            ok: true,
            json: async () => ({ ok: true }),
          } as Response;
        }
        throw new Error(`unexpected fetch: ${url}`);
      });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(container.querySelector('[data-testid="community-last-sync"]')?.textContent).toContain('最近更新');

    const syncButton = container.querySelector('[data-testid="community-sync-button"]') as HTMLButtonElement;
    expect(syncButton).toBeTruthy();

    await React.act(async () => {
      syncButton.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(container.querySelector('[data-testid="community-error-banner"]')?.textContent).toContain(
      'issue sync unavailable',
    );
    expect(container.querySelector('[data-testid="community-last-sync"]')?.textContent).toContain('最近更新');
    expect(container.querySelector('[data-testid="issue-row-iss-1"]')).toBeTruthy();

    const syncPosts = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/api/community-issues/sync') && (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(syncPosts.length).toBeGreaterThanOrEqual(1);
  });
});
