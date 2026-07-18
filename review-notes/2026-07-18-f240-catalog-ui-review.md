# F240 focused review: Atlas catalog + UI preset

Read-only. Do not modify files or run commands. Read only:

- `agent-template.json`
- `packages/api/src/routes/agents.ts`
- `packages/web/src/components/HubAgentEditor.tsx`
- `packages/web/src/components/first-run-quest/TemplateStep.tsx`
- `packages/web/src/components/__tests__/hub-agent-editor.test.tsx` (only the Atlas preset test)
- `packages/api/test/agents-routes-runtime-catalog.test.js` (only the default variant preset test)

Find release-blocking concrete defects in: unique `oss-maintainer` identity, no replacement/collision, non-lead/non-reviewer/self-claim disabled, correct default variant -> UI preset mapping, aliases/model/client/session/budget, and compatibility with templates that do not have matching roles. At most 5 findings; no style advice. End exactly `LGTM` or `CHANGES_REQUIRED`.
