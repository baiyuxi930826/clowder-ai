import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const HOME_SCHEMA_VERSION = 1;
const UNBOUND_ACCOUNT_ID = 'unbound';
const MANAGED_ROOT_NAME = 'codex-api-key-homes';
const MANAGED_ROOT_VERSION = 'v1';
const MARKER_FILENAME = '.agent-studio-home.json';

export interface CodexApiKeyHomeScope {
  userId: string;
  runtimeAccountId?: string;
  agentId: string;
  providerBaseUrl: string;
}

export interface CodexApiKeyHomeResolution {
  homeDir: string;
  codexHomeDir: string;
  scopeHash: string;
}

export interface CodexApiKeyHomeResolver {
  resolve(scope: CodexApiKeyHomeScope): CodexApiKeyHomeResolution;
}

export interface CodexApiKeyHomeResolverOptions {
  dataRoot?: string;
}

interface NormalizedScope {
  schemaVersion: typeof HOME_SCHEMA_VERSION;
  userId: string;
  runtimeAccountId: string;
  agentId: string;
  providerBaseUrl: string;
}

interface NodeError extends Error {
  code?: string;
}

function isNodeError(error: unknown): error is NodeError {
  return error instanceof Error;
}

function requireIdentity(value: string, fieldName: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${fieldName} is required for a managed Codex HOME`);
  }
  return normalized;
}

function normalizeProviderBaseUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }

    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().replace(/\/$/, '');
  } catch {
    throw new Error('providerBaseUrl must be a valid HTTP(S) URL');
  }
}

function normalizeScope(scope: CodexApiKeyHomeScope): NormalizedScope {
  const runtimeAccountId = scope.runtimeAccountId?.trim() || UNBOUND_ACCOUNT_ID;
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    userId: requireIdentity(scope.userId, 'userId'),
    runtimeAccountId,
    agentId: requireIdentity(scope.agentId, 'agentId'),
    providerBaseUrl: normalizeProviderBaseUrl(scope.providerBaseUrl),
  };
}

function hashScope(scope: NormalizedScope): string {
  return createHash('sha256').update(JSON.stringify(scope)).digest('hex');
}

function expandHomePrefix(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith(`~${sep}`) || path.startsWith('~/') || path.startsWith('~\\')) {
    return join(homedir(), path.slice(2));
  }
  return path;
}

function resolveDataRoot(configuredRoot?: string): string {
  const selected =
    configuredRoot?.trim() ||
    process.env.AGENT_STUDIO_DATA_DIR?.trim() ||
    process.env.AGENT_STUDIO_HOME?.trim() ||
    join(homedir(), '.agent-studio');
  return resolve(expandHomePrefix(selected));
}

function prepareDataRoot(dataRoot: string): string {
  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  } catch (error) {
    if (!isNodeError(error) || error.code !== 'EEXIST') {
      throw new Error('unable to prepare the managed Codex HOME data root');
    }
  }

  const node = lstatSync(dataRoot);
  if (node.isSymbolicLink()) {
    throw new Error('managed Codex HOME data root must not be a symbolic link');
  }
  if (!node.isDirectory()) {
    throw new Error('managed Codex HOME data root must be a directory');
  }
  const realDataRoot = realpathSync(dataRoot);
  assertTrustedDataRoot(realDataRoot);
  return realDataRoot;
}

function isWithinRoot(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return (
    pathFromRoot === '' ||
    (!isAbsolute(pathFromRoot) && pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`))
  );
}

function assertTrustedDataRoot(realDataRoot: string): void {
  const stats = statSync(realDataRoot);
  if (process.platform !== 'win32') {
    if (typeof process.getuid === 'function' && stats.uid !== process.getuid()) {
      throw new Error('managed Codex HOME data root must be owned by the current process user');
    }
    if ((stats.mode & 0o022) !== 0) {
      throw new Error('managed Codex HOME data root must not be group or other writable');
    }
    return;
  }

  const configuredRoots = [homedir(), process.env.LOCALAPPDATA];
  const allowedRoots = configuredRoots.flatMap((configuredRoot) => {
    if (!configuredRoot?.trim()) return [];
    try {
      return [realpathSync(resolve(configuredRoot))];
    } catch {
      return [];
    }
  });
  if (!allowedRoots.some((allowedRoot) => isWithinRoot(allowedRoot, realDataRoot))) {
    throw new Error(
      'managed Codex HOME data root must be within the current Windows user home or LocalAppData',
    );
  }
}

function assertWithinRoot(root: string, candidate: string, label: string): void {
  if (isWithinRoot(root, candidate)) return;
  throw new Error(`${label} must remain within the managed Codex HOME root`);
}

