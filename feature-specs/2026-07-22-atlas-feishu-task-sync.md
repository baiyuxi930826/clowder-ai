# Atlas Feishu Task Sync Implementation Plan

**Feature:** F240 — `docs/features/F240-forge-grok-opensource-agent.md`
**Goal:** Mirror every durable Atlas continuation task and every later lifecycle transition into one Feishu Base row without letting Feishu availability affect Atlas execution.
**Acceptance Criteria:** AC-E1 all existing and future Atlas runs enter the durable sync outbox; AC-E2 one run maps to one Feishu row across retries and restarts; AC-E3 all Atlas terminal and non-terminal statuses are mirrored; AC-E4 Feishu failures retry with bounds and never fail Atlas checkpoints; AC-E5 startup can create a dedicated Base or reuse an explicitly configured target; AC-E6 focused tests, schema tests, typecheck, and repository checks pass.
**Architecture cell:** `identity-session` + `action-plane`
**Map delta:** none
**Map delta why:** This extends the existing Atlas persisted lifecycle and F162 Lark ActionService boundary; it does not create a new ownership cell.
**Architecture:** SQLite remains authoritative for Atlas task state. A V28 trigger writes the latest desired version to a durable outbox in the same transaction; a single serial worker leases pending rows and mirrors them through `LarkActionService`, using Run ID lookup before create to recover from create-success/local-crash windows. Feishu is an eventually consistent read model and cannot block or mutate Atlas execution.
**Tech Stack:** TypeScript, better-sqlite3, Fastify lifecycle hooks, official `lark-cli base +base-create/+record-search/+record-upsert` shortcuts, Node test runner.
**前端验证:** No — no web UI changes.

---

## Finish line

Starting the API with `ATLAS_FEISHU_SYNC_ENABLED=true` produces or reuses an `Atlas 任务` table (inside a configured existing Base when only its token is supplied, otherwise in a dedicated `Atlas 任务台账` Base), backfills every existing `atlas_continuation_runs` row, and keeps exactly one row per `run_id` current for all future state transitions.

Not building: two-way edits from Feishu into Atlas, Feishu Task-v2 objects, arbitrary Base schema migration, or public deployment in this change.

## Terminal schema

`atlas_feishu_sync_target` stores the selected Base/table. `atlas_feishu_sync_outbox` stores one desired mirror version per `run_id`, the remote `record_id`, retry metadata, and a short lease. Database triggers enqueue on every Atlas run insert/update and V28 backfills existing runs.

The Feishu table fields are: `任务目标`, `任务ID`, `状态`, `当前进度`, `下一步`, `会话ID`, `用户ID`, `当前轮次`, `最大轮次`, `错误次数`, `启动时间`, `更新时间`, `到期时间`, `待执行调度ID`, `是否终态`.

## Stateful object census

### Object 1: Atlas continuation run (existing lifecycle owner: `AtlasContinuationController`)

The sync feature never writes this object. Its complete status set is `running`, `completed`, `needs_approval`, `blocked`, `failed`, `cancelled_by_user`, `limit_reached`.

### Object 2: Feishu sync target (owner: `AtlasFeishuTaskSyncStore`)

| State | Event | Next state |
|---|---|---|
| absent | enabled startup without explicit target | create Base, persist target |
| absent | enabled startup with explicit token/table | persist explicit target |
| configured | same target observed | unchanged |
| configured | explicit target changes | replace target, clear all remote record IDs, requeue all rows |

### Object 3: Outbox row (owner: `AtlasFeishuTaskSyncStore`)

| State | Event | Next state |
|---|---|---|
| absent | Atlas row insert/update or V28 backfill | pending |
| pending | worker claim | leased |
| leased | remote search/upsert succeeds | synced or pending-newer-version |
| leased | remote call fails | retry-wait with bounded exponential backoff |
| leased | process dies | pending again after lease expiry |
| synced | Atlas row changes | pending with same remote record ID |

## Invariants

