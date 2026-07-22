# Agent Studio production release (v18)

This runbook is the canonical copy-on-write release path for Baiyuxi Agent Studio. It preserves the currently running release, production Redis 6399, release-external SQLite/uploads/config, Baiyuxi branding, session naming, Stitch, Grok/skills, and Atlas bounded continuation.

The executable implementation is `scripts/production-release-orchestrator.sh`; shared fail-closed functions are in `scripts/lib/production-release-safety.sh`. Do not retype or selectively copy shell fragments from this document.

## Invariants

- Never pull in `current` or edit a running release.
- Never stage on 3003/3004. Staging owns only 3103/3104/4110 and Redis 6398.
- Redis 6399 is read-only to the release process: no flush, migration, restore, or manual mutation.
- Never delete failed candidates, previous releases, rollback material, staging evidence, or release logs during a release.
- The target must be the exact remote `main` SHA and a Git descendant of `OLD`.
- The complete `/` -> `/opt` -> `/opt/ai-relay` -> `$ROOT` ancestry plus `$ROOT/data`, `$ROOT/deploy-scripts`, and `$ROOT/release-gates`, the gate, its manifest, the orchestrator, and the safety library are root-owned, non-symlinked, and not group/world writable before any controlled read, lock, status, log, or provisioning write is opened.
- `approve-stage` is created only after isolated Browser/API acceptance. `approve-production` is created only after production acceptance.
- The external systemd services are the only process supervisor for 3003/3004. A cutover deliberately stops/replaces those processes after the rollback pointer and script exist.

Every release shell and every generated child shell uses `umask 0022`. The host-wide lock is `$ROOT/deploy-scripts/release.lock`; the production root cannot be overridden, and release and rollback both validate the root-owned non-symlink `deploy-scripts` authority before using `flock -n` on that same file.

Every generated external orchestrator must begin with `umask 0022`. `sudo` may independently apply the target user's umask, so the checked-in `run_as_clowder_in()` helper resets it inside the `clowder` boundary. The generated heredoc verifies `test "\$(umask)" = 0022`. The canonical implementation is equivalent to `run_as_clowder_in "$NEW" pnpm check`, while also pinning the external toolchain and memory limit. These exact safety modes remain mandatory:

```bash
RELEASE_CONTROL="$ROOT/data/release-control/${TARGET_SHA:0:12}"
install -d -o root -g root -m 0700 "$RELEASE_CONTROL"
install -o root -g root -m 0600 /dev/null "$RELEASE_STATUS"
chmod 0700 "$ROLLBACK_SCRIPT"
```

`release-gates/v7`, `release-gates/v8`, `release-gates/v9`, `release-gates/v10`, `release-gates/v11`, `release-gates/v12`, `release-gates/v13`, `release-gates/v14`, `release-gates/v15`, `release-gates/v16`, and `release-gates/v17` are retained as historical evidence only; v18 is the active gate and must not be bootstrapped from a candidate.

## 1. Establish immutable identities

```bash
set -Eeuo pipefail
umask 0022
test "$(umask)" = 0022

ROOT=/opt/ai-relay/clowder-ai-jd
OLD=$(readlink -f "$ROOT/current")
OLD_SHA=$(sudo -H -u clowder git -C "$OLD" rev-parse HEAD)
TARGET_SHA=$(sudo -H -u clowder git -C "$OLD" ls-remote origin refs/heads/main | cut -f1)
test "$OLD" = "$ROOT/releases/${OLD_SHA:0:12}"
sudo -H -u clowder git -C "$OLD" merge-base --is-ancestor "$OLD_SHA" "$TARGET_SHA"
printf 'old=%s\nold_sha=%s\ntarget_sha=%s\n' "$OLD" "$OLD_SHA" "$TARGET_SHA"
```

Record the values before any candidate is created. If `current`, remote `main`, or either service changes before launch, stop and repeat preflight.

## 2. Provision the independent v18 trust boundary

Gate provisioning is a separate operator action from candidate construction. It uses a clean, independently checked GitHub `main` checkout at the exact merged SHA. It must not read the three gate files from `$NEW`, a candidate release, `current`, or a failed release.

The three independently hashed gate files are:

- `scripts/verify-production-release.mjs`
- `scripts/materialize-release-skills.mjs`
- `scripts/production-release-contract.json`

The independently reviewed deployment files are:

- `scripts/production-release-orchestrator.sh`
- `scripts/lib/production-release-safety.sh`

On the trusted operator machine, compute both manifests from the independently fetched exact SHA and compare the SHA with `git ls-remote origin main`. Transfer the files and manifests without printing their contents into the production log. On the host, install once:

