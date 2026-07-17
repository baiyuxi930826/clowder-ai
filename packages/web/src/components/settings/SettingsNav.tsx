'use client';

import { usePinnedSections } from '@/hooks/usePinnedSections';
import { HubIcon } from '../hub-icons';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsSection } from './settings-nav-config';

interface SettingsNavProps {
  activeSection: string;
  onSelect: (sectionId: string) => void;
  searchQuery?: string;
}

function NavItem({
  section,
  active,
  pinned,
  onPin,
  onSelect,
}: {
  section: SettingsSection;
  active: boolean;
  pinned: boolean;
  onPin: () => void;
  onSelect: () => void;
}) {
  return (
    <div className="group relative flex items-center">
      <button
        type="button"
        onClick={onSelect}
        data-guide-id={`settings.${section.id}`}
        data-active={active ? 'true' : 'false'}
        className={`flex w-full items-center gap-2 rounded-lg px-2.5 h-9 text-left transition-colors ${active ? 'bg-[var(--console-active-bg)] font-medium text-studio-black' : 'hover:bg-[var(--console-hover-bg)]'}`}
      >
        <span
          className="flex-shrink-0"
          style={{ color: active ? 'var(--studio-accent)' : 'var(--studio-text-secondary)' }}
        >
          <HubIcon name={section.icon} className="h-4 w-4" />
        </span>
        <span className={`text-compact truncate ${active ? 'font-medium' : 'text-studio-secondary'}`}>
          {section.label}
        </span>
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onPin();
        }}
        className={`absolute right-1 h-6 w-6 flex items-center justify-center rounded transition-opacity ${
          pinned
            ? 'opacity-80 text-studio-secondary'
            : 'opacity-0 group-hover:opacity-60 focus-visible:opacity-80 text-studio-muted hover:text-studio-secondary'
        }`}
        title={pinned ? '取消固定到侧栏' : '固定到侧栏'}
        aria-label={pinned ? `取消固定${section.label}到侧栏` : `固定${section.label}到侧栏`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill={pinned ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.2"
          className="h-3 w-3"
        >
          <path d="M9.5 1.5l5 5-3 1-2 3-3.5-3.5-4 4M6.5 7L3 10.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

const SECTION_KEYWORDS: Record<string, string> = {
  members: 'Agent 成员 名册 roster agent',
  accounts: '密钥 API key 账号 credentials',
  im: '飞书 钉钉 企微 telegram 微信 connector',
  skills: 'skill 技能 能力 marketplace',
  mcp: 'MCP tool 工具',
  plugins: '插件 集成 GitHub PR email calendar',
  voice: '语音 TTS STT whisper',
  rules: '规则 家规 提示词 system prompt SOP 协作 governance',
  system: '配置 环境 .env bubble A2A codex',
  notify: '推送 通知 push web',
  ops: '运维 监控 排行 记忆 健康 命令 救援 usage',
  concierge: 'Agent 前台 悬浮球 值班 Agent 前台 主动性 proactive ball persona',
};

export function SettingsNav({ activeSection, onSelect, searchQuery }: SettingsNavProps) {
  const { isPinned, pin, unpin } = usePinnedSections();
  const q = searchQuery?.toLowerCase().trim() ?? '';
  const filtered = q
    ? SETTINGS_SECTIONS.filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q) ||
          (SECTION_KEYWORDS[s.id] ?? '').toLowerCase().includes(q),
      )
    : SETTINGS_SECTIONS;

  return (
    <nav className="flex flex-col gap-0.5" aria-label="设置导航">
      {filtered.length === 0 && q ? (
        <p className="console-card-soft rounded-xl px-4 py-3 text-xs text-studio-muted">没有匹配的设置分区</p>
      ) : (
        SETTINGS_GROUPS.map((group) => {
          const sections = filtered.filter((section) => section.group === group.id);
          if (sections.length === 0) return null;
          return (
            <section key={group.id} className="mt-3 first:mt-0" aria-labelledby={`settings-group-${group.id}`}>
              <h2
                id={`settings-group-${group.id}`}
                className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-studio-muted"
              >
                {group.label}
              </h2>
              <div className="space-y-0.5">
                {sections.map((section) => (
                  <NavItem
                    key={section.id}
                    section={section}
                    active={section.id === activeSection}
                    pinned={isPinned(section.id)}
                    onPin={() => (isPinned(section.id) ? unpin(section.id) : pin(section.id))}
                    onSelect={() => onSelect(section.id)}
                  />
                ))}
              </div>
            </section>
          );
        })
      )}
    </nav>
  );
}
