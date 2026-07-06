# Baiyuxi Agent Studio

[中文](./README.zh-CN.md) | [Setup](./SETUP.md) | [Security](./SECURITY.md) | [Contributing](./CONTRIBUTING.md) | [License](./LICENSE)

Baiyuxi Agent Studio is a local-first AI workflow workbench for multi-agent engineering, memory recall, observable model invocation, and human-reviewed delivery.

It brings four configurable capability channels into one workspace: task orchestration and implementation, validation and review, interface and visual work, and research context. The repository is both a working desktop-oriented app and a public record of the workflow contracts, guardrails, and verification gates behind that app.

## Highlights

- **AI-native development workflow**: route tasks across Ethan, Owen, Andy, and Nora with explicit mentions, queueing, invocation records, and callback surfaces.
- **Model and tool integration**: shared runtime layer for multiple CLI/model providers, MCP-style capabilities, workspace tools, terminal control, preview gateway, and service lifecycle actions.
- **Streaming and provider reliability**: SSE-compatible upstream proxy with retry handling, identity encoding, and usage-field normalization for downstream token accounting.
- **Memory and retrieval evaluation**: recall metrics, dormant anchors, cross-agent recall coverage, trajectory verification, and thread-scoped recall event history.
- **Workflow observability**: trace queries, step summaries, Prometheus metrics, metrics history, daily token/cost aggregation, readiness checks, and degraded-health states.
- **Guardrails and HITL**: reviewer separation, quality gates, merge gates, release provenance, side-effect approval, and public-sync safety rules.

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
  W --> G["Review / merge gates"]
  E --> P["Workspace, terminal, preview, services"]
  O --> G
  M --> T
```

## Capability Map

The API exposes a public-safe capability profile at:

```http
GET /api/workflow-capabilities
```

That endpoint summarizes the implemented AI workflow surface and points each claim at evidence paths in the repository.

| Area | What is implemented | Evidence |
| --- | --- | --- |
| Agent orchestration | Multi-agent routing, queueing, invocation records, callbacks | `packages/api/src/domains/agents/`, `packages/api/src/routes/queue.ts`, `packages/api/src/routes/invocations.ts` |
| Model integration | Runtime account resolution, agent binding, shared invocation layer | `packages/api/src/config/account-resolver.ts`, `packages/api/src/config/agent-account-binding.ts` |
| Streaming | SSE-compatible provider proxy and usage normalization | `scripts/anthropic-proxy.mjs` |
| Retrieval quality | Recall metrics, trajectories, cross-agent coverage | `packages/api/src/routes/recall-metrics.ts`, `docs/features/F200-memory-recall-eval.md` |
| Observability | OTel-style traces, step summaries, Prometheus metrics, token/cost reports | `packages/api/src/routes/telemetry.ts`, `packages/api/src/routes/usage.ts` |
| Guardrails | SOP, review-only roles, quality gate, merge gate, public sync rules | `docs/SOP.md`, `agent-studio-skills/quality-gate/`, `agent-studio-skills/merge-gate/` |
| Delivery loop | Workspace files, terminal, preview gateway, service lifecycle, desktop packaging | `packages/api/src/routes/workspace.ts`, `packages/api/src/routes/terminal.ts`, `desktop/` |

## Quick Start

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

The repository uses a monorepo gate style: small changes should run the closest package-level checks; release-intended public syncs should run the broader public gate described in `docs/SOP.md`.

## Repository Layout

```text
packages/api/          Fastify API, agent runtime, workflow routes, telemetry, memory, service control
packages/web/          Next.js UI, workspace panels, memory surfaces, interaction states
packages/shared/       Shared schemas, types, registries, command parsing
packages/mcp-server/   MCP-facing runtime surfaces
desktop/               Desktop shell and service manager
agent-studio-skills/   Agent skills, review gates, workflow playbooks
docs/                  SOP, feature specs, design notes, public lessons
scripts/               Runtime helpers, validation scripts, sync tooling
```

## Runtime Notes

- The app is designed for local-first personal or team workspaces.
- Persistent runtime state should not be deleted or flushed during routine development.
- The runtime and alpha environments use separate ports and startup rules; see `docs/SOP.md`.
- Secrets belong in local runtime configuration, not in repository files.

## Security

Read [SECURITY.md](./SECURITY.md) before reporting vulnerabilities or changing runtime/auth behavior. Public documentation intentionally avoids credentials, private URLs, raw logs, and local-only operational secrets.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening issues or pull requests. Feature work is tracked through the repository SOP and feature documents, with review and merge gates for non-trivial changes.

## License

This repository includes an MIT license notice. Required license notices are retained in [LICENSE](./LICENSE).

## Trademarks

See [TRADEMARKS.md](./TRADEMARKS.md) for project naming and third-party trademark notes.
