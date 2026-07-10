# Baiyuxi Agent Studio

[English](./README.md) | [安装与配置](./SETUP.zh-CN.md) | [安全](./SECURITY.md) | [贡献](./CONTRIBUTING.md) | [许可证](./LICENSE)

**仓库地址：** [github.com/baiyuxi930826/clowder-ai](https://github.com/baiyuxi930826/clowder-ai)

Baiyuxi Agent Studio 是一个本地优先的 AI 工作台，用来把项目需求转化为可观察、可复核、可交付的工程结果。它将实现、验证、界面工作和资料研究组织在同一个桌面化工作空间中。

![Baiyuxi Agent Studio 最新工作台截图](./.frontend-redesign-preview.png)

## 当前能力

- **多 Agent 路由**：通过明确的 mention 和调用记录，把任务分派给实现、验证、界面和研究角色。
- **模型与工具集成**：统一连接本地 CLI Agent、模型 Provider、MCP 能力、工作区文件、终端、预览和服务生命周期。
- **记忆与证据**：保留线程级召回、证据记录、摘要和检索评估，让结论能够回到产生它的工作上下文。
- **运行可观测性**：查看 trace、步骤摘要、Token/成本统计、就绪检查和降级状态。
- **人工复核交付**：通过质量门、合并门、发布溯源和副作用确认，控制公开变更的风险。

## 架构

```mermaid
flowchart LR
  U["项目需求"] --> W["Agent Studio 工作区"]
  W --> R["Agent Router"]
  R --> E["实现"]
  R --> O["验证"]
  R --> A["界面"]
  R --> N["研究"]
  W --> M["记忆与证据"]
  W --> T["Telemetry 与用量"]
  W --> G["复核与合并门"]
  E --> P["工作区、终端、预览、服务"]
  O --> G
```

## 快速开始

环境要求：Node.js 20+、pnpm 9.x 和 Git。

```bash
pnpm install
pnpm dev
```

常用校验：

```bash
pnpm build
pnpm test
pnpm check
```

源码安装、桌面端打包、Provider 配置和故障排查请查看 [SETUP.zh-CN.md](./SETUP.zh-CN.md)。

## 目录结构

```text
packages/api/          Fastify API、Agent Runtime、工作流路由、记忆与 Telemetry
packages/web/          Next.js 界面和工作区面板
packages/shared/       共享 Schema、类型、注册表和命令解析
packages/mcp-server/   面向 MCP 的运行时能力
desktop/               桌面端壳层和服务管理器
agent-studio-skills/   工作流技能、复核门和操作手册
docs/                  架构、功能说明和运行指南
scripts/               启动、校验和维护脚本
```

## 项目说明

- 这是 Baiyuxi 的个人开源项目，定位为本地优先的 AI 工程工作台。
- 凭证只放在本地运行时配置中，不要提交密钥、Cookie、私有 URL 或原始日志。
- 仓库历史包含导入的社区开发记录；公开文档统一维护为当前 Baiyuxi 项目身份。

## 许可证

项目采用 MIT License，详见 [LICENSE](./LICENSE)。
