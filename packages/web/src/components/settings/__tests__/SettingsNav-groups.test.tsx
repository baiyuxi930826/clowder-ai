import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/usePinnedSections', () => ({
  usePinnedSections: () => ({ isPinned: () => false, pin: vi.fn(), unpin: vi.fn() }),
}));

vi.mock('../../hub-icons', () => ({ HubIcon: () => <span aria-hidden="true" /> }));

import { SettingsNav } from '../SettingsNav';

Object.assign(globalThis as Record<string, unknown>, { React });

describe('SettingsNav groups', () => {
  it('renders four stable setting groups', () => {
    const html = renderToStaticMarkup(<SettingsNav activeSection="members" onSelect={() => {}} />);

    expect(html).toContain('团队与身份');
    expect(html).toContain('能力与集成');
    expect(html).toContain('体验与协作');
    expect(html).toContain('系统与运维');
  });

  it('names each pin action with its section label', () => {
    const html = renderToStaticMarkup(<SettingsNav activeSection="members" onSelect={() => {}} />);

    expect(html).toContain('aria-label="固定成员管理到侧栏"');
    expect(html).toContain('aria-label="固定系统配置到侧栏"');
  });
});
