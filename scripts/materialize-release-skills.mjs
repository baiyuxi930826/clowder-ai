#!/usr/bin/env node

import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, symlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_RELEASE_SKILL_PROVIDERS = ['claude', 'codex', 'gemini', 'kimi'];

async function pathState(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function listCanonicalSkills(releaseRoot) {
  const skillsRoot = join(releaseRoot, 'agent-studio-skills');
  const entries = await readdir(skillsRoot, { withFileTypes: true });
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    assertSkillName(entry.name);
    try {
      await readFile(join(skillsRoot, entry.name, 'SKILL.md'), 'utf8');
      skills.push(entry.name);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  skills.sort();
  if (skills.length === 0) throw new Error(`No canonical skills found under ${skillsRoot}`);
  return skills;
}

function assertProvider(provider) {
  if (!/^[a-z][a-z0-9_-]*$/.test(provider)) {
    throw new Error(`Unsafe skill provider name: ${provider}`);
  }
}

function assertSkillName(skillName) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(skillName)) {
    throw new Error(`Unsafe canonical skill name: ${skillName}`);
  }
}

function expectedLinkTarget(releaseRoot, provider, skillName) {
  const linkDir = join(releaseRoot, `.${provider}`, 'skills');
  return relative(linkDir, join(releaseRoot, 'agent-studio-skills', skillName));
}

async function linkResolvesTo(linkPath, expectedSource) {
  const rawTarget = await readlink(linkPath);
  const resolvedTarget = isAbsolute(rawTarget) ? rawTarget : resolve(dirname(linkPath), rawTarget);
  try {
    return (await realpath(resolvedTarget)) === (await realpath(expectedSource));
  } catch {
    return false;
  }
}

export async function checkReleaseSkills(releaseRoot, options = {}) {
  const root = await realpath(resolve(releaseRoot));
  const providers = options.providers ?? DEFAULT_RELEASE_SKILL_PROVIDERS;
  providers.forEach(assertProvider);
  const skills = await listCanonicalSkills(root);
  const requiredSkills = [...new Set(options.requiredSkills ?? skills)].sort();
  requiredSkills.forEach(assertSkillName);
  const errors = [];
  const availableSkills = new Set(skills);
  for (const skillName of requiredSkills) {
    if (!availableSkills.has(skillName)) errors.push(`required skill missing: ${skillName}`);
  }
  const checkedSkills = [...new Set([...skills, ...requiredSkills])].sort();

  for (const provider of providers) {
    for (const skillName of checkedSkills) {
      const linkPath = join(root, `.${provider}`, 'skills', skillName);
      const expectedSource = join(root, 'agent-studio-skills', skillName);
      const state = await pathState(linkPath);
      if (!state) {
        errors.push(`${provider}/${skillName}: missing`);
        continue;
      }
      if (!state.isSymbolicLink()) {
        errors.push(`${provider}/${skillName}: not a symbolic link`);
        continue;
      }
      if (!(await linkResolvesTo(linkPath, expectedSource))) {
        errors.push(`${provider}/${skillName}: wrong or dangling target`);
      }
    }
  }

  return { root, providers, skills, requiredSkills, errors };
}

async function materializeSkillMount(root, provider, skillName) {
  const targetDir = join(root, `.${provider}`, 'skills');
  const linkPath = join(targetDir, skillName);
  const expectedSource = join(root, 'agent-studio-skills', skillName);
  const state = await pathState(linkPath);
  if (state && !state.isSymbolicLink()) {
    throw new Error(`Refusing to replace non-symlink release skill mount: ${linkPath}`);
  }
  if (state && (await linkResolvesTo(linkPath, expectedSource))) return 'kept';
  if (state) await rm(linkPath);

  const target = process.platform === 'win32' ? expectedSource : expectedLinkTarget(root, provider, skillName);
  await symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  return 'created';
}

async function materializeProviderSkills(root, provider, skills) {
  await mkdir(join(root, `.${provider}`, 'skills'), { recursive: true });
  const counts = { created: 0, kept: 0 };
  for (const skillName of skills) {
    const outcome = await materializeSkillMount(root, provider, skillName);
    counts[outcome] += 1;
  }
  return counts;
}

export async function materializeReleaseSkills(releaseRoot, options = {}) {
  const root = await realpath(resolve(releaseRoot));
  const providers = options.providers ?? DEFAULT_RELEASE_SKILL_PROVIDERS;
  providers.forEach(assertProvider);
  const skills = await listCanonicalSkills(root);
  let created = 0;
  let kept = 0;

  for (const provider of providers) {
    const counts = await materializeProviderSkills(root, provider, skills);
    created += counts.created;
    kept += counts.kept;
  }

  const check = await checkReleaseSkills(root, { providers });
  if (check.errors.length > 0) {
    throw new Error(`Release skill materialization failed:\n${check.errors.join('\n')}`);
  }
  return { ...check, created, kept };
}

function parseCliArgs(argv) {
  let releaseRoot;
  let checkOnly = false;
  let providers = DEFAULT_RELEASE_SKILL_PROVIDERS;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') releaseRoot = argv[++index];
    else if (arg === '--check') checkOnly = true;
    else if (arg === '--providers') providers = argv[++index].split(',').filter(Boolean);
    else if (arg === '-h' || arg === '--help') {
      return { help: true };
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!releaseRoot) throw new Error('--root is required');
  return { releaseRoot, checkOnly, providers };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: node scripts/materialize-release-skills.mjs --root <candidate-release> [--check] [--providers claude,codex,gemini,kimi]',
    );
    return;
  }
  const result = args.checkOnly
    ? await checkReleaseSkills(args.releaseRoot, { providers: args.providers })
    : await materializeReleaseSkills(args.releaseRoot, { providers: args.providers });
  if (result.errors.length > 0) throw new Error(result.errors.join('\n'));
  console.log(
    `release skills OK: ${result.skills.length} skills x ${result.providers.length} providers` +
      ('created' in result ? `, created=${result.created}, kept=${result.kept}` : ''),
  );
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  main().catch((error) => {
    console.error(`release skills FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}
