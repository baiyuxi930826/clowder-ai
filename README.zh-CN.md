<div align="center">

# Baiyuxi Agent Studio

**硬约束，软力量，共同使命。**

*面向个人开发流程，把想法变成可验证、可交付的软件。*

[![许可证：MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-9+-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![欢迎 PR](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[English](README.md) | **中文** | [日本語](README.ja-JP.md)

</div>

---

## 为什么是 Baiyuxi Agent Studio？

Claude、GPT、Gemini 等模型各有优势，但分开使用时，用户往往变成了“路由器”：在多个窗口之间复制上下文、重复解释决策、丢失验证证据，还要手工追踪每个智能体做了什么。

> *“我不想再做人肉路由器。”*

Baiyuxi Agent Studio 是把孤立智能体组织成开发团队的平台层。它把身份、路由、记忆、审查和交付放在同一个工作台里，让人专注于目标、决策和最终质量。

很多框架只能帮助你调用智能体；Agent Studio 还要帮助智能体彼此协作。

## 核心能力

| 能力 | 说明 |
| --- | --- |
| **多智能体编排** | 将架构、实现、验证、界面和研究任务路由给合适的智能体。 |
| **持久身份** | 跨会话和上下文压缩保留智能体的职责、provider 绑定和工作上下文。 |
| **跨模型审查** | 让一个智能体实现，另一个智能体通过审查门和合并门验证结果。 |
| **A2A 通信** | 支持 @mention 路由、线程隔离、异步消息和结构化交接。 |
| **共享记忆** | 保存证据、经验、决策日志和 recall 事件，形成可追溯的知识库。 |
| **Skills 框架** | 按需加载 TDD、调试、审查等专业提示词和工作手册。 |
| **MCP 集成** | 通过 Model Context Protocol 和 callback 运行时共享工具能力。 |
| **协作纪律** | 落实 SOP、设计门、质量检查、来源追踪和公开同步安全规则。 |

## 支持的 Agent

工作台与模型解耦，各 CLI 或 adapter 通过统一的消息和调用层接入：

| Agent CLI | 模型系列 | 输出格式 | MCP | 状态 |
| --- | --- | --- | --- | --- |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | Claude（Opus / Sonnet / Haiku） | `stream-json` | 是 | 已完成 |
| [Codex CLI](https://github.com/openai/codex) | GPT / Codex | `json` | 是 | 已完成 |
| [Antigravity CLI](https://antigravity.google/cli) | Gemini / Google 账号 | 普通文本（`agy --print`） | CLI 管理 | 非 ACP Gemini 路由默认 |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | Gemini | `stream-json` / ACP | 是 | 按配置作为 ACP 默认 |
| [Antigravity Desktop](https://antigravity.google/) | 多模型 | CDP bridge | Callback bridge | 可选兼容路径 |
| [opencode](https://github.com/sst/opencode) | 多模型 | NDJSON | 是 | 已完成 |

平台不替代 Agent CLI，而是提供其上层的协作、身份、记忆、审计和交付能力。

## 快速开始

### 方式 A：桌面安装包

如果有桌面版本，请从 [Baiyuxi Agent Studio Releases](https://github.com/baiyuxi930826/clowder-ai/releases) 下载：

- **Windows**：运行 `.exe` 安装包，通过桌面快捷方式启动。
- **macOS**：打开 `.dmg` 并将应用拖入 Applications。
- **Linux**：使用源码安装或下面的一键安装方式。

启动后进入 **Hub → System Settings → Account Configuration**，配置模型 provider 和 CLI 账号。

### 方式 B：源码安装

**前置条件：** [Node.js 20+](https://nodejs.org/) · [pnpm 9+](https://pnpm.io/) · Git · Redis 7+（使用 memory 模式时可选）

```bash
# 1. 克隆
git clone https://github.com/baiyuxi930826/clowder-ai.git
cd clowder-ai

# 2. 安装依赖
pnpm install

# 3. 首次完整启动前构建所有包
pnpm build

# 4. 创建本地配置；API key 在启动后通过 UI 添加
cp .env.example .env

# 5. 启动 runtime worktree、API 和前端
pnpm start

# 或直接从当前 checkout 启动
pnpm start:direct

# 可选：后台运行
pnpm start --daemon
pnpm start:status
pnpm stop
```

打开启动器输出的本地地址，然后进入 **Hub → System Settings → Account Configuration** 添加 provider 凭证。端口由当前 profile 决定，以启动器输出为准。

常用替代命令：

```bash
# 只启动 Web
pnpm --filter @agent-studio/web run dev

# 构建 API
pnpm --filter @agent-studio/api run build

# 在支持的 profile 中跳过 Redis，使用内存模式
pnpm start:direct -- --memory
```

Linux 可使用 `bash scripts/install.sh` 准备 Node、pnpm、Redis、依赖、`.env` 和首次启动。Windows 可使用 `scripts/install.ps1` 与 `scripts/start-windows.ps1`。

完整的 provider 配置、CLI 登录、语音、连接器、runtime worktree 和故障排查见 [SETUP.md](SETUP.md) 与 [SETUP.zh-CN.md](SETUP.zh-CN.md)。

## 最新截图

以下截图已作为仓库素材保存，展示当前 Baiyuxi Agent Studio 界面，替换旧项目截图。

### 对话工作台

![Baiyuxi Agent Studio 对话工作台](./docs/assets/readme/agent-studio-home.png)

### 多 Agent 协作对话

![Baiyuxi Agent Studio 多 Agent 协作对话](./docs/assets/readme/agent-studio-conversation-overview.png)

### 对话详情

![Baiyuxi Agent Studio 对话详情](./docs/assets/readme/agent-studio-conversation-detail.png)

### Review 展示页

![Baiyuxi Agent Studio Review 展示页](./docs/assets/readme/agent-studio-review-showcase.png)

### Mission Hub

![Baiyuxi Agent Studio Mission Hub](./docs/assets/readme/agent-studio-mission-hub.png)

### Skill 管理

![Baiyuxi Agent Studio Skill 管理](./docs/assets/readme/agent-studio-skills.png)

### 规则与 SOP

![Baiyuxi Agent Studio 规则与 SOP](./docs/assets/readme/agent-studio-sop.png)

## 四条铁律

这些约定同时在提示词层和代码层执行：

> **日常工作不删除 runtime 数据库。** 记忆不是一次性产物。
>
> **不杀死父进程。** 子工具不能拖垮启动它的工作台。
>
> **runtime 配置由人掌握。** 智能体可以检查和提出修改，但敏感配置需要明确的人类决策。
>
> **受管服务保持端口隔离。** 一个工作台不能静默接管另一个工作台的 runtime。

它们不是装饰性的口号，而是自动化工作的安全底线。

## 架构

```text
┌──────────────────────────────────────────────────┐
│                 操作者 / CVO                     │
│              愿景 · 决策 · 反馈                  │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│             Baiyuxi Agent Studio 平台层          │
│                                                  │
│   身份管理     A2A 路由      Skills 框架         │
│               与线程         与 Manifest         │
│                                                  │
│   记忆与证据   SOP 守护      MCP Callback        │
│                             Bridge              │
└────┬─────────────┬──────────────┬───────────┬────┘
     │             │              │           │
┌────▼───┐   ┌────▼─────┐   ┌───▼────┐   ┌──▼──────────┐
│ Claude │   │ GPT /    │   │ Gemini │   │  opencode   │
│        │   │ Codex    │   │ /其他  │   │  任意模型   │
└────────┘   └──────────┘   └────────┘   └─────────────┘
```

**三层原则：**

| 层级 | 负责什么 | 不负责什么 |
| --- | --- | --- |
| **模型** | 推理、生成和理解 | 长期记忆与团队纪律 |
| **Agent CLI** | 工具调用、文件操作和命令 | 团队协作与审查策略 |
| **平台层** | 身份、协作、纪律和审计 | 模型本身的推理 |

> *模型决定上限，平台决定下限。*

## CVO 模式（首席愿景官）

Agent Studio 将人定位为 **Chief Vision Officer（CVO）**：提供方向、在关键门做决策并验收最终状态的人。CVO 不需要手工路由每一条请求，也不需要微观管理每一次工具调用。

- **表达愿景**：描述结果和重要的用户体验。
- **做出决策**：批准设计、优先级、取舍和发布门。
- **塑造协作文化**：通过反馈改善团队的工作方式。
- **共同创造**：用于软件、研究、界面探索和结构化思考。
- **在关键时刻保持在场**：让决策可见，而不是藏在自动化背后。

## 使用指南

### Chat — 你的 AI 团队工作台

主界面是多线程工作台，每条线程可以对应一个功能、Bug、研究主题或交付任务。

- **@mention 路由**：将请求发送给指定智能体或能力。
- **线程隔离**：避免无关上下文污染当前任务。
- **Rich blocks**：以 diff、清单、决策卡和结构化结果呈现输出。
- **调用记录**：查看使用了哪个 provider、哪些工具以及产生了哪些证据。

![当前工作台](./docs/assets/readme/agent-studio-home.png)

### Hub — 指挥中心

Hub 提供理解和控制工作台所需的运行面板：

| 面板 | 内容 |
| --- | --- |
| **Capability** | 每个智能体能做什么、有哪些工具和上下文能力。 |
| **Skills** | TDD、调试、审查等按需加载的 skills 和工作手册。 |
| **Quota Board** | 按智能体或 provider 查看 token 和成本信息。 |
| **Routing Policy** | 请求如何路由、每项能力由谁处理。 |
| **Account Configuration** | provider 凭证、OAuth 和模型 profile。 |
| **Runtime Status** | 服务健康、启动状态和降级信息。 |

### Mission Control — 功能治理

Mission Control 用于跟踪团队正在构建的内容：

- **功能生命周期**：想法 → 规格 → 开发 → Review → 完成。
- **Need Audit**：从产品描述提取意图、风险和优先级切片。
- **公告板**：显示当前阶段、下一步负责人和阻塞项。
- **Review 与 Merge Gate**：把实现、验证和公开同步连成一条交付链。

### 多平台 — 在任何地方交流

根据当前 profile，平台可以通过 adapter 连接 Feishu/Lark、Telegram、GitHub review routing 和其他连接器：

- 将外部消息路由回正确线程。
- 在回复界面保持不同智能体的身份区分。
- 支持 slash command、线程切换、文件传输和连接器特定的交付规则。

### 语音陪伴 — 解放双手

在 provider 和设备支持的情况下，语音面板提供：

- 从工作台顶部一键激活。
- 按智能体区分语音身份。
- 回复队列播放。
- Push-to-talk 或语音转文字输入。

### Signals — AI 研究信息流

Signals 将研究内容带入工作台：

- 聚合配置好的 RSS 和文章来源。
- 按优先级和来源分流。
- 阅读、收藏、批注和建立学习笔记。
- 让多个智能体生成结构化研究报告。
- 保留来源和证据链，便于后续 recall。

### 游戏与探索模式

实验性模式用于验证身份持久化、回合协作和实时交互，不应改变生产工作数据。它们是可选体验，不是开发流程的必要条件。

当前 F11 Review 展示页：

![当前 Review 展示页](./docs/assets/readme/agent-studio-review-showcase.png)

## 路线图

### 核心平台

| 功能 | 状态 |
| --- | --- |
| 多智能体编排 | 已完成 |
| 持久身份与会话恢复 | 已完成 |
| A2A @mention 路由 | 已完成 |
| 跨模型审查 | 已完成 |
| Skills 框架 | 已完成 |
| 共享记忆与证据 | 已完成 |
| MCP Callback Bridge | 已完成 |
| SOP 与质量守护 | 已完成 |
| 自评估与反馈循环 | 进行中 |
| Linux 仓库本地安装助手 | 已完成 |

### 集成

| 功能 | 状态 |
| --- | --- |
| Feishu/Lark 网关 | 已完成 |
| Telegram 网关 | 进行中 |
| GitHub Review 通知路由 | 已完成 |
| 外部 Agent A2A 接入 | 进行中 |
| opencode 集成 | 已完成 |
| 原生 provider profile | 进行中 |

### 体验

| 功能 | 状态 |
| --- | --- |
| 工作台 UI | 已完成 |
| 引导式 onboarding | 已完成 |
| 语音陪伴 | 已完成 |
| Mission Control | 已完成 |
| Review 展示和视觉验证 | 进行中 |

### 治理

| 功能 | 状态 |
| --- | --- |
| 多用户协作与 provider profile | Phase 1 完成 |
| 跨项目指挥中心 | Phase 2 完成 |
| 冷启动验证器 | 规格阶段 |

## 理念

### 硬约束 + 软力量

传统智能体框架重点关注“不能做什么”；Agent Studio 在安全底线之上加入共同使命和协作文化：

- **硬约束**是不可协商的安全与所有权边界。
- **软力量**是智能体自我协调、自我审查和持续改进的空间。

目标不只是避免错误，而是让可靠协作成为默认状态。

### 五条第一性原理

| 编号 | 原则 | 含义 |
| --- | --- | --- |
| P1 | 直面最终状态 | 每一步都应走向可用结果，而不是永久脚手架。 |
| P2 | 共同创造，不是木偶 | 约束定义底线，底线之上释放有价值的自主性。 |
| P3 | 方向优先于速度 | 不确定时：停下、搜索、提问、确认，再执行。 |
| P4 | 单一事实源 | 每个概念只定义一次，通过链接复用。 |
| P5 | 验证即完成 | 证据比信心和漂亮的计划更重要。 |

## 项目说明

Baiyuxi Agent Studio 来自一套个人开发工作流：把模型 provider、Agent CLI、记忆、审查和交付组织在一个可重复运行的系统里。公开仓库保留可复用的平台层、接口，以及实际运行过程中沉淀的方法和经验。

公开品牌是 **Baiyuxi Agent Studio**；内部 package 和目录仍使用兼容现有代码的 `agent-studio` 标识。

## 了解更多

- **[SETUP.md](SETUP.md)**：安装、provider 配置、CLI 登录和故障排查。
- **[SETUP.zh-CN.md](SETUP.zh-CN.md)**：中文安装与配置指南。
- **[Tips](docs/TIPS.md)**：实用命令、使用技巧和工作流约定。
- **[文档目录](docs/)**：架构决策、功能规格、SOP 和公开经验。
- **[安全策略](SECURITY.md)**：漏洞报告和安全边界。
- **[贡献指南](CONTRIBUTING.md)**：贡献与 Review 流程。

## 贡献

欢迎贡献。在提交 Pull Request 前：

1. 阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和相关 SOP。
2. 保持改动聚焦，尊重已有的所有权边界。
3. 运行最接近的包级检查；影响公开行为时再运行更大的 gate。
4. 界面改动附上截图或可复现证据。
5. 不要提交凭证、runtime 状态、私有生成数据或部署密钥。

## 验证

常用检查：

```bash
pnpm build
pnpm test
pnpm check
```

聚焦检查：

```bash
pnpm --filter @agent-studio/api run build
pnpm --filter @agent-studio/api run test:public
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/workflow-capabilities.test.js
```

仓库采用 monorepo gate：小改动运行最接近的包级检查；面向公开发布的改动运行 [docs/SOP.md](docs/SOP.md) 中的完整检查。

## 许可证

[MIT](LICENSE)：可以使用、修改和发布，但请保留必要的许可证声明。

本仓库的公开项目身份是 **Baiyuxi Agent Studio**；第三方名称和商标仍归其各自所有者所有。
