export interface SettingsSection {
  id: string;
  label: string;
  icon: string;
  color: string;
  description: string;
  group: SettingsGroupId;
}

export type SettingsGroupId = 'team' | 'capabilities' | 'experience' | 'system';

export const SETTINGS_GROUPS: ReadonlyArray<{ id: SettingsGroupId; label: string }> = [
  { id: 'team', label: '团队与身份' },
  { id: 'capabilities', label: '能力与集成' },
  { id: 'experience', label: '体验与协作' },
  { id: 'system', label: '系统与运维' },
];

export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: 'members',
    label: '成员管理',
    icon: 'users',
    color: 'var(--color-opus-primary)',
    description: '成员名册、默认协作对象与编排顺序。',
    group: 'team',
  },
  {
    id: 'accounts',
    label: '账户与密钥',
    icon: 'key',
    color: 'var(--color-opus-primary)',
    description: '模型账户、凭据和执行身份的归属关系。',
    group: 'team',
  },
  {
    id: 'im',
    label: 'IM 对接',
    icon: 'plug',
    color: 'var(--studio-accent)',
    description: '飞书、钉钉、企微和外部消息入口。',
    group: 'capabilities',
  },
  {
    id: 'skills',
    label: 'Skill 管理',
    icon: 'zap',
    color: 'var(--studio-accent)',
    description: '技能市场、安装计划和本地能力预览。',
    group: 'capabilities',
  },
  {
    id: 'mcp',
    label: 'MCP 管理',
    icon: 'box',
    color: 'var(--studio-accent)',
    description: 'MCP 服务、工具目录和浏览器自动化依赖。',
    group: 'capabilities',
  },
  {
    id: 'plugins',
    label: '插件集成',
    icon: 'puzzle',
    color: 'var(--studio-accent)',
    description: '插件状态、外部集成以及安装结果。',
    group: 'capabilities',
  },
  {
    id: 'marketplace',
    label: '能力市场',
    icon: 'search',
    color: 'var(--studio-accent)',
    description: '搜索和安装 MCP、Skill、插件等能力包。',
    group: 'capabilities',
  },
  {
    id: 'concierge',
    label: '前台 Agent',
    icon: 'agent',
    color: 'var(--studio-accent)',
    description: 'Agent 前台的形象、人设、值班 Agent和主动性策略。',
    group: 'experience',
  },
  {
    id: 'voice',
    label: '语音管理',
    icon: 'mic',
    color: 'var(--color-gemini-primary)',
    description: '语音输入输出、术语表和 TTS 服务状态。',
    group: 'experience',
  },
  {
    id: 'system',
    label: '系统配置',
    icon: 'settings',
    color: 'var(--color-gemini-primary)',
    description: '环境选项、默认行为和运行时总开关。',
    group: 'system',
  },
  {
    id: 'rules',
    label: '规则与 SOP',
    icon: 'file-text',
    color: 'var(--color-gemini-primary)',
    description: '家规、协作 SOP 和模型提示词入口。',
    group: 'experience',
  },
  {
    id: 'notify',
    label: '通知',
    icon: 'bell',
    color: 'var(--color-gemini-primary)',
    description: '推送订阅、提醒策略与设备联动。',
    group: 'experience',
  },
  {
    id: 'ops',
    label: '运维监控',
    icon: 'activity',
    color: 'var(--color-gemini-primary)',
    description: '服务健康、命令工具和运行态观测。',
    group: 'system',
  },
];

export const DEFAULT_SECTION = 'members';
