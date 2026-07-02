import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import type { AgentStudioConfig, ClientId, RosterEntry } from '@agent-studio/shared';
import { builtinAccountIdForClient, resolveBuiltinClientForProvider } from './account-resolver.js';

const CONFIG_SUBDIR = '.agent-studio';
const AGENT_CATALOG_FILENAME = 'agent-catalog.json';

function safePath(projectRoot: string, ...segments: string[]): string {
  const root = resolve(projectRoot);
  const normalized = resolve(root, ...segments);
  const rel = relative(root, normalized);
  if (rel.startsWith(`..${sep}`) || rel === '..') {
    throw new Error(`Path escapes project root: ${normalized}`);
  }
  return normalized;
}

function writeFileAtomic(filePath: string, content: string): void {
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, content, 'utf-8');
  try {
    renameSync(tempPath, filePath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // Ignore cleanup failures.
    }
    throw error;
  }
}

/** clowder-ai#340 P5: ClientId values — used to detect old `provider` field holding a clientId. */
const CLIENT_ID_VALUES = new Set(['anthropic', 'openai', 'google', 'kimi', 'dare', 'antigravity', 'opencode', 'a2a']);

/**
 * clowder-ai#340: One-time catalog variant migration — rewrites file on disk then never runs again.
 *   1. old `provider` (clientId value) → `clientId` (P5 field rename)
 *   2. old `ocProviderName` → `provider` (P5 field rename)
 *   3. old `providerProfileId` → `accountRef` (P5 field rename)
 *   4. drop legacy variants whose agentId is now a standalone top-level role
 *      (e.g. `lead-architect.variants[opus-47]` after opus-47 was promoted to its own role) —
 *      otherwise toAllAgentConfigs throws Duplicate agentId on startup.
 *
 * `externalStandaloneRoleIds` lets the caller surface role.ids from the template
 * even when the runtime catalog hasn't picked them up yet — without it, a legacy
 * catalog merged with a new-shape template still trips the duplicate-agentId crash.
 *
 * Bootstrap creates an empty catalog; template roles are used as a menu when adding members.
 */
