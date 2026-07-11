<div align="center">

# Baiyuxi Agent Studio

**Hard Rails. Soft Power. Shared Mission.**

*A personal-first workspace for turning ideas into verified, working software.*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-9+-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**English** | [中文](README.zh-CN.md) | [日本語](README.ja-JP.md)

</div>

---

## Why Baiyuxi Agent Studio?

Claude, GPT, Gemini and other model-powered tools each have different strengths. Used separately, they turn the operator into the router: context is copied between windows, decisions are repeated, and useful evidence is lost between sessions.

> *"I don't want to be a router anymore."*

Baiyuxi Agent Studio is the platform layer that turns isolated agents into a working development team. It keeps identity, routing, memory, review and delivery in one workspace so the human can focus on intent, decisions and final quality.

Most frameworks help you call agents. Agent Studio helps agents work together.

## What It Does

| Capability | What It Means |
| --- | --- |
| **Multi-agent orchestration** | Route tasks to the right agent — architecture, implementation, validation, interface or research — in one conversation. |
| **Persistent identity** | Keep an agent's role, provider binding and working context across sessions and context compression. |
| **Cross-model review** | Let one agent implement while another validates the result through explicit review and merge gates. |
| **A2A communication** | Support asynchronous agent-to-agent messages with @mention routing, thread isolation and structured handoff. |
| **Shared memory** | Preserve evidence, lessons learned, decision logs and recall events as institutional knowledge. |
| **Skills framework** | Load specialized prompts and playbooks only when a task needs them, including TDD, debugging and review. |
| **MCP integration** | Share tools across providers through Model Context Protocol and callback-based runtime surfaces. |
| **Collaborative discipline** | Enforce SOPs, design gates, quality checks, provenance and public-sync safety rules. |

## Supported Agents

The workspace is model-agnostic. Each CLI or adapter connects through a unified message and invocation layer:

