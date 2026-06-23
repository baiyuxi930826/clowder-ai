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

const MOCK_BOARD = {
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
      updatedAt: Date.now(),
    },
    {
      id: 'iss-2',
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
      id: 'iss-3',
      repo: 'test/repo',
      issueNumber: 55,
      issueType: 'bug',
      title: 'Crash on startup',
      state: 'accepted',
      replyState: 'replied',
      assignedThreadId: 'thread-xyz',
      assignedCatId: 'codex',
      updatedAt: Date.now(),
    },
  ],
  prItems: [],
};

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('CommunityPanel filtering (C7)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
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

  it('renders state filter dropdown', async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const filter = container.querySelector('[data-testid="issue-state-filter"]') as HTMLSelectElement;
    expect(filter).toBeTruthy();
    expect(filter.value).toBe('all');
  });

  it('filtering by state shows only matching issues', async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const filter = container.querySelector('[data-testid="issue-state-filter"]') as HTMLSelectElement;

    await React.act(async () => {
      filter.value = 'unreplied';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const issueRows = container.querySelectorAll('[data-testid^="issue-row-"]');
    expect(issueRows.length).toBe(1);
    expect(issueRows[0].getAttribute('data-testid')).toBe('issue-row-iss-2');
  });

  it('renders cat filter dropdown', async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const filter = container.querySelector('[data-testid="cat-filter"]') as HTMLSelectElement;
    expect(filter).toBeTruthy();
  });

  it("filtering by cat shows only that cat's issues", async () => {
    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const filter = container.querySelector('[data-testid="cat-filter"]') as HTMLSelectElement;

    await React.act(async () => {
      filter.value = 'opus';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const issueRows = container.querySelectorAll('[data-testid^="issue-row-"]');
    expect(issueRows.length).toBe(1);
    expect(issueRows[0].getAttribute('data-testid')).toBe('issue-row-iss-1');
  });

  it('renders repo as an editable input seeded from /api/community-repos defaultRepo', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'org/bootstrap', repos: ['org/bootstrap', 'org/beta'] }),
        } as Response;
      }
      return { ok: true, json: async () => MOCK_BOARD } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const repoInput = container.querySelector('[data-testid="repo-filter"]') as HTMLInputElement;
    expect(repoInput).toBeTruthy();
    expect(repoInput.tagName).toBe('INPUT');
    expect(repoInput.value).toBe('org/bootstrap');
    const values = Array.from(container.querySelectorAll('#community-repo-suggestions option')).map((o) =>
      o.getAttribute('value'),
    );
    expect(values).toContain('org/bootstrap');
    expect(values).toContain('org/beta');
  });

  it('does not refetch the board while the repo input is only a draft', async () => {
    const fetchMock = vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'org/bootstrap', repos: ['org/bootstrap', 'org/beta'] }),
        } as Response;
      }
      return { ok: true, json: async () => MOCK_BOARD } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    fetchMock.mockClear();

    const repoInput = container.querySelector('[data-testid="repo-filter"]') as HTMLInputElement;
    await React.act(async () => {
      setInputValue(repoInput, 'org/b');
      await new Promise((r) => setTimeout(r, 50));
    });

    const boardCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/community-board'));
    expect(boardCalls).toHaveLength(0);
  });

  it('commits the draft repo on Enter before refetching the board', async () => {
    const fetchMock = vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'org/bootstrap', repos: ['org/bootstrap', 'org/beta'] }),
        } as Response;
      }
      return { ok: true, json: async () => ({ ...MOCK_BOARD, repo: 'org/beta' }) } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    fetchMock.mockClear();

    const repoInput = container.querySelector('[data-testid="repo-filter"]') as HTMLInputElement;
    await React.act(async () => {
      setInputValue(repoInput, 'org/beta');
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/community-board'))).toHaveLength(0);

    await React.act(async () => {
      repoInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
    });

    const boardCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/community-board'));
    expect(boardCalls).toHaveLength(1);
    expect(String(boardCalls[0]?.[0])).toContain('/api/community-board?repo=org%2Fbeta');
  });

  it('syncs the committed draft repo before refreshing the board once', async () => {
    const fetchMock = vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => ({ defaultRepo: 'org/bootstrap', repos: ['org/bootstrap', 'org/beta'] }),
        } as Response;
      }
      if (String(url).includes('/api/community-board')) {
        return { ok: true, json: async () => ({ ...MOCK_BOARD, repo: 'org/beta' }) } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    fetchMock.mockClear();

    const repoInput = container.querySelector('[data-testid="repo-filter"]') as HTMLInputElement;
    const syncButton = container.querySelector('[data-testid="community-sync-button"]') as HTMLButtonElement;

    await React.act(async () => {
      setInputValue(repoInput, 'org/beta');
      await new Promise((r) => setTimeout(r, 10));
    });

    await React.act(async () => {
      syncButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
    });

    const requestUrls = fetchMock.mock.calls.map(([url]) => String(url));
    const boardCalls = requestUrls.filter((url) => url.includes('/api/community-board'));

    expect(boardCalls).toHaveLength(1);
    expect(boardCalls[0]).toContain('/api/community-board?repo=org%2Fbeta');
    expect(requestUrls.slice(0, 2)).toEqual([
      '/api/community-issues/sync?repo=org%2Fbeta',
      '/api/community-issues/sync-prs?repo=org%2Fbeta',
    ]);
    expect(requestUrls.at(-1)).toBe('/api/community-board?repo=org%2Fbeta');
  });

  it('keeps the committed repo after the catalog resolves late', async () => {
    vi.useFakeTimers();
    const repoCatalog = createDeferred<{ defaultRepo: string; repos: string[] }>();
    const fetchMock = vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return {
          ok: true,
          json: async () => repoCatalog.promise,
        } as Response;
      }
      if (String(url).includes('/api/community-board')) {
        return { ok: true, json: async () => ({ ...MOCK_BOARD, repo: 'org/beta' }) } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    });

    try {
      await React.act(async () => {
        root.render(React.createElement(CommunityPanel));
        await flushMicrotasks();
      });

      const repoInput = container.querySelector('[data-testid="repo-filter"]') as HTMLInputElement;

      await React.act(async () => {
        setInputValue(repoInput, 'org/beta');
        await flushMicrotasks();
      });

      await React.act(async () => {
        repoInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await flushMicrotasks();
      });

      await React.act(async () => {
        repoCatalog.resolve({ defaultRepo: 'org/bootstrap', repos: ['org/bootstrap', 'org/beta'] });
        await flushMicrotasks();
      });

      await React.act(async () => {
        vi.advanceTimersByTime(5 * 60 * 1000);
        await flushMicrotasks();
      });

      const boardCalls = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.includes('/api/community-board'));

      expect(boardCalls).toEqual([
        '/api/community-board?repo=org%2Fbeta',
        '/api/community-board?repo=org%2Fbeta',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('time range filter shows only recent issues', async () => {
    const now = Date.now();
    const boardWithDates = {
      ...MOCK_BOARD,
      issues: [
        { ...MOCK_BOARD.issues[0], updatedAt: now - 2 * 86400000 },
        { ...MOCK_BOARD.issues[1], updatedAt: now - 14 * 86400000 },
        { ...MOCK_BOARD.issues[2], updatedAt: now - 60 * 86400000 },
      ],
    };

    vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).includes('/api/community-repos')) {
        return { ok: true, json: async () => ({ repos: ['test/repo'] }) } as Response;
      }
      return { ok: true, json: async () => boardWithDates } as Response;
    });

    await React.act(async () => {
      root.render(React.createElement(CommunityPanel));
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const timeFilter = container.querySelector('[data-testid="time-range-filter"]') as HTMLSelectElement;
    expect(timeFilter).toBeTruthy();

    await React.act(async () => {
      timeFilter.value = '7d';
      timeFilter.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const issueRows = container.querySelectorAll('[data-testid^="issue-row-"]');
    expect(issueRows.length).toBe(1);
  });
});
