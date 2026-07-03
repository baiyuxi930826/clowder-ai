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

const SIMPLIFIED_ROLE_IDS = new Set(['architecture-development', 'code-review', 'frontend-visual', 'research-docs']);

const LEGACY_ROLE_TO_SIMPLIFIED_ROLE: Record<string, string> = {
  'lead-architect': 'architecture-development',
  'principal-architect': 'architecture-development',
  'runtime-engineer': 'architecture-development',
  'tooling-engineer': 'architecture-development',
  'opus-47': 'architecture-development',
  'code-reviewer': 'code-review',
  'frontend-designer': 'frontend-visual',
  'creative-frontend-designer': 'frontend-visual',
  'visual-qa': 'frontend-visual',
  moonshot: 'research-docs',
};

const LEGACY_AGENT_TO_SIMPLIFIED_ROLE: Record<string, string> = {
  opus: 'architecture-development',
  sonnet: 'architecture-development',
  'opus-45': 'architecture-development',
  'opus-47': 'architecture-development',
  'fable-5': 'architecture-development',
  dare: 'architecture-development',
  opencode: 'architecture-development',
  codex: 'code-review',
  gpt52: 'code-review',
  spark: 'code-review',
  gemini: 'frontend-visual',
  gemini25: 'frontend-visual',
  gemini35: 'frontend-visual',
  antigravity: 'frontend-visual',
  'antig-opus': 'frontend-visual',
  kimi: 'research-docs',
};

const SIMPLIFIED_ROLE_METADATA: Record<
  string,
  {
    agentId: string;
    name: string;
    nickname: string;
    avatar: string;
    color: { primary: string; secondary: string };
    mentionPatterns: string[];
    roleDescription: string;
    teamStrengths: string;
    defaultVariantId: string;
    features?: Record<string, unknown>;
  }
> = {
  'architecture-development': {
    agentId: 'opus',
    name: '架构与开发',
    nickname: '架构开发',
    avatar: '/avatars/opus.png',
    color: { primary: '#2563EB', secondary: '#DBEAFE' },
    mentionPatterns: [
      '@opus',
      '@architect',
      '@lead-architect',
      '@dev',
      '@architecture-development',
      '@架构',
      '@开发',
      '@架构与开发',
    ],
    roleDescription: '架构设计与核心开发角色，负责系统方案、关键实现、工具链接入和运行时验证。',
    teamStrengths: '架构设计、核心开发、复杂问题拆解、工具链实现、运行时验证',
    defaultVariantId: 'opus-default',
  },
  'code-review': {
    agentId: 'codex',
    name: '代码审查',
    nickname: '审查',
    avatar: '/avatars/codex.png',
    color: { primary: '#0F766E', secondary: '#D9F4EF' },
    mentionPatterns: ['@codex', '@reviewer', '@code-reviewer', '@code-review', '@代码审查', '@审查'],
    roleDescription: '代码质量与安全审查角色，负责发现回归风险、测试缺口、安全问题和工程一致性问题。',
    teamStrengths: '代码审查、安全分析、测试策略、回归风险定位',
    defaultVariantId: 'codex-default',
    features: { missionHub: { selfClaimScope: 'disabled' } },
  },
  'frontend-visual': {
    agentId: 'gemini',
    name: '前端与视觉',
    nickname: '前端视觉',
    avatar: '/avatars/gemini.png',
    color: { primary: '#0EA5A8', secondary: '#DDF7FA' },
    mentionPatterns: [
      '@gemini',
      '@frontend',
      '@frontend-designer',
      '@designer',
      '@ui',
      '@visual',
      '@frontend-visual',
      '@前端',
      '@视觉',
      '@前端与视觉',
    ],
    roleDescription: '前端体验与视觉验证角色，负责 UI/UX、交互质感、视觉方向、截图证据和浏览器验证。',
    teamStrengths: '前端设计、视觉风格、交互体验、可用性、截图与浏览器验证',
    defaultVariantId: 'gemini-default',
    features: { sessionChain: true },
  },
  'research-docs': {
    agentId: 'kimi',
    name: '研究与文档',
    nickname: '研究文档',
    avatar: '/avatars/kimi.png',
    color: { primary: '#7C3AED', secondary: '#EDE9FE' },
    mentionPatterns: [
      '@kimi',
      '@moonshot',
      '@research',
      '@analyst',
      '@docs',
      '@research-docs',
      '@研究',
      '@文档',
      '@研究与文档',
    ],
    roleDescription: '研究分析与文档整理角色，负责资料检索、长上下文总结、竞品观察、方案文档和结构化输出。',
    teamStrengths: '资料检索、长文总结、趋势分析、方案文档、结构化写作',
    defaultVariantId: 'kimi-default',
  },
};

