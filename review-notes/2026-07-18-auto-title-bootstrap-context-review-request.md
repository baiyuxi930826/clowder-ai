# Review Request: Auto-title bootstrap context filtering

Review-Target-ID: pr11-auto-title-hidden-messages
Branch: fix/pr11-auto-title-hidden-messages

## What
Fixes a regression where `POST /api/threads/:id/auto-title` could choose unmarked session bootstrap/navigation context as the editable title candidate.

The new filter excludes messages whose content starts with internal context envelopes such as `[导航]`, `[Session Continuity]`, `[Session Recall]`, `Dispatch Mission Context`, or `[对话历史增量 ...]` before local extraction or injected title generation sees them.

## Why
Operator screenshot showed the candidate-name dialog filled with prompt/bootstrap text similar to `200 条以前的原始任务/需求消息...` instead of a usable session name. Existing PR11 filtering only covered messages already tagged as hidden internal timeline messages, so old or unmarked bootstrap content still leaked into derived title candidates.

## Original Requirements
Source: `review-notes/2026-07-13-auto-thread-title-review-request.md`

> mission: 会话命名功能
> Andy 建议在「重命名对话」附近新增智能命名入口，生成中有 loading，成功 toast。
> Nora 建议第一版可一键应用，旁边已有手动重命名兜底。

Please verify the candidate dialog now presents a usable thread topic and not internal route/session context.

## Architecture Ownership
Architecture cell: thread-management
Map delta: none
Why: Only narrows message eligibility inside the existing thread route auto-title pipeline; no new Store/Queue/Router/Adapter/Dispatcher/Binding.

## Tradeoff
This is a bounded content-shape guard for legacy/unmarked internal context blocks. It does not try to infer every bad title string, which keeps the extraction behavior stable for normal user/agent messages.

## Open Questions
Technical OQ: Are the bootstrap markers broad enough for current Codex/Claude/Antigravity session context envelopes without accidentally excluding legitimate user messages?

Value OQ: None.

## Self-Check Evidence
- Red test first: `node --test --test-name-pattern "unmarked bootstrap context" packages/api/test/threads-endpoint.test.js` failed with actual title `对话历史增量-智能窗口 200 条以前的原始任务/需求消息和“根`.
- Build: `pnpm --dir packages/api exec tsc --pretty false` passed.
- Regression test: `node --test --test-name-pattern "unmarked bootstrap context" packages/api/test/threads-endpoint.test.js` passed.
- Auto-title suite: `node --test --test-name-pattern "auto-title" packages/api/test/threads-endpoint.test.js` passed.
- Format whitespace: `git diff --check` passed.
- Biome targeted: `pnpm biome check packages/api/src/routes/threads.ts packages/api/test/threads-endpoint.test.js --max-diagnostics=120` exited 0 with existing complexity warnings in `threads.ts`.
- Artifact hygiene: root media/design checks returned no matches.

