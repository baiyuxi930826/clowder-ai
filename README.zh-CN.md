# Baiyuxi Agent Studio

[English](./README.md) | [日本語](./README.ja-JP.md) | [安装与配置](./SETUP.zh-CN.md) | [安全](./SECURITY.md) | [贡献](./CONTRIBUTING.md) | [许可](./LICENSE)

**仓库地址：** [github.com/baiyuxi930826/clowder-ai](https://github.com/baiyuxi930826/clowder-ai)

Baiyuxi Agent Studio 是一个本地优先的 AI 工作流工作台，用于把项目需求转化为可观察、可复核、可交付的工程结果。它把实现、验证、界面工作、研究上下文、记忆和运行证据组织到同一个桌面化工作空间中。

## 最新截图

以下截图来自当前本地 Agent Studio 工作区，展示当前品牌和最新界面。

### 工作台

![Baiyuxi Agent Studio 工作台](./docs/assets/readme/agent-studio-home.png)

### Review 展示页

![Agent Studio Review 展示页](./docs/assets/readme/agent-studio-review-showcase.png)

## 核心亮点

- **AI 原生研发流程**：通过显式 mention、队列、调用记录和 callback surface，在 Ethan、Owen、Andy、Nora 四个能力通道之间路由任务。
- **模型与工具集成**：统一连接多 CLI/模型 provider、MCP 风格能力、工作区文件、终端控制、预览网关和服务生命周期。
- **流式与供应商可靠性**：支持 SSE 兼容上游代理、重试处理、identity encoding 和 usage 字段归一化，便于下游 token 统计。
- **记忆与检索评估**：包含 recall metrics、dormant anchors、跨 Agent 覆盖率、trajectory verification 和线程级 recall 事件历史。
- **工作流可观测**：提供 trace 查询、step summary、Prometheus metrics、metrics history、token/cost 日聚合、ready check 和 degraded health 状态。
- **Guardrails 与 HITL**：提供 reviewer 分离、quality gate、merge gate、release provenance、副作用确认和公开同步安全规则。

## 架构

```mermaid
flowchart LR
  U["用户 / 项目线程"] --> W["Agent Studio 工作区"]
  W --> R["Agent Router"]
  R --> E["Ethan：实现"]
  R --> O["Owen：验证"]
  R --> A["Andy：界面"]
  R --> N["Nora：研究"]
  W --> M["Memory / Recall"]
  W --> T["Telemetry / Usage"]
  W --> G["Review / Merge Gates"]
  E --> P["Workspace / Terminal / Preview / Services"]
  O --> G
  M --> T
```

## 能力地图

后端提供一个公开安全的能力画像接口：

```http
GET /api/workflow-capabilities
```

该接口会汇总当前项目的 AI 工作流能力，并把每项能力指向仓库内可核验的 evidence path。

| 领域 | 已实现内容 | 证据路径 |
| --- | --- | --- |
| Agent 编排 | 多 Agent 路由、队列、调用记录、callback | `packages/api/src/domains/agents/`、`packages/api/src/routes/queue.ts`、`packages/api/src/routes/invocations.ts` |
| 模型集成 | runtime account 解析、agent binding、共享 invocation layer | `packages/api/src/config/account-resolver.ts`、`packages/api/src/config/agent-account-binding.ts` |
| 流式输出 | SSE 兼容 provider proxy 和 usage 归一化 | `scripts/anthropic-proxy.mjs` |
| 检索质量 | recall metrics、trajectory、跨 Agent 覆盖率 | `packages/api/src/routes/recall-metrics.ts`、`docs/features/F200-memory-recall-eval.md` |
| 可观测性 | trace、step summary、Prometheus metrics、token/cost reports | `packages/api/src/routes/telemetry.ts`、`packages/api/src/routes/usage.ts` |
| 护栏 | SOP、只读 review 角色、quality gate、merge gate、公开同步规则 | `docs/SOP.md`、`agent-studio-skills/quality-gate/`、`agent-studio-skills/merge-gate/` |
| 交付闭环 | 工作区文件、终端、预览网关、服务生命周期、桌面打包 | `packages/api/src/routes/workspace.ts`、`packages/api/src/routes/terminal.ts`、`desktop/` |

## 快速开始

环境要求：

- Node.js 20 或更新版本
- pnpm 9.x
- Git

安装依赖：

```bash
pnpm install
```

启动完整开发工作区：

```bash
pnpm dev
```

只启动 Web 应用：

```bash
pnpm --filter @agent-studio/web run dev
```

构建 API 包：

```bash
pnpm --filter @agent-studio/api run build
```

运行工作流能力画像测试：

```bash
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/workflow-capabilities.test.js
```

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
```

仓库采用 monorepo gate 风格：小改动运行最近的 package 级检查；准备公开同步或 release 时，按 [docs/SOP.md](./docs/SOP.md) 里的 public gate 执行更完整验证。

## 仓库结构

```text
packages/api/          Fastify API、Agent runtime、workflow routes、telemetry、memory、service control
packages/web/          Next.js UI、工作区面板、记忆界面、交互状态
packages/shared/       共享 schema、类型、registry、命令解析
packages/mcp-server/   MCP-facing runtime surfaces
desktop/               桌面壳和 service manager
agent-studio-skills/   Agent skills、review gates、workflow playbooks
docs/                  SOP、feature specs、设计说明、public lessons
scripts/               runtime helpers、validation scripts、sync tooling
```

## 运行边界

- 项目面向本地优先的个人或小团队工作空间。
- 日常开发不要删除或清空持久化 runtime state。
- runtime 和 alpha 环境有独立端口与启动规则，详见 [docs/SOP.md](./docs/SOP.md)。
- 凭证只放本地运行配置，不写入仓库文件。

## 安全

修改 runtime/auth 相关逻辑或报告漏洞前，请先阅读 [SECURITY.md](./SECURITY.md)。公开文档会刻意避开凭证、私有 URL、原始日志和本地运维细节。

## 贡献

提交 issue 或 PR 前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。非平凡 feature 通过仓库 SOP、feature doc、review gate 和 merge gate 推进。

## 项目说明

- 这是 Baiyuxi 的个人开源项目，定位为本地优先的 AI 工程工作台。
- 凭证只保留在本地运行配置中，不提交密钥、Cookie、私有 URL 或原始日志。
- 公开文档统一维护为当前 Baiyuxi Agent Studio 项目身份。

## 许可

项目采用 MIT License，详见 [LICENSE](./LICENSE)。

## 商标

项目命名和第三方商标说明见 [TRADEMARKS.md](./TRADEMARKS.md)。