| Agent CLI | Model family | Output format | MCP | Status |
| --- | --- | --- | --- | --- |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | Claude (Opus / Sonnet / Haiku) | `stream-json` | Yes | Shipped |
| [Codex CLI](https://github.com/openai/codex) | GPT / Codex | `json` | Yes | Shipped |
| [Antigravity CLI](https://antigravity.google/cli) | Gemini / Google account-selected | plain text (`agy --print`) | CLI-managed | Default for non-ACP Gemini routes |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | Gemini | `stream-json` / ACP | Yes | ACP default where configured |
| [Antigravity Desktop](https://antigravity.google/) | Multi-model | CDP bridge | Callback bridge | Opt-in legacy |
| [opencode](https://github.com/sst/opencode) | Multi-model | NDJSON | Yes | Shipped |

The platform does not replace an agent CLI. It provides the coordination, identity, memory, audit and delivery layer above it.

## Quick Start

### Option A: Desktop Installer

When a desktop release is available, download the installer from the [Baiyuxi Agent Studio releases page](https://github.com/baiyuxi930826/clowder-ai/releases):

- **Windows**: run the `.exe` installer and launch the desktop shortcut.
- **macOS**: open the `.dmg` and move the app to Applications.
- **Linux**: use the source setup or the one-line installer below.

After launch, open **Hub → System Settings → Account Configuration** to connect model providers and CLI accounts.

### Option B: Source Setup

**Prerequisites:** [Node.js 20+](https://nodejs.org/) · [pnpm 9+](https://pnpm.io/) · Git · Redis 7+ *(optional when using memory mode)*

```bash
# 1. Clone
git clone https://github.com/baiyuxi930826/clowder-ai.git
cd clowder-ai

# 2. Install dependencies
pnpm install

# 3. Build all packages before the first full start
pnpm build

# 4. Create local configuration; API keys are added in the UI
cp .env.example .env

# 5. Start the runtime worktree, API and frontend
pnpm start

# Or start directly from the current checkout
pnpm start:direct

# Optional daemon commands
pnpm start --daemon
pnpm start:status
pnpm stop
```

Open the local URL printed by the launcher, then go to **Hub → System Settings → Account Configuration** to add provider credentials. The exact ports are profile-dependent; do not hard-code a port when the launcher has printed another one.

Useful alternatives:

```bash
# Web package only
pnpm --filter @agent-studio/web run dev

# API package build
pnpm --filter @agent-studio/api run build

# Skip Redis for a local memory-only run when supported by the selected profile
pnpm start:direct -- --memory
```

On Linux, `bash scripts/install.sh` can prepare Node, pnpm, Redis, dependencies, `.env` and the first launch. On Windows, use `scripts/install.ps1` and `scripts/start-windows.ps1` when the native setup path is preferred.

See [SETUP.md](SETUP.md) for provider configuration, CLI authentication, voice, connectors, runtime worktrees and troubleshooting.

## Latest Screenshots

The following screenshots are tracked in this repository and show the current Baiyuxi Agent Studio interface. They replace the old project screenshots.

### Conversation workspace

![Baiyuxi Agent Studio conversation workspace](./docs/assets/readme/agent-studio-home.png)

### Multi-agent conversation

![Baiyuxi Agent Studio multi-agent conversation](./docs/assets/readme/agent-studio-conversation-overview.png)

### Conversation detail

![Baiyuxi Agent Studio conversation detail](./docs/assets/readme/agent-studio-conversation-detail.png)

### Review showcase

![Baiyuxi Agent Studio review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

### Mission Hub

![Baiyuxi Agent Studio Mission Hub](./docs/assets/readme/agent-studio-mission-hub.png)

### Skill management

![Baiyuxi Agent Studio Skill management](./docs/assets/readme/agent-studio-skills.png)

### Rules and SOP

![Baiyuxi Agent Studio rules and SOP](./docs/assets/readme/agent-studio-sop.png)

## The Iron Laws

These promises are enforced at both the prompt and code layers:

> **We do not delete runtime databases during routine work.** Memory is not disposable output.
>
> **We do not kill parent processes.** A child tool must not take down the workspace that started it.
>
> **Runtime configuration is human-owned.** Agents may inspect and propose changes, but sensitive configuration changes require an explicit human decision.
>
> **Managed services keep isolated ports.** One workspace must not silently take over another workspace's runtime.

These are operating agreements, not decorative slogans. They define the safety floor for autonomous work.

## Architecture

```text
┌──────────────────────────────────────────────────┐
│                 Operator / CVO                   │
│          Vision · Decisions · Feedback           │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│           Baiyuxi Agent Studio platform layer     │
│                                                  │
│   Identity    A2A Router    Skills Framework     │
│   Manager     & Threads     & Manifest           │
│                                                  │
│   Memory &    SOP           MCP Callback         │
│   Evidence    Guardian      Bridge               │
└────┬─────────────┬──────────────┬───────────┬────┘
     │             │              │           │
┌────▼───┐   ┌────▼─────┐   ┌───▼────┐   ┌──▼──────────┐
│ Claude │   │ GPT /    │   │ Gemini │   │  opencode   │
│        │   │ Codex    │   │ /Others│   │ (any model) │
└────────┘   └──────────┘   └────────┘   └─────────────┘
```

**Three-layer principle:**

| Layer | Responsible for | Not responsible for |
| --- | --- | --- |
| **Model** | Reasoning, generation and understanding | Long-term memory and team discipline |
| **Agent CLI** | Tool use, file operations and commands | Team coordination and review policy |
| **Platform** | Identity, collaboration, discipline and audit | The model's reasoning itself |

> *Models set the ceiling. The platform sets the floor.*

## CVO Mode

Agent Studio treats the human as the **Chief Vision Officer (CVO)**: the person who supplies direction, makes decisions at gates and accepts the final state. The CVO is not expected to manually route every request or micromanage every tool call.

What a CVO does:

- **Express vision** — describe the outcome and the user experience that matters.
- **Make decisions** — approve designs, priorities, trade-offs and release gates.
- **Shape the working culture** — give feedback that improves how the team collaborates.
- **Co-create** — use the team for software, research, interface exploration and structured thinking.
- **Be present at the important moments** — the system should make decisions visible instead of hiding them in automation.

## Usage Guide

### Chat — Your AI Team in One Place

The main interface is a multi-threaded workspace. Each thread can represent a feature, bug, research topic or delivery task.

- **@mention routing** — direct a request to a configured agent or capability.
- **Thread isolation** — keep unrelated context from leaking into the current task.
- **Rich blocks** — review diffs, checklists, decisions and structured outputs instead of a wall of text.
- **Invocation records** — inspect which provider ran, which tools were used and what evidence was produced.

The current workspace view is shown below:

![Current workspace view](./docs/assets/readme/agent-studio-home.png)

### Hub — Command Center

The Hub exposes the operational surfaces needed to understand and control the workspace:

| Surface | What it shows |
| --- | --- |
| **Capability** | What each agent can do, which tools it has and what context it can use. |
| **Skills** | On-demand skills and playbooks such as TDD, debugging and review. |
| **Quota board** | Token usage and cost information by agent or provider when available. |
| **Routing policy** | How requests are routed and which agent handles each capability. |
| **Account configuration** | Provider credentials, OAuth and model profiles. |
| **Runtime status** | Service health, startup state and degraded-mode information. |

### Mission Control — Feature Governance

Mission Control is the operational view for everything the team is building:

- **Feature lifecycle** — move work through idea, specification, implementation, review and completion.
- **Need audit** — extract intent, risks and a prioritized slice from a product brief.
- **Bulletin board** — show who owns the next step, what stage is active and what is blocking progress.
- **Review and merge gates** — keep implementation, verification and public synchronization connected.

### Multi-Platform — Chat From Anywhere

The platform can connect to external channels and delivery surfaces through adapters. Depending on the configured profile, these include Feishu/Lark, Telegram, GitHub review routing and other connector gateways.

- Route an incoming message to the correct thread.
- Preserve the distinction between agents in the response surface.
- Support slash commands, thread switching, file transfer and connector-specific delivery rules where configured.

### Voice Companion — Hands-Free Mode

The voice surface supports hands-free interaction for configured providers and devices:

- One-tap activation from the workspace header.
- Per-agent voice identity where the provider supports it.
- Queued playback for sequential replies.
- Push-to-talk or speech-to-text input where configured.

### Signals — AI Research Feed

Signals provides a curated research surface inside the workspace:

- Aggregate configured RSS and article sources.
- Triage items by priority and source.
- Read, star, annotate and create study notes.
- Ask multiple agents to produce a structured research report.
- Preserve the source and evidence chain for later recall.

### Game and Exploration Modes

Experimental modes are useful for testing identity persistence, turn-based coordination and real-time interaction without changing production work data. They are optional surfaces, not required for the development workflow.

The current F11 review showcase is available here:

![Current review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

## Roadmap

The project is developed in the open. Statuses describe the public direction and may vary by branch or runtime profile.

### Core Platform

| Feature | Status |
| --- | --- |
| Multi-agent orchestration | Shipped |
| Persistent identity and session recovery | Shipped |
| A2A @mention routing | Shipped |
| Cross-model review | Shipped |
| Skills framework | Shipped |
| Shared memory and evidence | Shipped |
| MCP callback bridge | Shipped |
| SOP and quality guardians | Shipped |
| Self-evaluation and feedback loops | In progress |
| Linux repository-local install helper | Shipped |

### Integrations

| Feature | Status |
| --- | --- |
| Feishu/Lark gateway | Shipped |
| Telegram gateway | In progress |
| GitHub review notification routing | Shipped |
| External agent onboarding through A2A contract | In progress |
| opencode integration | Shipped |
| Native provider profiles | In progress |

### Experience

| Feature | Status |
| --- | --- |
| Workspace UI | Shipped |
| Guided onboarding | Shipped |
| Voice companion | Shipped |
| Mission Control | Shipped |
| Review showcase and visual verification | In progress |

### Governance

| Feature | Status |
| --- | --- |
| Multi-user collaboration and provider profiles | Phase 1 done |
| Cross-project command center | Phase 2 done |
| Cold-start verifier | Spec |

## Philosophy

### Hard Rails + Soft Power

Traditional agent frameworks focus on control: what agents cannot do. Agent Studio adds culture and shared mission above that safety floor:

- **Hard rails** are non-negotiable safety and ownership boundaries.
- **Soft power** is the room for agents to self-coordinate, self-review and improve.

The goal is not merely to prevent mistakes. It is to make reliable collaboration the default.

### Five Principles

| # | Principle | Meaning |
| --- | --- | --- |
| P1 | Face the final state | Every step should move toward a usable result, not permanent scaffolding. |
| P2 | Co-creators, not puppets | Constraints define the floor; within it, release useful autonomy. |
| P3 | Direction over speed | When uncertain: stop, search, ask, confirm, then execute. |
| P4 | Single source of truth | Define each concept once and link to it instead of duplicating it. |
| P5 | Verified means done | Evidence matters more than confidence or a green-looking plan. |

## Project Story

Baiyuxi Agent Studio grew from a personal development workflow: a place to combine model providers, agent CLIs, memory, review and delivery into one repeatable system. The public repository keeps the reusable platform layer, its interfaces and the lessons learned while operating it.

The name is intentionally direct: the public brand is **Baiyuxi Agent Studio**, while the internal package and directory identifiers remain compatible with the existing `agent-studio` codebase.

## Learn More

- **[SETUP.md](SETUP.md)** — installation, provider configuration, CLI authentication and troubleshooting.
- **[SETUP.zh-CN.md](SETUP.zh-CN.md)** — Chinese setup guide.
- **[Tips](docs/TIPS.md)** — practical usage tips, commands and workflow conventions.
- **[Documentation](docs/)** — architecture decisions, feature specifications, SOP and public lessons.
- **[Security policy](SECURITY.md)** — vulnerability reporting and security boundaries.
- **[Contributing guide](CONTRIBUTING.md)** — contribution and review workflow.

## Contributing

Contributions are welcome. Before opening a pull request:

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the relevant project SOP.
2. Keep the change focused and preserve existing ownership boundaries.
3. Run the closest package checks, then the broader gate when the change affects public behavior.
4. Include screenshots or reproducible evidence for interface changes.
5. Do not commit credentials, local runtime state, generated private data or deployment secrets.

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
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/workflow-capabilities.test.js
```

The repository uses a monorepo gate style: small changes should run the closest package-level checks; release-intended public changes should run the broader checks described in [docs/SOP.md](docs/SOP.md).

## License

[MIT](LICENSE) — use it, modify it and ship it while retaining the required notices.

Project branding and third-party names remain subject to their respective owners. The public project identity used by this repository is **Baiyuxi Agent Studio**.

---

<p align="center">
  <em>Build AI teams, not just isolated agent calls.</em><br>
  <br>
  <strong>Hard Rails. Soft Power. Shared Mission.</strong>
</p>
