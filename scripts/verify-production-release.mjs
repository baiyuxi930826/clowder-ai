#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReleaseSkills } from './materialize-release-skills.mjs';

function assertSafeRelativePath(path) {
  const normalized = normalize(path);
  if (!path || isAbsolute(path) || normalized === '..' || normalized.startsWith(`..${sep}`)) {
    throw new Error(`Unsafe release contract path: ${path}`);
  }
}

function git(cwd, args, options = {}) {
  const result = spawnSync('git', ['-c', `safe.directory=${cwd}`, '-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: options.quiet ? 'ignore' : ['ignore', 'pipe', 'pipe'],
  });
  if (options.acceptStatuses?.includes(result.status)) return result;
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(`git ${args.join(' ')} failed in ${cwd}${detail ? `: ${detail}` : ''}`);
  }
  return result;
}

function gitHead(cwd) {
  return git(cwd, ['rev-parse', 'HEAD']).stdout.trim();
}

function assertTrackedFilesClean(cwd) {
  const worktree = git(cwd, ['diff', '--quiet'], { quiet: true, acceptStatuses: [0, 1] });
  const index = git(cwd, ['diff', '--cached', '--quiet'], { quiet: true, acceptStatuses: [0, 1] });
  if (worktree.status !== 0 || index.status !== 0) {
    throw new Error(`Candidate release has uncommitted tracked changes: ${cwd}`);
  }
}