```bash
ROOT=/opt/ai-relay/clowder-ai-jd
TRUSTED_GATE_DIR="$ROOT/release-gates/v18"
INDEPENDENT_GATE_MANIFEST="$ROOT/release-gates/v18.INDEPENDENT-SHA256SUMS"
TRUSTED_DEPLOY_DIR="$ROOT/deploy-scripts/v18"
INDEPENDENT_DEPLOY_MANIFEST="$ROOT/deploy-scripts/v18.INDEPENDENT-SHA256SUMS"

for authority in / /opt /opt/ai-relay "$ROOT" "$ROOT/data" "$ROOT/deploy-scripts" "$ROOT/release-gates"; do
  test -d "$authority" && test ! -L "$authority"
  test "$(stat -c '%u' "$authority")" -eq 0
  mode=$(stat -c '%a' "$authority")
  test $((8#$mode & 8#022)) -eq 0
  test "$(realpath -e "$authority")" = "$authority"
done

test ! -e "$TRUSTED_GATE_DIR"
test ! -e "$TRUSTED_DEPLOY_DIR"
install -d -o root -g root -m 0755 "$TRUSTED_GATE_DIR" "$TRUSTED_DEPLOY_DIR/lib"
install -o root -g root -m 0444 verify-production-release.mjs materialize-release-skills.mjs production-release-contract.json "$TRUSTED_GATE_DIR/"
install -o root -g root -m 0555 production-release-orchestrator.sh "$TRUSTED_DEPLOY_DIR/"
install -o root -g root -m 0444 production-release-safety.sh "$TRUSTED_DEPLOY_DIR/lib/"
install -o root -g root -m 0444 v18.INDEPENDENT-SHA256SUMS "$INDEPENDENT_GATE_MANIFEST"
install -o root -g root -m 0444 v18-orchestrator.INDEPENDENT-SHA256SUMS "$INDEPENDENT_DEPLOY_MANIFEST"
chmod 0555 "$TRUSTED_GATE_DIR" "$TRUSTED_DEPLOY_DIR" "$TRUSTED_DEPLOY_DIR/lib"
(cd "$TRUSTED_GATE_DIR" && sha256sum -c "$INDEPENDENT_GATE_MANIFEST")
(cd "$TRUSTED_DEPLOY_DIR" && sha256sum -c "$INDEPENDENT_DEPLOY_MANIFEST")
```

Existing versioned directories are never overwritten. A later gate policy change requires a new versioned directory. The candidate's checked-in contract must remain byte-identical to the pre-provisioned v18 contract. The orchestrator only calls `verify_preprovisioned_trusted_gate`; it contains no gate bootstrap path.

## 3. Launch the copy-on-write orchestrator

Launch as root from an external SSM shell or root-owned tmux session, never from Agent Studio itself:

AWS-RunShellScript defaults to `/bin/sh`. Never send `set -o pipefail` directly to the implicit SSM shell. Every SSM payload for this runbook must either stay strictly POSIX (`set -eu`, no Bash syntax) or immediately replace the interpreter with an explicit Bash entrypoint such as `commands=["exec /usr/bin/env bash -lc '...'"]`. The release and rollback commands use the explicit Bash form.

```bash
ROOT=/opt/ai-relay/clowder-ai-jd
TARGET_SHA=<exact-merged-main-sha>
OLD_SHA=<recorded-old-sha>
LABEL=${TARGET_SHA:0:12}
ORCHESTRATOR="$ROOT/deploy-scripts/v18/production-release-orchestrator.sh"

test "$(stat -c '%a:%U:%G' "$ORCHESTRATOR")" = 555:root:root
tmux new-session -d -s "agent-studio-release-$LABEL" \
  "$ORCHESTRATOR '$TARGET_SHA' '$OLD_SHA' '$LABEL'"
```

The orchestrator validates the complete production-root ancestry before reading its release-external bundle or opening the host lock. It clones the exact SHA without production config, runs the release-external trusted pre-build gate (`pre-build`), and only then permits candidate-controlled install/build/check inside a uniquely named bounded systemd scope. Both the main build and the isolated staging web build are bracketed by trusted gates that reject production config paths and build-loadable dotenv inputs. The orchestrator does not copy production config into either build tree or inject `LUCCC_API_KEY` into either build process; candidate code executes only after its exact source and protected capabilities pass the independent pre-build trust verdict. A build scope that retains any detached process is killed and fails the release.

