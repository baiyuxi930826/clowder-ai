# Atlas Feishu Issue Sync Review Request

Review-Target-ID: atlas-feishu-issue-sync
Branch: codex/atlas-feishu-issue-sync

## Original Requirements

Source: `feature-specs/2026-07-23-atlas-feishu-issue-table-sync.md`

- Connect every online Atlas task to the existing Feishu Base table `tblTMltaSkABda4M`.
- Preserve the existing `Atlas 任务` primary table and its current synchronization behavior.
- Keep the 17 curated GitHub Issue rows intact; online task rows must use a disjoint key namespace.
- Use the independent Atlas Feishu application and CLI configuration; never reuse Hermes credentials.
- Adjust the Issue-table projection to the workflow: task, status, maintainer update, next step, Grok thread, refresh time, follow-up flag, and attribution.
- Make restart/retry idempotent and fail closed on ambiguous duplicate remote rows.

Please judge the diff against those requirements, not only for local correctness.

## Architecture Ownership

- Architecture cell: Atlas bounded-continuation Feishu synchronization adapter and its SQLite outbox binding.
- Map delta: none.
- Why: this extends the existing F240 sync adapter with an optional second projection target; it does not add a parallel store, queue, router, dispatcher, or ownership boundary.

## Change Summary

- Adds schema V29 with an independent Issue target and per-target delivery revision/record ID.
- Adds `ATLAS_FEISHU_ISSUE_TABLE_ID` configuration and startup wiring.
- Writes primary task ledger first, Issue projection second, and acknowledges the snapshot only after both succeed.
- Uses `atlas-run:<runId>` as the Issue-table unique key, disjoint from curated `repo#issue` records.
- Resets only secondary delivery state when the Issue target changes.

## Technical Open Questions

- Is the primary-then-secondary-then-ack sequence safe under every crash point?
- Does `setIssueTarget` correctly backfill an upgraded V28 database and safely handle later target changes?
- Can any query or exact-match behavior collide with or overwrite curated Issue rows?
- Is the optional-target behavior backward compatible when `ATLAS_FEISHU_ISSUE_TABLE_ID` is absent?

## Value Open Questions

- None. The operator explicitly selected the target table and approved the integration.

## Self-check Evidence

- Focused Atlas config/store/service tests: 21 passed, 0 failed.
- Schema and related migration tests: 34 passed, 0 failed.
- `pnpm build`: passed for all workspace packages.
- `pnpm check`: Biome, feature truth, SOP, skill surfaces, production release, and env checks passed until existing Windows-only start-profile tests failed on EPERM temp cleanup and missing WSL `/bin/bash`.
- Full repository tests exposed unrelated Windows/runtime baseline failures; all modified Atlas and schema suites passed.
- `git diff --check`: passed.
- Root media/design artifact gate: empty.
- Main worktree was not modified by this change; it retains only pre-existing untracked deployment artifacts.

## Review Focus

1. Crash consistency and lease/ack semantics across both remote writes.
2. V28-to-V29 migration and fresh-database idempotency.
3. Isolation from curated `repo#issue` records and Hermes credentials.
4. Backward compatibility of the original primary table.
