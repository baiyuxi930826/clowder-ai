---
doc_kind: incident
created: 2026-08-14
---

# CLI raw archive immutable-release permission incident

## Bug diagnosis capsule

| Field | Evidence |
| --- | --- |
| Symptom | Agent replies could complete, but the API journal emitted `EACCES: permission denied, mkdir './data/cli-raw-archive'`; raw CLI evidence was not retained. |
| Evidence | Production release `74ddb5909fad` ran from `packages/api`, with `CLI_RAW_ARCHIVE_DIR` unset. The immutable release tree was `root:root` mode `0755`, while `packages/api/data/logs` was the declared persistent writable bind target. |
| Root cause | `CliRawArchive` resolved its default to `packages/api/data/cli-raw-archive`, one level outside the release contract's writable logs mount, then attempted to create it as the unprivileged service user. |
| Diagnostic strategy | Correlate the current API PID and journal stack with its working directory, effective environment, release ownership, and the release contract's namespace bind targets. |
| Timeout strategy | If a real invocation produces no archive after the focused tests pass, inspect the invocation-specific service log and mount namespace before changing another path. |
| Warning strategy | Do not edit `current`, broadly change release ownership, or add an ad-hoc service override. Preserve immutable-release and rollback boundaries. |
| User-visible correction | Raw CLI evidence is written beneath the existing persistent logs boundary without a permission warning; reply behavior remains unchanged. |
| Acceptance | Focused tests pin the shared default, env registry, and env-summary path. Stage and production each must complete a real agent reply, create its invocation archive under `data/logs/cli-raw-archive`, and show zero archive `EACCES` lines for the new API PID. |

## Fix

- Define the runtime default once as `./data/logs/cli-raw-archive` and reuse it
  from the archive writer and environment-summary route.
- Keep the same literal in the environment registry because the generated
  operator reference intentionally parses literal defaults; a regression test
  pins the registry value to the runtime default.
- Treat blank overrides as unset and keep `CLI_RAW_ARCHIVE_DIR` as an explicit
  startup-only override for non-production setups.
- Point the log-health forensic layer at the same persistent directory and
  mirror relative/absolute override resolution.

## Verification

- Red/green focused tests for the writer, registry, and route.
- API type/build validation and repository checks.
- Local focused verification: 50 tests passed, API build passed, repository
  lint passed, and `logs-health.sh` passed shell syntax validation.
- The full Windows test/check baseline still contains unrelated failures from
  missing internal-only fixtures and MSYS path semantics; Linux CI is the
  release authority for the complete repository gate.
- Immutable stage and production acceptance using an invocation-specific
  archive file; archive contents are not printed because they can contain user
  prompts.