function migrateCatalogVariants(
  catalog: AgentStudioConfig,
  externalStandaloneRoleIds?: ReadonlySet<string>,
  externalRoleIdByAgentId?: ReadonlyMap<string, string>,
): { catalog: AgentStudioConfig; dirty: boolean } {
  let dirty = false;
  const next = structuredClone(catalog) as AgentStudioConfig;

  // Step 4 prep: union the catalog's own role ids with any external ones (template)
  // so legacy variants are dropped even when the catalog itself hasn't grown the new role yet.
  const standaloneRoleIds = new Set<string>(externalStandaloneRoleIds ?? []);
  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    if (typeof role.id === 'string') standaloneRoleIds.add(role.id);
  }

  const usedRoleIds = new Set<string>();
  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    const roleId = typeof role.id === 'string' ? role.id : undefined;
    if (!roleId) continue;
    if (!usedRoleIds.has(roleId)) {
      usedRoleIds.add(roleId);
      continue;
    }

    const agentId = typeof role.agentId === 'string' ? role.agentId : undefined;
    const preferredRoleId = agentId ? externalRoleIdByAgentId?.get(agentId) : undefined;
    const fallbackBase =
      preferredRoleId && !usedRoleIds.has(preferredRoleId)
        ? preferredRoleId
        : agentId && !usedRoleIds.has(agentId)
          ? agentId
          : roleId;
    let candidate = fallbackBase;
    let suffix = 2;
    while (usedRoleIds.has(candidate)) {
      candidate = `${fallbackBase}-${suffix++}`;
    }
    role.id = candidate;
    usedRoleIds.add(candidate);
    dirty = true;
  }

  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    for (const variant of variants) {
      // P5 step 1: old `provider` holding a ClientId value → `clientId`
      if (typeof variant.provider === 'string' && CLIENT_ID_VALUES.has(variant.provider)) {
        if (!variant.clientId) {
          variant.clientId = variant.provider;
          delete variant.provider;
          dirty = true;
        } else if (variant.clientId === variant.provider) {
          // Redundant provider (same as clientId). Only delete if ocProviderName
          // needs to take its place; otherwise keep it so template merge can't
          // leak a stale provider from the base config.
          if (typeof variant.ocProviderName === 'string') {
            delete variant.provider;
            dirty = true;
          }
        }
      }

      // P5 step 2: old `ocProviderName` → `provider`
      if (typeof variant.ocProviderName === 'string' && variant.provider === undefined) {
        variant.provider = variant.ocProviderName;
        delete variant.ocProviderName;
        dirty = true;
      }

      const client = resolveBuiltinClientForProvider((variant.clientId ?? variant.provider) as ClientId);
      if (!client) continue;

      const existingAccountRef = typeof variant.accountRef === 'string' ? variant.accountRef.trim() : '';
      const legacyProfileId = typeof variant.providerProfileId === 'string' ? variant.providerProfileId.trim() : '';

      // P5 step 3: providerProfileId → accountRef
      if (legacyProfileId && !existingAccountRef) {
        variant.accountRef = legacyProfileId;
        delete variant.providerProfileId;
        dirty = true;
        continue;
      }
      if (legacyProfileId) {
        delete variant.providerProfileId;
        dirty = true;
      }

      // clowder-ai#340: Do NOT backfill accountRef for unbound runtime variants.
      // Runtime catalog entries are authoritative; missing accountRef stays missing
      // until the user explicitly binds one in the editor.
    }
  }

  // Step 4: drop legacy variants whose agentId now belongs to a standalone top-level role.
  // Triggered when a agent (e.g. opus-47) was previously a sub-variant of another role
  // (lead-architect) and later got promoted to its own role. Without this normalization,
  // toAllAgentConfigs() throws Duplicate agentId at startup once both forms coexist.
  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    const roleId = typeof role.id === 'string' ? role.id : undefined;
    const breedDefaultAgentId = typeof role.agentId === 'string' ? role.agentId : undefined;
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    if (variants.length === 0) continue;
    const filtered = variants.filter((variant) => {
      const variantAgentId = (typeof variant.agentId === 'string' ? variant.agentId : undefined) ?? breedDefaultAgentId;
      if (!variantAgentId) return true;
      // Keep variants whose agentId matches their own role's id (legitimate single-variant role).
      if (variantAgentId === roleId) return true;
      // Drop only when agentId points to a *different* standalone top-level role.
      return !standaloneRoleIds.has(variantAgentId);
    });
    if (filtered.length !== variants.length) {
      role.variants = filtered;
      dirty = true;
    }
  }

  return { catalog: next, dirty };
}

/** One-time migration: strip legacy `source` field from variants. Idempotent.
 *  Template and runtime catalog are independent data sources — source field is obsolete. */
function stripLegacySourceField(catalogPath: string): void {
  let raw: string;
  try {
    raw = readFileSync(catalogPath, 'utf-8');
  } catch {
    return;
  }
  const catalog = JSON.parse(raw) as AgentStudioConfig;
  const next = structuredClone(catalog) as AgentStudioConfig;
  let dirty = false;
  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    for (const variant of variants) {
      if ('source' in variant) {
        delete variant.source;
        dirty = true;
      }
    }
  }
  if (!dirty) return;
  writeFileAtomic(catalogPath, `${JSON.stringify(next, null, 2)}\n`);
}

const OWNER_ROSTER_KEY = 'owner';

function buildOwnerRosterEntry(): RosterEntry {
  return {
    family: 'owner',
    roles: ['owner'],
    lead: false,
    available: true,
    evaluation: 'co-creator / 大当家',
  };
}

function createEmptyRuntimeCatalog(template: AgentStudioConfig): AgentStudioConfig {
  const ownerEntry = buildOwnerRosterEntry();
  if ('roster' in template) {
    return {
      ...template,
      roles: [],
      roster: { [OWNER_ROSTER_KEY]: ownerEntry },
    };
  }
  return {
    ...template,
    roles: [],
  };
}