function parseManifest(content) {
  const values = {};
  for (const line of content.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error(`Invalid .release-manifest line: ${line}`);
    values[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return values;
}

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function isWithin(parent, child) {
  const childRelative = relative(parent, child);
  return (
    childRelative === '' ||
    (!childRelative.startsWith(`..${sep}`) && childRelative !== '..' && !isAbsolute(childRelative))
  );
}

async function assertRegularFilePath(path, label) {
  const fileState = await lstat(path).catch(() => null);
  if (!fileState?.isFile() || fileState.isSymbolicLink()) {
    throw new Error(`${label} must be a regular file: ${path}`);
  }
}

async function readRegularFile(path, label, encoding) {
  await assertRegularFilePath(path, label);
  return readFile(path, encoding);
}

async function readContainedRegularFile(root, path, label, encoding) {
  assertSafeRelativePath(path);
  const absolutePath = join(root, path);
  await assertRegularFilePath(absolutePath, label);
  const resolvedPath = await realpath(absolutePath);
  if (!isWithin(root, resolvedPath)) {
    throw new Error(`${label} must remain inside the release: ${path}`);
  }
  return readFile(absolutePath, encoding);
}

async function assertPreservedPath(currentRoot, candidateRoot, path) {
  let current;
  let candidate;
  try {
    [current, candidate] = await Promise.all([
      readContainedRegularFile(currentRoot, path, 'Current preserved runtime path'),
      readContainedRegularFile(candidateRoot, path, 'Candidate preserved runtime path'),
    ]);
  } catch (error) {
    throw new Error(`Required preserved runtime path is missing (${path}): ${error.message}`);
  }
  if (current.length !== candidate.length || hash(current) !== hash(candidate)) {
    throw new Error(`Runtime configuration drift detected for ${path}`);
  }
}

async function snapshotMutableState(root, item, label) {
  assertSafeRelativePath(item.path);
  const absolutePath = join(root, item.path);
  const pathState = await lstat(absolutePath).catch(() => null);
  if (!pathState) return null;
  if (pathState.isSymbolicLink()) {
    throw new Error(`${label} must not be a symlink: ${item.path}`);
  }
  const resolvedPath = await realpath(absolutePath);
  if (!isWithin(root, resolvedPath)) {
    throw new Error(`${label} must remain inside the release: ${item.path}`);
  }

  if (item.kind === 'file') {
    if (!pathState.isFile()) throw new Error(`${label} must be a regular file: ${item.path}`);
    return hash(await readFile(absolutePath));
  }
  if (!pathState.isDirectory()) throw new Error(`${label} must be a directory: ${item.path}`);

  const digest = createHash('sha256');
  const walk = async (directory, relativeDirectory = '') => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'));
    for (const entry of entries) {
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const entryPath = join(directory, entry.name);
      const entryState = await lstat(entryPath);
      if (entryState.isSymbolicLink()) {
        throw new Error(`${label} must not contain symlinks: ${item.path}/${relativePath}`);
      }
      const entryRealPath = await realpath(entryPath);
      if (!isWithin(resolvedPath, entryRealPath)) {
        throw new Error(`${label} child must remain inside ${item.path}: ${relativePath}`);
      }
      if (entryState.isDirectory()) {
        digest.update(`directory\0${relativePath}\0`);
        await walk(entryPath, relativePath);
      } else if (entryState.isFile()) {
        const content = await readFile(entryPath);
        digest.update(`file\0${relativePath}\0${content.length}\0`);
        digest.update(content);
      } else {
        throw new Error(`${label} contains an unsupported filesystem entry: ${item.path}/${relativePath}`);
      }
    }
  };
  await walk(absolutePath);
  return digest.digest('hex');
}

async function readContract(candidateRoot, contractPath) {
  const resolvedContract = contractPath
    ? resolve(contractPath)
    : join(candidateRoot, 'scripts', 'production-release-contract.json');
  const candidateContractPath = join(candidateRoot, 'scripts', 'production-release-contract.json');
  const candidateContent = await readContainedRegularFile(
    candidateRoot,
    'scripts/production-release-contract.json',
    'Candidate production release contract',
    'utf8',
  );
  const trustedContent =
    resolve(candidateContractPath) === resolvedContract
      ? candidateContent
      : await readRegularFile(resolvedContract, 'Trusted production release contract', 'utf8');
  if (hash(candidateContent) !== hash(trustedContent)) {
    throw new Error(
      'Candidate release contract differs from the trusted production policy; review and install a new versioned release gate before publishing',
    );
  }
  const contract = JSON.parse(trustedContent);
  if (contract.version !== 5) throw new Error(`Unsupported production release contract version: ${contract.version}`);
  if (!contract.sourceOrigin || typeof contract.sourceOrigin !== 'string') {
    throw new Error('Production release contract must pin sourceOrigin');
  }
  if (contract.runtimeEnvironmentFilePath && !isAbsolute(contract.runtimeEnvironmentFilePath)) {
    throw new Error('Production release contract runtimeEnvironmentFilePath must be absolute');
  }
  for (const path of contract.preservedPaths ?? []) assertSafeRelativePath(path);
  const persistentState = contract.persistentReleaseState;
  if (!persistentState || !isAbsolute(persistentState.rootPath)) {
    throw new Error('Production release contract must pin an absolute persistentReleaseState.rootPath');
  }
  if (!Array.isArray(persistentState.bindFilePaths) || persistentState.bindFilePaths.length === 0) {
    throw new Error('Production release contract must pin persistent release bind files');
  }
  for (const bindFilePath of persistentState.bindFilePaths) {
    if (!isAbsolute(bindFilePath))
      throw new Error(`Persistent release bind file path must be absolute: ${bindFilePath}`);
  }
  if (!Array.isArray(persistentState.mounts) || persistentState.mounts.length === 0) {
    throw new Error('Production release contract must declare persistent release mounts');
  }
  for (const mount of persistentState.mounts) {
    assertSafeRelativePath(mount.statePath);
    assertSafeRelativePath(mount.candidatePath);
    if (!isAbsolute(mount.targetPath) || !['file', 'directory'].includes(mount.kind)) {
      throw new Error(`Invalid persistent release mount: ${mount.candidatePath}`);
    }
  }
  const immutableRuntimeState = contract.immutableRuntimeState;
  if (!immutableRuntimeState || !isAbsolute(immutableRuntimeState.rootPath)) {
    throw new Error('Production release contract must pin an absolute immutableRuntimeState.rootPath');
  }
  if (!Array.isArray(immutableRuntimeState.mounts) || immutableRuntimeState.mounts.length === 0) {
    throw new Error('Production release contract must declare immutable runtime mounts');
  }
  const immutableStatePaths = new Set();
  for (const mount of immutableRuntimeState.mounts) {
    assertSafeRelativePath(mount.statePath);
    assertSafeRelativePath(mount.candidatePath);
    if (!isAbsolute(mount.targetPath) || mount.kind !== 'directory' || typeof mount.dynamic !== 'boolean') {
      throw new Error(`Invalid immutable runtime mount: ${mount.candidatePath}`);
    }
    if (immutableStatePaths.has(mount.statePath)) {
      throw new Error(`Duplicate immutable runtime mount: ${mount.statePath}`);
    }
    immutableStatePaths.add(mount.statePath);
  }
  if (!Array.isArray(immutableRuntimeState.bindFiles) || immutableRuntimeState.bindFiles.length === 0) {
    throw new Error('Production release contract must declare immutable runtime bind files');
  }
  const boundStatePaths = [];
  for (const bindFile of immutableRuntimeState.bindFiles) {
    if (
      !isAbsolute(bindFile.path) ||
      !Array.isArray(bindFile.mountStatePaths) ||
      bindFile.mountStatePaths.length === 0
    ) {
      throw new Error(`Invalid immutable runtime bind file: ${bindFile.path ?? '(missing)'}`);
    }
    for (const statePath of bindFile.mountStatePaths) {
      if (!immutableStatePaths.has(statePath)) throw new Error(`Unknown immutable runtime mount: ${statePath}`);
      boundStatePaths.push(statePath);
    }
    for (const [key, value] of Object.entries(bindFile.environment ?? {})) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== 'string' || value.length === 0) {
        throw new Error(`Invalid immutable runtime environment entry: ${key}`);
      }
    }
  }
  if (JSON.stringify(boundStatePaths.sort()) !== JSON.stringify([...immutableStatePaths].sort())) {
    throw new Error('Every immutable runtime mount must be bound exactly once');
  }
  for (const item of contract.buildArtifacts ?? []) {
    assertSafeRelativePath(item.path);
    assertSafeRelativePath(item.stamp);
  }
  if (!Array.isArray(contract.protectedCapabilities) || contract.protectedCapabilities.length === 0) {
    throw new Error('Production release contract must declare protectedCapabilities');
  }
  const capabilityIds = new Set();
  for (const capability of contract.protectedCapabilities) {
    if (!capability?.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(capability.id)) {
      throw new Error(`Invalid protected capability id: ${capability?.id ?? '(missing)'}`);
    }
    if (capabilityIds.has(capability.id)) throw new Error(`Duplicate protected capability id: ${capability.id}`);
    capabilityIds.add(capability.id);
    for (const markerKind of ['sourceMarkers', 'testMarkers']) {
      const markers = capability[markerKind];
      if (!Array.isArray(markers) || markers.length === 0) {
        throw new Error(`Protected capability ${capability.id} must declare ${markerKind}`);
      }
      for (const marker of markers) {
        assertSafeRelativePath(marker.path);
        if (!marker.label || !Array.isArray(marker.contains) || marker.contains.length === 0) {
          throw new Error(`Invalid ${markerKind} entry for protected capability ${capability.id}`);
        }
        if (marker.contains.some((expected) => typeof expected !== 'string' || expected.length === 0)) {
          throw new Error(`Empty marker text in protected capability ${capability.id}`);
        }
      }
    }
  }
  const externalRequirementIds = new Set();
  const externalEnvironmentVariables = new Set();
  for (const requirement of contract.externalEnvironmentRequirements ?? []) {
    if (!requirement?.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(requirement.id)) {
      throw new Error(`Invalid external environment requirement id: ${requirement?.id ?? '(missing)'}`);
    }
    if (externalRequirementIds.has(requirement.id)) {
      throw new Error(`Duplicate external environment requirement id: ${requirement.id}`);
    }
    externalRequirementIds.add(requirement.id);
    if (requirement.envFilePath && !isAbsolute(requirement.envFilePath)) {
      throw new Error(`External environment requirement ${requirement.id} must pin an absolute envFilePath`);
    }
    if (!Array.isArray(requirement.variables) || requirement.variables.length === 0) {
      throw new Error(`External environment requirement ${requirement.id} must declare variables`);
    }
    for (const variable of requirement.variables) {
      if (!variable.env || !/^[A-Z][A-Z0-9_]*$/.test(variable.env)) {
        throw new Error(`Invalid external runtime environment key: ${variable.env}`);
      }
      if (externalEnvironmentVariables.has(variable.env)) {
        throw new Error(`Duplicate external runtime environment key: ${variable.env}`);
      }
      externalEnvironmentVariables.add(variable.env);
      if (!['file', 'directory'].includes(variable.kind)) {
        throw new Error(`Invalid external runtime kind for ${variable.env}: ${variable.kind}`);
      }
      if (variable.executable && variable.kind !== 'file') {
        throw new Error(`Executable external runtime requirement must be a file: ${variable.env}`);
      }
    }
  }
  for (const item of contract.runtimeState ?? []) {
    if (!item.env || !/^[A-Z][A-Z0-9_]*$/.test(item.env)) {
      throw new Error(`Invalid runtime state environment key: ${item.env}`);
    }
    assertSafeRelativePath(item.path);
    if (!['file', 'directory'].includes(item.kind)) {
      throw new Error(`Invalid runtime state kind for ${item.env}: ${item.kind}`);
    }
  }
  return contract;
}

