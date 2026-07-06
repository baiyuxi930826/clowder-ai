# Baiyuxi Agent Studio

Baiyuxi Agent Studio 是我个人维护的多 Agent 工作台，用来把 Ethan（任务主控与实现）、Owen（验证与审查）、Andy（界面与视觉）、Nora（研究与上下文）这四个可配置能力通道组织到同一个本地优先工作流里。

这个项目服务于我的日常开发：长期线程、项目记忆、显式通道路由、任务和产物追踪、工作区文件预览，以及可验证的执行闭环。

## Agent 能力通道

- **Ethan（任务主控与实现）**：目标拆解、工作流编排、核心实现、工具调用和集成验证。
- **Owen（验证与审查）**：输出评估、代码质量、安全、测试、回归风险和发布前检查。
- **Andy（界面与视觉）**：UI/UX、视觉风格、交互状态、截图证据和浏览器检查。
- **Nora（研究与上下文）**：资料检索、事实核验、长上下文总结、方案素材和结构化输入。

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

内部 workspace 包名暂时保留历史 scope 以兼容现有 imports 和 pnpm filter。公开产品文案和 Agent 能力通道已经切换为 Baiyuxi Agent Studio。

## 仓库

主仓库：

```bash
git clone https://github.com/baiyuxi930826/clowder-ai.git
```

## 许可

仓库包含 MIT license notice。法律上要求保留的许可声明保留在 `LICENSE`。
