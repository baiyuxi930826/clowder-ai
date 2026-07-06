# Baiyuxi Agent Studio

Baiyuxi Agent Studio is my personal multi-agent workspace. It coordinates four configurable capability channels: task orchestration and implementation, validation and review, interface and visual work, and research context.

The project is built for my own development workflow: local-first operation, durable thread history, project memory, channel-based routing, and practical verification inside a single desktop-oriented workspace.

## Agent Capability Channels

- **Ethan（任务主控与实现）** - task breakdown, workflow orchestration, implementation, tool use, and integration checks.
- **Owen（验证与审查）** - output evaluation, review, security, tests, regressions, and release gates.
- **Andy（界面与视觉）** - UI/UX, visual language, interaction states, screenshots, and browser checks.
- **Nora（研究与上下文）** - research, fact checking, long-context summaries, source material, and structured context.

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

The internal workspace package names still use the historical package scope for compatibility. Public product copy and agent capability channels are owned and maintained as Baiyuxi Agent Studio.

## Repository

Primary repository:

```bash
git clone https://github.com/baiyuxi930826/clowder-ai.git
```

## License

This repository includes an MIT license notice. Required license notices are retained in `LICENSE`.