const PRIMARY_SIMPLIFIED_SOURCE_ROLE: Record<string, string> = {
  'architecture-development': 'lead-architect',
  'code-review': 'code-reviewer',
  'frontend-visual': 'frontend-designer',
  'research-docs': 'moonshot',
};

const SIMPLIFIED_VARIANT_DISPLAY_NAMES: Record<string, string> = {
  'opus-default': '架构与开发',
  'opus-sonnet': '架构与开发 Sonnet',
  'opus-45': '架构与开发 Opus 4.5',
  'opus-47-default': '架构与开发 Opus 4.7',
  'fable-5': '架构与开发 Fable 5',
  'dare-default': '架构与开发 Runtime',
  'opencode-default': '架构与开发 OpenCode',
  'codex-default': '代码审查',
  'codex-gpt52': '代码审查 GPT-5.4',
  'codex-spark': '代码审查 Spark',
  'gemini-default': '前端与视觉',
  'gemini-25': '前端与视觉 Gemini 3.5',
  'gemini35-default': '前端与视觉 Gemini 3.5 Flash',
  'antigravity-gemini': '前端与视觉 Visual QA',
  'antigravity-claude': '前端与视觉 QA Opus',
  'kimi-default': '研究与文档',
};

const LEGACY_VARIANT_DISPLAY_NAMES = new Set([
  'Lead Architect',
  'Lead Architect Sonnet',
  'Principal Architect',
  'Architecture Writer',
  'Runtime Engineer',
  'Tooling Engineer',
  'Code Reviewer',
  'Code Reviewer GPT-5.4',
  'Fast Coder Spark',
  'Frontend Designer',
  'Frontend Designer 2.5',
  'Creative Frontend Designer',
  'Visual QA Agent',
  'Visual QA Architect',
  'Research Analyst',
]);

const SIMPLIFIED_LEAD_AGENT_IDS = new Set(['opus', 'codex', 'gemini', 'kimi']);

const SIMPLIFIED_DEFAULT_ROSTER_ROLES: Record<string, string[]> = {
  opus: ['architect', 'coding', 'peer-reviewer'],
  sonnet: ['architect', 'coding'],
  'opus-45': ['architect', 'analysis'],
  'opus-47': ['architect', 'analysis', 'peer-reviewer'],
  'fable-5': ['architect', 'writer'],
  dare: ['coding', 'runtime-validation'],
  opencode: ['coding', 'tooling'],
  codex: ['peer-reviewer', 'security'],
  gpt52: ['peer-reviewer', 'security'],
  spark: ['coding', 'peer-reviewer'],
  gemini: ['designer', 'visual'],
  gemini25: ['designer', 'triage'],
  gemini35: ['designer', 'creative', 'visual'],
  antigravity: ['visual', 'browser-agent'],
  'antig-opus': ['visual', 'browser-agent', 'peer-reviewer'],
  kimi: ['research', 'writer'],
};

function shouldMigrateToSimplifiedRoles(
  catalog: AgentStudioConfig,
  externalStandaloneRoleIds?: ReadonlySet<string>,
): boolean {
  if (externalStandaloneRoleIds && [...SIMPLIFIED_ROLE_IDS].some((roleId) => externalStandaloneRoleIds.has(roleId))) {
    return true;
  }
  return (catalog.roles as unknown as Array<{ id?: unknown }>).some((role) => {
    return typeof role.id === 'string' && SIMPLIFIED_ROLE_IDS.has(role.id);
  });
}

function uniqueStrings(values: readonly unknown[]): string[] {
  return Array.from(
    new Set(values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)),
  );
}

function resolveVariantAgentId(role: Record<string, unknown>, variant: Record<string, unknown>): string | undefined {
  return typeof variant.agentId === 'string'
    ? variant.agentId
    : typeof role.agentId === 'string'
      ? role.agentId
      : undefined;
}

