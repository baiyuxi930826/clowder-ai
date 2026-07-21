import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { materializeReleaseSkills } from './materialize-release-skills.mjs';
import { verifyProductionRelease } from './verify-production-release.mjs';

const cleanups = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function write(path, content) {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content);
}

function systemdPath(path) {
  return path.replaceAll('\\', '/');
}

async function createFixture() {
  const sandbox = await mkdtemp(join(tmpdir(), 'agent-studio-production-gate-'));
  cleanups.push(sandbox);
  const currentRoot = join(sandbox, 'current-release');
  const candidateRoot = join(sandbox, 'candidate-release');
  const contractPath = join(sandbox, 'contract.json');
  const runtimeRoot = join(sandbox, 'runtime-state');
  const runtimeEnvFile = join(sandbox, 'runtime-state.conf');
  const persistentRoot = join(sandbox, 'persistent-release-state');
  const persistentBindFileMain = join(sandbox, '35-persistent-release-state-main.conf');
  const persistentBindFileAuth = join(sandbox, '35-persistent-release-state-auth.conf');
  const persistentMountRoot = join(sandbox, 'service-current');
  const immutableRuntimeRoot = join(sandbox, 'immutable-runtime');
  const immutableLogBindFile = join(sandbox, '36-persistent-logs.conf');
  const immutableVendorBindFile = join(sandbox, '37-persistent-web-vendor.conf');
  const grokEnvFile = join(sandbox, '25-grok.conf');
  const grokCli = join(sandbox, 'grok-bin', 'grok');
  const grokHome = join(sandbox, 'grok-home');
  await mkdir(currentRoot, { recursive: true });
  git(currentRoot, 'init');
  git(currentRoot, 'config', 'user.name', 'Release Gate Test');
  git(currentRoot, 'config', 'user.email', 'release-gate@example.com');
  git(currentRoot, 'config', 'core.autocrlf', 'false');
  const sourceOrigin = 'https://github.com/baiyuxi930826/clowder-ai.git';
  git(currentRoot, 'remote', 'add', 'origin', sourceOrigin);

  await write(join(currentRoot, '.env'), 'PORT=3004\n');
  await write(join(currentRoot, '.agent-studio', 'accounts.json'), '{"account":"grok"}\n');
  await write(join(currentRoot, 'agent-studio-skills', 'alpha', 'SKILL.md'), '# alpha\n');
  await write(join(currentRoot, 'agent-studio-skills', 'beta', 'SKILL.md'), '# beta\n');
  await write(join(currentRoot, 'feature-marker.txt'), 'workbench auto-title grok sourceRefs\n');
  await write(join(currentRoot, 'feature-marker.test.txt'), 'assert workbench auto-title grok sourceRefs\n');
  git(currentRoot, 'add', '-f', '.');
  git(currentRoot, 'commit', '-m', 'base production release');

  git(currentRoot, 'worktree', 'add', '-b', 'candidate', candidateRoot);
  await write(join(candidateRoot, 'candidate.txt'), 'new release\n');
  git(candidateRoot, 'add', 'candidate.txt');
  git(candidateRoot, 'commit', '-m', 'candidate release');

  for (const root of [currentRoot, candidateRoot]) {
    await write(join(root, '.agent-studio', 'tool-usage-archive.jsonl'), '{"tool":"fixture"}\n');
    await write(join(root, '.agent-studio', 'packs', 'fixture', 'manifest.json'), '{"name":"fixture"}\n');
  }
  await write(join(persistentRoot, '.env'), 'PORT=3004\n');
  await write(join(persistentRoot, '.agent-studio', 'accounts.json'), '{"account":"grok"}\n');
  await write(join(persistentRoot, '.agent-studio', 'tool-usage-archive.jsonl'), '{"tool":"fixture"}\n');
  await write(join(persistentRoot, '.agent-studio', 'packs', 'fixture', 'manifest.json'), '{"name":"fixture"}\n');
  await mkdir(join(immutableRuntimeRoot, 'logs'), { recursive: true });
  await mkdir(join(immutableRuntimeRoot, 'web-public-vendor'), { recursive: true });
  for (const root of [currentRoot, candidateRoot]) {
    await mkdir(join(root, 'packages', 'api', 'data', 'logs'), { recursive: true });
    await mkdir(join(root, 'packages', 'web', 'public', 'vendor'), { recursive: true });
  }

  const contract = {
    version: 5,
    sourceOrigin,
    preservedPaths: ['.env', '.agent-studio/accounts.json'],
    persistentReleaseState: {
      rootPath: persistentRoot,
      bindFilePaths: [persistentBindFileMain, persistentBindFileAuth],
      mounts: [
        { statePath: '.env', candidatePath: '.env', targetPath: join(persistentMountRoot, '.env'), kind: 'file' },
        {
          statePath: '.agent-studio',
          candidatePath: '.agent-studio',
          targetPath: join(persistentMountRoot, '.agent-studio'),
          kind: 'directory',
        },
      ],
    },
    immutableRuntimeState: {
      rootPath: immutableRuntimeRoot,
      bindFiles: [
        {
          path: immutableLogBindFile,
          mountStatePaths: ['logs'],
          environment: { AGENT_STUDIO_IMMUTABLE_RELEASE: '1' },
        },
        { path: immutableVendorBindFile, mountStatePaths: ['web-public-vendor'] },
      ],
      mounts: [
        {
          statePath: 'logs',
          candidatePath: 'packages/api/data/logs',
          targetPath: join(persistentMountRoot, 'packages/api/data/logs'),
          kind: 'directory',
          dynamic: true,
        },
        {
          statePath: 'web-public-vendor',
          candidatePath: 'packages/web/public/vendor',
          targetPath: join(persistentMountRoot, 'packages/web/public/vendor'),
          kind: 'directory',
          dynamic: false,
        },
      ],
    },
    buildArtifacts: [{ path: 'dist/app.js', stamp: 'dist/.build-commit' }],
    runtimeState: [
      { env: 'TRANSCRIPT_DATA_DIR', path: 'transcripts', kind: 'directory' },
      { env: 'EVIDENCE_DB', path: 'evidence.sqlite', kind: 'file' },
    ],
    skillProviders: ['claude'],
    requiredSkills: ['alpha', 'beta'],
    protectedCapabilities: [
      {
        id: 'fixture-capability',
        sourceMarkers: [{ label: 'fixture source', path: 'feature-marker.txt', contains: ['auto-title', 'grok'] }],
        testMarkers: [
          { label: 'fixture regression', path: 'feature-marker.test.txt', contains: ['assert', 'auto-title'] },
        ],
      },
    ],
    externalEnvironmentRequirements: [
      {
        id: 'grok',
        variables: [
          { env: 'AGENT_GROK_CLI_COMMAND', kind: 'file', executable: true },
          { env: 'AGENT_STUDIO_GROK_HOME', kind: 'directory' },
        ],
      },
    ],
  };
  const contractContent = `${JSON.stringify(contract, null, 2)}\n`;
  await writeFile(contractPath, contractContent);
  await write(join(candidateRoot, 'scripts', 'production-release-contract.json'), contractContent);
  const bindContent = `[Service]\n${contract.persistentReleaseState.mounts
    .map((mount) => `BindPaths=${join(persistentRoot, mount.statePath)}:${mount.targetPath}`)
    .join('\n')}\n`;
  await writeFile(persistentBindFileMain, bindContent);
  await writeFile(persistentBindFileAuth, bindContent);
  await writeFile(
    immutableLogBindFile,
    `[Service]\nEnvironment=AGENT_STUDIO_IMMUTABLE_RELEASE=1\nBindPaths=${join(immutableRuntimeRoot, 'logs')}:${join(persistentMountRoot, 'packages/api/data/logs')}\n`,
  );
  await writeFile(
    immutableVendorBindFile,
    `[Service]\nBindPaths=${join(immutableRuntimeRoot, 'web-public-vendor')}:${join(persistentMountRoot, 'packages/web/public/vendor')}\n`,
  );
  await mkdir(join(runtimeRoot, 'transcripts'), { recursive: true });
  await write(join(runtimeRoot, 'evidence.sqlite'), 'sqlite fixture\n');
  await writeFile(
    runtimeEnvFile,
    `[Service]\nEnvironment="TRANSCRIPT_DATA_DIR=${systemdPath(join(runtimeRoot, 'transcripts'))}"\nEnvironment="EVIDENCE_DB=${systemdPath(join(runtimeRoot, 'evidence.sqlite'))}"\n`,
  );
  await write(grokCli, '#!/bin/sh\nexit 0\n');
  await chmod(grokCli, 0o755);
  await mkdir(grokHome, { recursive: true });
  await writeFile(
    grokEnvFile,
    `[Service]\nEnvironment="AGENT_GROK_CLI_COMMAND=${systemdPath(grokCli)}"\nEnvironment="AGENT_STUDIO_GROK_HOME=${systemdPath(grokHome)}"\n`,
  );

  async function stageCandidate() {
    const head = git(candidateRoot, 'rev-parse', 'HEAD');
    await write(join(candidateRoot, 'dist', 'app.js'), 'built artifact\n');
    await write(join(candidateRoot, 'dist', '.build-commit'), `${head}\n`);
    await write(
      join(candidateRoot, '.release-manifest'),
      `git_sha=${head}\nsource_sha=${head}\nartifact_content=test\n`,
    );
    await writeFile(join(candidateRoot, '.stage-complete'), '');
    await materializeReleaseSkills(candidateRoot, { providers: ['claude'] });
    return head;
  }

  await stageCandidate();
  return {
    sandbox,
    currentRoot,
    candidateRoot,
    contractPath,
    runtimeRoot,
    runtimeEnvFile,
    persistentRoot,
    persistentBindFileMain,
    persistentBindFileAuth,
    immutableRuntimeRoot,
    immutableLogBindFile,
    immutableVendorBindFile,
    expectedPersistentBindOwnerUid: typeof process.getuid === 'function' ? process.getuid() : 0,
    externalEnvFiles: { grok: grokEnvFile },
    grokCli,
    grokHome,
    grokEnvFile,
    contract,
    stageCandidate,
  };
}

