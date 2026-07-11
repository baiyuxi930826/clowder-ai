# Baiyuxi Agent Studio

[中文](./README.zh-CN.md) | [日本語](./README.ja-JP.md) | [Setup](./SETUP.md) | [Security](./SECURITY.md) | [Contributing](./CONTRIBUTING.md) | [License](./LICENSE)

**Repository:** [github.com/baiyuxi930826/clowder-ai](https://github.com/baiyuxi930826/clowder-ai)

Baiyuxi Agent Studio is a local-first AI workflow workbench for turning a project request into an observable, reviewable delivery. It brings implementation, validation, interface work, research context, memory, and operational evidence into one desktop-oriented workspace.

## Screenshots

The screenshots below are current Agent Studio surfaces from the latest local workspace build.

### Workspace

![Baiyuxi Agent Studio workspace](./docs/assets/readme/agent-studio-home.png)

### Review showcase

![Agent Studio review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

## Core highlights

- **AI-native development workflow**: route tasks across Ethan, Owen, Andy, and Nora with explicit mentions, queueing, invocation records, and callback surfaces.
- **Model and tool integration**: share a runtime layer for multiple CLI/model providers, MCP-style capabilities, workspace files, terminal control, preview gateway, and service lifecycle actions.
- **Streaming and provider reliability**: use an SSE-compatible upstream proxy with retry handling, identity encoding, and usage-field normalization for downstream token accounting.
- **Memory and retrieval evaluation**: keep recall metrics, dormant anchors, cross-agent recall coverage, trajectory verification, and thread-scoped recall event history close to the work.
- **Workflow observability**: inspect trace queries, step summaries, Prometheus metrics, metrics history, daily token/cost aggregation, readiness checks, and degraded-health states.
- **Guardrails and HITL**: apply reviewer separation, quality gates, merge gates, release provenance, side-effect approval, and public-sync safety rules.

## Architecture

```mermaid
flowchart LR
  U["Operator / project thread"] --> W["Agent Studio workspace"]
  W --> R["Agent router"]
  R --> E["Ethan: implementation"]
  R --> O["Owen: validation"]
  R --> A["Andy: interface"]
  R --> N["Nora: research"]
  W --> M["Memory and recall"]
  W --> T["Telemetry and usage"]
  W --> G["Review and merge gates"]
  E --> P["Workspace, terminal, preview, services"]
  O --> G
  M --> T
```

## Capability map

The API exposes a public-safe capability profile at:

```http
GET /api/workflow-capabilities
```

The endpoint summarizes the implemented AI workflow surface and points each claim at evidence paths in the repository.

| Area | What is implemented | Evidence |
| --- | --- | --- |
| Agent orchestration | Multi-agent routing, queueing, invocation records, callbacks | `packages/api/src/domains/agents/`, `packages/api/src/routes/queue.ts`, `packages/api/src/routes/invocations.ts` |
| Model integration | Runtime account resolution, agent binding, shared invocation layer | `packages/api/src/config/account-resolver.ts`, `packages/api/src/config/agent-account-binding.ts` |
| Streaming | SSE-compatible provider proxy and usage normalization | `scripts/anthropic-proxy.mjs` |
| Retrieval quality | Recall metrics, trajectories, cross-agent coverage | `packages/api/src/routes/recall-metrics.ts`, `docs/features/F200-memory-recall-eval.md` |
| Observability | OTel-style traces, step summaries, Prometheus metrics, token/cost reports | `packages/api/src/routes/telemetry.ts`, `packages/api/src/routes/usage.ts` |
| Guardrails | SOP, review-only roles, quality gate, merge gate, public sync rules | `docs/SOP.md`, `agent-studio-skills/quality-gate/`, `agent-studio-skills/merge-gate/` |
| Delivery loop | Workspace files, terminal, preview gateway, service lifecycle, desktop packaging | `packages/api/src/routes/workspace.ts`, `packages/api/src/routes/terminal.ts`, `desktop/` |

## Quick start

Requirements:

- Node.js 20 or newer
- pnpm 9.x
- Git

Install dependencies:

```bash
pnpm install
```

Start the full development workspace:

```bash
pnpm dev
```

Run the web app only:

```bash
pnpm --filter @agent-studio/web run dev
```

Build the API package:

```bash
pnpm --filter @agent-studio/api run build
```

Run the workflow capability profile test:

```bash
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/workflow-capabilities.test.js
```

## Verification

Common checks:

```bash
pnpm build
pnpm test
pnpm check
```

Focused checks:

```bash
pnpm --filter @agent-studio/api run build
pnpm --filter @agent-studio/api run test:public
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
```

The repository uses a monorepo gate style: small changes should run the closest package-level checks; release-intended public syncs should run the broader public gate described in [docs/SOP.md](./docs/SOP.md).

## Repository layout

```text
packages/api/          Fastify API, agent runtime, workflow routes, telemetry, memory, service control
packages/web/          Next.js UI, workspace panels, memory surfaces, interaction states
packages/shared/       Shared schemas, types, registries, and command parsing
packages/mcp-server/   MCP-facing runtime surfaces
desktop/               Desktop shell and service manager
agent-studio-skills/   Agent skills, review gates, and workflow playbooks
docs/                  SOP, feature specs, design notes, and public lessons
scripts/               Runtime helpers, validation scripts, and sync tooling
```

## Runtime notes

- The app is designed for local-first personal or small-team workspaces.
- Persistent runtime state should not be deleted or flushed during routine development.
- Runtime and alpha environments use separate ports and startup rules; see [docs/SOP.md](./docs/SOP.md).
- Secrets belong in local runtime configuration, not in repository files.

## Security

Read [SECURITY.md](./SECURITY.md) before reporting vulnerabilities or changing runtime/auth behavior. Public documentation intentionally avoids credentials, private URLs, raw logs, and local-only operational secrets.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening issues or pull requests. Feature work is tracked through the repository SOP and feature documents, with review and merge gates for non-trivial changes.

## Project notes

- This is Baiyuxi's personal open-source project and is designed for local-first use.
- Keep credentials in local runtime configuration; do not commit keys, cookies, private URLs, or raw logs.
- Public-facing documentation is maintained for the current Baiyuxi Agent Studio identity.

## License

The project is distributed under the MIT License. See [LICENSE](./LICENSE).

## Trademarks

See [TRADEMARKS.md](./TRADEMARKS.md) for project naming and third-party trademark notes.
