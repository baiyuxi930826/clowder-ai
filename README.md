# Baiyuxi Agent Studio

Baiyuxi Agent Studio is my personal multi-agent development workspace. It coordinates specialized AI roles for architecture, code review, frontend design, runtime execution, visual QA, tooling, and research.

The project is built for my own development workflow: local-first operation, durable thread history, project memory, role-based routing, and practical verification inside a single desktop-oriented workspace.

## Agent Roles

- **Lead Architect** - system design, technical direction, and core implementation.
- **Code Reviewer** - review, security, tests, regressions, and maintainability.
- **Frontend Designer** - UI/UX, visual language, design systems, and interaction polish.
- **Runtime Engineer** - deterministic execution, audit trails, and reproducible workflows.
- **Visual QA Agent** - screenshots, browser automation, visual evidence, and regression checks.
- **Tooling Engineer** - provider integration, LSP workflows, and open tooling.
- **Research Analyst** - long-context research, summaries, and strategy notes.

## What It Does

- Runs multi-agent development conversations with project-aware memory.
- Routes work by explicit mentions such as `@architect`, `@reviewer`, `@frontend`, and `@visual-qa`.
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
