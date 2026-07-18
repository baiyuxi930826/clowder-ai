# Production Customization Protection Implementation Plan

**Feature:** Production release governance hardening for Baiyuxi Agent Studio
**Goal:** Make every declared production customization fail closed during release verification, including the complete Grok CLI provider and its release-external runtime dependencies.
**Acceptance Criteria:** AC1-AC7 below
**Architecture cell:** identity-session
**Map delta:** none
**Map delta why:** This extends the existing release policy and provider deployment checks without adding a new runtime owner, store, queue, or router.
**Architecture:** A versioned, root-owned verifier outside each release reads a byte-identical candidate contract. The contract groups protected source and test markers by capability and declares generic release-external environment requirements; the verifier checks Git lineage, clean source, build identity, configuration equality, external state, capabilities, skills, and Grok CLI runtime bindings before cutover.
**Tech Stack:** Node.js ESM, node:test, JSON release contract, Git, systemd, pnpm
**前端验证:** Yes - isolated 3103/3104/Redis 6398 verification must cover the brand and editable auto-title flow.

---

## Finish line

A candidate release cannot be cut over if it drops a registered customization, its regression-test contract, Grok provider wiring, the Grok CLI executable/Home bindings, persistent runtime state, or rollback evidence.

Not building: automatic Redis migration, automatic secret copying outside the existing preserved configuration list, a self-updating trusted gate, or a production restart from an Agent Studio child process.

## Acceptance criteria

- **AC1:** The release contract exposes unique protected capability IDs for Baiyuxi branding, Stitch workbench, editable session auto-title, Atlas/Grok CLI, and scheduled-eval fail-close behavior.
- **AC2:** Each protected capability contains required source markers and required regression-test markers; missing files or text fail verification.
- **AC3:** Atlas/Grok protection covers `GrokAgentService`, provider exports/registry wiring, environment registry, API tests, direct custom-model transport, and the `opensource-ops` skill surface.
- **AC4:** The verifier generically validates release-external environment files and their required file/directory targets. Production Grok checks require `AGENT_GROK_CLI_COMMAND` to resolve to an executable file and `AGENT_STUDIO_GROK_HOME` to resolve to a directory outside both releases.
- **AC5:** The trusted production gate is upgraded to a new immutable version; candidate policy must be byte-identical to it and cannot overwrite the previous gate.
- **AC6:** Existing byte-identical configuration inheritance, eight release-external mutable runtime paths, skill materialization, build stamps, Git lineage, clean checkout, staging-complete marker, rollback pointer, and Redis 6399 non-mutation rules remain enforced.
- **AC7:** Isolated smoke uses 3103/3104/6398 and proves old session loading, exact Baiyuxi branding, editable auto-title candidate/apply, Stitch surfaces, and an Atlas/Grok non-destructive invocation before production cutover.

## Task 1: Contract tests first

**Files:**
- Modify: `scripts/production-release-runbook.test.mjs`
- Modify: `scripts/verify-production-release.test.mjs`

1. Add failing assertions for trusted gate v4, unique required capability IDs, Grok source/test coverage, and generic external runtime requirements.
2. Add verifier fixtures for an external Grok environment file, executable command, and Home directory.
3. Add failing cases for missing capability test markers, missing Grok CLI, Grok Home inside a release, and candidate contract drift.
4. Run `pnpm check:production-release` and confirm the new tests fail for the intended missing implementation.

## Task 2: Minimal verifier and contract implementation

**Files:**
- Modify: `scripts/production-release-contract.json`
- Modify: `scripts/verify-production-release.mjs`

1. Replace flat source markers with `protectedCapabilities`, each with a stable ID plus source and test markers.
2. Add generic `externalEnvironmentRequirements` keyed by a named CLI `--external-env-file <id>=<absolute-path>` binding.
3. Validate contract shape, unique IDs, safe paths, root-owned/read-only systemd files on Linux, release-external targets, type, and executable bit.
4. Preserve all existing verifier checks and return evidence counts for capabilities and external requirements.
5. Run focused tests until green, then refactor without changing behavior.

## Task 3: Release process and operator contract

**Files:**
- Modify: `docs/operations/agent-studio-production-release.md`
- Modify: `docs/features/F240-forge-grok-opensource-agent.md`

1. Upgrade the documented trusted gate directory without overwriting v3.
2. Add the Grok systemd drop-in as a required external gate input and document the root ownership/mode requirements.
3. Make the protected capability registration rule explicit: a production customization is incomplete until source markers, test markers, runtime dependencies, and smoke evidence are registered.
4. Preserve the exact rollback-before-restart and external systemd restart wording.

## Task 4: Verification and delivery

1. Run `pnpm check:production-release`.
2. Run focused Grok tests after API build.
3. Run `pnpm test`, `pnpm lint`, `pnpm check`, and monorepo build.
4. Run isolated staging only on 3103/3104/6398 and capture behavior evidence.
5. Obtain independent review, push a PR, wait for CI/review, and merge to `main` only when all P1/P2 findings are resolved.
6. Build a new immutable production release from the exact merged SHA, install the new trusted gate under a new version, preserve `OLD`/`rollback-current`, announce external systemd process replacement, cut over, and verify production.
7. On any failure, atomically restore `OLD`, restart the old release, and report the failed command, log, and current pointer.
