import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { checkReleaseSkills, materializeReleaseSkills } from './materialize-release-skills.mjs';

const cleanups = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'agent-studio-release-skills-'));
  cleanups.push(root);
  for (const skill of ['alpha', 'beta']) {
    await mkdir(join(root, 'agent-studio-skills', skill), { recursive: true });
    await writeFile(join(root, 'agent-studio-skills', skill, 'SKILL.md'), `# ${skill}\n`);
  }
  return root;
}

describe('materialize-release-skills', () => {
  it('creates and verifies only candidate-local provider mounts', async () => {
    const root = await fixture();
    const result = await materializeReleaseSkills(root, { providers: ['claude', 'codex'] });
    assert.equal(result.created, 4);
    assert.equal(result.errors.length, 0);
    assert.equal((await lstat(join(root, '.claude', 'skills', 'alpha'))).isSymbolicLink(), true);
    assert.equal((await lstat(join(root, '.codex', 'skills', 'beta'))).isSymbolicLink(), true);

    const second = await materializeReleaseSkills(root, { providers: ['claude', 'codex'] });
    assert.equal(second.created, 0);
    assert.equal(second.kept, 4);
  });

  it('reports missing mounts in check mode', async () => {
    const root = await fixture();
    const result = await checkReleaseSkills(root, { providers: ['claude'] });
    assert.deepEqual(result.errors, ['claude/alpha: missing', 'claude/beta: missing']);
  });

  it('reports a required skill removed from the candidate', async () => {
    const root = await fixture();
    await rm(join(root, 'agent-studio-skills', 'alpha'), { recursive: true, force: true });
    const result = await checkReleaseSkills(root, { providers: ['claude'], requiredSkills: ['alpha', 'beta'] });
    assert.ok(result.errors.includes('required skill missing: alpha'));
  });

  it('refuses to overwrite a non-symlink candidate file', async () => {
    const root = await fixture();
    await mkdir(join(root, '.claude', 'skills', 'alpha'), { recursive: true });
    await assert.rejects(
      materializeReleaseSkills(root, { providers: ['claude'] }),
      /Refusing to replace non-symlink release skill mount/,
    );
  });
});