function applyOwnerOnlyPermissions(path: string, mode: 0o700 | 0o600, label: string): void {
  try {
    chmodSync(path, mode);
  } catch (error) {
    const code = isNodeError(error) ? error.code : undefined;
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS')) {
      return;
    }
    throw new Error(`unable to secure ${label}`);
  }

  if (process.platform === 'win32') return;

  const stats = statSync(path);
  if ((stats.mode & 0o777) !== mode) {
    throw new Error(`${label} must be owner-only`);
  }
  if (typeof process.getuid === 'function' && stats.uid !== process.getuid()) {
    throw new Error(`${label} must be owned by the current process user`);
  }
}

function ensureManagedDirectory(path: string, root: string, label: string): string {
  try {
    mkdirSync(path, { recursive: false, mode: 0o700 });
  } catch (error) {
    if (!isNodeError(error) || error.code !== 'EEXIST') {
      throw new Error(`unable to create ${label}`);
    }
  }

  const node = lstatSync(path);
  if (node.isSymbolicLink()) {
    throw new Error(`${label} must not be a symbolic link`);
  }
  if (!node.isDirectory()) {
    throw new Error(`${label} must be a directory`);
  }

  applyOwnerOnlyPermissions(path, 0o700, label);
  const realPath = realpathSync(path);
  assertWithinRoot(root, realPath, label);
  return realPath;
}

function validateMarker(markerPath: string, scopeHash: string): void {
  const marker = lstatSync(markerPath);
  if (marker.isSymbolicLink()) {
    throw new Error('managed Codex HOME marker must not be a symbolic link');
  }
  if (!marker.isFile()) {
    throw new Error('managed Codex HOME marker must be a file');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(markerPath, 'utf8'));
  } catch {
    throw new Error('managed Codex HOME marker is invalid');
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length !== 2 ||
    !('schemaVersion' in parsed) ||
    parsed.schemaVersion !== HOME_SCHEMA_VERSION ||
    !('scopeHash' in parsed) ||
    parsed.scopeHash !== scopeHash
  ) {
    throw new Error('managed Codex HOME marker does not match its scope');
  }
}

function ensureMarker(scopeRoot: string, scopeHash: string): void {
  const markerPath = join(scopeRoot, MARKER_FILENAME);
  const temporaryMarkerPath = join(
    scopeRoot,
    `.agent-studio-home.${process.pid}.${randomUUID()}.tmp`,
  );
  const markerContents = `${JSON.stringify({ schemaVersion: HOME_SCHEMA_VERSION, scopeHash })}\n`;

  try {
    writeFileSync(temporaryMarkerPath, markerContents, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    applyOwnerOnlyPermissions(temporaryMarkerPath, 0o600, 'temporary managed Codex HOME marker');
    validateMarker(temporaryMarkerPath, scopeHash);
    assertWithinRoot(
      scopeRoot,
      realpathSync(temporaryMarkerPath),
      'temporary managed Codex HOME marker',
    );

    try {
      linkSync(temporaryMarkerPath, markerPath);
    } catch (error) {
      if (!isNodeError(error) || error.code !== 'EEXIST') {
        throw new Error('unable to publish the managed Codex HOME marker');
      }
    }

    validateMarker(markerPath, scopeHash);
    applyOwnerOnlyPermissions(markerPath, 0o600, 'managed Codex HOME marker');
    assertWithinRoot(scopeRoot, realpathSync(markerPath), 'managed Codex HOME marker');
  } finally {
    try {
      unlinkSync(temporaryMarkerPath);
    } catch {
      // Publication and its primary error take precedence over best-effort temporary cleanup.
    }
  }
}

export function createCodexApiKeyHomeResolver(
  options: CodexApiKeyHomeResolverOptions = {},
): CodexApiKeyHomeResolver {
  const dataRoot = resolveDataRoot(options.dataRoot);

  return {
    resolve(scope: CodexApiKeyHomeScope): CodexApiKeyHomeResolution {
      const scopeHash = hashScope(normalizeScope(scope));
      const dataRootReal = prepareDataRoot(dataRoot);
      const managedRootReal = ensureManagedDirectory(
        join(dataRootReal, MANAGED_ROOT_NAME),
        dataRootReal,
        'managed Codex HOME root',
      );
      const versionRootReal = ensureManagedDirectory(
        join(managedRootReal, MANAGED_ROOT_VERSION),
        managedRootReal,
        'managed Codex HOME version root',
      );
      const scopeRootReal = ensureManagedDirectory(
        join(versionRootReal, scopeHash),
        versionRootReal,
        'managed Codex HOME scope root',
      );
      const homeDirReal = ensureManagedDirectory(
        join(scopeRootReal, 'home'),
        scopeRootReal,
        'managed Codex HOME',
      );
      const codexHomeDirReal = ensureManagedDirectory(
        join(homeDirReal, '.codex'),
        homeDirReal,
        'managed CODEX_HOME',
      );
      ensureMarker(scopeRootReal, scopeHash);

      return { homeDir: homeDirReal, codexHomeDir: codexHomeDirReal, scopeHash };
    },
  };
}