async function assertBuildArtifact(candidateRoot, candidateHead, item) {
  const artifact = await readContainedRegularFile(candidateRoot, item.path, 'Build artifact');
  if (artifact.length === 0) {
    throw new Error(`Required build artifact is missing or empty: ${item.path}`);
  }
  const stamp = (await readContainedRegularFile(candidateRoot, item.stamp, 'Build identity stamp', 'utf8')).trim();
  if (stamp !== candidateHead) {
    throw new Error(`Build stamp mismatch for ${item.path}: expected ${candidateHead}, got ${stamp || '(missing)'}`);
  }
}

async function assertContractMarker(candidateRoot, capabilityId, marker) {
  const content = await readContainedRegularFile(
    candidateRoot,
    marker.path,
    `Release contract marker (${capabilityId}/${marker.label})`,
    'utf8',
  );
  for (const expected of marker.contains ?? []) {
    if (!content.includes(expected)) {
      throw new Error(
        `Release contract marker missing (${capabilityId}/${marker.label}): ${marker.path} does not contain ${expected}`,
      );
    }
  }
}

async function resolveDistinctReleaseRoots(currentRoot, candidateRoot) {
  if (!currentRoot || !candidateRoot) throw new Error('currentRoot and candidateRoot are required');
  const roots = await Promise.all([realpath(resolve(currentRoot)), realpath(resolve(candidateRoot))]);
  if (roots[0] === roots[1]) throw new Error('Candidate release resolves to the currently running release');
  return { currentRoot: roots[0], candidateRoot: roots[1] };
}

