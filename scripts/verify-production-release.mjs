#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, resolve, sep } from 'node:path';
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
  const relative = child.slice(parent.length);
  return child === parent || relative.startsWith(sep);
}

async function assertPreservedPath(currentRoot, candidateRoot, path) {
  assertSafeRelativePath(path);
  let current;
  let candidate;
  try {
    [current, candidate] = await Promise.all([readFile(join(currentRoot, path)), readFile(join(candidateRoot, path))]);
  } catch (error) {
    throw new Error(`Required preserved runtime path is missing (${path}): ${error.message}`);
  }
  if (current.length !== candidate.length || hash(current) !== hash(candidate)) {
    throw new Error(`Runtime configuration drift detected for ${path}`);
  }
}

async function readContract(candidateRoot, contractPath) {
  const resolvedContract = contractPath
    ? resolve(contractPath)
    : join(candidateRoot, 'scripts', 'production-release-contract.json');
  const trustedContent = await readFile(resolvedContract, 'utf8');
  const candidateContractPath = join(candidateRoot, 'scripts', 'production-release-contract.json');
  if (resolve(candidateContractPath) !== resolvedContract) {
    const candidateContent = await readFile(candidateContractPath, 'utf8').catch(() => null);
    if (candidateContent === null || hash(candidateContent) !== hash(trustedContent)) {
      throw new Error(
        'Candidate release contract differs from the trusted production policy; review and install a new versioned release gate before publishing',
      );
    }
  }
  const contract = JSON.parse(trustedContent);
  if (contract.version !== 2) throw new Error(`Unsupported production release contract version: ${contract.version}`);
  if (!contract.sourceOrigin || typeof contract.sourceOrigin !== 'string') {
    throw new Error('Production release contract must pin sourceOrigin');
  }
  for (const path of contract.preservedPaths ?? []) assertSafeRelativePath(path);
  for (const item of contract.buildArtifacts ?? []) {
    assertSafeRelativePath(item.path);
    assertSafeRelativePath(item.stamp);
  }
  for (const item of contract.sourceMarkers ?? []) assertSafeRelativePath(item.path);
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
  const artifactPath = join(candidateRoot, item.path);
  const stampPath = join(candidateRoot, item.stamp);
  const artifactState = await stat(artifactPath).catch(() => null);
  if (!artifactState?.isFile() || artifactState.size === 0) {
    throw new Error(`Required build artifact is missing or empty: ${item.path}`);
  }
  const stamp = (await readFile(stampPath, 'utf8').catch(() => '')).trim();
  if (stamp !== candidateHead) {
    throw new Error(`Build stamp mismatch for ${item.path}: expected ${candidateHead}, got ${stamp || '(missing)'}`);
  }
}