/** Ensure the owner entry exists in an existing catalog. Returns true if backfilled. */
function ensureOwnerInRoster(catalogPath: string): boolean {
  let raw: string;
  try {
    raw = readFileSync(catalogPath, 'utf-8');
  } catch {
    return false;
  }
  const catalog = JSON.parse(raw) as AgentStudioConfig;
  if (!('roster' in catalog)) return false;
  const roster = catalog.roster as Record<string, unknown>;
  if (roster[OWNER_ROSTER_KEY]) return false;
  roster[OWNER_ROSTER_KEY] = buildOwnerRosterEntry();
  writeFileAtomic(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  return true;
}

export function resolveAgentCatalogPath(projectRoot: string): string {
  return safePath(projectRoot, CONFIG_SUBDIR, AGENT_CATALOG_FILENAME);
}

/**
 * Best-effort read of role.id values from a sibling agent-template.json.
 * Returns an empty set if the template is missing or unreadable — migration
 * still works against catalog-only ids in that case.
 */
function readTemplateRoleMetadata(projectRoot: string): {
  roleIds: Set<string>;
  roleIdByAgentId: Map<string, string>;
} {
  const roleIds = new Set<string>();
  const roleIdByAgentId = new Map<string, string>();
  let templateRaw: string;
  try {
    templateRaw = readFileSync(safePath(projectRoot, 'agent-template.json'), 'utf-8');
  } catch {
    return { roleIds, roleIdByAgentId };
  }
  try {
    const json = JSON.parse(templateRaw) as { roles?: Array<{ id?: unknown; agentId?: unknown }> };
    for (const role of json.roles ?? []) {
      if (typeof role.id !== 'string') continue;
      roleIds.add(role.id);
      if (typeof role.agentId === 'string' && !roleIdByAgentId.has(role.agentId)) {
        roleIdByAgentId.set(role.agentId, role.id);
      }
    }
  } catch {
    // Malformed template — treat as no external ids.
  }
  return { roleIds, roleIdByAgentId };
}

export function readAgentCatalogRaw(projectRoot: string): string | null {
  const catalogPath = resolveAgentCatalogPath(projectRoot);
  if (!existsSync(catalogPath)) return null;
  const raw = readFileSync(catalogPath, 'utf-8');
  try {
    const parsed = JSON.parse(raw) as AgentStudioConfig;
    // Hand the migration template role.ids so it can detect legacy variants
    // that were promoted to standalone roles in template but not yet here.
    const templateRoleMetadata = readTemplateRoleMetadata(projectRoot);
    const migrated = migrateCatalogVariants(
      parsed,
      templateRoleMetadata.roleIds,
      templateRoleMetadata.roleIdByAgentId,
    );
    if (migrated.dirty) {
      const nextRaw = `${JSON.stringify(migrated.catalog, null, 2)}\n`;
      writeFileAtomic(catalogPath, nextRaw);
      return nextRaw;
    }
  } catch {
    // Leave invalid JSON handling to the loader so callers see the original parse error.
  }
  return raw;
}

export function readAgentCatalog(projectRoot: string): AgentStudioConfig | null {
  const raw = readAgentCatalogRaw(projectRoot);
  if (raw === null) return null;
  return JSON.parse(raw) as AgentStudioConfig;
}

function readBootstrapSourceConfig(templatePath: string): { catalog: AgentStudioConfig; sourcePath: string } {
  return {
    catalog: JSON.parse(readFileSync(templatePath, 'utf-8')) as AgentStudioConfig,
    sourcePath: templatePath,
  };
}

export function bootstrapAgentCatalog(projectRoot: string, templatePath: string): string {
  const catalogPath = resolveAgentCatalogPath(projectRoot);
  if (existsSync(catalogPath)) {
    readAgentCatalogRaw(projectRoot);
    // Strip legacy source field from variants (obsolete after F171).
    stripLegacySourceField(catalogPath);
    // Ensure owner is always present in roster.
    ensureOwnerInRoster(catalogPath);
    return catalogPath;
  }

  const { catalog: template } = readBootstrapSourceConfig(templatePath);
  const { catalog: migratedCatalog } = migrateCatalogVariants(template);

  // Always start empty — first-run wizard guides users to add their first agent.
  // Template roles are used as a menu when adding members, not seeded on startup.
  const runtimeCatalog = createEmptyRuntimeCatalog(migratedCatalog);

  mkdirSync(dirname(catalogPath), { recursive: true });
  writeFileAtomic(catalogPath, `${JSON.stringify(runtimeCatalog, null, 2)}\n`);
  return catalogPath;
}

export function writeAgentCatalog(projectRoot: string, catalog: AgentStudioConfig): string {
  const catalogPath = resolveAgentCatalogPath(projectRoot);
  mkdirSync(dirname(catalogPath), { recursive: true });
  writeFileAtomic(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  return catalogPath;
}
