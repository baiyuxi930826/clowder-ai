# F240 focused read-only review: Grok provider

You are an independent release-blocking reviewer. Do not modify any file and do not run commands. Read only these files:

1. `packages/api/src/domains/agents/services/agents/providers/GrokAgentService.ts`
2. `packages/api/src/domains/agents/services/agents/providers/grok-event-transform.ts`
3. `packages/api/test/grok-agent-service.test.js`
4. `packages/api/test/grok-event-transform.test.js`
5. `packages/api/src/domains/agents/services/index.ts`
6. `packages/api/src/index.ts`
7. `packages/shared/src/types/agent.ts`

Review for concrete P1/P2/P3 defects only, especially:

- prompt or credentials leaking through argv, logs, env, temp file permissions or cleanup;
- user args overriding prompt/model/resume/cwd/output format;
- incorrect Grok CLI 0.2.93 flags or resume semantics;
- thought/text/end parsing, missing-end/cancel/timeout/nonzero-exit fail-closed behavior;
- duplicate terminal error/done or success reported without EndTurn;
- sessionId loss or unsafe session reuse;
- provider registration/routing regressions.

For every finding include file, exact mechanism, triggering case, severity and minimal fix. Do not report style preferences. End with exactly one release signal: `LGTM` or `CHANGES_REQUIRED`.
