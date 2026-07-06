# Baiyuxi Agent Studio

Baiyuxi Agent Studio is Baiyuxi's personal multi-agent development workspace.

It organizes development-team roles such as Lead Architect, Code Reviewer, Frontend Designer, Runtime Engineer, Visual QA Agent, Tooling Engineer, and Research Analyst into one local-first engineering workflow.

## Local Development

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
```

Web-only checks:

```bash
pnpm --filter @agent-studio/web run dev
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
```

Primary repository:

```bash
git clone https://github.com/baiyuxi930826/baiyuxi-agent-studio.git
```

Required MIT license notices are retained in `LICENSE`.
