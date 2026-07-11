import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatFirstUseState } from '../ChatFirstUseState';

Object.assign(globalThis as Record<string, unknown>, { React });

describe('ChatFirstUseState', () => {
  it('offers one clear capability-channel action when no agent exists', () => {
    const html = renderToStaticMarkup(
      <ChatFirstUseState hasAgents={false} bootcampCount={0} onStart={() => {}} />,
    );

    expect(html).toContain('创建第一个能力通道');
    expect((html.match(/<button/g) ?? []).length).toBe(1);
  });

  it('switches to collaboration guidance when agents are ready', () => {
    const html = renderToStaticMarkup(
      <ChatFirstUseState hasAgents bootcampCount={2} onStart={() => {}} />,
    );

    expect(html).toContain('发起第一个协作任务');
    expect(html).toContain('查看 2 个新手工作流');
  });
});