After every candidate-controlled build has finished, root atomically refreshes `.env` and `.agent-studio` into NEW and STAGE_CODE. The atomic directory sync recursively assigns the requested target uid/gid while preserving sensitive file modes, so a root-owned `0600` source credential becomes a `clowder`-owned `0600` staging credential rather than an unreadable copy. The persistent `.agent-studio` authority is likewise normalized recursively to `clowder`, checked for zero mismatched descendants, and traversed/read as the real `clowder` user before cutover; `freeze_release_tree` is never applied to the release-external persistent root. The release-external verifier then runs the trusted pre-secret gate (`pre-secret`) against the exact staged tree and independently provisioned v18 contract. That gate is mandatory before `LUCCC_API_KEY` is read. Only after its verdict does the orchestrator read the key exactly once from the production process environment, scan controlled paths for its value, and pass it through the standard input inherited by the transient scope. `systemd-run --scope` inherits stdin and must not be combined with the incompatible `--pipe` option. The key is exported only inside the unprivileged staging child; it is never a `sudo --preserve-env` entry or command-line argument, so systemd/sudo command logging cannot persist the value. There is no probe or trust-bypass mode.

## 4. Isolated acceptance before approve-stage

Forward only staging ports and verify:

- 3104 API health, 3103 Baiyuxi Agent Studio page, 4110 preview gateway, Redis 6398 with its exact staging `dir`.
- Create a staging-only smoke session through 3104, refresh, and reopen it from 3103. Do not copy production Redis 6399 scheduler/session state into Redis 6398; real existing sessions are verified only after production cutover.
- Session auto-title shows a candidate without overwriting, and persists only after Apply.
- Baiyuxi brand, Stitch workbench, Grok provider/account/model, skills, and protected capability gate remain present.
- A single user message causes one initial Atlas invocation, a `continue` checkpoint, a trusted 30-second wake, and a second Agent turn without a second user message. Record run ID, invocation IDs, round metadata, task ID, final `completed`, `pending_task_id=null`, and `error_count=0`.
- No `.env*`, staging runner, or staging log contains `LUCCC_API_KEY=` or its value. The key exists only in the isolated process environment. After stage stop, its private tmux server and PIDs are gone.

Only then create the root-owned marker:

```bash
install -o root -g root -m 0600 /dev/null "$ROOT/data/release-control/$LABEL/approve-stage"
```

The safe stop path compares Redis 6398 `CONFIG GET dir` with the exact staging Redis directory using an explicit `if`. A mismatch returns failure and never executes `SHUTDOWN`, including when `stop_stage || true` is used by an error trap. Stage env cleanup is idempotent and runs on success, error, INT, and TERM.

The private tmux server is addressed with the same `-L` socket used at launch. It runs inside a uniquely named transient systemd scope with `KillMode=control-group`; launch-pending is set before the scope starts. Its server PID, socket path, pane PIDs, and descendant start times are captured. Stop first kills that private server and its entire scope, then uses only captured PID/start-time identities for bounded TERM/KILL cleanup. It refuses success until the cgroup, socket, and ports 3103/3104/4110/6398 are gone, including a process that called `setsid` and reparented away from tmux.

## 5. Cutover and automatic rollback boundary

Before stopping production, the orchestrator:

- snapshots Redis 6399 key/value hashes without writing Redis; values are canonicalized by Redis type so a restart cannot change a digest solely because hash/set iteration order changed, invalid UTF-8 fails closed instead of collapsing distinct binary values to replacement characters, every SCAN/TYPE/value read is checked explicitly through mode-0600 temporary files, and any read or canonicalization failure removes partial files and never publishes a completed digest;
- creates an immutable rollback pointer and a root 0700 one-command rollback script;
- after staging fully stops, transfers the production root, releases parent, and complete candidate tree to root authority before any destructive synchronization; future clones are root-precreated and temporarily delegated only for the build;
- preflights or creates both systemd drop-in directories and validates them as root-owned, non-symlinked 0755 directories;
- selects an existing shared persistent root only after proving both running service mount namespaces and both loaded drop-ins use it; when both namespaces still resolve to OLD, OLD remains the authority; any mixed namespace fails closed;
- validates/creates `$ROOT/data/runtime/release-config`, rejects symlinks and every non-regular/non-directory child, and retains the pre-cutover authority backup;
- captures a root-owned mode-0600, SHA256-verified OLD systemd identity bundle before the BindPaths transaction, covering both base units plus the managed 25/30/35/36/37 drop-ins and the loaded FragmentPath, DropInPaths, ExecStart, Environment, and BindPaths properties; every ExecStart entry retains path/argv/error policy while excluding only volatile start time, PID, and exit metadata that necessarily change after restart;
- installs and validates all four BindPaths drop-ins as one transaction while production is still running: shared `.env` and `.agent-studio` for both units, plus API `packages/api/data/logs` and web `packages/web/public/vendor` for the main unit;
- syncs shared state into a fresh same-parent directory beside NEW, revalidates NEW after the copy, and uses bounded rename/restore instead of running `rsync --delete` against the live candidate target;
- runs the trusted gate.