async function assertSourceMarker(candidateRoot, marker) {
  const content = await readFile(join(candidateRoot, marker.path), 'utf8').catch(() => null);
  if (content === null) throw new Error(`Required source marker file is missing: ${marker.path}`);
  for (const expected of marker.contains ?? []) {
    if (!content.includes(expected)) {
      throw new Error(`Release contract marker missing (${marker.label}): ${marker.path} does not contain ${expected}`);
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
  const manifest = parseManifest(await readFile(join(candidateRoot, '.release-manifest'), 'utf8'));
  for (const field of ['git_sha', 'source_sha']) {
    if (manifest[field] !== candidateHead) {
      throw new Error(
        `.release-manifest ${field} mismatch: expected ${candidateHead}, got ${manifest[field] ?? '(missing)'}`,
      );
    }
  }
}

async function assertStageComplete(candidateRoot) {
  const stageMarker = await stat(join(candidateRoot, '.stage-complete')).catch(() => null);
  if (!stageMarker?.isFile() || stageMarker.size !== 0) {
    throw new Error('.stage-complete must exist as an empty regular file');
  }
}

function parseSystemdEnvironment(content) {
  const values = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.startsWith('Environment=')) continue;
    const assignment = line.slice('Environment='.length).replace(/^"|"$/g, '');
    const separator = assignment.indexOf('=');
    if (separator <= 0) continue;
    const key = assignment.slice(0, separator);
    if (values.has(key)) throw new Error(`Duplicate systemd runtime environment key: ${key}`);
    values.set(key, assignment.slice(separator + 1));
  }
  return values;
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

  const runtimeRoot = await realpath(resolve(options.runtimeRoot)).catch((error) => {
    throw new Error(`External runtime root is missing: ${error.message}`);
  });
  if (isWithin(currentRoot, runtimeRoot) || isWithin(candidateRoot, runtimeRoot)) {
    throw new Error(`External runtime root must not live inside a release: ${runtimeRoot}`);
  }

  const envFileState = await stat(options.runtimeEnvFile).catch(() => null);
  if (!envFileState?.isFile()) {
    throw new Error(`Systemd runtime environment file is missing: ${options.runtimeEnvFile}`);
  }
  const environment = parseSystemdEnvironment(await readFile(options.runtimeEnvFile, 'utf8'));

  for (const item of items) {
    const expectedPath = resolve(runtimeRoot, item.path);
    const configuredPath = environment.get(item.env);
    const configuredRealPath = configuredPath
      ? await realpath(resolve(configuredPath)).catch(() => resolve(configuredPath))
      : null;
    const expectedRealPath = await realpath(expectedPath).catch(() => expectedPath);
    if (!configuredPath || !isAbsolute(configuredPath) || configuredRealPath !== expectedRealPath) {
      throw new Error(
        `Runtime state path mismatch for ${item.env}: expected ${expectedPath}, got ${configuredPath || '(missing)'}`,
      );
    }
    const pathState = await stat(expectedRealPath).catch(() => null);
    const valid = item.kind === 'file' ? pathState?.isFile() : pathState?.isDirectory();
    if (!valid) throw new Error(`Required external runtime ${item.kind} is missing: ${expectedPath}`);
  }

  return { root: runtimeRoot, paths: items.length };
}

export async function verifyProductionRelease(options) {
  const { currentRoot, candidateRoot } = await resolveDistinctReleaseRoots(options.currentRoot, options.candidateRoot);
  const contract = await readContract(candidateRoot, options.contractPath);
  const { currentHead, candidateHead } = assertReleaseLineage(
    currentRoot,
    candidateRoot,
    options.expectedHead,
    contract.sourceOrigin,
  );
  await Promise.all([assertReleaseManifest(candidateRoot, candidateHead), assertStageComplete(candidateRoot)]);
  await Promise.all(
    (contract.preservedPaths ?? []).map((path) => assertPreservedPath(currentRoot, candidateRoot, path)),
  );
  await Promise.all(
    (contract.buildArtifacts ?? []).map((item) => assertBuildArtifact(candidateRoot, candidateHead, item)),
  );
  await Promise.all((contract.sourceMarkers ?? []).map((marker) => assertSourceMarker(candidateRoot, marker)));
  const runtimeState = await assertExternalRuntimeState(currentRoot, candidateRoot, contract, options);

  const skillCheck = await checkReleaseSkills(candidateRoot, {
    providers: contract.skillProviders,
    requiredSkills: contract.requiredSkills,
  });
  if (skillCheck.errors.length > 0) {
    throw new Error(`Release skill mounts are incomplete:\n${skillCheck.errors.join('\n')}`);
  }

  return {
    currentRoot,
    candidateRoot,
    currentHead,
    candidateHead,
    preservedPaths: contract.preservedPaths?.length ?? 0,
    buildArtifacts: contract.buildArtifacts?.length ?? 0,
    sourceMarkers: contract.sourceMarkers?.length ?? 0,
    runtimeRoot: runtimeState.root,
    runtimePaths: runtimeState.paths,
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
    else if (arg === '-h' || arg === '--help') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Usage: node scripts/verify-production-release.mjs --current <running-release> --candidate <new-release> --runtime-root <external-state-dir> --runtime-env-file <systemd-drop-in> [--expected-head <sha>]',
    );
    return;
  }
  const result = await verifyProductionRelease(options);
  console.log(`production release gate PASSED`);
  console.log(`current=${result.currentRoot} (${result.currentHead})`);
  console.log(`candidate=${result.candidateRoot} (${result.candidateHead})`);
  console.log(
    `verified=${result.preservedPaths} preserved paths, ${result.buildArtifacts} build artifacts, ${result.runtimePaths} external runtime paths, ${result.sourceMarkers} feature markers, ${result.skills} skills x ${result.skillProviders} providers`,
  );
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  main().catch((error) => {
    console.error(`production release gate FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
