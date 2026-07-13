import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThreadItem } from '../ThreadItem';
import {
  installThreadSidebarGlobals,
  resetThreadSidebarGlobals,
  resetThreadSidebarMocks,
} from './thread-sidebar-test-helpers';

describe('ThreadItem auto title action', () => {
  let container: HTMLDivElement;
  let root: Root;
  let promptSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    installThreadSidebarGlobals();
  });

  beforeEach(() => {
    resetThreadSidebarMocks();
    promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('根据整个任务内容生成一个简洁标题');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    promptSpy.mockRestore();
    act(() => root.unmount());
    container.remove();
  });

  afterAll(() => {
    resetThreadSidebarGlobals();
  });

  it('asks for a prompt and sends it to the auto rename handler', async () => {
    const onAutoRename = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      root.render(
        <ThreadItem
          id="thread-auto-title"
          title="Old Title"
          participants={[]}
          lastActiveAt={Date.now()}
          isActive={false}
          onSelect={vi.fn()}
          onRename={vi.fn()}
          onAutoRename={onAutoRename}
        />,
      );
    });

    const moreButton = container.querySelector('button[title="更多操作"]') as HTMLButtonElement | null;
    expect(moreButton).toBeTruthy();
    await act(async () => {
      moreButton?.click();
    });

    const autoTitleButton = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('自动重命名'),
    );
    expect(autoTitleButton).toBeTruthy();

    await act(async () => {
      autoTitleButton?.click();
    });

    expect(onAutoRename).toHaveBeenCalledWith('thread-auto-title', '根据整个任务内容生成一个简洁标题');
  });

  it('disables the auto rename action while a generated title is pending', async () => {
    let resolveRename: (() => void) | undefined;
    const onAutoRename = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRename = resolve;
        }),
    );
    await act(async () => {
      root.render(
        <ThreadItem
          id="thread-auto-title"
          title="Old Title"
          participants={[]}
          lastActiveAt={Date.now()}
          isActive={false}
          onSelect={vi.fn()}
          onRename={vi.fn()}
          onAutoRename={onAutoRename}
        />,
      );
    });

    const moreButton = container.querySelector('button[title="更多操作"]') as HTMLButtonElement | null;
    await act(async () => {
      moreButton?.click();
    });

    const autoTitleButton = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('自动重命名'),
    ) as HTMLButtonElement | undefined;
    expect(autoTitleButton).toBeTruthy();

    await act(async () => {
      autoTitleButton?.click();
    });

    await act(async () => {
      moreButton?.click();
    });
    const pendingButton = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('命名中...'),
    ) as HTMLButtonElement | undefined;
    expect(pendingButton?.disabled).toBe(true);

    await act(async () => {
      resolveRename?.();
    });
  });
});
