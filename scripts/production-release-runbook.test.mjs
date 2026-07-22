import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const runbookUrl = new URL('../docs/operations/agent-studio-production-release.md', import.meta.url);
const orchestratorUrl = new URL('./production-release-orchestrator.sh', import.meta.url);
const safetyUrl = new URL('./lib/production-release-safety.sh', import.meta.url);
const contractUrl = new URL('./production-release-contract.json', import.meta.url);
const ciWorkflowUrl = new URL('../.github/workflows/ci.yml', import.meta.url);
const windowsSmokeWorkflowUrl = new URL('../.github/workflows/windows-smoke.yml', import.meta.url);

describe('production release v18 runbook', () => {
  it('uses the committed release-external orchestrator and an independent immutable gate', async () => {
    const [runbook, orchestrator] = await Promise.all([
      readFile(runbookUrl, 'utf8'),
      readFile(orchestratorUrl, 'utf8'),
    ]);
    assert.match(runbook, /TRUSTED_GATE_DIR="\$ROOT\/release-gates\/v18"/);
    assert.match(runbook, /INDEPENDENT_GATE_MANIFEST/);
    assert.match(runbook, /production-release-orchestrator\.sh/);
    assert.match(runbook, /must not read the three gate files from `\$NEW`/);
    assert.match(runbook, /Existing versioned directories are never overwritten/);
    assert.match(orchestrator, /TRUSTED_GATE_VERSION=v18/);
    assert.match(orchestrator, /verify_preprovisioned_trusted_gate/);
    assert.doesNotMatch(orchestrator, /install[^\n]*\$NEW\/scripts\/verify-production-release/);
    assert.doesNotMatch(orchestrator, /mkdir[^\n]*TRUSTED_GATE_DIR/);
  });

  it('pins SSM execution to explicit bash instead of inheriting AWS-RunShellScript sh', async () => {
    const runbook = await readFile(runbookUrl, 'utf8');
    assert.match(runbook, /AWS-RunShellScript defaults to `\/bin\/sh`/);
    assert.match(runbook, /commands=\["exec \/usr\/bin\/env bash/);
    assert.match(runbook, /Never send `set -o pipefail` directly to the implicit SSM shell/);
    if (process.platform !== 'win32') {
      const wrapped = spawnSync(
        '/bin/sh',
        ['-c', "exec /usr/bin/env bash -c 'set -o pipefail; printf explicit-bash'"],
        {
          encoding: 'utf8',
        },
      );
      assert.equal(wrapped.status, 0, wrapped.stderr);
      assert.equal(wrapped.stdout, 'explicit-bash');
    }
  });

  it('keeps fork pull request code off every self-hosted runner', async () => {
    const [ciWorkflow, windowsSmokeWorkflow] = await Promise.all([
      readFile(ciWorkflowUrl, 'utf8'),
      readFile(windowsSmokeWorkflowUrl, 'utf8'),
    ]);
    const trustedEventGuard =
      "if: github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository";

    assert.equal(ciWorkflow.match(/runs-on: \[self-hosted,/g)?.length, 4);
    assert.equal(ciWorkflow.split(trustedEventGuard).length - 1, 4);
    assert.equal(windowsSmokeWorkflow.match(/runs-on: \[self-hosted,/g)?.length, 1);
    assert.equal(windowsSmokeWorkflow.split(trustedEventGuard).length - 1, 1);
    assert.doesNotMatch(`${ciWorkflow}\n${windowsSmokeWorkflow}`, /pull_request_target:/);
  });

  it('documents two approvals, isolated ports, process-only secrets, and bounded rollback', async () => {
    const [runbook, orchestrator] = await Promise.all([
      readFile(runbookUrl, 'utf8'),
      readFile(orchestratorUrl, 'utf8'),
    ]);
    for (const marker of ['approve-stage', 'approve-production']) assert.match(runbook, new RegExp(marker));
    for (const port of ['3103', '3104', '4110', '6398']) assert.match(runbook, new RegExp(port));
    assert.match(runbook, /Redis 6399 is read-only/);
    assert.match(runbook, /single user message/);
    assert.match(runbook, /without a second user message/);
    assert.match(runbook, /LUCCC_API_KEY=/);
    assert.match(runbook, /ROLLBACK_FAILED/);
    assert.match(runbook, /rollback-after-write namespace check/);
    assert.match(runbook, /persistent BindPaths installed/);
    assert.match(runbook, /trusted pre-secret gate/);
    assert.match(runbook, /trusted pre-build gate/);
    assert.match(runbook, /does not copy production config into either build tree or inject `LUCCC_API_KEY`/);
    assert.match(runbook, /complete production-root ancestry/);
    assert.match(runbook, /before `LUCCC_API_KEY` is read/);
    assert.match(runbook, /any read or canonicalization failure/);
    assert.match(runbook, /never publishes a completed digest/);
    assert.match(orchestrator, /--phase pre-secret --config-authority "\$CONFIG_SOURCE"/);
    assert.match(orchestrator, /--phase pre-build/);
    assert.doesNotMatch(orchestrator, /STAGE_SECRET_PROBE_ONLY/);
    assert.match(
      orchestrator,
      /STAGE_TRUST_VERIFIED=1[\s\S]*inject_stage_secret_from_process[\s\S]*launch_stage_scope/,
    );
  });

  it('preflights every release authority before the first trust-boundary provisioning write', async () => {
    const runbook = await readFile(runbookUrl, 'utf8');
    const preflight = runbook.indexOf('for authority in / /opt /opt/ai-relay');
    const firstInstall = runbook.indexOf('install -d -o root -g root -m 0755 "$TRUSTED_GATE_DIR"');
    assert.ok(preflight >= 0 && firstInstall > preflight);
    for (const authority of ['$ROOT/data', '$ROOT/deploy-scripts', '$ROOT/release-gates']) {
      const authorityCheck = runbook.indexOf(`"${authority}"`, preflight);
      assert.ok(authorityCheck >= preflight && authorityCheck < firstInstall, `${authority} must be preflighted`);
    }
  });

  it('pins release umask and safe modes even when SSM or tmux inherited a permissive umask', async () => {
    const [runbook, orchestrator] = await Promise.all([
      readFile(runbookUrl, 'utf8'),
      readFile(orchestratorUrl, 'utf8'),
    ]);
    assert.match(orchestrator, /^set -Eeuo pipefail\numask 0022\ntest "\$\(umask\)" = 0022/m);
    assert.match(orchestrator, /run_as_clowder_in\(\)[\s\S]*umask 0022/);
    assert.match(orchestrator, /install -d -o root -g root -m 0700 "\$CONTROL"/);
    assert.match(orchestrator, /install -o root -g root -m 0600 \/dev\/null "\$RELEASE_STATUS"/);
    assert.match(orchestrator, /install_root_text_atomically "\$ROLLBACK_SCRIPT" 0700 700/);
    assert.match(orchestrator, /stat -c '%a:%U:%G' "\$ROLLBACK_SCRIPT"[\s\S]*700:root:root/);
    assert.match(runbook, /root-owned, non-symlinked, and not group\/world writable/);

    const sandbox = await mkdtemp(join(tmpdir(), 'agent-studio-v11-modes-'));
    const previousUmask = process.platform === 'win32' ? null : process.umask(0o000);
    try {
      const directory = join(sandbox, 'control');
      const file = join(sandbox, 'status');
      await mkdir(directory, { mode: 0o700 });
      await writeFile(file, 'status\n', { mode: 0o600 });
      if (process.platform !== 'win32') {
        assert.equal((await stat(directory)).mode & 0o022, 0, 'must not be group/world writable');
        assert.equal((await stat(file)).mode & 0o022, 0, 'must stay safe under umask 0000');
      }
    } finally {
      if (previousUmask !== null) process.umask(previousUmask);
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it('resets and verifies umask inside every clowder privilege boundary', async () => {
    const orchestrator = await readFile(orchestratorUrl, 'utf8');
    const helper = orchestrator.match(/run_as_clowder_in\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(helper, 'child-umask helper must exist');
    assert.match(helper, /sudo -H -u clowder bash -c/);
    assert.match(helper, /umask 0022/);
    assert.match(helper, /test "\$\(umask\)" = 0022/);
  });

  it('shares mutable release config across NEW and rollback while preserving release-external data', async () => {
    const [contract, orchestrator, safety] = await Promise.all([
      readFile(contractUrl, 'utf8').then(JSON.parse),
      readFile(orchestratorUrl, 'utf8'),
      readFile(safetyUrl, 'utf8'),
    ]);
    assert.equal(contract.version, 5);
    assert.deepEqual(contract.preservedPaths, []);
    assert.equal(contract.persistentReleaseState.rootPath, '/opt/ai-relay/clowder-ai-jd/data/runtime/release-config');
    assert.equal(contract.persistentReleaseState.bindFilePaths.length, 2);
    assert.deepEqual(
      contract.persistentReleaseState.mounts.map(({ statePath, kind }) => [statePath, kind]),
      [
        ['.env', 'file'],
        ['.agent-studio', 'directory'],
      ],
    );
    assert.match(orchestrator, /BindPaths=\$PERSISTENT_CONFIG_ROOT\/\.env:\$ROOT\/current\/\.env/);
    assert.match(orchestrator, /BindPaths=\$PERSISTENT_CONFIG_ROOT\/\.agent-studio:\$ROOT\/current\/\.agent-studio/);
    assert.match(orchestrator, /verify_persistent_bind_namespaces/);
    assert.match(orchestrator, /normalize_release_config_authority_owner "\$PERSISTENT_CONFIG_ROOT"/);
    assert.match(
      orchestrator,
      /sudo -H -u clowder test -r "\$PERSISTENT_CONFIG_ROOT\/\.agent-studio\/credentials\.json"/,
    );
    assert.match(safety, /verify_unit_bind_namespace clowder-ai-jd\.service/);
    assert.match(safety, /verify_unit_bind_namespace clowder-ai-jd-auth\.service/);
    assert.equal(contract.immutableRuntimeState.rootPath, '/opt/ai-relay/clowder-ai-jd/data/runtime');
    assert.deepEqual(
      contract.immutableRuntimeState.bindFiles.map(({ path }) => path),
      [
        '/etc/systemd/system/clowder-ai-jd.service.d/36-persistent-logs.conf',
        '/etc/systemd/system/clowder-ai-jd.service.d/37-persistent-web-vendor.conf',
      ],
    );
    assert.deepEqual(
      contract.immutableRuntimeState.mounts.map(({ statePath, targetPath }) => [statePath, targetPath]),
      [
        ['logs', '/opt/ai-relay/clowder-ai-jd/current/packages/api/data/logs'],
        ['web-public-vendor', '/opt/ai-relay/clowder-ai-jd/current/packages/web/public/vendor'],
      ],
    );
    assert.match(orchestrator, /Environment=AGENT_STUDIO_IMMUTABLE_RELEASE=1/);
    assert.match(orchestrator, /Environment=PATH=\$NODE_BIN:\/usr\/local\/sbin:/);
    assert.match(orchestrator, /BindPaths=\$PERSISTENT_WRITES_ROOT\/logs:\$ROOT\/current\/packages\/api\/data\/logs/);
    assert.match(
      orchestrator,
      /BindPaths=\$PERSISTENT_WRITES_ROOT\/web-public-vendor:\$ROOT\/current\/packages\/web\/public\/vendor/,
    );
    assert.match(safety, /verify_immutable_runtime_bind_namespace/);
    const capture = orchestrator.indexOf('capture_old_systemd_identity');
    const bindTransaction = orchestrator.indexOf('begin_bind_dropin_transaction');
    assert.ok(
      capture >= 0 && capture < bindTransaction,
      'OLD systemd identity must be captured before the transaction',
    );
    assert.match(safety, /restore_rollback_systemd_identity/);
    assert.match(safety, /verify_old_systemd_identity/);
    assert.match(safety, /persistent_config_is_authoritative/);
    const rollback = safety.match(/rollback_release\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(rollback);
    assert.doesNotMatch(rollback, /rm -f[^\n]*PERSISTENT_BIND/);
    assert.ok(
      rollback.indexOf('verify_rollback_health') < rollback.indexOf('cleanup_stage_env'),
      'staging cleanup must be a post-health best-effort follow-up',
    );
  });

  it('pins every checked-in canonical skill as a required minimum', async () => {
    const contract = JSON.parse(await readFile(contractUrl, 'utf8'));
    const entries = await readdir(join(repoRoot, 'agent-studio-skills'), { withFileTypes: true });
    const canonical = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        await readFile(join(repoRoot, 'agent-studio-skills', entry.name, 'SKILL.md'), 'utf8');
        canonical.push(entry.name);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    canonical.sort();
    assert.deepEqual(contract.requiredSkills, canonical);
  });

  it('keeps all protected production capability markers present', async () => {
    const contract = JSON.parse(await readFile(contractUrl, 'utf8'));
    assert.deepEqual(
      contract.protectedCapabilities.map(({ id }) => id),
      [
        'atlas-grok-cli',
        'atlas-bounded-continuation',
        'baiyuxi-brand',
        'production-release-safety',
        'scheduled-eval-source-refs',
        'session-auto-title',
        'stitch-workbench',
      ],
    );
    for (const capability of contract.protectedCapabilities) {
      for (const marker of [...capability.sourceMarkers, ...capability.testMarkers]) {
        const source = await readFile(join(repoRoot, marker.path), 'utf8');
        for (const expected of marker.contains) {
          assert.ok(source.includes(expected), `${capability.id}/${marker.label} must contain ${expected}`);
        }
      }
    }
  });
});
