import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StudioEmptyState } from '../StudioEmptyState';
import { StudioStateSurface } from '../StudioStateSurface';

Object.assign(globalThis as Record<string, unknown>, { React });

describe('Studio state surfaces', () => {
  it.each(['loading', 'empty', 'error'] as const)('renders exactly one %s state', (state) => {
    const html = renderToStaticMarkup(
      <StudioStateSurface state={state} title="状态标题" description="状态说明" />,
    );

    expect((html.match(/data-state=/g) ?? []).length).toBe(1);
    expect(html).toContain(`data-state="${state}"`);
  });

  it('keeps the empty state focused on one primary action', () => {
    const html = renderToStaticMarkup(
      <StudioEmptyState
        title="开始第一个协作任务"
        description="创建能力通道后即可分配任务。"
        action={<button type="button">创建第一个能力通道</button>}
      />,
    );

    expect(html).toContain('创建第一个能力通道');
    expect((html.match(/<button/g) ?? []).length).toBe(1);
    expect(html).toContain('data-state="empty"');
  });
});