The drop-in transaction snapshots all four targets as present/absent before any write, uses same-directory atomic file replacement, performs `daemon-reload`, and verifies both units loaded the exact drop-in paths. A failure before the cutover boundary restores all original states and reloads systemd. The logs drop-in pins production PATH to the same external Node 22.23.1 toolchain used to rebuild and probe `better-sqlite3`, and sets `AGENT_STUDIO_IMMUTABLE_RELEASE=1`, so startup can probe but can never rebuild inside a frozen release. The logs and vendor sources are regular, non-symlinked release-external directories; the trusted verifier rejects symlinks, FIFOs, sockets, and other special entries. At the cutover boundary the transaction is committed. Rollback restores the OLD base units, 25/30 inputs, and release-specific 36 runtime drop-in before OLD's first start. It retains 35 config and 37 vendor only in the explicit `authoritative` branch after validating their exact shared-state contracts; the provisional/local-authority branch restores the OLD copies instead. This prevents OLD code from running with NEW-only PATH/immutable settings while keeping post-cutover shared writes visible when the shared authority is authoritative.

It then deliberately executes:

```bash
systemctl stop clowder-ai-jd.service clowder-ai-jd-auth.service
```

The migration phase is durably recorded as `provisional` while the running namespaces still use OLD and as `authoritative` only after final synchronization. After both services stop, a provisional OLD authority receives one final atomic OLD-to-persistent refresh before persistent-to-NEW synchronization. An already authoritative persistent root is never overwritten from OLD. The orchestrator then freezes both OLD and NEW, verifies their exact Git identities and clean tracked trees, reruns the trusted gate, rechecks `abort` at every cutover boundary, atomically changes `current`, and restarts both services. Any failure after the cutover boundary calls the generated external rollback path.

Rollback validates its independent manifest, acquires the same host lock, rejects a stale pointer or dirty/mutable OLD tree, and converts post-lock preflight or signal failures into `ROLLBACK_FAILED`. A dirty/mutable NEW is recorded as a warning but cannot block emergency recovery to verified OLD. Disaster recovery first repoints `current=OLD`, restores and verifies the SHA256-pinned OLD systemd identity, reloads systemd, starts both services, and completes bounded OLD-specific health, cgroup, Git identity, FragmentPath/ExecStart/Environment, and selected shared-authority namespace verification. A partial systemd restore fails before the first OLD start and records the preserved `evidence_dir`. Staging cleanup runs only after OLD is healthy and is best-effort; failure is recorded as `cleanup=failed` without blocking recovery. The legacy-config migration follow-up is also post-health and non-blocking. Health or pointer failures still produce `ROLLBACK_FAILED` and must never claim `ROLLED_BACK`.

In the authoritative branch, rollback keeps the validated persistent BindPaths installed so OLD reads the latest shared config and post-cutover state; the local-authority branch restores OLD's captured drop-ins instead.

## 6. Production acceptance before approve-production

At `PROD_AUTO_READY`, verify:

- `current` and build stamps equal NEW; OLD and failed releases/logs still exist.
- 3004 health and 3003 public frontend are healthy; both systemd services are active.
- Both service mount namespaces show `.env` and `.agent-studio` bound to the release-external shared state by device/inode equality.
- Redis 6399 PING/DBSIZE works and the before/after protected core hashes show zero missing or changed records.
- Existing production sessions continue to open; Baiyuxi brand, candidate-only auto-title/apply, Stitch, Grok/skills, and uploads/config remain intact.
- Repeat the single-message Atlas two-round automatic-continuation acceptance in production.
- Perform a rollback-after-write namespace check: create a benign application-owned canary through the normal application path, prove it appears under the shared state root and is visible from both NEW and the rollback target namespace, then remove it through the same application-owned path. Do not write Redis 6399 manually.

Only after all checks pass:

```bash
install -o root -g root -m 0600 /dev/null "$ROOT/data/release-control/$LABEL/approve-production"
```

At both approvals, emergency markers win. `abort` plus `approve-stage` stops staging and fails as a control conflict; `rollback` plus `approve-production` rolls back and fails. Each approval is resolved twice before leaving its wait loop, then again before the cutover boundary, after stop, before pointer switch, after restart, and immediately before COMPLETE, so a stale approval cannot mask a newly arrived emergency marker.

If any production behavior fails, create mode-0600 `rollback` in the control directory or run the recorded one-command rollback script from an external root shell. Report the failed command, release log, rollback status, and final `current` pointer.
