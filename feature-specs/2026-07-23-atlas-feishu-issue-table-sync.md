# Atlas Feishu Issue Table Sync Implementation Plan

**Feature:** F240 — `docs/features/F240-forge-grok-opensource-agent.md`
**Goal:** Keep the existing Atlas task ledger intact while continuously mirroring every durable Atlas run into the operator-selected open-source Issue tracking table.
**Acceptance Criteria:** AC-I1 the existing `Atlas 任务` target remains authoritative and unchanged; AC-I2 `ATLAS_FEISHU_ISSUE_TABLE_ID` enables a second table in the same configured Base; AC-I3 existing runs are backfilled once and later lifecycle changes update one secondary row per `run_id`; AC-I4 the secondary projection uses only the existing Issue-table fields and never overwrites the manually curated `repo#issue` rows; AC-I5 either destination failure retains the outbox row for retry without changing Atlas state; AC-I6 focused tests, schema tests, typecheck, repository checks, staging acceptance, and production readback pass.
**Architecture cell:** `identity-session` + `action-plane`
**Map delta:** none
**Map delta why:** This extends the existing F240 durable outbox and F162 Lark ActionService boundary with a second projection; no new ownership cell is introduced.
**Architecture:** SQLite remains authoritative. V29 adds a secondary target and independent issue-table acknowledgement fields to the existing outbox; one serial worker writes the generic task ledger first and the Issue projection second, then acknowledges both snapshots atomically. Secondary rows use `atlas-run:<run_id>` as `唯一键`, so existing manually curated `repo#issue` records are never selected or overwritten.
**Tech Stack:** TypeScript, better-sqlite3, Fastify lifecycle hooks, governed `LarkActionService`, `lark-cli`, Node test runner.
**前端验证:** No — no web UI changes.

---

## Finish line

Production keeps syncing the current generic table and also writes every current/future Atlas run to Base `DFnRbCrtSacxZesvRN8c1LLNnKd`, table `tblTMltaSkABda4M`. The supplied `view=vewRgJbitq` remains presentation-only; the runtime binds the table ID.

Not building: two-way Feishu control, automatic GitHub polling, mutation of the 17 curated `repo#issue` rows, Hermes credential reuse, or a second worker.

## Terminal schema

- `atlas_feishu_issue_sync_target`: singleton secondary Base/table target.
- `atlas_feishu_sync_outbox.issue_synced_updated_at`: last Atlas revision delivered to the Issue table.
- `atlas_feishu_sync_outbox.issue_record_id`: stable remote row handle for diagnostics.
- `ATLAS_FEISHU_ISSUE_TABLE_ID`: optional secondary table ID; requires `ATLAS_FEISHU_BASE_TOKEN`.
- Secondary unique key: `atlas-run:<run_id>`.

The secondary projection writes only existing fields: `贡献任务`, `唯一键`, `任务类型`, `审核状态`, `最新维护者动态`, `下一步`, `来源Grok会话`, `最后刷新`, `是否需要跟进`, and `贡献归属`.

## Stateful object census

### Object 1: Primary Atlas Feishu target

Unchanged from V28. It remains the generic `Atlas 任务` table and owns the primary `record_id`.

### Object 2: Issue-table target

| State | Event | Next state |
|---|---|---|
| absent | no secondary env | disabled |
| absent | configured startup | persisted; all outbox rows become secondary-pending |
| configured | same target observed | unchanged |
| configured | table changes | replace target; clear secondary acknowledgements only |

### Object 3: Dual-delivery outbox row

| State | Event | Next state |
|---|---|---|
| primary pending | worker claim | leased |
| secondary pending | worker claim with issue target enabled | leased |
| leased | both required writes succeed | both revisions acknowledged |
| leased | either write fails | retry-wait; neither revision acknowledgement advances |
| synced | Atlas run changes | both projections pending at the newer revision |

## Invariants

- INV-I1: enabling the Issue target never changes the persisted primary target or primary record IDs.
- INV-I2: each run maps to one secondary key, `atlas-run:<run_id>`.
- INV-I3: a secondary target change clears only secondary delivery state and backfills every run.
- INV-I4: secondary delivery is required for acknowledgement only when configured.
- INV-I5: remote failures never mutate `atlas_continuation_runs`.
- INV-I6: an older acknowledgement cannot hide a newer Atlas revision.
- INV-I7: no Hermes/default CLI directory is introduced; Atlas keeps its isolated CLI config.

## Adversarial scenarios

- Secondary create succeeds and the process crashes before acknowledgement: exact unique-key search finds and updates the existing row.
- Primary succeeds but secondary fails: retry repeats the idempotent primary update and retains the secondary backlog.
- Secondary target is disabled: V28 primary behavior is byte-for-byte compatible.
- Secondary table ID changes: only secondary record mappings reset; the primary table does not backfill unnecessarily.
- Existing curated record has `唯一键=repo#issue`: it is never matched because online rows always search `atlas-run:<run_id>`.

## Tasks

1. Add RED config/service/store tests for the optional Issue target, projection, dual delivery, crash recovery, and target-change backfill.
2. Run the focused suite and confirm the new assertions fail for missing V29/config behavior.
3. Add V29 schema/state, config/registry wiring, secondary projection, and serial dual delivery.
4. Run focused tests until green, then update `.env.example` and F240 truth source.
5. Run quality gates: focused tests, schema tests, build, check, diff checks, and artifact hygiene.
6. Deploy through the existing copy-on-write release path, add `ATLAS_FEISHU_ISSUE_TABLE_ID=tblTMltaSkABda4M` without exposing credentials, restart with rollback protection, and verify both table targets plus real row readback.
