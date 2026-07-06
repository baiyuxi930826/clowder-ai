# Contributing

This is Baiyuxi's personal development workspace. External contributions are accepted only when Baiyuxi explicitly invites them.

## Local Setup

```bash
git clone https://github.com/baiyuxi930826/baiyuxi-agent-studio.git
cd baiyuxi-agent-studio
pnpm install
pnpm dev
```

## Engineering Rules

- Keep changes scoped to the requested feature or fix.
- Preserve runtime data and local configuration unless the task explicitly requires a migration.
- Run focused verification before handing work back.
- Prefer role-based review: Lead Architect for architecture, Code Reviewer for safety and regression risk, Frontend Designer for UI quality.
- Keep public copy aligned with Baiyuxi Agent Studio and development-team agent roles.

## Pull Requests

If a PR is requested:

- Include a short summary.
- List tests or checks that were run.
- Call out any migration, data, or configuration risk.
- Do not include secrets, tokens, local credentials, private subscription URLs, or personal runtime data.

## Issue Reports

For bugs, include:

- Reproduction steps.
- Expected behavior.
- Actual behavior.
- Logs or screenshots with secrets removed.
