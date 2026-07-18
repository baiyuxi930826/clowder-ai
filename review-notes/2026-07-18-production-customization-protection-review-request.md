# Review Request: Production customization protection v4

Review-Target-ID: release-contract-v4
Branch: codex/release-contract-v4

## What

Replace the flat production marker list with a fail-closed, versioned capability contract. The trusted release gate protects both source and regression-test markers for:

- Atlas/Grok CLI, including catalog identity, shared client type, provider wiring, runtime catalog preservation, external CLI binary, external Grok home, and persistent resume state.
- Exact `Baiyuxi Agent Studio` branding in both production header paths.
- Session auto-title candidate generation and explicit apply flow.
- Stitch workbench shell.
- Scheduled-eval source-ref fail-close behavior.

The release runbook pins both root-owned systemd drop-ins, preserves production overlays byte-for-byte, requires isolated 3103/3104 + Redis 6398 smoke, and compares read-only SHA-256 key/value digest sets for every pre-existing Redis 6399 conversation/session key before and after restart. A missing or changed pre-existing key triggers immediate rollback.

## Original requirements

> 修复被覆盖的内容，如何确保后续不会被覆盖。
>
> 为什么前端还是这个名字，我之前已经让你改成 Baiyuxi，你上次给我覆盖掉了。
>
> 重要的是不能每次发布新功能把原有的内容覆盖了。
>
> 这些通过什么控制。
>
> 把这些都落实。

Source: current operator task and `feature-specs/2026-07-18-production-customization-protection.md`.

Judge the change against the operator outcome: an immutable release must be rejected before cutover when it drops any registered customization, its regression test, its external runtime binding, or production data/config continuity.

## Architecture ownership

Architecture cell: none (release tooling and operational policy)
Map delta: none
Why: the change adds no Store, Queue, Router, Adapter, Dispatcher, Binding, or runtime product boundary; it validates existing cells at the immutable-release boundary.

## Tradeoffs

- Marker-based protection is intentionally explicit. A customization is protected only after it is committed to main and registered with source and test markers; the runbook makes registration part of “done.”
- The Redis guard allows new keys but treats a missing or changed pre-existing value as damage. It therefore requires a production write-silence window from the before-snapshot through the after-snapshot comparison.
- Redis evidence stores only key/value hashes, never raw keys or values.
- The trusted gate is external and versioned (`v4`); a candidate cannot weaken its own gate, and later policy changes require `v5` rather than overwriting `v4`.

## Self-check evidence

- `pnpm check:production-release`: 38/38 passed.
- Focused API suites: 213/213 passed.
- Focused Web suites: 10/10 passed.
- Shared Grok routing: 1/1 passed.
- API, Web, and MCP production builds: passed.
- `pnpm install --frozen-lockfile`: passed.
- `git diff --check`: passed.
- LF-clean checkout Biome: 3868 files passed.
- Root artifact guards: empty.

Known environment limitation: full `pnpm check` on Windows advances through Biome and feature truth, then the pre-existing SOP codegen test fails because it invokes `spawnSync('pnpm')` and Windows exposes `pnpm.cmd` (`ENOENT`). The full check must be rerun on the Linux release candidate and block cutover if it fails.

## Review focus

- Can a candidate bypass the capability contract or substitute its own contract?
- Are path traversal, symlink, file-kind, executable-bit, ownership, and group/world-write checks fail-closed?
- Does systemd parsing risk logging secrets or accepting duplicate/ambiguous bindings?
- Does the Redis guard cover every persistent conversation/session key family, remain strictly read-only, propagate every Redis failure, and reliably trigger rollback after cutover?
- Are Atlas/Grok, Baiyuxi branding, session naming, Stitch, and eval protections complete enough for the stated incident?

## Open questions

- Should future contracts replace substring markers with hashes/AST assertions for selected critical files?

## Decision requested

Return `LGTM` or `CHANGES_REQUIRED` with P1/P2/P3 findings. Treat any bypass that permits a protected customization or production conversation state to be lost at cutover as a release blocker.

## Review round 1 remediation

The first review returned `CHANGES_REQUIRED`. All P1/P2 findings were reproduced with failing tests before implementation.

- Candidate contract, preserved config, capability markers, build artifact/stamp, manifest/stage marker, and both systemd drop-ins require regular files. Every release-relative file is realpath-contained in the candidate. Each mutable runtime child must be a non-symlink of the declared kind whose realpath stays inside the external runtime root and outside both releases.
- Aggregate Redis counts were replaced with per-prefix SHA-256 key/value digest sets using read-only `SCAN` + `DUMP`.
- Systemd parsing accepts only `[Service]`, comments, and one declared `Environment="KEY=absolute-path"` per line. Resets, `UnsetEnvironment`, ambiguous lines, duplicates, and undeclared keys fail closed.
- The contract pins auto-title non-apply/apply assertions, the PATCH-backed `updateThreadTitle` call, scheduled-eval missing/mismatched-source fail-close paths, and the exact former bad-brand negative assertion.
- The containment helper uses `path.relative` boundaries.

## Review round 2 remediation

The second review found two Redis continuity holes and one operational false-positive risk. All were reproduced in the runbook test before implementation.

- Session coverage is now `agent-studio:session*`, which includes `sessions`, `session-chain`, `session-active`, `session-cli`, and `session-by-chainkey`; `agent-studio:runtime-session*` is tracked separately for runtime resume chains.
- `SCAN` output is captured with an explicit status check instead of process substitution. Every `DUMP`, before-snapshot, after-snapshot, PING, and DBSIZE failure has an explicit branch; failures after cutover call `rollback_release` before exit.
- The runbook requires a production write-silence window through the digest comparison. New keys are allowed; missing or changed pre-existing values trigger rollback.

Failure-mode sweep: all Redis key builders under `packages/api/src/infrastructure/redis-keys` and the shared session key path were inspected. The persistent resume chains above were added; no Redis 6399 write, migration, restore, delete, or raw-value logging was introduced. `scripts/check-fallback-layers.mjs` does not exist in this repository, so that optional checker could not be run; no fallback layer was added by the fix.

Latest red-to-green evidence:

- The focused runbook test first failed on the missing `agent-studio:session*` contract.
- The updated focused runbook suite passes 12/12.
- The complete production-release suite passes 38/38.
