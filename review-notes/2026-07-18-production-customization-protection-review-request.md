# Review Request: Production customization protection v4

Review-Target-ID: release-contract-v4
Branch: codex/release-contract-v4

## What

Replace the flat production marker list with a fail-closed, versioned capability contract. The trusted release gate now protects both source and regression-test markers for:

- Atlas/Grok CLI, including catalog identity, shared client type, provider wiring, runtime catalog preservation, external CLI binary, and external Grok home.
- Exact `Baiyuxi Agent Studio` branding in both production header paths.
- Session auto-title candidate generation and explicit apply flow.
- Stitch workbench shell.
- Scheduled-eval source-ref fail-close behavior.

The release runbook additionally pins both root-owned systemd drop-ins, preserves all production overlays byte-for-byte, requires isolated 3103/3104 + Redis 6398 smoke, and snapshots Redis 6399 conversation-key counts using read-only commands before/after restart with immediate rollback on loss.

## Original Requirements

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

Please judge the change against the operator outcome: an immutable release must be rejected before cutover when it drops any registered customization, its regression test, its external runtime binding, or production data/config continuity.

## Architecture Ownership

Architecture cell: none (release tooling and operational policy)
Map delta: none
Why: the change adds no Store, Queue, Router, Adapter, Dispatcher, Binding, or runtime product boundary; it validates existing cells at the immutable-release boundary.

## Tradeoffs

- Marker-based protection is intentionally explicit. A new customization is not protected until it is committed to main and registered with source and test markers; the runbook makes that registration part of “done.”
- Redis verification counts core conversation keys rather than hashing values, so it detects deletion/loss without reading or logging user content.
- The trusted gate is external and versioned (`v4`); a candidate cannot weaken its own gate, and later policy changes require `v5` rather than overwriting `v4`.

## Self-check evidence

- `pnpm check:production-release`: 29/29 passed.
- Focused API suites: 213/213 passed.
- Focused Web suites: 10/10 passed.
- Shared Grok routing: 1/1 passed.
- API, Web, and MCP production builds: passed.
- `pnpm install --frozen-lockfile`: passed.
- `git diff --check`: passed.
- LF-clean checkout Biome: 3868 files passed.
- Root artifact guards: empty.
- Target worktree: clean.

Known environment limitation: full `pnpm check` on Windows advances through Biome and feature truth, then the pre-existing SOP codegen test fails because it invokes `spawnSync('pnpm')` and Windows exposes `pnpm.cmd` (`ENOENT`). The full check must be rerun on the Linux release candidate and block cutover if it fails.

## Review focus

- Can a candidate bypass the capability contract or substitute its own contract?
- Are path traversal, symlink, file-kind, executable-bit, ownership, and group/world-write checks fail-closed?
- Does systemd parsing risk logging secrets or accepting duplicate/ambiguous bindings?
- Does the Redis guard remain strictly read-only and reliably trigger rollback on core-key loss?
- Are the Atlas/Grok, Baiyuxi branding, session naming, Stitch, and eval protections complete enough for the stated incident?

## Open Questions

### Technical

- Should future contracts replace substring markers with hashes/AST assertions for selected critical files?
- Should the read-only Redis continuity guard eventually compare per-prefix counts rather than one aggregate?

### Value

None. The operator explicitly requested all listed protections be implemented.

## Decision requested

Return `LGTM` or `CHANGES_REQUIRED` with P1/P2/P3 findings. Treat any bypass that permits a protected customization or production conversation state to be lost at cutover as a release blocker.

## Review round 1 remediation

The first review returned `CHANGES_REQUIRED`. All P1/P2 findings were reproduced with failing tests before implementation.

- P1 symlink/containment: candidate contract, preserved config, capability markers, build artifact/stamp, manifest/stage marker, and both systemd drop-ins now require regular files. Every release-relative file is realpath-contained in the candidate. Each mutable runtime child must be a non-symlink of the declared kind whose realpath stays inside the external runtime root and outside both releases.
- P1 Redis continuity: aggregate counts were removed. The runbook now keeps per-prefix SHA-256 key/value digest sets using read-only `SCAN` + `DUMP`. New keys are allowed; a pre-existing key missing or its serialized value changing causes immediate rollback. Raw key names and values are never persisted or logged.
- P2 systemd semantics: parsing is strict and accepts only `[Service]`, comments, and one declared `Environment="KEY=absolute-path"` per line. Resets, `UnsetEnvironment`, ambiguous lines, duplicates, and undeclared keys fail closed.
- P2 marker completeness: the contract now pins explicit auto-title non-apply/apply assertions, the PATCH-backed `updateThreadTitle` call, the scheduled-eval mismatched-source fail-close path/test, and the exact former `白玉犀 Agent Studio` negative assertion.
- P3 containment helper: replaced prefix slicing with `path.relative` containment.

Failure-mode sweep: the common invariant was “no release trust decision may follow a candidate-controlled indirection or use a lossy aggregate.” All verifier filesystem reads and all four Redis core prefixes were scanned; sibling boundaries above were fixed, not only the originally cited call sites. `scripts/check-fallback-layers.mjs` does not exist in this repository, so that optional checker could not be run; no fallback layer was added by the fix.

Red-to-green evidence:

- Initial remediation run: 8 expected failures (marker/build/systemd/runtime symlink, reset/unset, incomplete semantic markers, aggregate Redis guard).
- Focused verifier after remediation: 22/22 passed, including candidate contract, preserved config, marker, artifact, stamp, runtime-child, and systemd symlink cases.
- Production release suite after remediation: 35/35 passed before the final sweep additions; rerun is required on the remediation commit before release.
