import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('ChatContainerHeader mobile brand', () => {
  it('uses the exact Baiyuxi product name in every desktop header', () => {
    const headerSource = readFileSync(path.resolve(__dirname, '../ChatContainerHeader.tsx'), 'utf8');
    const splitPaneSource = readFileSync(path.resolve(__dirname, '../SplitPaneView.tsx'), 'utf8');

    for (const source of [headerSource, splitPaneSource]) {
      expect(source).toContain('>Baiyuxi Agent Studio</h1>');
      expect(source).not.toContain('白玉犀 Agent Studio');
    }
  });

  it('hides the verbose brand copy below the sm breakpoint', () => {
    const source = readFileSync(path.resolve(__dirname, '../ChatContainerHeader.tsx'), 'utf8');

    expect(source).toContain('className="hidden min-w-0 flex-1 sm:block"');
  });

  it('constrains the chat root to the AppShell canvas width', () => {
    const source = readFileSync(path.resolve(__dirname, '../ChatContainer.tsx'), 'utf8');

    expect(source).toContain('className="stitch-chat-workspace flex h-screen h-dvh w-full min-w-0"');
    expect(source).toContain('data-studio-workspace="mission-console"');
  });
});
