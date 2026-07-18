import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

describe('production release runbook trust boundary', () => {
  it('runs the production gate from a root-owned release-external tool and policy', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /TRUSTED_GATE_DIR="\$ROOT\/release-gates\/v7"/);
    assert.match(runbook, /node "\$TRUSTED_GATE_DIR\/verify-production-release\.mjs"/);
    assert.match(runbook, /--contract "\$TRUSTED_CONTRACT"/);
    assert.match(runbook, /SOURCE_ORIGIN=https:\/\/github\.com\/baiyuxi930826\/clowder-ai\.git/);
    assert.match(runbook, /run_as_clowder_in "\$ROOT" git clone/);
    assert.match(runbook, /sudo install -o root -g root -m 0444/);
    assert.match(runbook, /candidate's checked-in contract must remain byte-identical/);
    assert.match(runbook, /newly versioned gate directory such as `v8`/);
    assert.match(runbook, /set -euo pipefail/);
    assert.match(runbook, /if ! sudo mkdir -- "\$TRUSTED_GATE_DIR"; then/);
    assert.match(runbook, /exit 1/);
    assert.match(runbook, /sudo chmod 0755 "\$TRUSTED_GATE_DIR"/);
    assert.match(runbook, /sudo chmod 0555 "\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /sudo chmod 0700 "\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /sudo install -d[^\n]*"\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /node scripts\/verify-production-release\.mjs/);
  });

  it('pins release umask and safe modes even when SSM or tmux inherited a permissive umask', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    const entryBlock = runbook.match(
      /## 1\. Establish source and rollback identity[\s\S]*?```bash\n([\s\S]*?)```/,
    )?.[1];
    assert.ok(entryBlock, 'release entry block must exist');
    assert.match(entryBlock, /set -Eeuo pipefail\numask 0022\ntest "\$\(umask\)" = 0022/);
    assert.match(runbook, /Every generated external orchestrator must begin with `umask 0022`/);
    assert.match(runbook, /RELEASE_CONTROL="\$ROOT\/data\/release-control\/\$\{TARGET_SHA:0:12\}"/);
    assert.match(runbook, /install -d -o root -g root -m 0700 "\$RELEASE_CONTROL"/);
    assert.match(runbook, /install -o root -g root -m 0600 \/dev\/null "\$RELEASE_STATUS"/);
    assert.match(runbook, /cat > "\$ROLLBACK_SCRIPT" <<EOF[\s\S]*?umask 0022/);

    const declaredModes = [
      ['trusted-gate-directory', /sudo chmod (0[0-7]{3}) "\$TRUSTED_GATE_DIR"/, 'directory'],
      ['trusted-gate-file', /sudo install -o root -g root -m (0[0-7]{3})/, 'file'],
      ['release-control-directory', /install -d -o root -g root -m (0[0-7]{3}) "\$RELEASE_CONTROL"/, 'directory'],
      ['release-status-file', /install -o root -g root -m (0[0-7]{3}) \/dev\/null "\$RELEASE_STATUS"/, 'file'],
      ['persistent-drop-in', /sudo install -o root -g root -m (0[0-7]{3}) "\$BIND_TEMPLATE"/, 'file'],
      ['rollback-script', /chmod (0[0-7]{3}) "\$ROLLBACK_SCRIPT"/, 'file'],
    ];
    const sandbox = await mkdtemp(join(tmpdir(), 'agent-studio-release-modes-'));
    const previousUmask = process.platform === 'win32' ? null : process.umask(0o000);
    try {
      for (const [label, pattern, kind] of declaredModes) {
        const modeText = runbook.match(pattern)?.[1];
        assert.ok(modeText, `${label} must declare an explicit mode`);
        const mode = Number.parseInt(modeText, 8);
        assert.equal(mode & 0o022, 0, `${label} must not be group/world writable`);
        if (process.platform !== 'win32') {
          const path = join(sandbox, label);
          if (kind === 'directory') await mkdir(path, { mode });
          else await writeFile(path, label, { mode });
          assert.equal((await stat(path)).mode & 0o022, 0, `${label} must stay safe under umask 0000`);
        }
      }
    } finally {
      if (previousUmask !== null) process.umask(previousUmask);
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it('resets and verifies umask inside every clowder privilege boundary', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    const helper = runbook.match(/run_as_clowder_in\(\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(helper, 'run_as_clowder_in helper must exist');
    assert.match(helper, /sudo -H -u clowder bash -c/);
    assert.match(helper, /umask 0022/);
    assert.match(helper, /test "\$\(umask\)" = 0022/);
    assert.match(helper, /cd -- "\$1"/);
    assert.match(helper, /exec "\$@"/);

    const buildSection = runbook.match(
      /## 5\. Install, build, stamp, and materialize skills[\s\S]*?## 6\. Isolated smoke only/,
    )?.[0];
    assert.ok(buildSection, 'build section must exist');
    for (const command of [
      'pnpm install --frozen-lockfile',
      'pnpm --filter @agent-studio/api build',
      'pnpm --filter @agent-studio/mcp-server build',
      'pnpm --filter @agent-studio/web build',
      'pnpm check',
    ]) {
      assert.ok(
        buildSection.includes(`run_as_clowder_in "$NEW" ${command}`),
        `${command} must run through the child-umask helper`,
      );
    }
    assert.doesNotMatch(buildSection, /sudo -H -u clowder[^\n]*pnpm/);

    const stageRunner = runbook.match(/cat > "\$STAGE_RUNNER" <<EOF\n([\s\S]*?)\nEOF/)?.[1];
    assert.ok(stageRunner, 'staging runner must exist');
    assert.match(stageRunner, /set -Eeuo pipefail\numask 0022\ntest "\\\$\(umask\)" = 0022/);
    assert.match(
      runbook,
      /run_as_clowder_in "\$STAGE_CODE" env NODE_OPTIONS=--max-old-space-size=1536[\s\S]*?pnpm --filter @agent-studio\/web build/,
    );
  });

  it('requires MCP output and release-external generated state before cutover', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /pnpm --filter @agent-studio\/mcp-server build/);
    assert.match(runbook, /packages\/mcp-server\/dist\/\.build-commit/);
    assert.match(runbook, /--runtime-root "\$RUNTIME_ROOT"/);
    assert.match(runbook, /--runtime-env-file "\$RUNTIME_ENV_FILE"/);
    assert.match(runbook, /--external-env-file "grok=\$GROK_ENV_FILE"/);
    assert.match(runbook, /GROK_ENV_FILE=\/etc\/systemd\/system\/clowder-ai-jd\.service\.d\/25-grok\.conf/);
    assert.match(runbook, /TRANSCRIPT_DATA_DIR=\/opt\/ai-relay\/clowder-ai-jd\/data\/runtime\/transcripts/);
    assert.match(runbook, /CONNECTOR_MEDIA_DIR="\$STAGE_RUNTIME\/connector-media"/);
  });

  it('keeps a stable rollback target that cleanup must preserve', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /ln -sfn "\$OLD" "\$ROOT\/rollback-current"/);
    assert.match(runbook, /rollback-current target missing/);
    assert.match(runbook, /Release cleanup must refuse to delete either directory/);
  });

  it('shares every release-local config write across cutover and rollback', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    assert.equal(contract.version, 4);
    assert.deepEqual(contract.preservedPaths, []);
    assert.deepEqual(contract.persistentReleaseState, {
      rootPath: '/opt/ai-relay/clowder-ai-jd/data/runtime/release-config',
      bindFilePaths: [
        '/etc/systemd/system/clowder-ai-jd.service.d/35-persistent-release-state.conf',
        '/etc/systemd/system/clowder-ai-jd-auth.service.d/35-persistent-release-state.conf',
      ],
      mounts: [
        {
          statePath: '.env',
          candidatePath: '.env',
          targetPath: '/opt/ai-relay/clowder-ai-jd/current/.env',
          kind: 'file',
        },
        {
          statePath: '.agent-studio',
          candidatePath: '.agent-studio',
          targetPath: '/opt/ai-relay/clowder-ai-jd/current/.agent-studio',
          kind: 'directory',
        },
      ],
    });
    assert.match(runbook, /PERSISTENT_CONFIG_ROOT="\$ROOT\/data\/runtime\/release-config"/);
    assert.match(runbook, /BindPaths=\$PERSISTENT_CONFIG_ROOT\/\.env:\$ROOT\/current\/\.env/);
    assert.match(runbook, /BindPaths=\$PERSISTENT_CONFIG_ROOT\/\.agent-studio:\$ROOT\/current\/\.agent-studio/);
    assert.match(runbook, /PERSISTENT_BIND_MAIN=.*clowder-ai-jd\.service\.d\/35-persistent-release-state\.conf/);
    assert.match(runbook, /PERSISTENT_BIND_AUTH=.*clowder-ai-jd-auth\.service\.d\/35-persistent-release-state\.conf/);
    assert.match(runbook, /assert_release_config_authority\(\)/);
    assert.match(runbook, /find "\$authority\/\.agent-studio" -type l -print -quit/);
    assert.match(runbook, /assert_release_config_authority "\$CONFIG_SOURCE"/);
    assert.match(runbook, /assert_release_config_authority "\$PERSISTENT_CONFIG_ROOT"/);
    assert.match(runbook, /systemctl stop clowder-ai-jd\.service clowder-ai-jd-auth\.service/);
    assert.match(runbook, /sync_persistent_release_state_to_candidate/);
    assert.match(runbook, /rollback keeps the persistent BindPaths installed/);
    assert.doesNotMatch(runbook, /rollback_release\(\)[\s\S]*rm -f[^\n]*PERSISTENT_BIND/);
    assert.match(runbook, /verify_persistent_bind_namespace clowder-ai-jd\.service/);
    assert.match(runbook, /verify_persistent_bind_namespace clowder-ai-jd-auth\.service/);
    assert.match(runbook, /nsenter --target "\$PID" --mount/);
    assert.match(runbook, /stat -Lc "%d:%i"/);
    assert.match(runbook, /ROLLBACK_SCRIPT="\$ROOT\/deploy-scripts\/rollback-\$\{HEAD:0:12\}\.sh"/);
    assert.match(runbook, /exec 9>"\\\$RELEASE_LOCK_FILE"/);
    assert.match(runbook, /if ! flock -n 9; then/);
  });

  it('binds restart and health failures to rollback evidence', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /rollback_release\(\)/);
    assert.match(runbook, /failed_command=%s/);
    assert.match(runbook, /journalctl -u clowder-ai-jd\.service -u clowder-ai-jd-auth\.service/);
    assert.match(runbook, /rollback_release 'curl 127\.0\.0\.1:3004\/api\/health'/);
    assert.match(runbook, /rollback_release\(\)[\s\S]*flock -u 9 \|\| true[\s\S]*exec 9>&-/);
    assert.match(runbook, /release_lock_released=%s/);
  });

  it('pins every checked-in canonical skill as a required minimum', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    const skillsRoot = join(repoRoot, 'agent-studio-skills');
    const entries = await readdir(skillsRoot, { withFileTypes: true });
    const canonical = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillPath = join(skillsRoot, entry.name, 'SKILL.md');
      try {
        await readFile(skillPath, 'utf8');
        canonical.push(entry.name);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    canonical.sort();
    assert.deepEqual(contract.requiredSkills, canonical);
  });

  it('keeps every protected production source and test marker present in this release', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    for (const capability of contract.protectedCapabilities) {
      for (const marker of [...capability.sourceMarkers, ...capability.testMarkers]) {
        const source = await readFile(join(repoRoot, marker.path), 'utf8');
        for (const expected of marker.contains) {
          assert.ok(source.includes(expected), `${capability.id}/${marker.label} must contain ${expected}`);
        }
      }
    }
  });

  it('registers every production customization as a uniquely named capability', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    const capabilityIds = contract.protectedCapabilities.map((capability) => capability.id);
    assert.deepEqual(capabilityIds, [
      'atlas-grok-cli',
      'atlas-bounded-continuation',
      'baiyuxi-brand',
      'production-release-safety',
      'scheduled-eval-source-refs',
      'session-auto-title',
      'stitch-workbench',
    ]);
    assert.equal(new Set(capabilityIds).size, capabilityIds.length);
    for (const capability of contract.protectedCapabilities) {
      assert.ok(capability.sourceMarkers.length > 0, `${capability.id} must protect source`);
      assert.ok(capability.testMarkers.length > 0, `${capability.id} must protect regression tests`);
    }
  });

  it('protects the complete bounded Atlas continuation lifecycle across future releases', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    const capability = contract.protectedCapabilities.find((item) => item.id === 'atlas-bounded-continuation');
    assert.ok(capability);

    const sourcePaths = new Set(capability.sourceMarkers.map((marker) => marker.path));
    for (const path of [
      'packages/api/src/domains/agents/services/agents/continuation/AtlasContinuationController.ts',
      'packages/api/src/domains/agents/services/agents/continuation/AtlasContinuationStore.ts',
      'packages/api/src/routes/callback-atlas-continuation-routes.ts',
      'packages/api/src/routes/callbacks.ts',
      'packages/api/src/routes/messages.ts',
      'packages/api/src/index.ts',
      'packages/api/src/domains/agents/services/agents/invocation/McpPromptInjector.ts',
      'packages/api/src/infrastructure/email/ConnectorInvokeTrigger.ts',
      'packages/api/src/domains/memory/schema.ts',
      'packages/api/src/infrastructure/scheduler/types.ts',
      'packages/api/src/infrastructure/scheduler/templates/reminder.ts',
      'agent-template.json',
      'agent-studio-skills/opensource-ops/SKILL.md',
      'agent-studio-skills/refs/mcp-callbacks.md',
    ]) {
      assert.ok(sourcePaths.has(path), `bounded Atlas continuation must protect ${path}`);
    }

    const sourceMarkers = capability.sourceMarkers.flatMap((marker) => marker.contains);
    for (const marker of [
      'cancelForUserMessage',
      'pending wake missing during startup reconciliation',
      '/api/callbacks/atlas-continuation',
      'tryAutoCancelAtlasContinuation',
      'atlasContinuationController.reconcile()',
      'continuation settlement hook failed',
      'if (currentVersion < 27)',
      "instanceId.startsWith('atlas-continuation-')",
      '每轮结束前必须调用 atlas-continuation 提交且只提交一次结构化 checkpoint',
    ]) {
      assert.ok(sourceMarkers.includes(marker), `bounded Atlas source contract must include ${marker}`);
    }

    const testPaths = new Set(capability.testMarkers.map((marker) => marker.path));
    for (const path of [
      'packages/api/test/atlas-continuation-controller.test.js',
      'packages/api/test/atlas-continuation-store.test.js',
      'packages/api/test/callback-atlas-continuation-route.test.js',
      'packages/api/test/callback-docs-route.test.js',
      'packages/api/test/memory/schema-v27-atlas-continuation.test.js',
      'packages/api/test/mcp-prompt-injector.test.js',
      'packages/api/test/reminder-template.test.js',
      'packages/api/test/connector-invoke-trigger.test.js',
      'scripts/opensource-ops-contract.test.mjs',
    ]) {
      assert.ok(testPaths.has(path), `bounded Atlas continuation must protect regression ${path}`);
    }

    const testMarkers = capability.testMarkers.flatMap((marker) => marker.contains);
    for (const marker of [
      'cancels a pending run when a new user message supersedes it',
      'fails closed during startup reconciliation when the pending wake is missing',
      'requires nextStep for continue/blocked/needs_approval checkpoints',
      'should list Atlas continuation checkpoint callback',
      'CURRENT_SCHEMA_VERSION >= 27',
      'does not forward forged continuation metadata from dyn-* reminders',
      'reports trusted scheduled continuation settlement',
      'Atlas bounded continuation is typed, limited, and approval-safe',
    ]) {
      assert.ok(testMarkers.includes(marker), `bounded Atlas test contract must include ${marker}`);
    }
  });

  it('serializes release ownership and uses a short isolated staging runner', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /RELEASE_LOCK_FILE="\$ROOT\/data\/release\.lock"/);
    assert.match(runbook, /set -Eeuo pipefail\numask 0022\ntest "\$\(umask\)" = 0022\nROOT=/);
    assert.match(runbook, /exec 9>"\$RELEASE_LOCK_FILE"/);
    assert.match(runbook, /flock -n 9/);
    assert.match(runbook, /Keep file descriptor `9` open/);
    assert.match(runbook, /STAGE_CODE="\$STAGE_RUNTIME\/code"/);
    assert.match(runbook, /STAGE_ENV_LOCAL="\$STAGE_CODE\/\.env\.local"/);
    assert.match(runbook, /cp -a --reflink=auto "\$NEW\/\." "\$STAGE_CODE\/"/);
    assert.match(runbook, /AGENT_STUDIO_RESPECT_DOTENV_PORTS=0/);
    assert.match(runbook, /cat > "\$STAGE_ENV_LOCAL" <<EOF[\s\S]*TRANSCRIPT_DATA_DIR=\$STAGE_RUNTIME\/transcripts/);
    assert.match(
      runbook,
      /cat > "\$STAGE_ENV_LOCAL" <<EOF[\s\S]*EVENT_MEMORY_DB=\$STAGE_RUNTIME\/event-memory\.sqlite/,
    );
    assert.match(runbook, /PREVIEW_GATEWAY_PORT=4110/);
    assert.match(runbook, /CONNECTOR_GATEWAY_AUTOSTART=0/);
    assert.match(
      runbook,
      /env NODE_OPTIONS=--max-old-space-size=1536 API_SERVER_PORT=3104 FRONTEND_PORT=3103 NEXT_PUBLIC_API_URL=http:\/\/127\.0\.0\.1:3104/,
    );
    assert.match(runbook, /run_as_clowder_in "\$STAGE_CODE" env[\s\S]*?pnpm --filter @agent-studio\/web build/);
    assert.match(runbook, /grep -R -a -F 'http:\/\/127\.0\.0\.1:3104' "\$STAGE_CODE\/packages\/web\/\.next\/static"/);
    assert.match(
      runbook,
      /grep -F 'http:\/\/localhost:3104' "\$STAGE_CODE\/packages\/web\/\.next\/routes-manifest\.json"/,
    );
    assert.match(runbook, /! grep -E '3004\|6399' "\$STAGE_CODE\/packages\/web\/\.next\/routes-manifest\.json"/);
    assert.match(runbook, /STAGE_RUNNER="\$STAGE_RUNTIME\/run-stage\.sh"/);
    assert.match(runbook, /tmux new-session[^\n]+"\$STAGE_RUNNER"/);
    assert.match(runbook, /if \[ "\$ready" != 1 \]; then[\s\S]*stop_stage/);
    assert.match(runbook, /redis-cli -p 6398 --raw CONFIG GET dir/);
    assert.match(runbook, /trap cleanup_stage_exit EXIT/);
    assert.match(runbook, /trap cleanup_stage_signal INT TERM/);
    assert.match(runbook, /STAGE_ACTIVE=0\ntrap - EXIT INT TERM/);
    assert.match(runbook, /rm -f -- "\$STAGE_ENV_LOCAL"/);
    assert.match(runbook, /test ! -e "\$STAGE_ENV_LOCAL"/);
    assert.doesNotMatch(runbook, /existing development session from Redis `6398` loads/);
    assert.match(runbook, /Create a dedicated smoke session through `3104`\/`3103`, then refresh and reopen it/);
  });

  it('protects the complete Atlas Grok provider and its external CLI runtime', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    const capability = contract.protectedCapabilities.find((item) => item.id === 'atlas-grok-cli');
    assert.ok(capability);
    const protectedPaths = new Set(capability.sourceMarkers.map((marker) => marker.path));
    for (const path of [
      'agent-template.json',
      'packages/shared/src/types/agent.ts',
      'packages/api/src/domains/agents/services/agents/providers/GrokAgentService.ts',
      'packages/api/src/domains/agents/services/index.ts',
      'packages/api/src/index.ts',
      'packages/api/src/config/env-registry.ts',
      'packages/api/src/domains/agents/services/agents/providers/CodexAgentService.ts',
      'agent-studio-skills/opensource-ops/SKILL.md',
    ]) {
      assert.ok(protectedPaths.has(path), `Atlas Grok capability must protect ${path}`);
    }
    assert.ok(capability.testMarkers.some((marker) => marker.path === 'packages/api/test/grok-agent-service.test.js'));
    assert.ok(capability.testMarkers.some((marker) => marker.path === 'packages/api/test/agent-config-loader.test.js'));
    assert.ok(capability.testMarkers.some((marker) => marker.path === 'packages/api/test/agent-catalog-store.test.js'));

    assert.deepEqual(contract.externalEnvironmentRequirements, [
      {
        id: 'grok',
        envFilePath: '/etc/systemd/system/clowder-ai-jd.service.d/25-grok.conf',
        variables: [
          { env: 'AGENT_GROK_CLI_COMMAND', kind: 'file', executable: true },
          { env: 'AGENT_STUDIO_GROK_HOME', kind: 'directory' },
        ],
      },
    ]);
  });

  it('pins the exact Baiyuxi product name in the production header', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    for (const headerPath of [
      'packages/web/src/components/ChatContainerHeader.tsx',
      'packages/web/src/components/SplitPaneView.tsx',
    ]) {
      const headerBrand = contract.protectedCapabilities
        .find((capability) => capability.id === 'baiyuxi-brand')
        ?.sourceMarkers.find((marker) => marker.path === headerPath);
      assert.ok(headerBrand, `production release contract must protect ${headerPath}`);
      assert.ok(headerBrand.contains.includes('Baiyuxi Agent Studio'));
    }
    const brandTests = contract.protectedCapabilities
      .find((capability) => capability.id === 'baiyuxi-brand')
      ?.testMarkers.flatMap((marker) => marker.contains);
    assert.ok(brandTests?.includes('白玉犀 Agent Studio'));
  });

  it('protects the explicit auto-title apply path and both scheduled-eval fail-close cases', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    const autoTitle = contract.protectedCapabilities.find((capability) => capability.id === 'session-auto-title');
    const autoTitleSource = autoTitle.sourceMarkers.flatMap((marker) => marker.contains);
    const autoTitleTests = autoTitle.testMarkers.flatMap((marker) => marker.contains);
    assert.ok(autoTitleSource.includes('updateThreadTitle(threadId, savedTitle)'));
    assert.ok(autoTitleSource.includes('onApply={(title) => handleApplyAutoTitle'));
    assert.ok(autoTitleTests.includes('updateThreadTitle).not.toHaveBeenCalled()'));
    assert.ok(autoTitleTests.includes("updateThreadTitle).toHaveBeenCalledWith('thread-auto-title'"));

    const scheduledEval = contract.protectedCapabilities.find(
      (capability) => capability.id === 'scheduled-eval-source-refs',
    );
    const evalSource = scheduledEval.sourceMarkers.flatMap((marker) => marker.contains);
    const evalTests = scheduledEval.testMarkers.flatMap((marker) => marker.contains);
    assert.ok(evalSource.includes('snapshotsById.get(attribution.evalSnapshotId)'));
    assert.ok(evalSource.includes('if (pairs.length === 0) return null'));
    assert.ok(evalTests.includes('mismatched source refs must fail closed'));
  });

  it('treats MCP and every mutable production path as release requirements', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    assert.equal(contract.version, 4);
    assert.equal(contract.sourceOrigin, 'https://github.com/baiyuxi930826/clowder-ai.git');
    assert.equal(
      contract.runtimeEnvironmentFilePath,
      '/etc/systemd/system/clowder-ai-jd.service.d/30-persistent-runtime.conf',
    );
    assert.ok(contract.buildArtifacts.some((item) => item.path === 'packages/mcp-server/dist/index.js'));
    assert.deepEqual(contract.runtimeState.map((item) => item.env).sort(), [
      'CONNECTOR_MEDIA_DIR',
      'EVENT_MEMORY_DB',
      'EVIDENCE_DB',
      'TASK_OUTCOME_DB',
      'TRANSCRIPT_DATA_DIR',
      'TTS_CACHE_DIR',
      'UPLOAD_DIR',
      'WORLD_DB',
    ]);
  });

  it('takes read-only Redis 6399 key/value digests and rejects missing or changed core state', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /REDIS_PRODUCTION_PORT=6399/);
    assert.match(runbook, /redis-cli -p "\$REDIS_PRODUCTION_PORT" PING/);
    assert.match(runbook, /redis-cli -p "\$REDIS_PRODUCTION_PORT" --scan --pattern "\$pattern"/);
    assert.match(runbook, /redis-cli -p "\$REDIS_PRODUCTION_PORT" --raw DUMP "\$key"/);
    assert.match(runbook, /'sessions\|agent-studio:session\*'/);
    assert.match(runbook, /'runtime-sessions\|agent-studio:runtime-session\*'/);
    assert.match(runbook, /if ! keys=\$\(redis-cli[^\n]+--scan --pattern "\$pattern"\); then/);
    assert.match(runbook, /if ! value_hash=\$\(redis-cli[^\n]+--raw DUMP "\$key"[^\n]+\); then/);
    assert.match(runbook, /sha256sum/);
    assert.match(runbook, /if ! snapshot_core_redis_state "\$REDIS_GUARD_DIR\/before"; then[\s\S]+exit 1[\s\S]+fi/);
    assert.match(
      runbook,
      /if ! snapshot_core_redis_state "\$REDIS_GUARD_DIR\/after"; then[\s\S]+rollback_release 'Redis 6399 after snapshot failed'[\s\S]+exit 1[\s\S]+fi/,
    );
    assert.match(runbook, /for label in threads thread-lists messages sessions runtime-sessions; do/);
    assert.match(runbook, /join -v 1/);
    assert.match(runbook, /changed_count=/);
    assert.match(runbook, /rollback_release 'Redis 6399 core state missing or changed'/);
    assert.match(runbook, /read-only Redis commands/);
    assert.match(runbook, /production write-silence window/);
    assert.doesNotMatch(runbook, /redis-cli[^\n]*(?:FLUSHALL|FLUSHDB|DEL|MIGRATE|RESTORE)/i);
  });
});
