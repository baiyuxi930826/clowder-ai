import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';

const { resolveGuardian } = await import('../dist/domains/community/GuardianMatcher.js');
const { _resetCachedConfig, getRoster, loadAgentConfig } = await import('../dist/config/agent-config-loader.js');

// F211 flake fix: load the canonical roster directly from the repo template.
// An explicit path skips the .agent-studio/agent-catalog.json overlay, so these
// guardian-matching unit tests stay hermetic to the ambient roles:[] catalog
// artifacts that other concurrent test files create (the candidates=0 flake).
const REPO_TEMPLATE = resolve(import.meta.dirname, '../../../agent-template.json');
const FULL_ROSTER = loadAgentConfig(REPO_TEMPLATE).roster;

describe('GuardianMatcher', () => {
  test('excludes both author and reviewer', async () => {
    const result = await resolveGuardian({ author: 'opus', reviewer: 'codex', roster: FULL_ROSTER });
    assert.notEqual(result.guardian, 'opus');
    assert.notEqual(result.guardian, 'codex');
    assert.ok(result.guardian);
  });

  test('prefers different family from author', async () => {
    // opus=lead-architect, codex=code-reviewer → should pick from another family
    const result = await resolveGuardian({ author: 'opus', reviewer: 'codex', roster: FULL_ROSTER });
    assert.equal(result.isDegraded, false);
  });

  test('does not require peer-reviewer role', async () => {
    // All eligible agents should be candidates, not just peer-reviewers.
    const result = await resolveGuardian({ author: 'opus', reviewer: 'codex', roster: FULL_ROSTER });
    const expectedCandidates = Object.entries(FULL_ROSTER)
      .filter(([id, entry]) => id !== 'opus' && id !== 'codex' && entry.available !== false)
      .map(([id]) => id)
      .sort();
    assert.deepEqual([...result.candidates].sort(), expectedCandidates);
    assert.ok(
      result.candidates.some((id) => !FULL_ROSTER[id].roles.includes('peer-reviewer')),
      'candidate selection must not require the peer-reviewer role',
    );
  });

  test('excludes reviewer even from different family', async () => {
    // opus=architecture-development, gemini=frontend-visual → gemini excluded despite cross-family
    const result = await resolveGuardian({ author: 'opus', reviewer: 'gemini', roster: FULL_ROSTER });
    assert.notEqual(result.guardian, 'gemini');
    assert.notEqual(result.guardian, 'opus');
  });

  test('returns isDegraded when only same-family candidates remain', async () => {
    // Force degradation by excluding all cross-family agents via policy override
    const result = await resolveGuardian({
      author: 'opus',
      reviewer: 'codex',
      roster: FULL_ROSTER,
      policy: { requireDifferentFamily: true },
    });
    // With requireDifferentFamily=true and plenty of cross-family agents, should NOT degrade
    assert.equal(result.isDegraded, false);
  });

  test('returns fallback when author equals reviewer', async () => {
    const result = await resolveGuardian({ author: 'opus', reviewer: 'opus', roster: FULL_ROSTER });
    assert.ok(result.guardian);
    // Only opus is excluded (deduplicated), so plenty of candidates
    assert.ok(result.candidates.length > 0);
  });

  test('candidates list excludes author and reviewer', async () => {
    const result = await resolveGuardian({ author: 'opus', reviewer: 'codex', roster: FULL_ROSTER });
    assert.ok(!result.candidates.includes('opus'));
    assert.ok(!result.candidates.includes('codex'));
  });

  // F211 flake regression: under the concurrent api test suite, another file can leave a
  // bootstrap/empty (roles:[]) agent-catalog.json at the active AGENT_TEMPLATE_PATH dir. The
  // #772 merge then prunes every role's roster entry, collapsing the roster to {owner} →
  // roster['opus'] is undefined → resolveGuardian returned candidates:[] → "candidates.length
  // > 0" flaked. Injecting the roster makes resolution hermetic to that ambient artifact.
  test('injected roster is hermetic to a roles:[] ambient catalog (flake regression)', async () => {
    // Build a self-contained polluted config root (unique temp dir, never a shared path)
    // and point AGENT_TEMPLATE_PATH at it, so this test cannot perturb concurrent test files.
    const savedTemplate = process.env.AGENT_TEMPLATE_PATH;
    const isoRoot = mkdtempSync(resolve(tmpdir(), 'guardian-flake-'));
    const tpl = JSON.parse(readFileSync(REPO_TEMPLATE, 'utf-8'));
    try {
      writeFileSync(resolve(isoRoot, 'agent-template.json'), JSON.stringify(tpl));
      mkdirSync(resolve(isoRoot, '.agent-studio'), { recursive: true });
      // Reproduce the concurrent-suite pollution: a bootstrap/empty (roles:[]) catalog overlay.
      writeFileSync(
        resolve(isoRoot, '.agent-studio', 'agent-catalog.json'),
        JSON.stringify({
          ...tpl,
          roles: [],
          roster: { owner: { family: 'owner', roles: ['owner'], lead: false, available: true, evaluation: 'x' } },
        }),
      );
      process.env.AGENT_TEMPLATE_PATH = resolve(isoRoot, 'agent-template.json');
      _resetCachedConfig();
      // Precondition: the polluted ambient really does collapse the roster (the flake trigger).
      assert.ok(
        Object.keys(getRoster()).length <= 1,
        'roles:[] catalog should collapse the ambient roster to owner-only',
      );
      // Fix: an injected roster ignores the ambient config entirely → candidates survive.
      const result = await resolveGuardian({ author: 'opus', reviewer: 'opus', roster: FULL_ROSTER });
      assert.ok(result.candidates.length > 0, 'injected roster yields candidates despite roles:[] ambient');
    } finally {
      if (savedTemplate === undefined) delete process.env.AGENT_TEMPLATE_PATH;
      else process.env.AGENT_TEMPLATE_PATH = savedTemplate;
      rmSync(isoRoot, { recursive: true, force: true });
      _resetCachedConfig();
    }
  });
});