async function preparePreBuildFixture(fixture) {
  git(fixture.candidateRoot, 'rm', '-r', '--', '.env', '.agent-studio');
  git(fixture.candidateRoot, 'commit', '-m', 'keep release config external during build');
  await Promise.all([
    rm(join(fixture.candidateRoot, '.agent-studio'), { recursive: true, force: true }),
    rm(join(fixture.candidateRoot, '.release-manifest'), { force: true }),
    rm(join(fixture.candidateRoot, '.stage-complete'), { force: true }),
    rm(join(fixture.candidateRoot, 'dist'), { recursive: true, force: true }),
  ]);
}

describe('verify-production-release', () => {
  it('keeps non-root bind-owner overrides out of the production CLI and default path', async () => {
    const cli = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./verify-production-release.mjs', import.meta.url)),
        '--persistent-bind-owner-uid',
        '1234',
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /Unknown argument: --persistent-bind-owner-uid/);

    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
      const fixture = await createFixture();
      await assert.rejects(
        verifyProductionRelease({ ...fixture, expectedPersistentBindOwnerUid: undefined }),
        /Persistent release bind file must be root-owned/,
      );
    }
  });

  it('passes a clean descendant with protected capabilities, external runtime, stamped builds, and skills', async () => {
    const fixture = await createFixture();
    const result = await verifyProductionRelease(fixture);
    assert.equal(result.preservedPaths, 2);
    assert.equal(result.persistentReleaseState, 2);
    assert.equal(result.immutableRuntimeState, 2);
    assert.equal(result.buildArtifacts, 1);
    assert.equal(result.runtimePaths, 2);
    assert.equal(result.protectedCapabilities, 1);
    assert.equal(result.externalEnvironmentRequirements, 2);
    assert.equal(result.skills, 2);
    assert.equal(result.skillProviders, 1);
  });

  it('supports a strict pre-secret phase before staging without accepting a stage marker', async () => {
    const fixture = await createFixture();
    await unlink(join(fixture.candidateRoot, '.stage-complete'));
    const result = await verifyProductionRelease({
      ...fixture,
      phase: 'pre-secret',
      configAuthority: fixture.persistentRoot,
    });
    assert.equal(result.phase, 'pre-secret');
    assert.equal(result.persistentReleaseState, 2);

    await writeFile(join(fixture.candidateRoot, '.stage-complete'), '');
    await assert.rejects(
      verifyProductionRelease({ ...fixture, phase: 'pre-secret', configAuthority: fixture.persistentRoot }),
      /must not exist before staging/,
    );
  });

  it('supports a pristine pre-build phase while requiring candidate config to be absent', async () => {
    const fixture = await createFixture();
    await preparePreBuildFixture(fixture);
    const result = await verifyProductionRelease({ ...fixture, phase: 'pre-build' });
    assert.equal(result.phase, 'pre-build');
    assert.equal(result.buildArtifacts, 0);
    assert.equal(result.persistentReleaseState, 0);
    assert.equal(result.preservedPaths, 0);
    assert.equal(result.skills, 2);
    assert.equal(result.skillProviders, 0);

    await writeFile(join(fixture.candidateRoot, '.env'), 'SAFE=1\n');
    await assert.rejects(
      verifyProductionRelease({ ...fixture, phase: 'pre-build' }),
      /Pre-build candidate config must be absent/,
    );

    await rm(join(fixture.candidateRoot, '.env'));
    const buildDotenv = join(fixture.candidateRoot, 'packages', 'web', '.env.production.local');
    const secondBuildMarker = join(fixture.sandbox, 'second-build-ran');
    await write(buildDotenv, 'OTHER=sentinel\n');
    const gatedSecondBuild = async () => {
      await verifyProductionRelease({ ...fixture, phase: 'pre-build' });
      await writeFile(secondBuildMarker, 'ran\n');
    };
    await assert.rejects(gatedSecondBuild(), /Pre-build dotenv input must be absent/);
    await assert.rejects(readFile(secondBuildMarker), /ENOENT/);
  });

  it('keeps tracked-tree drift fail-closed in pre-build', async () => {
    const fixture = await createFixture();
    await preparePreBuildFixture(fixture);
    await writeFile(join(fixture.candidateRoot, 'feature-marker.txt'), 'tampered but uncommitted\n');
    await assert.rejects(verifyProductionRelease({ ...fixture, phase: 'pre-build' }), /uncommitted tracked changes/);
  });

  it('keeps lineage, trusted contract, protected markers, and required skills fail-closed in pre-build', async () => {
    const lineage = await createFixture();
    await preparePreBuildFixture(lineage);
    await writeFile(join(lineage.currentRoot, 'production-diverged.txt'), 'new production lineage\n');
    git(lineage.currentRoot, 'add', 'production-diverged.txt');
    git(lineage.currentRoot, 'commit', '-m', 'diverge production lineage');
    await assert.rejects(
      verifyProductionRelease({ ...lineage, phase: 'pre-build' }),
      /is not an ancestor of candidate/,
    );

    const contract = await createFixture();
    await preparePreBuildFixture(contract);
    await writeFile(join(contract.candidateRoot, 'scripts', 'production-release-contract.json'), '{"version":0}\n');
    await assert.rejects(
      verifyProductionRelease({ ...contract, phase: 'pre-build' }),
      /Candidate release contract differs/,
    );

    const marker = await createFixture();
    await preparePreBuildFixture(marker);
    await writeFile(join(marker.candidateRoot, 'feature-marker.txt'), 'workbench only\n');
    git(marker.candidateRoot, 'add', 'feature-marker.txt');
    git(marker.candidateRoot, 'commit', '-m', 'remove protected markers');
    await assert.rejects(
      verifyProductionRelease({ ...marker, phase: 'pre-build' }),
      /marker missing.*does not contain auto-title/,
    );

    const skill = await createFixture();
    await preparePreBuildFixture(skill);
    git(skill.candidateRoot, 'rm', 'agent-studio-skills/alpha/SKILL.md');
    git(skill.candidateRoot, 'commit', '-m', 'drop required pre-build skill');
    await assert.rejects(verifyProductionRelease({ ...skill, phase: 'pre-build' }), /required skill missing: alpha/);
  });

  it('rejects pre-secret candidate config drift from the selected authority', async () => {
    const fixture = await createFixture();
    await unlink(join(fixture.candidateRoot, '.stage-complete'));
    await write(join(fixture.persistentRoot, '.agent-studio', 'accounts.json'), '{"account":"tampered"}\n');
    await assert.rejects(
      verifyProductionRelease({ ...fixture, phase: 'pre-secret', configAuthority: fixture.persistentRoot }),
      /Pre-secret candidate config drift detected/,
    );
  });

  it('rejects an arbitrary matching directory as the pre-secret config authority', async () => {
    const fixture = await createFixture();
    const decoy = join(fixture.sandbox, 'decoy-config-authority');
    await unlink(join(fixture.candidateRoot, '.stage-complete'));
    await mkdir(decoy);
    await cp(join(fixture.persistentRoot, '.env'), join(decoy, '.env'));
    await cp(join(fixture.persistentRoot, '.agent-studio'), join(decoy, '.agent-studio'), { recursive: true });
    await assert.rejects(
      verifyProductionRelease({ ...fixture, phase: 'pre-secret', configAuthority: decoy }),
      /must be current or the contract-pinned persistent root/,
    );
  });

  it('rejects a candidate that does not contain the current production commit', async () => {
    const fixture = await createFixture();
    await write(join(fixture.currentRoot, 'production-hotfix.txt'), 'hotfix\n');
    git(fixture.currentRoot, 'add', 'production-hotfix.txt');
    git(fixture.currentRoot, 'commit', '-m', 'production-only hotfix');
    await assert.rejects(verifyProductionRelease(fixture), /Release lineage check failed/);
  });

  it('rejects a candidate whose origin points at a release-local repository', async () => {
    const fixture = await createFixture();
    git(fixture.candidateRoot, 'remote', 'set-url', 'origin', fixture.currentRoot);
    await assert.rejects(verifyProductionRelease(fixture), /Candidate source origin mismatch/);
  });

  it('rejects runtime configuration drift even when committed and fully stamped', async () => {
    const fixture = await createFixture();
    await write(join(fixture.candidateRoot, '.agent-studio', 'accounts.json'), '{"account":"not-grok"}\n');
    git(fixture.candidateRoot, 'add', '-f', '.agent-studio/accounts.json');
    git(fixture.candidateRoot, 'commit', '-m', 'change runtime account');
    await fixture.stageCandidate();
    await assert.rejects(verifyProductionRelease(fixture), /Runtime configuration drift detected/);
  });

  it('rejects a missing candidate copy of persistent release state', async () => {
    const fixture = await createFixture();
    await unlink(join(fixture.candidateRoot, '.agent-studio', 'tool-usage-archive.jsonl'));
    await assert.rejects(verifyProductionRelease(fixture), /Persistent release state drift detected/);
  });

  it('rejects recursive persistent release directory drift', async () => {
    const fixture = await createFixture();
    await write(
      join(fixture.candidateRoot, '.agent-studio', 'packs', 'fixture', 'manifest.json'),
      '{"changed":true}\n',
    );
    await assert.rejects(verifyProductionRelease(fixture), /Persistent release state drift detected/);
  });

  it('rejects symlinks inside a persistent release directory', async () => {
    const fixture = await createFixture();
    const target = join(fixture.sandbox, 'mutable-state-decoy.txt');
    await write(target, 'decoy\n');
    await symlink(target, join(fixture.candidateRoot, '.agent-studio', 'packs', 'decoy-link'));
    await assert.rejects(verifyProductionRelease(fixture), /must not contain symlinks/);
  });

  it('rejects a persistent release bind file that drops a shared mount', async () => {
    const fixture = await createFixture();
    await writeFile(
      fixture.persistentBindFileAuth,
      `[Service]\nBindPaths=${join(fixture.persistentRoot, '.env')}:${join(fixture.sandbox, 'service-current', '.env')}\n`,
    );
    await assert.rejects(verifyProductionRelease(fixture), /Persistent release bind contract mismatch/);
  });

  it('rejects an immutable runtime bind file that drops its exact writable mount', async () => {
    const fixture = await createFixture();
    await writeFile(fixture.immutableLogBindFile, '[Service]\nEnvironment=AGENT_STUDIO_IMMUTABLE_RELEASE=1\n');
    await assert.rejects(verifyProductionRelease(fixture), /Immutable runtime bind contract mismatch/);
  });

  it('rejects symlinks and FIFOs in release-external writable runtime mounts', async (context) => {
    const symlinkFixture = await createFixture();
    const outside = join(symlinkFixture.sandbox, 'outside-log');
    await writeFile(outside, 'sentinel\n');
    await symlink(outside, join(symlinkFixture.immutableRuntimeRoot, 'logs', 'escape'));
    await assert.rejects(verifyProductionRelease(symlinkFixture), /must not contain symlinks/);

    if (process.platform === 'win32') {
      context.diagnostic('FIFO coverage runs on Linux CI');
      return;
    }
    const fifoFixture = await createFixture();
    const fifo = join(fifoFixture.immutableRuntimeRoot, 'logs', 'unexpected.fifo');
    const created = spawnSync('mkfifo', [fifo], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    await assert.rejects(verifyProductionRelease(fifoFixture), /unsupported filesystem entry/);
  });

  it('rejects a stale or missing build identity stamp', async () => {
    const fixture = await createFixture();
    await write(join(fixture.candidateRoot, 'dist', '.build-commit'), 'stale\n');
    await assert.rejects(verifyProductionRelease(fixture), /Build stamp mismatch/);
  });

  it('rejects runtime state stored inside a release', async () => {
    const fixture = await createFixture();
    const releaseRuntime = join(fixture.candidateRoot, 'runtime-state');
    await mkdir(join(releaseRuntime, 'transcripts'), { recursive: true });
    await write(join(releaseRuntime, 'evidence.sqlite'), 'sqlite fixture\n');
    await writeFile(
      fixture.runtimeEnvFile,
      `[Service]\nEnvironment="TRANSCRIPT_DATA_DIR=${join(releaseRuntime, 'transcripts')}"\nEnvironment="EVIDENCE_DB=${join(releaseRuntime, 'evidence.sqlite')}"\n`,
    );
    await assert.rejects(
      verifyProductionRelease({ ...fixture, runtimeRoot: releaseRuntime }),
      /must not live inside a release/,
    );
  });

  it('rejects a systemd path that does not match the external runtime contract', async () => {
    const fixture = await createFixture();
    await writeFile(
      fixture.runtimeEnvFile,
      `[Service]\nEnvironment="TRANSCRIPT_DATA_DIR=${systemdPath(join(fixture.runtimeRoot, 'transcripts'))}"\nEnvironment="EVIDENCE_DB=${systemdPath(join(fixture.candidateRoot, 'evidence.sqlite'))}"\n`,
    );
    await assert.rejects(verifyProductionRelease(fixture), /Runtime state path mismatch for EVIDENCE_DB/);
  });

  it('rejects a runtime environment file path that differs from the pinned contract', async () => {
    const fixture = await createFixture();
    const alternateEnvFile = join(fixture.sandbox, 'alternate-runtime-state.conf');
    await writeFile(alternateEnvFile, await readFile(fixture.runtimeEnvFile, 'utf8'));
    const pinnedContract = {
      ...fixture.contract,
      runtimeEnvironmentFilePath: fixture.runtimeEnvFile,
    };
    const pinnedContractContent = `${JSON.stringify(pinnedContract, null, 2)}\n`;
    await writeFile(fixture.contractPath, pinnedContractContent);
    await writeFile(join(fixture.candidateRoot, 'scripts', 'production-release-contract.json'), pinnedContractContent);
    await assert.rejects(
      verifyProductionRelease({ ...fixture, runtimeEnvFile: alternateEnvFile }),
      /Runtime environment file mismatch/,
    );
  });

  it('rejects a candidate that drops a protected regression-test marker', async () => {
    const fixture = await createFixture();
    await write(join(fixture.candidateRoot, 'feature-marker.test.txt'), 'assert workbench only\n');
    git(fixture.candidateRoot, 'add', 'feature-marker.test.txt');
    git(fixture.candidateRoot, 'commit', '-m', 'drop protected test behavior');
    await fixture.stageCandidate();
    await assert.rejects(verifyProductionRelease(fixture), /Release contract marker missing.*auto-title/);
  });

  it('rejects a protected marker replaced by a symlink to a decoy file', async () => {
    const fixture = await createFixture();
    const markerPath = join(fixture.candidateRoot, 'feature-marker.txt');
    const decoyPath = join(fixture.sandbox, 'decoy-feature-marker.txt');
    await writeFile(decoyPath, 'workbench auto-title grok sourceRefs\n');
    await unlink(markerPath);
    await symlink(decoyPath, markerPath, 'file');
    git(fixture.candidateRoot, 'add', 'feature-marker.txt');
    git(fixture.candidateRoot, 'commit', '-m', 'replace protected marker with symlink');
    await fixture.stageCandidate();
    await assert.rejects(verifyProductionRelease(fixture), /must be a regular file.*feature-marker\.txt/);
  });

  it('rejects a build artifact replaced by a symlink', async () => {
    const fixture = await createFixture();
    const artifactPath = join(fixture.candidateRoot, 'dist', 'app.js');
    const decoyPath = join(fixture.sandbox, 'decoy-build.js');
    await writeFile(decoyPath, 'built artifact\n');
    await unlink(artifactPath);
    await symlink(decoyPath, artifactPath, 'file');
    await assert.rejects(verifyProductionRelease(fixture), /must be a regular file.*dist.app\.js/);
  });

  it('rejects a build identity stamp replaced by a symlink', async () => {
    const fixture = await createFixture();
    const stampPath = join(fixture.candidateRoot, 'dist', '.build-commit');
    const decoyPath = join(fixture.sandbox, 'decoy-build-stamp');
    await writeFile(decoyPath, `${git(fixture.candidateRoot, 'rev-parse', 'HEAD')}\n`);
    await unlink(stampPath);
    await symlink(decoyPath, stampPath, 'file');
    await assert.rejects(verifyProductionRelease(fixture), /Build identity stamp must be a regular file/);
  });

  it('rejects a candidate contract replaced by a symlink to the trusted contract', async () => {
    const fixture = await createFixture();
    const candidateContract = join(fixture.candidateRoot, 'scripts', 'production-release-contract.json');
    await unlink(candidateContract);
    await symlink(fixture.contractPath, candidateContract, 'file');
    git(fixture.candidateRoot, 'add', 'scripts/production-release-contract.json');
    git(fixture.candidateRoot, 'commit', '-m', 'replace candidate contract with trusted symlink');
    await fixture.stageCandidate();
    await assert.rejects(
      verifyProductionRelease(fixture),
      /Candidate production release contract must be a regular file/,
    );
  });

  it('rejects preserved candidate configuration replaced by a symlink', async () => {
    const fixture = await createFixture();
    const candidateConfig = join(fixture.candidateRoot, '.agent-studio', 'accounts.json');
    await unlink(candidateConfig);
    await symlink(join(fixture.currentRoot, '.agent-studio', 'accounts.json'), candidateConfig, 'file');
    git(fixture.candidateRoot, 'add', '-f', '.agent-studio/accounts.json');
    git(fixture.candidateRoot, 'commit', '-m', 'replace preserved config with symlink');
    await fixture.stageCandidate();
    await assert.rejects(verifyProductionRelease(fixture), /Candidate preserved runtime path must be a regular file/);
  });

  it('rejects a runtime-state child that escapes the external runtime root through a symlink', async () => {
    const fixture = await createFixture();
    const transcriptsPath = join(fixture.runtimeRoot, 'transcripts');
    const escapedTranscripts = join(fixture.sandbox, 'escaped-transcripts');
    await rm(transcriptsPath, { recursive: true });
    await mkdir(escapedTranscripts, { recursive: true });
    await symlink(escapedTranscripts, transcriptsPath, 'junction');
    await assert.rejects(verifyProductionRelease(fixture), /must remain inside external runtime root/);
  });

  it('rejects a systemd environment drop-in that is a symlink', async () => {
    const fixture = await createFixture();
    const realEnvFile = join(fixture.sandbox, 'real-grok.conf');
    await writeFile(realEnvFile, await readFile(fixture.grokEnvFile, 'utf8'));
    await unlink(fixture.grokEnvFile);
    await symlink(realEnvFile, fixture.grokEnvFile, 'file');
    await assert.rejects(verifyProductionRelease(fixture), /must be a regular file.*grok/);
  });

  it('rejects systemd Environment reset and UnsetEnvironment directives', async () => {
    for (const directive of [
      'Environment=',
      'UnsetEnvironment=AGENT_STUDIO_GROK_HOME',
      'Environment=AGENT_GROK_CLI_COMMAND=/bin/grok AGENT_STUDIO_GROK_HOME=/tmp/grok',
      'Environment=AGENT_GROK_CLI_COMMAND=/path with-space',
      'Environment=AGENT_GROK_CLI_COMMAND=/path\\with-escape',
    ]) {
      const fixture = await createFixture();
      await writeFile(fixture.grokEnvFile, `${await readFile(fixture.grokEnvFile, 'utf8')}${directive}\n`);
      await assert.rejects(verifyProductionRelease(fixture), /Unsupported systemd environment directive/);
    }
  });

  it('rejects systemd Environment escape and specifier expansion syntax', async () => {
    for (const directive of [
      'Environment="AGENT_GROK_CLI_COMMAND=/trusted\\x2fdecoy"',
      'Environment=AGENT_GROK_CLI_COMMAND=/trusted\\x2fdecoy',
      'Environment="AGENT_GROK_CLI_COMMAND=/opt/%n/grok"',
      'Environment=AGENT_GROK_CLI_COMMAND=/opt/%n/grok',
    ]) {
      const fixture = await createFixture();
      await writeFile(fixture.grokEnvFile, `${directive}\n`);
      await assert.rejects(verifyProductionRelease(fixture), /Unsupported systemd environment directive/);
    }
  });

  it('accepts one unquoted systemd Environment path assignment per line', async () => {
    const fixture = await createFixture();
    const quoted = await readFile(fixture.grokEnvFile, 'utf8');
    const unquoted = quoted.replace(/^Environment="([^"\r\n]+)"$/gm, 'Environment=$1').replaceAll('\\', '/');
    assert.notEqual(unquoted, quoted);
    await writeFile(fixture.grokEnvFile, unquoted);

    const result = await verifyProductionRelease(fixture);
    assert.equal(result.externalEnvironmentRequirements, 2);
  });

  it('rejects a missing Grok CLI executable', async () => {
    const fixture = await createFixture();
    await unlink(fixture.grokCli);
    await assert.rejects(verifyProductionRelease(fixture), /External runtime file is missing.*AGENT_GROK_CLI_COMMAND/);
  });

  it('rejects a Grok home stored inside the candidate release', async () => {
    const fixture = await createFixture();
    const releaseGrokHome = join(fixture.candidateRoot, 'grok-home');
    await mkdir(releaseGrokHome, { recursive: true });
    await writeFile(
      fixture.grokEnvFile,
      `[Service]\nEnvironment="AGENT_GROK_CLI_COMMAND=${systemdPath(fixture.grokCli)}"\nEnvironment="AGENT_STUDIO_GROK_HOME=${systemdPath(releaseGrokHome)}"\n`,
    );
    await assert.rejects(verifyProductionRelease(fixture), /External runtime path must not live inside a release/);
  });

  it('rejects an incomplete release skill surface', async () => {
    const fixture = await createFixture();
    await unlink(join(fixture.candidateRoot, '.claude', 'skills', 'alpha'));
    await assert.rejects(verifyProductionRelease(fixture), /Release skill mounts are incomplete/);
  });

  it('rejects a candidate that deletes a required canonical skill', async () => {
    const fixture = await createFixture();
    git(fixture.candidateRoot, 'rm', 'agent-studio-skills/alpha/SKILL.md');
    git(fixture.candidateRoot, 'commit', '-m', 'drop required skill');
    await fixture.stageCandidate();
    await assert.rejects(verifyProductionRelease(fixture), /required skill missing: alpha/);
  });

  it('rejects candidate policy drift from the trusted versioned release contract', async () => {
    const fixture = await createFixture();
    await write(
      join(fixture.candidateRoot, 'scripts', 'production-release-contract.json'),
      '{"version":3,"preservedPaths":[]}\n',
    );
    await assert.rejects(verifyProductionRelease(fixture), /Candidate release contract differs/);
  });
});
