# Contributing

This is Baiyuxi's personal development workspace. External contributions are accepted only when Baiyuxi explicitly invites them.

## Local Setup

```bash
git clone https://github.com/baiyuxi930826/clowder-ai.git
cd clowder-ai
pnpm install
pnpm dev
```

## Engineering Rules

- Keep changes scoped to the requested feature or fix.
- Preserve runtime data and local configuration unless the task explicitly requires a migration.
- Run focused verification before handing work back.
- Prefer role-based review: Ethan for architecture and implementation, Owen for safety and regression risk, Andy for UI quality, Nora for research and context.
- Keep public copy aligned with Baiyuxi Agent Studio and development-team agent roles.
- Project-level skill mounts cover `.claude/skills`, `.codex/skills`, `.gemini/skills`, and `.kimi/skills`.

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