- INV-1: every `atlas_continuation_runs` row has one outbox row after V28; tested by migration backfill and insert/update trigger tests.
- INV-2: Feishu failures never change or reject Atlas task state; tested with a failing mirror executor.
- INV-3: one `run_id` maps to at most one effective Feishu row; tested by search-before-create and crash-retry behavior.
- INV-4: marking an older desired version synced cannot hide a newer local state; tested by version-aware acknowledgement.
- INV-5: only one worker owns an outbox row before lease expiry; tested with competing claims.
- INV-6: changing target invalidates old `record_id` mappings and requeues every row; tested in the store suite.
- INV-7: all seven Atlas statuses map to valid Base values and correct terminal flags; tested as a table-driven projection test.

## Adversarial scenarios

- Crash after remote create but before local acknowledgement: next worker searches exact Run ID and updates the existing row.
- Concurrent drain calls: store lease lets only one caller receive a row.
- Atlas state changes during a remote request: acknowledgement records only the snapshot version and leaves the newer desired version pending.
- API restarts with expired lease: row is claimable again.
- Missing CLI/auth/scope: target setup or write logs a bounded error; Atlas state remains authoritative and backlog remains pending.

### Task 1: Lock V28 outbox behavior with failing tests

**Files:**
- Modify: `packages/api/src/domains/memory/schema.ts`
- Create: `packages/api/test/atlas-feishu-task-sync-store.test.js`
- Create: `packages/api/src/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncStore.ts`

1. Add tests for backfill, trigger enqueue, leases, version-aware acknowledgement, target change, and retry timing.
2. Run `pnpm --filter @agent-studio/api build && node --test packages/api/test/atlas-feishu-task-sync-store.test.js`; expect RED because V28/store do not exist.
3. Add V28 tables/triggers and the minimal store implementation.
4. Rerun the focused test; expect PASS.

### Task 2: Extend the governed Lark Base adapter

**Files:**
- Modify: `packages/api/src/infrastructure/enterprise/LarkActionService.ts`
- Modify: `packages/api/src/infrastructure/enterprise/lark-types.ts`
- Modify: `packages/api/test/infrastructure/lark-action-service.test.js`

1. Add failing tests for custom Base schema creation, Run ID record search, record create, and record update.
2. Implement typed calls to `base +base-create`, `base +record-search`, and `base +record-upsert`; pass JSON via one flag and keep all writes inside ActionService audit logging.
3. Run the focused Lark service test; expect PASS.

### Task 3: Build the serial mirror worker

**Files:**
- Create: `packages/api/src/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncService.ts`
- Create: `packages/api/test/atlas-feishu-task-sync-service.test.js`

1. Add failing tests for all status projections, create/update, search-before-create recovery, serial draining, and non-fatal retries.
2. Implement target bootstrap, row projection, lease-based drain, bounded backoff, timer start/stop, and redacted logs.
3. Run focused tests; expect PASS.

### Task 4: Wire runtime configuration and lifecycle

**Files:**
- Modify: `packages/api/src/index.ts`
- Modify: `packages/api/src/config/env-registry.ts`
- Modify: `.env.example`
- Modify: `packages/api/test/config-secrets.test.js`
- Modify: `scripts/check-env-registry.test.mjs`

1. Add failing config/registry tests for `ATLAS_FEISHU_SYNC_ENABLED`, target token/table, identity, and interval.
2. Instantiate the worker only when enabled, start it after Atlas reconciliation, and stop it in Fastify `onClose`.
3. Verify disabled startup performs no Feishu calls and enabled startup preserves pending rows when unavailable.

### Task 5: Update F240 truth source and run gates

**Files:**
- Modify: `docs/features/F240-forge-grok-opensource-agent.md`
- Modify: `docs/ROADMAP.md`

1. Add Phase E and AC-E1..E6, explicitly defining one-way eventual consistency and no two-way control.
2. Run focused API tests, `pnpm --filter @agent-studio/api build`, changed-file Biome, env/schema checks, feature truth check, and full relevant API tests.
3. Inspect `git diff --check`, `git status`, and changed-file scope before handoff.
