# F240 provider final release decision

Read-only. Do not modify or run commands. Read only:

- `packages/api/src/domains/agents/services/agents/providers/GrokAgentService.ts`
- `packages/api/test/grok-agent-service.test.js`

Verify all four confirmed defects are now closed:

1. reserved value flags in `--flag=value` and short attached forms;
2. reserved standalone flags in `--continue=true` / `--fork-session=1` forms;
3. max_turns without end preserving the specific reason;
4. max_turns followed by concrete CLI error emitting only one terminal error.

Do not resurrect the rejected `--single` finding: Grok 0.2.93 says `--prompt-file` is single-turn and `--single/-p` itself requires an inline prompt.

Return only remaining concrete P1/P2 findings, then exactly `LGTM` or `CHANGES_REQUIRED`.
