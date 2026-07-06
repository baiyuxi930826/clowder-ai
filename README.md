# Baiyuxi Agent Studio

Baiyuxi Agent Studio is my personal multi-agent development workspace. It coordinates four configurable AI roles for architecture and development, code review, frontend and visual work, and research documentation.

The project is built for my own development workflow: local-first operation, durable thread history, project memory, role-based routing, and practical verification inside a single desktop-oriented workspace.

## Agent Roles

- **Ethan（架构与开发）** - system design, core implementation, tooling integration, and runtime verification.
- **Owen（代码审查）** - review, security, tests, regressions, and maintainability.
- **Andy（前端与视觉）** - UI/UX, visual language, interaction polish, screenshots, and browser checks.
- **Nora（研究与文档）** - research, long-context summaries, documentation, and structured analysis.

## What It Does

- Runs multi-agent development conversations with project-aware memory.
- Routes work by explicit mentions such as `@ethan`, `@owen`, `@andy`, and `@nora`.
- Keeps artifacts, tasks, schedules, execution status, and workspace files in one UI.
- Supports local runtime hooks so agents can recall project context and run close-out checks.
- Provides Mission Control, Memory, Signals, Settings, and Workspace panels for repeated engineering work.

## Local Development

Requirements:

- Node.js 20 or newer
- pnpm 9.x
- Git

Common commands:

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

For the web app only:

```bash
pnpm --filter @agent-studio/web run dev
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
```

The internal workspace package names still use the historical package scope for compatibility. Public product copy and agent roles are owned and maintained as Baiyuxi Agent Studio.

## Repository

Primary repository:

```bash
git clone https://github.com/baiyuxi930826/clowder-ai.git
```

## License

This repository includes an MIT license notice. Required license notices are retained in `LICENSE`.
