import test from 'node:test';

import {
  addWorktree,
  assert,
  basename,
  initGitRepo,
  join,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  runSourceOnlySnippet,
  spawnSync,
  symlinkSync,
  toBashPath,
  toComparablePath,
  tmpdir,
  writeFileSync,
} from './install-script-test-helpers.js';

function agentStudioDir(path) {
  return `${toBashPath(path)}/.agent-studio`;
}

function assertSamePath(actual, expected, message) {
  assert.equal(toComparablePath(actual), toComparablePath(expected), message);
}

function withRepoWorktree(repoPrefix, worktreePrefix, branchName, callback) {
  const repoRoot = mkdtempSync(join(tmpdir(), repoPrefix));
  const worktreeRoot = join(tmpdir(), `${worktreePrefix}-${Date.now()}`);

  try {
    initGitRepo(repoRoot);
    addWorktree(repoRoot, worktreeRoot, branchName);
    callback({ repoRoot, worktreeRoot, canonicalRepoRoot: realpathSync(repoRoot) });
  } finally {
    rmSync(repoRoot, { recursive: true, force: true });
    rmSync(worktreeRoot, { recursive: true, force: true });
  }
}

test('resolve_provider_profiles_dir uses the canonical repo root for git worktrees', () => {
  withRepoWorktree(
    'agent-studio-install-profiles-root-',
    'agent-studio-install-profiles-worktree',
    'feature/profiles-root',
    ({ canonicalRepoRoot, worktreeRoot }) => {
      const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(worktreeRoot)}"
PROJECT_ALLOWED_ROOTS="${toBashPath(canonicalRepoRoot)}"
unset PROJECT_ALLOWED_ROOTS_APPEND
printf '%s' "$(resolve_provider_profiles_dir)"
`);

      assertSamePath(output, agentStudioDir(canonicalRepoRoot));
    },
  );
});

test('resolve_provider_profiles_dir stays local when the canonical repo root is outside PROJECT_ALLOWED_ROOTS', () => {
  withRepoWorktree(
    'agent-studio-install-profiles-allowlist-root-',
    'agent-studio-install-profiles-allowlist-worktree',
    'feature/profiles-allowlist',
    ({ worktreeRoot }) => {
      const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(worktreeRoot)}"
PROJECT_ALLOWED_ROOTS="/opt/allowed-only"
unset PROJECT_ALLOWED_ROOTS_APPEND
printf '%s' "$(resolve_provider_profiles_dir)"
`);

      assertSamePath(output, agentStudioDir(worktreeRoot));
    },
  );
});

test('resolve_provider_profiles_dir accepts non-canonical allowlist roots that resolve to the repo root', () => {
  withRepoWorktree(
    'agent-studio-install-profiles-normalized-root-',
    'agent-studio-install-profiles-normalized-worktree',
    'feature/profiles-normalized-root',
    ({ canonicalRepoRoot, worktreeRoot }) => {
      const canonicalRepoRootForBash = toBashPath(canonicalRepoRoot);
      const nonCanonicalAllowedRoot = `${canonicalRepoRootForBash}/../${canonicalRepoRootForBash.split('/').pop()}`;
      const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(worktreeRoot)}"
PROJECT_ALLOWED_ROOTS="${nonCanonicalAllowedRoot}"
unset PROJECT_ALLOWED_ROOTS_APPEND
printf '%s' "$(resolve_provider_profiles_dir)"
`);

      assertSamePath(output, agentStudioDir(canonicalRepoRoot));
    },
  );
});

test('resolve_provider_profiles_dir rejects symlink-only allowlist aliases that runtime would not match', () => {
  const aliasBase = mkdtempSync(join(tmpdir(), 'agent-studio-install-profiles-symlink-alias-'));

  try {
    withRepoWorktree(
      'agent-studio-install-profiles-symlink-root-',
      'agent-studio-install-profiles-symlink-worktree',
      'feature/profiles-symlink-root',
      ({ canonicalRepoRoot, worktreeRoot }) => {
        const aliasRoot = join(aliasBase, 'repo-alias');
        symlinkSync(canonicalRepoRoot, aliasRoot);

        const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(worktreeRoot)}"
PROJECT_ALLOWED_ROOTS="${toBashPath(aliasRoot)}"
unset PROJECT_ALLOWED_ROOTS_APPEND
printf '%s' "$(resolve_provider_profiles_dir)"
`);

        assertSamePath(output, agentStudioDir(worktreeRoot));
      },
    );
  } finally {
    rmSync(aliasBase, { recursive: true, force: true });
  }
});