function resolveSimplifiedRoleId(role: Record<string, unknown>): string | undefined {
  const roleId = typeof role.id === 'string' ? role.id : undefined;
  if (roleId && SIMPLIFIED_ROLE_IDS.has(roleId)) return roleId;
  if (roleId && LEGACY_ROLE_TO_SIMPLIFIED_ROLE[roleId]) return LEGACY_ROLE_TO_SIMPLIFIED_ROLE[roleId];

  const agentId = typeof role.agentId === 'string' ? role.agentId : undefined;
  if (agentId && LEGACY_AGENT_TO_SIMPLIFIED_ROLE[agentId]) return LEGACY_AGENT_TO_SIMPLIFIED_ROLE[agentId];
  return undefined;
}

function normalizeSimplifiedVariant(
  sourceRole: Record<string, unknown>,
  sourceVariant: Record<string, unknown>,
  targetRoleId: string,
): Record<string, unknown> {
  const meta = SIMPLIFIED_ROLE_METADATA[targetRoleId];
  const variant = structuredClone(sourceVariant);
  const agentId = resolveVariantAgentId(sourceRole, variant);
  if (meta && agentId && agentId !== meta.agentId) {
    variant.agentId = agentId;
  }

  const variantId = typeof variant.id === 'string' ? variant.id : undefined;
  const migratedDisplayName = variantId ? SIMPLIFIED_VARIANT_DISPLAY_NAMES[variantId] : undefined;
  if (
    migratedDisplayName &&
    (typeof variant.displayName !== 'string' || LEGACY_VARIANT_DISPLAY_NAMES.has(variant.displayName))
  ) {
    variant.displayName = migratedDisplayName;
  }

  const sourceRoleId = typeof sourceRole.id === 'string' ? sourceRole.id : undefined;
  const isPrimarySource =
    sourceRoleId === PRIMARY_SIMPLIFIED_SOURCE_ROLE[targetRoleId] || sourceRoleId === targetRoleId;
  if (!isPrimarySource) {
    if (!Array.isArray(variant.mentionPatterns) && Array.isArray(sourceRole.mentionPatterns)) {
      variant.mentionPatterns = uniqueStrings(sourceRole.mentionPatterns);
    }
    if (typeof variant.avatar !== 'string' && typeof sourceRole.avatar === 'string') {
      variant.avatar = sourceRole.avatar;
    }
    if (variant.color === undefined && sourceRole.color !== undefined) {
      variant.color = sourceRole.color;
    }
    if (typeof variant.roleDescription !== 'string' && typeof sourceRole.roleDescription === 'string') {
      variant.roleDescription = sourceRole.roleDescription;
    }
    if (typeof variant.teamStrengths !== 'string' && typeof sourceRole.teamStrengths === 'string') {
      variant.teamStrengths = sourceRole.teamStrengths;
    }
  }

  if (variant.caution === undefined && sourceRole.caution !== undefined) {
    variant.caution = sourceRole.caution;
  }
  if (variant.restrictions === undefined && Array.isArray(sourceRole.restrictions)) {
    variant.restrictions = [...sourceRole.restrictions];
  }
  const features = sourceRole.features as { sessionChain?: unknown } | undefined;
  if (variant.sessionChain === undefined && typeof features?.sessionChain === 'boolean') {
    variant.sessionChain = features.sessionChain;
  }
  return variant;
}

function createSimplifiedRole(targetRoleId: string): Record<string, unknown> {
  const meta = SIMPLIFIED_ROLE_METADATA[targetRoleId];
  if (!meta) throw new Error(`Unknown simplified role: ${targetRoleId}`);
  return {
    id: targetRoleId,
    agentId: meta.agentId,
    name: meta.name,
    displayName: meta.name,
    nickname: meta.nickname,
    avatar: meta.avatar,
    color: meta.color,
    mentionPatterns: meta.mentionPatterns,
    roleDescription: meta.roleDescription,
    teamStrengths: meta.teamStrengths,
    caution: null,
    defaultVariantId: meta.defaultVariantId,
    ...(meta.features ? { features: meta.features } : {}),
    variants: [],
  };
}

