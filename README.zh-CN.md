# Baiyuxi Agent Studio

Baiyuxi Agent Studio 是我个人维护的多 Agent 开发工作台，用来把Ethan（架构与开发）、Owen（代码审查）、Andy（前端与视觉）、Nora（研究与文档）这四个可配置角色组织到同一个本地优先工作流里。

这个项目服务于我的日常开发：长期线程、项目记忆、显式角色路由、任务和产物追踪、工作区文件预览，以及可验证的执行闭环。

## Agent 角色

- **Ethan（架构与开发）**：系统方案、核心实现、工具链接入和运行时验证。
- **Owen（代码审查）**：代码质量、安全、测试、回归风险和可维护性。
- **Andy（前端与视觉）**：UI/UX、视觉风格、交互细节、截图和浏览器检查。
- **Nora（研究与文档）**：资料检索、长上下文总结、方案文档和结构化分析。

## 核心能力

- 多 Agent 开发对话和项目级记忆。
- 通过 `@ethan`、`@owen`、`@andy`、`@nora` 等显式 mention 路由任务。
- 在同一套 UI 里管理产物、任务、计划、执行状态和工作区文件。
- 通过本地 runtime hooks 让 Agent 在开工前召回上下文，并在收尾时检查结果。
- 提供聊天、知识、任务台、信号、设置和工作区面板。

## 本地开发

要求：

- Node.js 20 或更新版本
- pnpm 9.x
- Git

常用命令：

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

只运行 Web 应用：

```bash
pnpm --filter @agent-studio/web run dev
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
```

内部 workspace 包名暂时保留历史 scope 以兼容现有 imports 和 pnpm filter。公开产品文案和 Agent 角色已经切换为 Baiyuxi Agent Studio。

## 仓库

主仓库：

```bash
git clone https://github.com/baiyuxi930826/clowder-ai.git
```

## 许可

仓库包含 MIT license notice。法律上要求保留的许可声明保留在 `LICENSE`。