function assertReleaseLineage(currentRoot, candidateRoot, expectedHead, sourceOrigin) {
  const currentHead = gitHead(currentRoot);
  const candidateHead = gitHead(candidateRoot);
  if (expectedHead && candidateHead !== expectedHead) {
    throw new Error(`Candidate HEAD mismatch: expected ${expectedHead}, got ${candidateHead}`);
  }
  assertTrackedFilesClean(candidateRoot);
  const candidateOrigin = git(candidateRoot, ['remote', 'get-url', 'origin']).stdout.trim();
  if (candidateOrigin !== sourceOrigin) {
    throw new Error(
      `Candidate source origin mismatch: expected ${sourceOrigin}, got ${candidateOrigin || '(missing)'}`,
    );
  }

  const ancestry = git(candidateRoot, ['merge-base', '--is-ancestor', currentHead, candidateHead], {
    quiet: true,
    acceptStatuses: [0, 1, 128],
  });
  if (ancestry.status !== 0) {
    throw new Error(
      `Release lineage check failed: current production ${currentHead} is not an ancestor of candidate ${candidateHead}`,
    );
  }
  return { currentHead, candidateHead };
}

async function assertReleaseManifest(candidateRoot, candidateHead) {
  const manifest = parseManifest(
    await readContainedRegularFile(candidateRoot, '.release-manifest', 'Release manifest', 'utf8'),
  );
  for (const field of ['git_sha', 'source_sha']) {
    if (manifest[field] !== candidateHead) {
      throw new Error(
        `.release-manifest ${field} mismatch: expected ${candidateHead}, got ${manifest[field] ?? '(missing)'}`,
      );
    }
  }
}

async function assertStageComplete(candidateRoot) {
  const stageMarker = await readContainedRegularFile(candidateRoot, '.stage-complete', 'Stage completion marker');
  if (stageMarker.length !== 0) {
    throw new Error('.stage-complete must exist as an empty regular file');
  }
}

async function assertStageNotComplete(candidateRoot) {
  const stageMarker = join(candidateRoot, '.stage-complete');
  const state = await lstat(stageMarker).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (state) throw new Error('.stage-complete must not exist before staging');
}

async function assertAllowedPreBuildEnvironmentFile(path, name) {
  const state = await lstat(path);
  if (state.isSymbolicLink() || !state.isFile()) {
    throw new Error(`Pre-build environment file must be regular and non-symlinked: ${path}`);
  }
  if (name !== '.env.example') {
    throw new Error(`Pre-build dotenv input must be absent: ${path}`);
  }
  if ((await readFile(path, 'utf8')).includes('LUCCC_API_KEY=')) {
    throw new Error(`Pre-build candidate must not contain a LUCCC_API_KEY assignment: ${path}`);
  }
}

async function assertNoPreBuildDotenvInputs(candidateRoot) {
  const walk = async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = join(directory, entry.name);
      if (entry.name.startsWith('.env')) await assertAllowedPreBuildEnvironmentFile(entryPath, entry.name);
      if (entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name)) await walk(entryPath);
    }
  };
  await walk(candidateRoot);
}

async function assertPreBuildCandidateConfigAbsent(candidateRoot, contract) {
  await assertStageNotComplete(candidateRoot);
  for (const mount of contract.persistentReleaseState?.mounts ?? []) {
    const candidatePath = join(candidateRoot, mount.candidatePath);
    const state = await lstat(candidatePath).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (state) throw new Error(`Pre-build candidate config must be absent: ${mount.candidatePath}`);
  }
  await assertNoPreBuildDotenvInputs(candidateRoot);
}

async function assertPreSecretConfigAuthority(currentRoot, candidateRoot, contract, options) {
  if (!options.configAuthority || !isAbsolute(options.configAuthority)) {
    throw new Error('--config-authority must be an absolute directory for the pre-secret phase');
  }
  const authorityState = await lstat(options.configAuthority).catch(() => null);
  if (!authorityState?.isDirectory() || authorityState.isSymbolicLink()) {
    throw new Error(`Pre-secret config authority must be a regular directory: ${options.configAuthority}`);
  }
  const authorityRoot = await realpath(resolve(options.configAuthority));
  if (isWithin(candidateRoot, authorityRoot)) {
    throw new Error(`Pre-secret config authority must be outside the candidate: ${authorityRoot}`);
  }
  const allowedAuthorities = new Set([currentRoot]);
  const persistentRootPath = contract.persistentReleaseState?.rootPath;
  if (persistentRootPath) {
    if (!isAbsolute(persistentRootPath)) {
      throw new Error(`Contract-pinned persistent root must be absolute: ${persistentRootPath}`);
    }
    const persistentState = await lstat(persistentRootPath).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (persistentState) {
      if (!persistentState.isDirectory() || persistentState.isSymbolicLink()) {
        throw new Error(`Contract-pinned persistent root must be a regular directory: ${persistentRootPath}`);
      }
      allowedAuthorities.add(await realpath(resolve(persistentRootPath)));
    }
  }
  if (!allowedAuthorities.has(authorityRoot)) {
    throw new Error(
      `Pre-secret config authority must be current or the contract-pinned persistent root: ${authorityRoot}`,
    );
  }
  const mounts = contract.persistentReleaseState?.mounts ?? [];
  for (const mount of mounts) {
    const [authorityDigest, candidateDigest] = await Promise.all([
      snapshotMutableState(authorityRoot, { path: mount.statePath, kind: mount.kind }, 'Pre-secret config authority'),
      snapshotMutableState(
        candidateRoot,
        { path: mount.candidatePath, kind: mount.kind },
        'Pre-secret candidate config',
      ),
    ]);
    if (authorityDigest === null || candidateDigest === null || authorityDigest !== candidateDigest) {
      throw new Error(`Pre-secret candidate config drift detected: ${mount.candidatePath}`);
    }
  }
  return mounts.length;
}