function migrateCatalogRoleFamilies(
  catalog: AgentStudioConfig,
  externalStandaloneRoleIds?: ReadonlySet<string>,
): { catalog: AgentStudioConfig; dirty: boolean } {
  if (!shouldMigrateToSimplifiedRoles(catalog, externalStandaloneRoleIds)) {
    return { catalog, dirty: false };
  }

  let dirty = false;
  const next = structuredClone(catalog) as AgentStudioConfig;
  const groupedRoles = new Map<string, Record<string, unknown>>();
  const orderedRoles: Record<string, unknown>[] = [];

  for (const role of next.roles as unknown as Record<string, unknown>[]) {
    const targetRoleId = resolveSimplifiedRoleId(role);
    if (!targetRoleId) {
      orderedRoles.push(role);
      continue;
    }

    dirty = true;
    let targetRole = groupedRoles.get(targetRoleId);
    if (!targetRole) {
      targetRole = createSimplifiedRole(targetRoleId);
      groupedRoles.set(targetRoleId, targetRole);
      orderedRoles.push(targetRole);
    }

    const targetVariants = targetRole.variants as Record<string, unknown>[];
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    for (const variant of variants) {
      targetVariants.push(normalizeSimplifiedVariant(role, variant, targetRoleId));
    }
  }

  for (const role of orderedRoles) {
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    const defaultVariantId = typeof role.defaultVariantId === 'string' ? role.defaultVariantId : undefined;
    if (!defaultVariantId || !variants.some((variant) => variant.id === defaultVariantId)) {
      const firstVariantId = typeof variants[0]?.id === 'string' ? variants[0].id : undefined;
      if (firstVariantId) role.defaultVariantId = firstVariantId;
    }
  }
  const writableNext = next as unknown as {
    roles: AgentStudioConfig['roles'];
    roster?: Record<string, RosterEntry>;
  };
  writableNext.roles = orderedRoles as unknown as AgentStudioConfig['roles'];

  if ('roster' in writableNext) {
    const roster = { ...(writableNext.roster as Record<string, RosterEntry>) };
    const roleFamilyByAgentId = new Map<string, string>();
    for (const role of next.roles as unknown as Record<string, unknown>[]) {
      const roleId = typeof role.id === 'string' ? role.id : undefined;
      if (!roleId) continue;
      const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
      for (const variant of variants) {
        const agentId = resolveVariantAgentId(role, variant);
        if (agentId) roleFamilyByAgentId.set(agentId, roleId);
      }
    }

    for (const [agentId, family] of roleFamilyByAgentId) {
      const existing = roster[agentId];
      const meta = SIMPLIFIED_ROLE_METADATA[family];
      roster[agentId] = {
        family,
        roles:
          existing?.roles && existing.roles.length > 0
            ? existing.roles
            : (SIMPLIFIED_DEFAULT_ROSTER_ROLES[agentId] ?? ['assistant']),
        lead: SIMPLIFIED_LEAD_AGENT_IDS.has(agentId),
        available: existing?.available ?? true,
        evaluation: existing?.evaluation ?? `${meta?.name ?? family} ${agentId} 模型变体`,
      };
    }

    for (const [agentId, entry] of Object.entries(roster)) {
      const targetFamily =
        LEGACY_ROLE_TO_SIMPLIFIED_ROLE[entry.family] ?? LEGACY_AGENT_TO_SIMPLIFIED_ROLE[entry.family];
      if (targetFamily) {
        roster[agentId] = { ...entry, family: targetFamily, lead: SIMPLIFIED_LEAD_AGENT_IDS.has(agentId) };
      }
    }
    writableNext.roster = roster;
  }

  return { catalog: next, dirty };
}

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

  const roleFamilyMigration = migrateCatalogRoleFamilies(next, externalStandaloneRoleIds);
  if (roleFamilyMigration.dirty) {
    dirty = true;
  }
  const migratedNext = roleFamilyMigration.catalog;

  for (const role of migratedNext.roles as unknown as Record<string, unknown>[]) {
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
  for (const role of migratedNext.roles as unknown as Record<string, unknown>[]) {
    const roleId = typeof role.id === 'string' ? role.id : undefined;
    const roleDefaultAgentId = typeof role.agentId === 'string' ? role.agentId : undefined;
    const variants = Array.isArray(role.variants) ? (role.variants as Record<string, unknown>[]) : [];
    if (variants.length === 0) continue;
    const filtered = variants.filter((variant) => {
      const variantAgentId = (typeof variant.agentId === 'string' ? variant.agentId : undefined) ?? roleDefaultAgentId;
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

  return { catalog: migratedNext, dirty };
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
    const migrated = migrateCatalogVariants(parsed, templateRoleMetadata.roleIds, templateRoleMetadata.roleIdByAgentId);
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
