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
    assert.match(runbook, /TRUSTED_GATE_DIR="\$ROOT\/release-gates\/v1"/);
    assert.match(runbook, /node "\$TRUSTED_GATE_DIR\/verify-production-release\.mjs"/);
    assert.match(runbook, /--contract "\$TRUSTED_CONTRACT"/);
    assert.match(runbook, /sudo install -o root -g root -m 0444/);
    assert.match(runbook, /candidate's checked-in contract must remain byte-identical/);
    assert.match(runbook, /newly versioned gate directory such as `v2`/);
    assert.doesNotMatch(runbook, /node scripts\/verify-production-release\.mjs/);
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

  it('keeps every protected production source marker present in this release', async () => {
    const contract = JSON.parse(await readFile(new URL('./production-release-contract.json', import.meta.url), 'utf8'));
    for (const marker of contract.sourceMarkers) {
      const source = await readFile(join(repoRoot, marker.path), 'utf8');
      for (const expected of marker.contains) {
        assert.ok(source.includes(expected), `${marker.label} must contain ${expected}`);
      }
    }
  });
});