function parseSystemdEnvironment(content, allowedKeys) {
  const values = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line === '[Service]') continue;
    const match =
      line.match(/^Environment="([A-Z][A-Z0-9_]*)=([^"\\%\r\n]+)"$/) ??
      line.match(/^Environment=([A-Z][A-Z0-9_]*)=([^\s"'\\%\r\n]+)$/);
    if (!match) throw new Error(`Unsupported systemd environment directive: ${line.split('=')[0] || line}`);
    const [, key, value] = match;
    if (!allowedKeys.has(key)) throw new Error(`Unexpected systemd runtime environment key: ${key}`);
    if (values.has(key)) throw new Error(`Duplicate systemd runtime environment key: ${key}`);
    values.set(key, value);
  }
  return values;
}

function parseSystemdBindPaths(content, bindFilePath) {
  const bindings = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line === '[Service]') continue;
    const match = line.match(/^BindPaths=(\S+)$/);
    if (!match) throw new Error(`Unsupported persistent release bind directive in ${bindFilePath}: ${line}`);
    bindings.push(match[1]);
  }
  return bindings.sort();
}

function parseImmutableRuntimeDropin(content, bindFilePath) {
  const bindings = [];
  const environment = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line === '[Service]') continue;
    const bindMatch = line.match(/^BindPaths=(\S+)$/);
    if (bindMatch) {
      bindings.push(bindMatch[1]);
      continue;
    }
    const envMatch =
      line.match(/^Environment="([A-Z][A-Z0-9_]*)=([^"\\%\r\n]+)"$/) ??
      line.match(/^Environment=([A-Z][A-Z0-9_]*)=([^\s"'\\%\r\n]+)$/);
    if (!envMatch || environment.has(envMatch[1])) {
      throw new Error(`Unsupported immutable runtime directive in ${bindFilePath}: ${line}`);
    }
    environment.set(envMatch[1], envMatch[2]);
  }
  return { bindings: bindings.sort(), environment };
}

async function assertImmutableRuntimeState(currentRoot, candidateRoot, contract, options) {
  const immutable = contract.immutableRuntimeState;
  const rootState = await lstat(immutable.rootPath).catch(() => null);
  if (!rootState?.isDirectory() || rootState.isSymbolicLink()) {
    throw new Error(`Immutable runtime state root must be a regular directory: ${immutable.rootPath}`);
  }
  const immutableRoot = await realpath(immutable.rootPath);
  if (isWithin(currentRoot, immutableRoot) || isWithin(candidateRoot, immutableRoot)) {
    throw new Error(`Immutable runtime state root must not live inside a release: ${immutableRoot}`);
  }
  const mounts = new Map(immutable.mounts.map((mount) => [mount.statePath, mount]));
  for (const mount of immutable.mounts) {
    const [sourceDigest, targetDigest] = await Promise.all([
      snapshotMutableState(immutableRoot, { path: mount.statePath, kind: mount.kind }, 'Immutable runtime state'),
      snapshotMutableState(candidateRoot, { path: mount.candidatePath, kind: mount.kind }, 'Candidate runtime target'),
    ]);
    if (sourceDigest === null || targetDigest === null) {
      throw new Error(`Immutable runtime mount is missing: ${mount.candidatePath}`);
    }
  }
  for (const bindFile of immutable.bindFiles) {
    const bindState = await lstat(bindFile.path).catch(() => null);
    if (!bindState?.isFile() || bindState.isSymbolicLink()) {
      throw new Error(`Immutable runtime bind file must be a regular file: ${bindFile.path}`);
    }
    if (process.platform !== 'win32') {
      const expectedOwnerUid = options.expectedPersistentBindOwnerUid ?? 0;
      if (bindState.uid !== expectedOwnerUid || (bindState.mode & 0o022) !== 0) {
        throw new Error(
          `Immutable runtime bind file must be root-owned and not group/world writable: ${bindFile.path}`,
        );
      }
    }
    const parsed = parseImmutableRuntimeDropin(await readFile(bindFile.path, 'utf8'), bindFile.path);
    const expectedBindings = bindFile.mountStatePaths
      .map((statePath) => {
        const mount = mounts.get(statePath);
        return `${resolve(immutable.rootPath, mount.statePath)}:${mount.targetPath}`;
      })
      .sort();
    if (JSON.stringify(parsed.bindings) !== JSON.stringify(expectedBindings)) {
      throw new Error(`Immutable runtime bind contract mismatch: ${bindFile.path}`);
    }
    const expectedEnvironment = new Map(Object.entries(bindFile.environment ?? {}));
    if (JSON.stringify([...parsed.environment].sort()) !== JSON.stringify([...expectedEnvironment].sort())) {
      throw new Error(`Immutable runtime environment contract mismatch: ${bindFile.path}`);
    }
  }
  return immutable.mounts.length;
}

async function assertPersistentReleaseState(currentRoot, candidateRoot, contract, options) {
  const persistentState = contract.persistentReleaseState;
  const rootState = await lstat(persistentState.rootPath).catch(() => null);
  if (!rootState?.isDirectory() || rootState.isSymbolicLink()) {
    throw new Error(`Persistent release state root must be a regular directory: ${persistentState.rootPath}`);
  }
  const persistentRoot = await realpath(persistentState.rootPath);
  if (isWithin(currentRoot, persistentRoot) || isWithin(candidateRoot, persistentRoot)) {
    throw new Error(`Persistent release state root must not live inside a release: ${persistentRoot}`);
  }

  const expectedBindings = persistentState.mounts
    .map((mount) => `${resolve(persistentState.rootPath, mount.statePath)}:${mount.targetPath}`)
    .sort();
  for (const bindFilePath of persistentState.bindFilePaths) {
    const bindFileState = await lstat(bindFilePath).catch(() => null);
    if (!bindFileState?.isFile() || bindFileState.isSymbolicLink()) {
      throw new Error(`Persistent release bind file must be a regular file: ${bindFilePath}`);
    }
    if (process.platform !== 'win32') {
      const expectedOwnerUid = options.expectedPersistentBindOwnerUid ?? 0;
      if (bindFileState.uid !== expectedOwnerUid) {
        throw new Error(`Persistent release bind file must be root-owned: ${bindFilePath}`);
      }
      if ((bindFileState.mode & 0o022) !== 0) {
        throw new Error(`Persistent release bind file must not be group/world writable: ${bindFilePath}`);
      }
    }
    const actualBindings = parseSystemdBindPaths(await readFile(bindFilePath, 'utf8'), bindFilePath);
    if (JSON.stringify(actualBindings) !== JSON.stringify(expectedBindings)) {
      throw new Error(`Persistent release bind contract mismatch: ${bindFilePath}`);
    }
  }

  for (const mount of persistentState.mounts) {
    const [persistentDigest, candidateDigest] = await Promise.all([
      snapshotMutableState(
        persistentRoot,
        { path: mount.statePath, kind: mount.kind },
        'Persistent release state source',
      ),
      snapshotMutableState(
        candidateRoot,
        { path: mount.candidatePath, kind: mount.kind },
        'Candidate persistent release state copy',
      ),
    ]);
    if (persistentDigest === null || candidateDigest === null || persistentDigest !== candidateDigest) {
      throw new Error(`Persistent release state drift detected: ${mount.candidatePath}`);
    }
  }

  return persistentState.mounts.length;
}

async function assertExternalRuntimeState(currentRoot, candidateRoot, contract, options) {
  const items = contract.runtimeState ?? [];
  if (items.length === 0) return { root: null, paths: 0 };
  if (!options.runtimeRoot || !isAbsolute(options.runtimeRoot)) {
    throw new Error('--runtime-root must be an absolute release-external directory');
  }
  if (!options.runtimeEnvFile || !isAbsolute(options.runtimeEnvFile)) {
    throw new Error('--runtime-env-file must be an absolute systemd environment file');
  }
  const resolvedRuntimeEnvFile = resolve(options.runtimeEnvFile);
  if (contract.runtimeEnvironmentFilePath && resolvedRuntimeEnvFile !== resolve(contract.runtimeEnvironmentFilePath)) {
    throw new Error(
      `Runtime environment file mismatch: expected ${contract.runtimeEnvironmentFilePath}, got ${options.runtimeEnvFile}`,
    );
  }

  const runtimeRoot = await realpath(resolve(options.runtimeRoot)).catch((error) => {
    throw new Error(`External runtime root is missing: ${error.message}`);
  });
  if (isWithin(currentRoot, runtimeRoot) || isWithin(candidateRoot, runtimeRoot)) {
    throw new Error(`External runtime root must not live inside a release: ${runtimeRoot}`);
  }

  const envFileState = await lstat(resolvedRuntimeEnvFile).catch(() => null);
  if (!envFileState?.isFile() || envFileState.isSymbolicLink()) {
    throw new Error(`Systemd runtime environment file must be a regular file: ${resolvedRuntimeEnvFile}`);
  }
  if (contract.runtimeEnvironmentFilePath && process.platform !== 'win32') {
    if (envFileState.uid !== 0) {
      throw new Error(`Systemd runtime environment file must be root-owned: ${resolvedRuntimeEnvFile}`);
    }
    if ((envFileState.mode & 0o022) !== 0) {
      throw new Error(`Systemd runtime environment file must not be group/world writable: ${resolvedRuntimeEnvFile}`);
    }
  }
  const environment = parseSystemdEnvironment(
    await readFile(resolvedRuntimeEnvFile, 'utf8'),
    new Set(items.map((item) => item.env)),
  );

  for (const item of items) {
    const expectedPath = resolve(runtimeRoot, item.path);
    const configuredPath = environment.get(item.env);
    const configuredRealPath = configuredPath
      ? await realpath(resolve(configuredPath)).catch(() => resolve(configuredPath))
      : null;
    const expectedPathState = await lstat(expectedPath).catch(() => null);
    const expectedRealPath = await realpath(expectedPath).catch(() => expectedPath);
    if (
      expectedPathState?.isSymbolicLink() ||
      !isWithin(runtimeRoot, expectedRealPath) ||
      isWithin(currentRoot, expectedRealPath) ||
      isWithin(candidateRoot, expectedRealPath)
    ) {
      throw new Error(`Runtime state path must remain inside external runtime root for ${item.env}: ${expectedPath}`);
    }
    if (!configuredPath || !isAbsolute(configuredPath) || configuredRealPath !== expectedRealPath) {
      throw new Error(
        `Runtime state path mismatch for ${item.env}: expected ${expectedPath}, got ${configuredPath || '(missing)'}`,
      );
    }
    const valid = item.kind === 'file' ? expectedPathState?.isFile() : expectedPathState?.isDirectory();
    if (!valid) throw new Error(`Required external runtime ${item.kind} is missing: ${expectedPath}`);
  }

  return { root: runtimeRoot, paths: items.length };
}

async function assertExternalEnvironmentRequirements(currentRoot, candidateRoot, contract, options) {
  const requirements = contract.externalEnvironmentRequirements ?? [];
  let variables = 0;

  for (const requirement of requirements) {
    const envFile = options.externalEnvFiles?.[requirement.id];
    if (!envFile || !isAbsolute(envFile)) {
      throw new Error(`--external-env-file ${requirement.id}=<absolute-path> is required`);
    }
    const resolvedEnvFile = resolve(envFile);
    if (requirement.envFilePath && resolvedEnvFile !== resolve(requirement.envFilePath)) {
      throw new Error(
        `External environment file mismatch for ${requirement.id}: expected ${requirement.envFilePath}, got ${envFile}`,
      );
    }
    const envFileState = await lstat(resolvedEnvFile).catch(() => null);
    if (!envFileState?.isFile() || envFileState.isSymbolicLink()) {
      throw new Error(`External environment file must be a regular file (${requirement.id}): ${resolvedEnvFile}`);
    }
    if (requirement.envFilePath && process.platform !== 'win32') {
      if (envFileState.uid !== 0) {
        throw new Error(`External environment file must be root-owned for ${requirement.id}: ${resolvedEnvFile}`);
      }
      if ((envFileState.mode & 0o022) !== 0) {
        throw new Error(
          `External environment file must not be group/world writable for ${requirement.id}: ${resolvedEnvFile}`,
        );
      }
    }

    const environment = parseSystemdEnvironment(
      await readFile(resolvedEnvFile, 'utf8'),
      new Set(requirement.variables.map((variable) => variable.env)),
    );
    for (const variable of requirement.variables) {
      const configuredPath = environment.get(variable.env);
      if (!configuredPath || !isAbsolute(configuredPath)) {
        throw new Error(`External runtime path for ${variable.env} must be an absolute path in ${requirement.id}`);
      }
      const configuredRealPath = await realpath(resolve(configuredPath)).catch(() => resolve(configuredPath));
      if (isWithin(currentRoot, configuredRealPath) || isWithin(candidateRoot, configuredRealPath)) {
        throw new Error(
          `External runtime path must not live inside a release (${variable.env}): ${configuredRealPath}`,
        );
      }
      const pathState = await stat(configuredRealPath).catch(() => null);
      const valid = variable.kind === 'file' ? pathState?.isFile() : pathState?.isDirectory();
      if (!valid) {
        throw new Error(`External runtime ${variable.kind} is missing (${variable.env}): ${configuredRealPath}`);
      }
      if (variable.executable && process.platform !== 'win32' && (pathState.mode & 0o111) === 0) {
        throw new Error(`External runtime file is not executable (${variable.env}): ${configuredRealPath}`);
      }
      variables += 1;
    }
  }

  return { groups: requirements.length, variables };
}

async function assertReleasePhaseState(phase, currentRoot, candidateRoot, candidateHead, contract, options) {
  if (phase === 'pre-build') {
    await assertPreBuildCandidateConfigAbsent(candidateRoot, contract);
    return 0;
  }

  await Promise.all([
    assertReleaseManifest(candidateRoot, candidateHead),
    phase === 'pre-secret' ? assertStageNotComplete(candidateRoot) : assertStageComplete(candidateRoot),
  ]);
  await Promise.all(
    (contract.preservedPaths ?? []).map((path) => assertPreservedPath(currentRoot, candidateRoot, path)),
  );
  await Promise.all(
    (contract.buildArtifacts ?? []).map((item) => assertBuildArtifact(candidateRoot, candidateHead, item)),
  );

  return phase === 'pre-secret'
    ? assertPreSecretConfigAuthority(currentRoot, candidateRoot, contract, options)
    : assertPersistentReleaseState(currentRoot, candidateRoot, contract, options);
}

async function checkPhaseSkills(phase, candidateRoot, contract) {
  return checkReleaseSkills(candidateRoot, {
    providers: phase === 'pre-build' ? [] : contract.skillProviders,
    requiredSkills: contract.requiredSkills,
  });
}

export async function verifyProductionRelease(options) {
  const phase = options.phase ?? 'full';
  if (!['full', 'pre-build', 'pre-secret'].includes(phase)) {
    throw new Error(`Unsupported verification phase: ${phase}`);
  }
  const { currentRoot, candidateRoot } = await resolveDistinctReleaseRoots(options.currentRoot, options.candidateRoot);
  const contract = await readContract(candidateRoot, options.contractPath);
  const { currentHead, candidateHead } = assertReleaseLineage(
    currentRoot,
    candidateRoot,
    options.expectedHead,
    contract.sourceOrigin,
  );
  const persistentReleaseState = await assertReleasePhaseState(
    phase,
    currentRoot,
    candidateRoot,
    candidateHead,
    contract,
    options,
  );
  const immutableRuntimeState =
    phase === 'full' ? await assertImmutableRuntimeState(currentRoot, candidateRoot, contract, options) : 0;
  const contractMarkers = contract.protectedCapabilities.flatMap((capability) =>
    [...capability.sourceMarkers, ...capability.testMarkers].map((marker) => ({ capabilityId: capability.id, marker })),
  );
  await Promise.all(
    contractMarkers.map(({ capabilityId, marker }) => assertContractMarker(candidateRoot, capabilityId, marker)),
  );
  const runtimeState = await assertExternalRuntimeState(currentRoot, candidateRoot, contract, options);
  const externalEnvironment = await assertExternalEnvironmentRequirements(
    currentRoot,
    candidateRoot,
    contract,
    options,
  );

  const skillCheck = await checkPhaseSkills(phase, candidateRoot, contract);
  if (skillCheck.errors.length > 0)
    throw new Error(`Release skill mounts are incomplete:\n${skillCheck.errors.join('\n')}`);

  return {
    phase,
    currentRoot,
    candidateRoot,
    currentHead,
    candidateHead,
    preservedPaths: phase === 'pre-build' ? 0 : (contract.preservedPaths?.length ?? 0),
    persistentReleaseState,
    immutableRuntimeState,
    buildArtifacts: phase === 'pre-build' ? 0 : (contract.buildArtifacts?.length ?? 0),
    protectedCapabilities: contract.protectedCapabilities.length,
    contractMarkers: contractMarkers.length,
    runtimeRoot: runtimeState.root,
    runtimePaths: runtimeState.paths,
    externalEnvironmentGroups: externalEnvironment.groups,
    externalEnvironmentRequirements: externalEnvironment.variables,
    skills: skillCheck.skills.length,
    skillProviders: skillCheck.providers.length,
  };
}

function parseCliArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--current') options.currentRoot = argv[++index];
    else if (arg === '--candidate') options.candidateRoot = argv[++index];
    else if (arg === '--expected-head') options.expectedHead = argv[++index];
    else if (arg === '--contract') options.contractPath = argv[++index];
    else if (arg === '--runtime-root') options.runtimeRoot = argv[++index];
    else if (arg === '--runtime-env-file') options.runtimeEnvFile = argv[++index];
    else if (arg === '--phase') options.phase = argv[++index];
    else if (arg === '--config-authority') options.configAuthority = argv[++index];
    else if (arg === '--external-env-file') {
      const binding = argv[++index] ?? '';
      const separator = binding.indexOf('=');
      if (separator <= 0 || separator === binding.length - 1) {
        throw new Error('--external-env-file must use <id>=<absolute-path>');
      }
      const id = binding.slice(0, separator);
      const path = binding.slice(separator + 1);
      options.externalEnvFiles ??= {};
      if (options.externalEnvFiles[id]) throw new Error(`Duplicate --external-env-file binding: ${id}`);
      options.externalEnvFiles[id] = path;
    } else if (arg === '-h' || arg === '--help') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Usage: node scripts/verify-production-release.mjs --current <running-release> --candidate <new-release> --runtime-root <external-state-dir> --runtime-env-file <systemd-drop-in> --external-env-file <id>=<systemd-drop-in> [--expected-head <sha>] [--phase full|pre-build|pre-secret] [--config-authority <directory>]',
    );
    return;
  }
  const result = await verifyProductionRelease(options);
  console.log(`production release gate PASSED`);
  console.log(`current=${result.currentRoot} (${result.currentHead})`);
  console.log(`candidate=${result.candidateRoot} (${result.candidateHead})`);
  console.log(
    `verified=${result.preservedPaths} preserved paths, ${result.persistentReleaseState} persistent release mounts, ${result.immutableRuntimeState} immutable runtime mounts, ${result.buildArtifacts} build artifacts, ${result.runtimePaths} external runtime paths, ${result.protectedCapabilities} protected capabilities (${result.contractMarkers} markers), ${result.externalEnvironmentRequirements} external environment requirements, ${result.skills} skills x ${result.skillProviders} providers`,
  );
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  main().catch((error) => {
    console.error(`production release gate FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
