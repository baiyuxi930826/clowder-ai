# F240 focused read-only review: Atlas catalog and contribution harness

You are an independent release-blocking reviewer. Do not modify any file and do not run commands. Read only these files/directories:

1. `agent-template.json`
2. `packages/api/src/routes/agents.ts`
3. `packages/web/src/components/HubAgentEditor.tsx`
4. `packages/web/src/components/first-run-quest/TemplateStep.tsx`
5. `packages/web/src/components/hub-agent-editor.model.ts`
6. `agent-studio-skills/opensource-ops/SKILL.md`
7. `agent-studio-skills/opensource-ops/references/`
8. `scripts/opensource-ops-contract.test.mjs`
9. `scripts/production-release-contract.json`
10. `docs/features/F240-forge-grok-opensource-agent.md`

Review for concrete P1/P2/P3 defects only, especially:

- Atlas colliding with or replacing existing agents, becoming lead/reviewer, self-claiming or self-reviewing;
- template default-variant preset breaking other templates or creating the wrong agentId/client/model/aliases;
- catalog overlay/private field compatibility;
- quantity KPI, small-bug farming, project/PR sprawl, missing maintainer signal or unauthorized public writes escaping the skill/restrictions;
- contradictions between feature ACs, tests and shipped behavior;
- release contract omissions that would make production miss the skill or agent.

For every finding include file, exact mechanism, triggering case, severity and minimal fix. Do not report style preferences. End with exactly one release signal: `LGTM` or `CHANGES_REQUIRED`.
