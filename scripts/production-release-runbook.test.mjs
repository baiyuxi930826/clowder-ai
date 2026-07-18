import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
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
    assert.match(runbook, /TRUSTED_GATE_DIR="\$ROOT\/release-gates\/v4"/);
    assert.match(runbook, /node "\$TRUSTED_GATE_DIR\/verify-production-release\.mjs"/);
    assert.match(runbook, /--contract "\$TRUSTED_CONTRACT"/);
    assert.match(runbook, /SOURCE_ORIGIN=https:\/\/github\.com\/baiyuxi930826\/clowder-ai\.git/);
    assert.match(runbook, /sudo -H -u clowder git clone/);
    assert.match(runbook, /sudo install -o root -g root -m 0444/);
    assert.match(runbook, /candidate's checked-in contract must remain byte-identical/);
    assert.match(runbook, /newly versioned gate directory such as `v5`/);
    assert.match(runbook, /set -euo pipefail/);
    assert.match(runbook, /if ! sudo mkdir -- "\$TRUSTED_GATE_DIR"; then/);
    assert.match(runbook, /exit 1/);
    assert.match(runbook, /sudo chmod 0755 "\$TRUSTED_GATE_DIR"/);
    assert.match(runbook, /sudo chmod 0555 "\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /sudo chmod 0700 "\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /sudo install -d[^\n]*"\$TRUSTED_GATE_DIR"/);
    assert.doesNotMatch(runbook, /node scripts\/verify-production-release\.mjs/);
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
    assert.match(runbook, /CONNECTOR_MEDIA_DIR=\$STAGE_RUNTIME\/connector-media/);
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

  it('binds restart and health failures to rollback evidence', async () => {
    const runbook = await readFile(
      new URL('../docs/operations/agent-studio-production-release.md', import.meta.url),
      'utf8',
    );
    assert.match(runbook, /rollback_release\(\)/);
    assert.match(runbook, /failed_command=%s/);
    assert.match(runbook, /journalctl -u clowder-ai-jd\.service -u clowder-ai-jd-auth\.service/);
    assert.match(runbook, /rollback_release 'curl 127\.0\.0\.1:3004\/api\/health'/);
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
      'baiyuxi-brand',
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
    assert.equal(contract.version, 3);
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
    assert.match(
      runbook,
      /if ! snapshot_core_redis_state "\$REDIS_GUARD_DIR\/before"; then[\s\S]+exit 1[\s\S]+fi/,
    );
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
