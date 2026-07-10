# Baiyuxi Agent Studio

[中文](./README.zh-CN.md) | [Setup](./SETUP.md) | [Security](./SECURITY.md) | [Contributing](./CONTRIBUTING.md) | [License](./LICENSE)

**Repository:** [github.com/baiyuxi930826/clowder-ai](https://github.com/baiyuxi930826/clowder-ai)

Baiyuxi Agent Studio is a local-first AI workbench for turning a project request into an observable, reviewable delivery. It coordinates implementation, validation, interface work, and research in one desktop-oriented workspace.

![Latest Baiyuxi Agent Studio workspace](./.frontend-redesign-preview.png)

## What it provides

- **Multi-agent routing** — send work to implementation, validation, interface, and research roles with explicit mentions and invocation records.
- **Provider integration** — connect local CLI agents, model providers, MCP capabilities, workspace files, terminal control, and preview services through one runtime layer.
- **Memory and evidence** — keep thread-scoped recall, evidence records, summaries, and retrieval evaluation close to the work that produced them.
- **Operational visibility** — inspect traces, step summaries, token and cost usage, readiness checks, and degraded states.
- **Human-reviewed delivery** — use quality gates, merge gates, release provenance, and explicit side-effect approvals before public changes.

## Architecture

```mermaid
flowchart LR
  U["Project request"] --> W["Agent Studio workspace"]
  W --> R["Agent router"]
  R --> E["Implementation"]
  R --> O["Validation"]
  R --> A["Interface"]
  R --> N["Research"]
  W --> M["Memory and evidence"]
  W --> T["Telemetry and usage"]
  W --> G["Review and merge gates"]
  E --> P["Workspace, terminal, preview, services"]
  O --> G
```

## Quick start

Requirements: Node.js 20+, pnpm 9.x, and Git.

```bash
pnpm install
pnpm dev
```

Useful checks:

```bash
pnpm build
pnpm test
pnpm check
```

For source setup, desktop packaging, provider configuration, and troubleshooting, see [SETUP.md](./SETUP.md).

## Repository layout

```text
packages/api/          Fastify API, agent runtime, workflow routes, memory, telemetry
packages/web/          Next.js interface and workspace panels
packages/shared/       Shared schemas, types, registries, and command parsing
packages/mcp-server/   MCP-facing runtime surfaces
desktop/               Desktop shell and service manager
agent-studio-skills/   Workflow skills, review gates, and playbooks
docs/                  Architecture, feature notes, and operating guidance
scripts/               Startup, validation, and maintenance helpers
```

## Project notes

- This is Baiyuxi's personal open-source project and is designed for local-first use.
- Keep credentials in local runtime configuration; do not commit keys, cookies, private URLs, or raw logs.
- The repository history contains imported community development history. Public-facing documentation is maintained for the current Baiyuxi project identity.

## License

The project is distributed under the MIT License. See [LICENSE](./LICENSE).