test('provider-profile sharing honors PROJECT_ALLOWED_ROOTS replacement mode', () => {
  const output = runSourceOnlySnippet(`
PROJECT_ALLOWED_ROOTS="/opt/allowed-only"
unset PROJECT_ALLOWED_ROOTS_APPEND
if provider_profiles_candidate_root_is_allowed "/workspace/example-repo"; then
  printf 'allowed'
else
  printf 'blocked'
fi
`);

  assert.equal(output, 'blocked');
});

test('resolve_provider_profiles_dir stays local for submodules (not the parent repo)', () => {
  const parentRepo = mkdtempSync(join(tmpdir(), 'agent-studio-install-parent-'));
  const childDir = join(parentRepo, 'vendor', 'child');

  try {
    initGitRepo(parentRepo, 'parent\n');

    mkdirSync(childDir, { recursive: true });
    initGitRepo(childDir, 'child\n');

    const submoduleResult = spawnSync('git', ['submodule', 'add', childDir, 'vendor/child'], {
      cwd: parentRepo,
      encoding: 'utf8',
    });
    if (submoduleResult.status !== 0) {
      const modulesDir = join(parentRepo, '.git', 'modules', 'vendor', 'child');
      mkdirSync(modulesDir, { recursive: true });
      rmSync(join(childDir, '.git'), { recursive: true, force: true });
      writeFileSync(join(childDir, '.git'), `gitdir: ${modulesDir}\n`, 'utf8');
      writeFileSync(join(modulesDir, 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    }

    const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(childDir)}"
printf '%s' "$(resolve_provider_profiles_dir)"
`);

    const parentAgentStudio = agentStudioDir(realpathSync(parentRepo));
    assert.notEqual(output, parentAgentStudio, 'Must NOT write profiles to parent repo');
    assertSamePath(output, agentStudioDir(childDir), 'Must stay local to the child project');
  } finally {
    rmSync(parentRepo, { recursive: true, force: true });
  }
});

test('resolve_provider_profiles_dir stays local for nested archive inside another checkout', () => {
  const outerRepo = mkdtempSync(join(tmpdir(), 'agent-studio-install-outer-'));
  const archiveDir = join(outerRepo, 'unpacked', 'baiyuxi-agent-studio');

  try {
    initGitRepo(outerRepo, 'outer\n');
    mkdirSync(archiveDir, { recursive: true });
    writeFileSync(join(archiveDir, 'package.json'), '{"name":"baiyuxi-agent-studio"}\n', 'utf8');

    const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(archiveDir)}"
printf '%s' "$(resolve_provider_profiles_dir)"
`);

    const outerAgentStudio = agentStudioDir(realpathSync(outerRepo));
    assert.notEqual(output, outerAgentStudio, 'Must NOT write profiles to outer repo');
    assertSamePath(output, agentStudioDir(archiveDir), 'Must stay local to the archive');
  } finally {
    rmSync(outerRepo, { recursive: true, force: true });
  }
});

test('resolve_provider_profiles_dir rejects forged .git file pointing at another repo worktree', () => {
  const victimRepo = mkdtempSync(join(tmpdir(), 'agent-studio-install-victim-'));
  const realWorktreeDir = mkdtempSync(join(tmpdir(), 'agent-studio-install-realwt-'));
  const impostorDir = mkdtempSync(join(tmpdir(), 'agent-studio-install-impostor-'));

  try {
    initGitRepo(victimRepo, 'victim\n');
    addWorktree(victimRepo, realWorktreeDir, 'wt-branch');

    const worktreeRegistryDir = join(victimRepo, '.git', 'worktrees', basename(realWorktreeDir));
    writeFileSync(join(impostorDir, '.git'), `gitdir: ${worktreeRegistryDir}\n`, 'utf8');
    writeFileSync(join(impostorDir, 'package.json'), '{"name":"baiyuxi-agent-studio"}\n', 'utf8');
    mkdirSync(join(impostorDir, 'scripts'), { recursive: true });
    writeFileSync(join(impostorDir, 'scripts', 'install.sh'), '', 'utf8');

    const output = runSourceOnlySnippet(`
PROJECT_DIR="${toBashPath(impostorDir)}"
printf '%s' "$(resolve_provider_profiles_dir)"
`);

    const victimAgentStudio = agentStudioDir(realpathSync(victimRepo));
    assert.notEqual(output, victimAgentStudio, 'Must NOT write profiles to victim repo (forged .git)');
    assertSamePath(output, agentStudioDir(impostorDir), 'Must stay local when gitdir back-ref does not match');
  } finally {
    rmSync(realWorktreeDir, { recursive: true, force: true });
    rmSync(victimRepo, { recursive: true, force: true });
    rmSync(impostorDir, { recursive: true, force: true });
  }
});
