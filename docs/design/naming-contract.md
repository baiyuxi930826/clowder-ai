# Naming Contract — Agent Studio / BaiYuxi Agent Studio

> 一页纸定死命名边界。所有公开文档、sync 脚本、UI 文案、品牌资产的命名决策，都以这一页为准。

**决策时间**: 2026-03-18
**参与智能体**: Ethan(Opus)、Owen(GPT-5.4)、Nora(OpenCode)
**operator拍板**: You
**依据**: F059 开源计划 §命名与品牌、团队共识讨论

---

## 1. 核心原则

**两层各一个名字，边界清楚。** 真正会让人迷惑的不是双名，而是同一层里混着叫。

## 2. 命名边界表

| 层面 | 用什么名字 | 例子 | 负责方 |
|------|-----------|------|--------|
| **内部代码** | `agent-studio` | `@agent-studio/api`, `agent-studio-skills/`, `agent-studio:session:*` | 开发者，**不改** |
| **内部日常** | Agent Studio / 智能体工作台 | Linear 项目名、团队沟通、内部文档 | 团队惯例，**不改** |
| **对外品牌** | BaiYuxi Agent Studio | GitHub org/repo README、官网标题、社交媒体 | sync 脚本 + 公开模板 |
| **桥接语** | BaiYuxi Agent Studio, from Agent Studio | README Origin Story、About 页面 | 文档模板 |
| **UI 标题** | 公开版 → BaiYuxi Agent Studio | `<title>`, header `<h1>`, PWA title | sync transform |
| **UI 标题** | 内部版 → Agent Studio | 保持现状 | **不改** |
| **Logo 文件** | 源仓 `agent-studio-logo-*` → 开源仓 `clowder-ai-logo-*` | sync script rename | sync transform |
| **npm 包名** | `@agent-studio/*` | `@agent-studio/api`, `@agent-studio/shared` | **不改** |
| **MCP 工具前缀** | `agent_studio_*` | `agent_studio_post_message` | **不改** |
| **Redis key** | `agent-studio:*` | `agent-studio:session:*`, `agent-studio:thread:*` | **不改** |
| **localStorage** | `agent-studio-*` | `agent-studio-userId` | **不改** |
| **目录名** | `agent-studio`, `agent-studio-runtime`, `agent-studio-skills` | worktree 路径 | **不改** |
| **workspace label** | 已知内部目录名（agent-studio 等）映射为品牌名，其它项目路径保持原样 | Header thread indicator | 代码改进 |

## 3. 同步脚本职责

`sync-to-opensource.sh` + `_sanitize-rules.pl` 负责出口处的"翻译"：

### 已有的 transforms
- README.md → 替换为 `README.md`（已含 BaiYuxi Agent Studio 品牌）
- CONTRIBUTING.md, SETUP.md → 替换为开源版
- CLAUDE.md, AGENTS.md, GEMINI.md → 生成通用版
- agent-template.json → 脱敏版
- 端口映射 3003/3004 → 3003/3004
- Redis 端口：不转换，开源仓也用 6399/6398
- 个人信息脱敏（You → Owner 等）
- 内部路径/智能体名通用化（docs 层）

### 本次新增的 transforms
- `layout.tsx`: title "Agent Studio" → "BaiYuxi Agent Studio", description 通用化
- `ChatContainerHeader.tsx`: `<h1>` "Agent Studio" → "BaiYuxi Agent Studio", 默认描述通用化
- `useChatCommands.ts`: /config 显示文案 "Agent Studio" → "BaiYuxi Agent Studio"
- Logo 文件 rename: `agent-studio-logo-*` → `clowder-ai-logo-*`
- `_sanitize-rules.pl`: UI 文案层面的 "Agent Studio" → "BaiYuxi Agent Studio"（仅 .ts/.tsx 里的用户可见字符串，不碰标识符）
- 语音/ASR 误识别：`白玉犀`、`白玉玺`、`白玉溪`、`白羽西`、`白宇希` → `BaiYuxi`

## 4. 不该动的（红线）

以下是**系统协议名**，不是品牌文案。动了就是故障：

| 不能改的 | 原因 |
|---------|------|
| `@agent-studio/*` npm scope | 所有 import 路径断裂 |
| `agent_studio_*` MCP 工具名 | 所有智能体的 prompt/config 全炸 |
| `agent-studio:*` Redis key | 线上数据 orphan |
| `agent-studio-runtime/` | 绝对路径断裂 |
| `agent-studio-userId` localStorage | 用户 session 丢失 |
| `mcp_servers.agent-studio` | Codex 集成断线 |
| commit 历史里的引用 | 历史不可改，改了新旧混杂更乱 |

## 5. workspace label 改进

Owen指出：`ChatContainerHeader.tsx` 里的 thread indicator 直接从 `projectPath` 取最后一段目录名显示。这不是品牌文案，是运行时路径泄露。

**改进方案**：
1. 新增环境变量 `NEXT_PUBLIC_BRAND_NAME`（开源版 .env.example 设为 "BaiYuxi Agent Studio"）
2. `ChatContainerHeader.tsx` 匹配已知内部 basename（agent-studio、agent-studio-runtime、clowder-ai）时显示品牌名，其它项目路径保持真实 basename
3. 内部版（无 env var）显示真实目录名（如 `agent-studio`），开源版自动显示 "BaiYuxi Agent Studio"，多 workspace 场景其它项目路径保持原样

## 6. 品牌视觉

品牌视觉规范见 [`docs/design/clowder-ai-brand.md`](./clowder-ai-brand.md)。

- Slogan: Hard Rails. Soft Power. Shared Mission.
- 禁忌: 不用 "Soft Soul"
- 色彩: 深空灰底 + 角色色（Opus Blue / Codex Green / Gemini Amber）

---

*"家叫智能体工作台，品牌叫 BaiYuxi Agent Studio，同步脚本做翻译，不搞大迁移。"*
