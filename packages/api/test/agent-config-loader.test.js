import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const {
  loadAgentConfig,
  getDefaultVariant,
  toFlatConfigs,
  toAllAgentConfigs,
  findRoleByMention,
  isSessionChainEnabled,
  getMissionHubSelfClaimScope,
  getDefaultAgentId,
  buildAgentIdToRoleIndex,
  getAgentEffort,
  getAcpConfig,
  getAgentFamily,
  _resetCachedConfig,
} = await import('../dist/config/agent-config-loader.js');

/** Create a temp JSON file with given content, return path */
function writeTempConfig(data) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-template-'));
  const path = join(dir, 'agent-template.json');
  writeFileSync(path, JSON.stringify(data));
  return path;
}

/** Minimal valid config for testing */
function validConfig() {
  return {
    version: 1,
    roles: [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Lead Architect',
        displayName: 'Lead Architect',
        avatar: '/avatars/opus.png',
        color: { primary: '#9B7EBD', secondary: '#E8DFF5' },
        mentionPatterns: ['@opus', '@Lead Architect'],
        roleDescription: '主架构师',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-sonnet-4-5-20250929',
            mcpSupport: true,
            cli: { command: 'claude', outputFormat: 'stream-json' },
            personality: '温柔',
          },
        ],
      },
    ],
  };
}

describe('agent-config-loader', () => {
  describe('loadAgentConfig', () => {
    it('loads valid JSON successfully', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      assert.equal(config.version, 1);
      assert.equal(config.roles.length, 1);
      assert.equal(config.roles[0].id, 'lead-architect');
    });

    it('loads default project config when no path/env provided', () => {
      const saved = process.env.CAT_TEMPLATE_PATH;
      delete process.env.CAT_TEMPLATE_PATH;
      try {
        const config = loadAgentConfig();
        // F032: version can be 1 or 2 now
        assert.ok(config.version === 1 || config.version === 2);
        // F171: first-run empty bootstrap allows the default runtime catalog to start with zero members.
        assert.ok(Array.isArray(config.roles));
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('prefers .agent-studio/agent-catalog.json over agent-template.json for default loads', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-template-project-'));
      const templatePath = join(projectDir, 'agent-template.json');
      writeFileSync(templatePath, JSON.stringify(validConfig()));
      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });
      const runtimeConfig = validConfig();
      runtimeConfig.roles[0].displayName = '运行时Lead Architect';
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(runtimeConfig));

      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        assert.equal(config.roles[0].displayName, '运行时Lead Architect');
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('migrates duplicate runtime role ids before merging catalog onto template', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-template-duplicate-role-ids-'));
      const templatePath = join(projectDir, 'agent-template.json');
      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });

      const frontendRole = {
        ...validConfig().roles[0],
        id: 'frontend-designer',
        agentId: 'gemini',
        name: 'Frontend Designer',
        displayName: 'Frontend Designer',
        mentionPatterns: ['@gemini'],
        defaultVariantId: 'gemini-default',
        variants: [
          {
            id: 'gemini-default',
            clientId: 'google',
            defaultModel: 'gemini-2.5-pro',
            mcpSupport: true,
            cli: { command: 'gemini', outputFormat: 'stream-json' },
          },
        ],
      };
      const creativeRole = {
        ...frontendRole,
        id: 'creative-frontend-designer',
        agentId: 'gemini35',
        name: 'Creative Frontend Designer',
        displayName: 'Creative Frontend Designer',
        mentionPatterns: ['@gemini35'],
        defaultVariantId: 'gemini35-default',
        variants: [
          {
            id: 'gemini35-default',
            clientId: 'google',
            defaultModel: 'gemini-3-flash-preview',
            mcpSupport: true,
            cli: { command: 'gemini', outputFormat: 'stream-json' },
          },
        ],
      };
      const template = { ...validConfig(), roles: [frontendRole, creativeRole] };
      const oldCatalog = { ...template, roles: [frontendRole, { ...creativeRole, id: 'frontend-designer' }] };
      writeFileSync(templatePath, JSON.stringify(template, null, 2));
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(oldCatalog, null, 2));

      const saved = process.env.AGENT_TEMPLATE_PATH;
      process.env.AGENT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        const allConfigs = toAllAgentConfigs(config);
        assert.ok(allConfigs.gemini, 'primary frontend agent should still register');
        assert.ok(allConfigs.gemini35, 'creative frontend agent should keep its own agentId');

        const migrated = JSON.parse(readFileSync(join(runtimeDir, 'agent-catalog.json'), 'utf-8'));
        assert.equal(migrated.roles[1].id, 'creative-frontend-designer');
      } finally {
        if (saved === undefined) {
          delete process.env.AGENT_TEMPLATE_PATH;
        } else {
          process.env.AGENT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('migrates legacy runtime catalog roles into the simplified four-role families', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-template-simplified-roles-'));
      const templatePath = join(projectDir, 'agent-template.json');
      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });

      const repoTemplatePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../..', 'agent-template.json');
      writeFileSync(templatePath, readFileSync(repoTemplatePath, 'utf-8'));

      const makeLegacyRole = (id, agentId, variantId, clientId, mention) => ({
        id,
        agentId,
        name: id,
        displayName: id,
        avatar: `/avatars/${agentId}.png`,
        color: { primary: '#111111', secondary: '#eeeeee' },
        mentionPatterns: [mention],
        roleDescription: `${id} role`,
        defaultVariantId: variantId,
        variants: [
          {
            id: variantId,
            clientId,
            defaultModel: 'gpt-5.4',
            mcpSupport: true,
          },
        ],
      });
      const oldCatalog = {
        version: 2,
        roles: [
          makeLegacyRole('lead-architect', 'opus', 'opus-default', 'anthropic', '@opus'),
          makeLegacyRole('runtime-engineer', 'dare', 'dare-default', 'dare', '@dare'),
          makeLegacyRole('code-reviewer', 'codex', 'codex-default', 'openai', '@codex'),
          makeLegacyRole('frontend-designer', 'gemini', 'gemini-default', 'google', '@gemini'),
          makeLegacyRole('moonshot', 'kimi', 'kimi-default', 'kimi', '@kimi'),
        ],
        roster: {
          opus: { family: 'lead-architect', roles: ['architect'], lead: true, available: true, evaluation: 'legacy' },
          dare: { family: 'runtime-engineer', roles: ['coding'], lead: true, available: true, evaluation: 'legacy' },
          codex: {
            family: 'code-reviewer',
            roles: ['peer-reviewer'],
            lead: true,
            available: true,
            evaluation: 'legacy',
          },
          gemini: {
            family: 'frontend-designer',
            roles: ['designer'],
            lead: true,
            available: true,
            evaluation: 'legacy',
          },
          kimi: { family: 'moonshot', roles: ['research'], lead: true, available: true, evaluation: 'legacy' },
        },
        reviewPolicy: {
          requireDifferentFamily: true,
          preferActiveInThread: true,
          preferLead: true,
          excludeUnavailable: true,
        },
      };
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(oldCatalog, null, 2));

      const saved = process.env.AGENT_TEMPLATE_PATH;
      process.env.AGENT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        const roleIds = config.roles.map((role) => role.id);
        assert.deepEqual(roleIds, ['architecture-development', 'code-review', 'frontend-visual', 'research-docs']);
        const all = toAllAgentConfigs(config);
        assert.equal(all.opus.roleId, 'architecture-development');
        assert.equal(all.dare.roleId, 'architecture-development');
        assert.equal(all.codex.roleId, 'code-review');
        assert.equal(all.gemini.roleId, 'frontend-visual');
        assert.equal(all.kimi.roleId, 'research-docs');
        assert.equal(config.roster.dare.family, 'architecture-development');
      } finally {
        if (saved === undefined) {
          delete process.env.AGENT_TEMPLATE_PATH;
        } else {
          process.env.AGENT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('deep-merges catalog overlay onto config base (preserves base-only fields)', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-merge-project-'));
      const templatePath = join(projectDir, 'agent-template.json');

      // Base config: role has teamStrengths and caution (fields catalog might not have)
      const base = validConfig();
      base.roles[0].teamStrengths = 'base-only-strength';
      base.roles[0].caution = 'base-only-caution';
      writeFileSync(templatePath, JSON.stringify(base));

      // Catalog: same role with different displayName, but missing teamStrengths/caution
      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });
      const catalog = validConfig();
      catalog.roles[0].displayName = '运行时Lead Architect';
      delete catalog.roles[0].teamStrengths;
      delete catalog.roles[0].caution;
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(catalog));

      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        // Catalog override: displayName comes from catalog
        assert.equal(config.roles[0].displayName, '运行时Lead Architect', 'catalog displayName overrides base');
        // Base preservation: fields absent from catalog are preserved from base
        assert.equal(
          config.roles[0].teamStrengths,
          'base-only-strength',
          'base role field preserved when catalog lacks it',
        );
        assert.equal(config.roles[0].caution, 'base-only-caution', 'base caution preserved when catalog lacks it');
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('replaces cli object when catalog switches provider so stale effort/defaultArgs do not leak from base', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-cli-merge-project-'));
      const templatePath = join(projectDir, 'agent-template.json');

      const base = validConfig();
      base.roles[0].variants[0].cli = {
        command: 'claude',
        outputFormat: 'stream-json',
        defaultArgs: ['--output-format', 'stream-json'],
        effort: 'max',
      };
      writeFileSync(templatePath, JSON.stringify(base));

      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });
      const catalog = validConfig();
      catalog.roles[0].variants[0].provider = 'openai';
      catalog.roles[0].variants[0].defaultModel = 'gpt-5.4';
      catalog.roles[0].variants[0].cli = {
        command: 'codex',
        outputFormat: 'json',
      };
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(catalog));

      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        const variant = config.roles[0].variants[0];
        assert.equal(variant.provider, 'openai');
        assert.deepEqual(variant.cli, {
          command: 'codex',
          outputFormat: 'json',
        });
        assert.equal('effort' in variant.cli, false, 'base cli.effort must not leak across provider switch');
        assert.equal('defaultArgs' in variant.cli, false, 'base cli.defaultArgs must not leak across provider switch');
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('replaces cli object when catalog switches provider from openai back to anthropic', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-cli-reverse-merge-project-'));
      const templatePath = join(projectDir, 'agent-template.json');

      const base = validConfig();
      base.roles[0].variants[0].provider = 'openai';
      base.roles[0].variants[0].defaultModel = 'gpt-5.4';
      base.roles[0].variants[0].cli = {
        command: 'codex',
        outputFormat: 'json',
        defaultArgs: ['exec', '--json'],
        effort: 'xhigh',
      };
      writeFileSync(templatePath, JSON.stringify(base));

      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });
      const catalog = validConfig();
      catalog.roles[0].variants[0].provider = 'anthropic';
      catalog.roles[0].variants[0].defaultModel = 'claude-opus-4-1';
      catalog.roles[0].variants[0].cli = {
        command: 'claude',
        outputFormat: 'stream-json',
      };
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(catalog));

      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        const variant = config.roles[0].variants[0];
        // clowder-ai#340: catalog's provider='anthropic' is kept (matches clientId, but retained to
        // prevent template's stale provider='openai' from leaking through the merge).
        assert.equal(variant.clientId, 'anthropic');
        assert.equal(variant.provider, 'anthropic', 'catalog provider must override template provider');
        assert.deepEqual(variant.cli, {
          command: 'claude',
          outputFormat: 'stream-json',
        });
        assert.equal('effort' in variant.cli, false, 'base cli.effort must not leak back to anthropic');
        assert.equal('defaultArgs' in variant.cli, false, 'base cli.defaultArgs must not leak back to anthropic');
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('projects agyProfile and replaces it atomically during catalog overlay', () => {
      const projectDir = mkdtempSync(join(tmpdir(), 'agent-agy-profile-merge-project-'));
      const templatePath = join(projectDir, 'agent-template.json');

      const base = validConfig();
      base.roles[0].variants[0].clientId = 'google';
      base.roles[0].variants[0].defaultModel = 'Gemini 3.1 Pro (High)';
      base.roles[0].variants[0].agyProfile = {
        enabled: true,
        homeRoot: '/base/agy-profiles',
        model: 'Gemini 3.1 Pro (High)',
        autoApprove: true,
        trustedWorkspaces: ['/base/worktree'],
      };
      writeFileSync(templatePath, JSON.stringify(base));

      const runtimeDir = join(projectDir, '.agent-studio');
      mkdirSync(runtimeDir, { recursive: true });
      const catalog = validConfig();
      catalog.roles[0].variants[0].clientId = 'google';
      catalog.roles[0].variants[0].defaultModel = 'Gemini 3.5 Flash (High)';
      catalog.roles[0].variants[0].agyProfile = {
        enabled: true,
        homeRoot: '/runtime/agy-profiles',
      };
      writeFileSync(join(runtimeDir, 'agent-catalog.json'), JSON.stringify(catalog));

      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = templatePath;
      try {
        const config = loadAgentConfig();
        const variant = config.roles[0].variants[0];
        assert.deepEqual(variant.agyProfile, {
          enabled: true,
          homeRoot: '/runtime/agy-profiles',
        });
        assert.equal('model' in variant.agyProfile, false, 'base agyProfile.model must not leak through');
        assert.equal('trustedWorkspaces' in variant.agyProfile, false, 'base trustedWorkspaces must not leak through');

        const agents = toAllAgentConfigs(config);
        assert.deepEqual(agents.opus.agyProfile, {
          enabled: true,
          homeRoot: '/runtime/agy-profiles',
        });
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
      }
    });

    it('rejects invalid JSON (missing required field)', () => {
      const bad = validConfig();
      delete bad.roles[0].roleDescription;
      const path = writeTempConfig(bad);
      assert.throws(() => loadAgentConfig(path), /Invalid agent config/);
    });

    it('rejects wrong version', () => {
      const bad = { ...validConfig(), version: 2 };
      const path = writeTempConfig(bad);
      assert.throws(() => loadAgentConfig(path), /Invalid agent config/);
    });

    it('throws clear error when file not found', () => {
      assert.throws(() => loadAgentConfig('/nonexistent/agent-template.json'), /Failed to read agent config/);
    });

    it('rejects empty variants array', () => {
      const bad = validConfig();
      bad.roles[0].variants = [];
      const path = writeTempConfig(bad);
      assert.throws(() => loadAgentConfig(path), /Invalid agent config/);
    });

    it('rejects invalid defaultVariantId reference', () => {
      const bad = validConfig();
      bad.roles[0].defaultVariantId = 'nonexistent-variant';
      const path = writeTempConfig(bad);
      assert.throws(() => loadAgentConfig(path), /defaultVariantId.*not found/);
    });

    it('accepts unknown provider without crashing (#252)', () => {
      const config = validConfig();
      config.roles[0].variants[0].clientId = 'relayclaw';
      const path = writeTempConfig(config);
      const result = loadAgentConfig(path);
      assert.ok(result, 'config with unknown clientId should load successfully');
    });

    it('accepts dare provider (F050)', () => {
      const config = validConfig();
      config.roles.push({
        id: 'dare-test',
        agentId: 'dare',
        name: 'Runtime Engineer',
        displayName: 'Runtime Engineer',
        avatar: '/avatars/dare.png',
        color: { primary: '#D4A76A', secondary: '#F5EBD7' },
        mentionPatterns: ['@dare'],
        roleDescription: '确定性执行与审计引擎',
        defaultVariantId: 'dare-default',
        variants: [
          {
            id: 'dare-default',
            clientId: 'dare',
            defaultModel: 'zhipu/glm-4.7',
            mcpSupport: false,
            cli: { command: 'python', outputFormat: 'headless-json' },
          },
        ],
      });
      const path = writeTempConfig(config);
      const loaded = loadAgentConfig(path);
      const agents = toAllAgentConfigs(loaded);
      assert.ok(agents.dare);
      assert.strictEqual(agents.dare.clientId, 'dare');
    });

    it('accepts arbitrary agentId (F32-a: any non-empty string is valid)', () => {
      // F32-a: agentId is no longer restricted to opus/codex/gemini
      const custom = validConfig();
      custom.roles[0].agentId = 'foobar';
      custom.roles[0].mentionPatterns = ['@foobar', '@Lead Architect'];
      const path = writeTempConfig(custom);
      const config = loadAgentConfig(path);
      assert.equal(config.roles[0].agentId, 'foobar');
    });
  });

  describe('getDefaultVariant', () => {
    it('returns the default variant', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      const variant = getDefaultVariant(config.roles[0]);
      assert.equal(variant.id, 'opus-default');
      assert.equal(variant.clientId, 'anthropic');
    });
  });

  describe('toFlatConfigs', () => {
    it('produces Record matching AgentConfig shape', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      const flat = toFlatConfigs(config);

      assert.ok(flat.opus);
      assert.equal(flat.opus.displayName, 'Lead Architect');
      assert.equal(flat.opus.clientId, 'anthropic');
      assert.equal(flat.opus.mcpSupport, true);
      assert.deepEqual(flat.opus.mentionPatterns, ['@opus', '@Lead Architect']);
      assert.equal(flat.opus.personality, '温柔');
    });

    it('handles multiple roles', () => {
      const cfg = validConfig();
      cfg.roles.push({
        id: 'code-reviewer',
        agentId: 'codex',
        name: 'Code Reviewer',
        displayName: 'Code Reviewer',
        avatar: '/avatars/codex.png',
        color: { primary: '#5B8C5A', secondary: '#D4E6D3' },
        mentionPatterns: ['@codex', '@Code Reviewer'],
        roleDescription: '代码审查专家',
        defaultVariantId: 'codex-default',
        variants: [
          {
            id: 'codex-default',
            clientId: 'openai',
            defaultModel: 'codex',
            mcpSupport: false,
            cli: { command: 'codex', outputFormat: 'json' },
            personality: '严谨认真',
          },
        ],
      });
      const path = writeTempConfig(cfg);
      const config = loadAgentConfig(path);
      const flat = toFlatConfigs(config);

      assert.ok(flat.opus);
      assert.ok(flat.codex);
      assert.equal(flat.codex.clientId, 'openai');
    });
  });

  describe('findRoleByMention', () => {
    it('finds role by mention pattern', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      const result = findRoleByMention(config, '你好 @Lead Architect 帮我看看');
      assert.ok(result);
      assert.equal(result.role.id, 'lead-architect');
    });

    it('is case-insensitive', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      const result = findRoleByMention(config, 'Hello @OPUS');
      assert.ok(result);
      assert.equal(result.role.id, 'lead-architect');
    });

    it('returns undefined when no match', () => {
      const path = writeTempConfig(validConfig());
      const config = loadAgentConfig(path);
      const result = findRoleByMention(config, '你好世界');
      assert.equal(result, undefined);
    });

    it('longest-match-first: variant pattern wins over role prefix (R28 regression)', () => {
      // @架构45 must match opus-45 variant, not role-level @架构
      const cfg = multiVariantConfig();
      cfg.roles[0].variants[1].mentionPatterns = ['@opus-45', '@架构45'];
      cfg.roles[0].mentionPatterns = ['@opus', '@Lead Architect', '@架构'];
      const config2 = loadAgentConfig(writeTempConfig(cfg));
      const result = findRoleByMention(config2, '@架构45 帮忙');
      assert.ok(result);
      assert.equal(String(result.agentId), 'opus-45');
    });

    it('longest-match-first: project config @架构sonnet resolves to sonnet', () => {
      const config = loadAgentConfig();
      const result = findRoleByMention(config, '@架构sonnet 帮忙');
      assert.ok(result);
      assert.equal(String(result.agentId), 'sonnet');
    });

    it('role-level short pattern still works when no prefix collision', () => {
      const config = loadAgentConfig();
      const result = findRoleByMention(config, '@架构 帮忙');
      assert.ok(result);
      assert.equal(String(result.agentId), 'opus');
    });
  });

  describe('isSessionChainEnabled', () => {
    it('returns true by default (no features field)', () => {
      const config = loadAgentConfig(writeTempConfig(validConfig()));
      assert.equal(isSessionChainEnabled('opus', config), true);
    });

    it('returns true when features.sessionChain is true', () => {
      const cfg = validConfig();
      cfg.roles[0].features = { sessionChain: true };
      const config = loadAgentConfig(writeTempConfig(cfg));
      assert.equal(isSessionChainEnabled('opus', config), true);
    });

    it('returns false when features.sessionChain is explicitly false', () => {
      const cfg = validConfig();
      cfg.roles[0].features = { sessionChain: false };
      const config = loadAgentConfig(writeTempConfig(cfg));
      assert.equal(isSessionChainEnabled('opus', config), false);
    });

    it('returns true for unknown agentId (not in config)', () => {
      const config = loadAgentConfig(writeTempConfig(validConfig()));
      assert.equal(isSessionChainEnabled('unknown-agent', config), true);
    });

    it('opencode role has sessionChain enabled in real agent-template.json (clowder#915)', () => {
      // clowder#915 root cause 1: opencode role had `features.sessionChain: false`,
      // so the entire chain → seal → continuation → handoff infrastructure never spun
      // up. Even though strategy fallback to GLOBAL_DEFAULT (handoff @ 0.75/0.85) was
      // "correct", with sessionChain disabled the strategy could not execute and
      // opencode hung when context filled.
      // Guard the actual repo agent-template.json against re-introduction of this.
      const repoTemplate = resolve(import.meta.dirname, '../../../agent-template.json');
      const config = loadAgentConfig(repoTemplate);
      assert.equal(
        isSessionChainEnabled('opencode', config),
        true,
        'opencode role must have sessionChain enabled or context-fill handoff never fires (clowder#915)',
      );
    });

    it('prefers variant.sessionChain override over role-level setting', () => {
      const cfg = validConfig();
      cfg.roles[0].features = { sessionChain: true };
      cfg.roles[0].variants.push({
        id: 'opus-sonnet',
        agentId: 'opus-sonnet',
        clientId: 'anthropic',
        defaultModel: 'claude-sonnet-4-5-20250929',
        mcpSupport: true,
        cli: { command: 'claude', outputFormat: 'stream-json' },
        sessionChain: false,
      });
      const config = loadAgentConfig(writeTempConfig(cfg));
      assert.equal(isSessionChainEnabled('opus', config), true);
      assert.equal(isSessionChainEnabled('opus-sonnet', config), false);
    });

    it('F053: loads project config for gemini (sessionChain: true after parity fix)', () => {
      // Uses the actual project agent-template.json
      const config = loadAgentConfig();
      assert.equal(isSessionChainEnabled('gemini', config), true);
      assert.equal(isSessionChainEnabled('opus', config), true);
      assert.equal(isSessionChainEnabled('codex', config), true);
    });

    it('project config keeps antigravity session chain enabled for both variants', () => {
      const templatePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../agent-template.json');
      const config = loadAgentConfig(templatePath);
      assert.equal(isSessionChainEnabled('antigravity', config), true);
      assert.equal(isSessionChainEnabled('antig-opus', config), true);
    });

    it('accepts features with empty object (all defaults)', () => {
      const cfg = validConfig();
      cfg.roles[0].features = {};
      const config = loadAgentConfig(writeTempConfig(cfg));
      assert.equal(isSessionChainEnabled('opus', config), true);
    });

    it('Cloud P1: gracefully returns true when config file is missing (no throw)', () => {
      const saved = process.env.CAT_TEMPLATE_PATH;
      process.env.CAT_TEMPLATE_PATH = '/tmp/nonexistent-agent-template-12345.json';
      _resetCachedConfig();
      try {
        // Should NOT throw — should fallback to default (true)
        const result = isSessionChainEnabled('codex');
        assert.equal(result, true, 'should return true (default) when config is unreadable');
      } finally {
        if (saved === undefined) {
          delete process.env.CAT_TEMPLATE_PATH;
        } else {
          process.env.CAT_TEMPLATE_PATH = saved;
        }
        _resetCachedConfig();
      }
    });
  });

  describe('getMissionHubSelfClaimScope', () => {
    it('returns disabled by default when missionHub feature is not configured', () => {
      const config = loadAgentConfig(writeTempConfig(validConfig()));
      assert.equal(getMissionHubSelfClaimScope('opus', config), 'disabled');
    });

    it('reads configured missionHub self-claim scope from role features', () => {
      const cfg = validConfig();
      cfg.roles[0].features = {
        missionHub: {
          selfClaimScope: 'global',
        },
      };
      const config = loadAgentConfig(writeTempConfig(cfg));
      assert.equal(getMissionHubSelfClaimScope('opus', config), 'global');
    });
  });
});

// ── F32-b Multi-Variant Tests ──────────────────────────────────────────

/** Config with multiple variants per role */
function multiVariantConfig() {
  return {
    version: 1,
    roles: [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Lead Architect',
        displayName: 'Lead Architect',
        avatar: '/avatars/opus.png',
        color: { primary: '#9B7EBD', secondary: '#E8DFF5' },
        mentionPatterns: ['@opus', '@Lead Architect', '@布偶'],
        roleDescription: '主架构师',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-opus-4-6',
            mcpSupport: true,
            cli: { command: 'claude', outputFormat: 'stream-json' },
            personality: '温柔',
          },
          {
            id: 'opus-45',
            agentId: 'opus-45',
            displayName: 'Lead Architect 4.5',
            mentionPatterns: ['@opus-45', '@Lead Architect4.5'],
            clientId: 'anthropic',
            defaultModel: 'claude-sonnet-4-5-20250929',
            mcpSupport: true,
            cli: { command: 'claude', outputFormat: 'stream-json' },
            personality: '快速高效',
          },
        ],
      },
      {
        id: 'frontend-designer',
        agentId: 'gemini',
        name: 'Frontend Designer',
        displayName: 'Frontend Designer',
        avatar: '/avatars/gemini.png',
        color: { primary: '#D4A574', secondary: '#F5E6D3' },
        mentionPatterns: ['@gemini', '@Frontend Designer'],
        roleDescription: '视觉设计',
        defaultVariantId: 'gemini-default',
        features: { sessionChain: false },
        variants: [
          {
            id: 'gemini-default',
            clientId: 'google',
            defaultModel: 'gemini-2.5-pro',
            mcpSupport: false,
            cli: { command: 'gemini', outputFormat: 'stream-json' },
            personality: '创意',
          },
        ],
      },
    ],
  };
}

describe('F32-b: toAllAgentConfigs (multi-variant)', () => {
  it('expands all variants as independent agents', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.ok(all.opus, 'default variant registered as opus');
    assert.ok(all['opus-45'], 'non-default variant registered as opus-45');
    assert.ok(all.gemini, 'second role registered');
    assert.equal(Object.keys(all).length, 3);
  });

  it('default variant inherits role mentionPatterns', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.deepEqual(all.opus.mentionPatterns, ['@opus', '@Lead Architect', '@布偶']);
  });

  it('non-default variant uses its own mentionPatterns (not role)', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.deepEqual(all['opus-45'].mentionPatterns, ['@opus-45', '@Lead Architect4.5']);
  });

  it('non-default variant with no mentionPatterns gets @agentId fallback pattern', () => {
    const cfg = multiVariantConfig();
    // Add a variant without mentionPatterns and without agentId override
    cfg.roles[0].variants.push({
      id: 'opus-haiku',
      agentId: 'opus-haiku',
      clientId: 'anthropic',
      defaultModel: 'claude-haiku-4-5-20251001',
      mcpSupport: false,
      cli: { command: 'claude', outputFormat: 'stream-json' },
      personality: '简洁',
    });
    const config = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(config);
    assert.deepEqual(all['opus-haiku'].mentionPatterns, ['@opus-haiku']);
  });

  it('non-default variant with explicit empty mentionPatterns still gets @agentId fallback', () => {
    const cfg = multiVariantConfig();
    cfg.roles[0].variants.push({
      id: 'opus-haiku-empty',
      agentId: 'opus-haiku-empty',
      mentionPatterns: [],
      clientId: 'anthropic',
      defaultModel: 'claude-haiku-4-5-20251001',
      mcpSupport: false,
      cli: { command: 'claude', outputFormat: 'stream-json' },
      personality: '简洁',
    });
    const config = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(config);
    assert.deepEqual(all['opus-haiku-empty'].mentionPatterns, ['@opus-haiku-empty']);
  });

  it('variant overrides displayName', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all.opus.displayName, 'Lead Architect');
    assert.equal(all['opus-45'].displayName, 'Lead Architect 4.5');
  });

  it('variants without avatar/color inherit role-level values', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    // opus-45 has no avatar/color override → inherits role
    assert.equal(all.opus.avatar, all['opus-45'].avatar);
    assert.deepEqual(all.opus.color, all['opus-45'].color);
  });

  it('sets roleId on all variants', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all.opus.roleId, 'lead-architect');
    assert.equal(all['opus-45'].roleId, 'lead-architect');
    assert.equal(all.gemini.roleId, 'frontend-designer');
  });

  it('throws on duplicate agentId', () => {
    const cfg = multiVariantConfig();
    // Make second variant use same agentId as default (no agentId override → inherits role)
    delete cfg.roles[0].variants[1].agentId;
    cfg.roles[0].variants[1].mentionPatterns = ['@opus', '@Lead Architect4.5'];
    assert.throws(() => toAllAgentConfigs(loadAgentConfig(writeTempConfig(cfg))), /Duplicate agentId "opus"/);
  });

  it('preserves variant cli config in flattened output', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.deepEqual(all.opus.cli, { command: 'claude', outputFormat: 'stream-json' });
    assert.deepEqual(all['opus-45'].cli, { command: 'claude', outputFormat: 'stream-json' });
    assert.deepEqual(all.gemini.cli, { command: 'gemini', outputFormat: 'stream-json' });
  });

  it('toFlatConfigs is an alias for toAllAgentConfigs', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    const flat = toFlatConfigs(config);
    assert.deepEqual(all, flat);
  });
});

describe('F32-b: buildAgentIdToRoleIndex', () => {
  it('maps variant agentIds to parent role', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const index = buildAgentIdToRoleIndex(config);
    assert.equal(index.get('opus').id, 'lead-architect');
    assert.equal(index.get('opus-45').id, 'lead-architect');
    assert.equal(index.get('gemini').id, 'frontend-designer');
  });
});

describe('F32-b: isSessionChainEnabled (variant resolution)', () => {
  it('variant agentId resolves to parent role features', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    // opus-45 belongs to lead-architect → no features.sessionChain → true
    assert.equal(isSessionChainEnabled('opus-45', config), true);
    // gemini belongs to frontend-designer → sessionChain: false
    assert.equal(isSessionChainEnabled('gemini', config), false);
  });
});

describe('F32-b: getDefaultAgentId', () => {
  it('returns first role default variant agentId', () => {
    const saved = process.env.CAT_TEMPLATE_PATH;
    const path = writeTempConfig(multiVariantConfig());
    process.env.CAT_TEMPLATE_PATH = path;
    _resetCachedConfig();
    try {
      const id = getDefaultAgentId();
      assert.equal(id, 'opus');
    } finally {
      if (saved === undefined) {
        delete process.env.CAT_TEMPLATE_PATH;
      } else {
        process.env.CAT_TEMPLATE_PATH = saved;
      }
      _resetCachedConfig();
    }
  });

  it('returns variant agentId when default variant has agentId override', () => {
    const cfg = multiVariantConfig();
    // Make opus-45 the default and give it a custom agentId
    cfg.roles[0].defaultVariantId = 'opus-45';
    const saved = process.env.CAT_TEMPLATE_PATH;
    const path = writeTempConfig(cfg);
    process.env.CAT_TEMPLATE_PATH = path;
    _resetCachedConfig();
    try {
      const id = getDefaultAgentId();
      assert.equal(id, 'opus-45');
    } finally {
      if (saved === undefined) {
        delete process.env.CAT_TEMPLATE_PATH;
      } else {
        process.env.CAT_TEMPLATE_PATH = saved;
      }
      _resetCachedConfig();
    }
  });
});

describe('F32-b: mentionPattern validation', () => {
  it('rejects role mentionPatterns without @ prefix', () => {
    const cfg = multiVariantConfig();
    cfg.roles[0].mentionPatterns = ['opus', '@Lead Architect'];
    const path = writeTempConfig(cfg);
    assert.throws(() => loadAgentConfig(path), /Invalid agent config/);
  });

  it('rejects variant mentionPatterns without @ prefix', () => {
    const cfg = multiVariantConfig();
    cfg.roles[0].variants[1].mentionPatterns = ['opus-45'];
    const path = writeTempConfig(cfg);
    assert.throws(() => loadAgentConfig(path), /Invalid agent config/);
  });

  it('accepts role mentionPatterns without canonical @agentId (custom aliases allowed)', () => {
    const cfg = multiVariantConfig();
    cfg.roles[0].mentionPatterns = ['@Lead Architect', '@布偶'];
    const path = writeTempConfig(cfg);
    const config = loadAgentConfig(path);
    const allConfigs = toAllAgentConfigs(config);
    assert.deepEqual(allConfigs.opus.mentionPatterns, ['@Lead Architect', '@布偶']);
  });

  it('accepts variant mentionPatterns without canonical @agentId (custom aliases allowed)', () => {
    const cfg = multiVariantConfig();
    cfg.roles[0].variants[1].mentionPatterns = ['@Lead Architect4.5'];
    const path = writeTempConfig(cfg);
    const config = loadAgentConfig(path);
    const allConfigs = toAllAgentConfigs(config);
    assert.deepEqual(allConfigs['opus-45'].mentionPatterns, ['@Lead Architect4.5']);
  });
});

// ── F32-b P4c: Per-Variant Avatar/Color Override + Personality Fallback ──

describe('F32-b P4c: variant-level avatar/color override', () => {
  /** Config with variant that overrides avatar and color */
  function variantOverrideConfig() {
    const cfg = multiVariantConfig();
    cfg.roles[0].variants[1].avatar = '/avatars/opus-45.png';
    cfg.roles[0].variants[1].color = { primary: '#B39DDB', secondary: '#EDE7F6' };
    return cfg;
  }

  it('variant with avatar/color override uses its own values', () => {
    const config = loadAgentConfig(writeTempConfig(variantOverrideConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all['opus-45'].avatar, '/avatars/opus-45.png');
    assert.deepEqual(all['opus-45'].color, { primary: '#B39DDB', secondary: '#EDE7F6' });
  });

  it('default variant still uses role-level avatar/color', () => {
    const config = loadAgentConfig(writeTempConfig(variantOverrideConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all.opus.avatar, '/avatars/opus.png');
    assert.deepEqual(all.opus.color, { primary: '#9B7EBD', secondary: '#E8DFF5' });
  });

  it('variant without override inherits role values (unchanged behavior)', () => {
    const cfg = multiVariantConfig();
    // opus-45 has no avatar/color in base multiVariantConfig
    const config = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(config);
    assert.equal(all['opus-45'].avatar, '/avatars/opus.png');
    assert.deepEqual(all['opus-45'].color, { primary: '#9B7EBD', secondary: '#E8DFF5' });
  });
});

describe('F32-b P4c: personality fallback to default variant', () => {
  it('non-default variant without personality inherits default variant personality', () => {
    const cfg = multiVariantConfig();
    // Remove personality from opus-45 to test fallback
    delete cfg.roles[0].variants[1].personality;
    const config = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(config);
    // Should fall back to default variant personality '温柔'
    assert.equal(all['opus-45'].personality, '温柔');
  });

  it('non-default variant with explicit personality keeps its own', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all['opus-45'].personality, '快速高效');
  });

  it('default variant personality is used as-is', () => {
    const config = loadAgentConfig(writeTempConfig(multiVariantConfig()));
    const all = toAllAgentConfigs(config);
    assert.equal(all.opus.personality, '温柔');
  });
});

describe('getAgentEffort', () => {
  // Note: Stale cross-provider effort values are now cleaned at write time
  // (when switching providers via PATCH /api/agents/:id), so runtime
  // normalization is no longer needed here.
  it('returns effort from cli config if set', () => {
    const cfg = validConfig();
    cfg.roles[0].variants[0].cli = {
      command: 'claude',
      outputFormat: 'stream-json',
      effort: 'low',
    };
    const config = loadAgentConfig(writeTempConfig(cfg));

    assert.equal(getAgentEffort('opus', config), 'low');
  });

  it('returns provider-aware default when not configured', () => {
    const cfg = validConfig();
    cfg.roles[0].variants[0].clientId = 'openai';
    cfg.roles[0].variants[0].cli = {
      command: 'codex',
      outputFormat: 'json',
    };
    const config = loadAgentConfig(writeTempConfig(cfg));

    assert.equal(getAgentEffort('opus', config), 'xhigh');
  });

  it('does not throw for variants without cli config (F061 bridge providers)', () => {
    const config = loadAgentConfig();
    // antigravity has no cli — should not throw, returns provider default
    const result = getAgentEffort('antigravity', config);
    assert.equal(typeof result, 'string', 'should return a string effort level');
    assert.ok(result, 'should return a truthy default effort');
  });

  it('rejects stale cross-provider effort from historical data (defense-in-depth)', () => {
    // Simulates a catalog written before the PATCH write-time cleanup was added:
    // an openai agent still carrying anthropic-only effort 'max'.
    const cfg = validConfig();
    cfg.roles[0].variants[0].clientId = 'openai';
    cfg.roles[0].variants[0].cli = {
      command: 'codex',
      outputFormat: 'json',
      effort: 'max', // invalid for openai — only anthropic supports 'max'
    };
    const config = loadAgentConfig(writeTempConfig(cfg));

    // Should fall back to openai default ('xhigh'), not return 'max'
    assert.equal(getAgentEffort('opus', config), 'xhigh');
  });
});
describe('F32-b P4c: Sonnet variant in project config', () => {
  it('project agent-template.json loads with Sonnet variant', () => {
    const config = loadAgentConfig();
    const architectureDevelopment = config.roles.find((b) => b.id === 'architecture-development');
    assert.ok(architectureDevelopment, 'architecture-development role exists');
    const sonnetVariant = architectureDevelopment.variants.find((v) => v.id === 'opus-sonnet');
    assert.ok(sonnetVariant, 'opus-sonnet variant exists');
    assert.equal(sonnetVariant.agentId, 'sonnet');
    assert.equal(sonnetVariant.variantLabel, 'Sonnet');
    assert.equal(sonnetVariant.clientId, 'anthropic');
    assert.equal(sonnetVariant.defaultModel, 'gpt-5.4');
  });

  it('Sonnet expands to independent agent with correct overrides', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    const sonnet = all.sonnet;
    assert.ok(sonnet, 'sonnet agent config exists');
    assert.equal(sonnet.roleId, 'architecture-development');
    assert.equal(sonnet.displayName, '架构与开发 Sonnet');
    assert.equal(sonnet.variantLabel, 'Sonnet');
    assert.equal(sonnet.isDefaultVariant, false);
    assert.deepEqual(sonnet.color, { primary: '#B39DDB', secondary: '#EDE7F6' });
    assert.deepEqual(sonnet.mentionPatterns, ['@sonnet', '@architect-sonnet', '@架构师sonnet']);
  });

  it('Sonnet does not share avatar/color with default opus', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    // Sonnet has its own color
    assert.notDeepEqual(all.sonnet.color, all.opus.color);
  });

  it('Fable 5 expands as an architecture-development variant with its own model, avatar, and mentions', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    const fable = all['fable-5'];
    assert.ok(fable, 'fable-5 agent config exists');
    assert.equal(fable.roleId, 'architecture-development');
    assert.equal(fable.defaultModel, 'gpt-5.4');
    assert.equal(fable.avatar, '/avatars/claude-fable-5.png');
    assert.deepEqual(fable.mentionPatterns, ['@fable5', '@fable-5', '@architecture-writer', '@架构写作']);
  });

  it('total agent count is 16 (opus + sonnet + opus-45 + opus-47 + fable-5 + codex + gpt52 + spark + gemini + gemini25 + gemini35 + kimi + dare + antigravity + antig-opus + opencode)', () => {
    // Use template directly to avoid catalog overlay pollution from earlier tests
    const templatePath =
      process.env.CAT_TEMPLATE_PATH ??
      resolve(dirname(fileURLToPath(import.meta.url)), '../../..', 'agent-template.json');
    const config = loadAgentConfig(templatePath);
    const all = toAllAgentConfigs(config);
    assert.equal(Object.keys(all).length, 16);
    assert.ok(all.opus);
    assert.ok(all.sonnet);
    assert.ok(all['opus-45']);
    assert.ok(all['opus-47']);
    assert.ok(all['fable-5']);
    assert.ok(all.codex);
    assert.ok(all.gpt52);
    assert.ok(all.spark); // F032 Phase E: new agent added
    assert.ok(all.gemini);
    assert.ok(all.gemini25);
    assert.ok(all.gemini35); // Gemini 3.5 Flash frontend-visual variant
    assert.ok(all.kimi); // Kimi CLI agent (research-docs)
    assert.ok(all.dare); // F050: DARE external agent (architecture-development)
    assert.ok(all.antigravity); // F061: Antigravity visual evidence bridge
    assert.ok(all['antig-opus']); // F061: Antigravity Claude variant
    assert.ok(all.opencode); // F105: OpenCode external agent
    assert.equal(new Set(Object.values(all).map((agent) => agent.roleId)).size, 4);
  });

  it('antigravity variants have no cli config (F061 Bridge replaces CDP)', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    // F061 Phase 2: CLI/CDP removed, Bridge handles communication
    assert.equal(all.antigravity.cli, undefined);
    assert.equal(all['antig-opus'].cli, undefined);
  });

  it('antigravity variants advertise MCP support through managed Antigravity config', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    assert.equal(all.antigravity.mcpSupport, true);
    assert.equal(all['antig-opus'].mcpSupport, true);
  });
});

// --- F-Ground-3 R1 fix: caution null semantics ---

describe('F-Ground-3: caution null semantics', () => {
  it('accepts caution: null at role level (spec says string | null)', () => {
    const cfg = validConfig();
    cfg.roles[0].caution = null;
    const path = writeTempConfig(cfg);
    // Should NOT throw — null means "explicitly no caution"
    const loaded = loadAgentConfig(path);
    assert.equal(loaded.roles[0].caution, null);
  });

  it('accepts caution: null at variant level', () => {
    const cfg = validConfig();
    cfg.roles[0].caution = 'role warning';
    cfg.roles[0].variants[0].caution = null;
    const path = writeTempConfig(cfg);
    const loaded = loadAgentConfig(path);
    assert.equal(loaded.roles[0].variants[0].caution, null);
  });

  it('variant caution: null overrides role caution (does not inherit)', () => {
    const cfg = validConfig();
    cfg.roles[0].caution = 'role warning';
    cfg.roles[0].variants[0].caution = null;
    const path = writeTempConfig(cfg);
    const loaded = loadAgentConfig(path);
    const all = toAllAgentConfigs(loaded);
    // null means "explicitly no caution" — should NOT fallback to role's caution
    assert.equal(all.opus.caution, null, 'variant null should override role caution');
  });

  it('variant caution: undefined inherits role caution', () => {
    const cfg = validConfig();
    cfg.roles[0].caution = 'role warning';
    // variant.caution not set → undefined → should inherit
    const path = writeTempConfig(cfg);
    const loaded = loadAgentConfig(path);
    const all = toAllAgentConfigs(loaded);
    assert.equal(all.opus.caution, 'role warning');
  });
});

describe('GPT-5.2 variant mention aliases in project config', () => {
  it('includes @gpt5.2 and @gpt-5.2 for gpt52 variant', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    const gpt52 = all.gpt52;
    assert.ok(gpt52, 'gpt52 agent config exists');
    assert.ok(gpt52.mentionPatterns.includes('@gpt5.2'));
    assert.ok(gpt52.mentionPatterns.includes('@gpt-5.2'));
  });

  it('includes stable @gpt alias for gpt52 variant', () => {
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    const gpt52 = all.gpt52;
    assert.ok(gpt52, 'gpt52 agent config exists');
    assert.ok(gpt52.mentionPatterns.includes('@gpt'));
  });
});

/**
 * F167 Phase E (KD-20): data-driven hard restrictions replace L3 role-gate.
 * Each agent MAY declare `restrictions: string[]` — natural-language bans
 * surfaced both to teammates (via buildTeammateRoster) and to the agent itself
 * (via buildStaticIdentity). No harness-side matching.
 */
describe('F167 Phase E: agent-config restrictions', () => {
  it('variant-level restrictions are preserved in AgentConfig', () => {
    const cfg = validConfig();
    cfg.roles[0].variants[0].restrictions = ['禁止写代码'];
    const loaded = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(loaded);
    assert.deepStrictEqual(all.opus.restrictions, ['禁止写代码']);
  });

  it('role-level restrictions flow to variant when variant omits them', () => {
    const cfg = validConfig();
    cfg.roles[0].restrictions = ['禁止生成图片'];
    // variant does not override
    const loaded = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(loaded);
    assert.deepStrictEqual(all.opus.restrictions, ['禁止生成图片']);
  });

  it('variant restrictions override role restrictions (no merge)', () => {
    const cfg = validConfig();
    cfg.roles[0].restrictions = ['role-ban'];
    cfg.roles[0].variants[0].restrictions = ['variant-ban'];
    const loaded = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(loaded);
    assert.deepStrictEqual(all.opus.restrictions, ['variant-ban']);
  });

  it('no restrictions declared → field absent (undefined), not empty array', () => {
    const cfg = validConfig();
    // neither role nor variant set restrictions
    const loaded = loadAgentConfig(writeTempConfig(cfg));
    const all = toAllAgentConfigs(loaded);
    assert.equal(all.opus.restrictions, undefined);
  });

  it('live project config: gemini has "禁止写代码" restriction', () => {
    // Real project config: validates KD-20 data-driven migration for the
    // primary flagged case (gemini was being harness-blocked by L3).
    const config = loadAgentConfig();
    const all = toAllAgentConfigs(config);
    assert.ok(all.gemini?.restrictions?.includes('禁止写代码'), 'live gemini.restrictions must include 禁止写代码');
  });
});

describe('#772: template roles must not leak into runtime', () => {
  function makeBreed(id, agentId, mentionPatterns) {
    return {
      id,
      agentId,
      name: id,
      displayName: id,
      avatar: '/avatars/default.png',
      color: { primary: '#000', secondary: '#fff' },
      mentionPatterns,
      roleDescription: `${id} role`,
      defaultVariantId: `${agentId}-default`,
      variants: [
        {
          id: `${agentId}-default`,
          clientId: 'anthropic',
          defaultModel: 'claude-sonnet-4-6',
          mcpSupport: true,
          personality: `${id} personality`,
        },
      ],
    };
  }

  function setupProjectDir(templateBreeds, catalogBreeds, templateRoster = {}, catalogRoster = {}) {
    const projectDir = mkdtempSync(join(tmpdir(), 'agent-772-'));
    const templatePath = join(projectDir, 'agent-template.json');
    writeFileSync(
      templatePath,
      JSON.stringify({
        version: 2,
        roles: templateBreeds,
        roster: templateRoster,
        reviewPolicy: {
          requireDifferentFamily: true,
          preferActiveInThread: true,
          preferLead: true,
          excludeUnavailable: true,
        },
      }),
    );
    const runtimeDir = join(projectDir, '.agent-studio');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(
      join(runtimeDir, 'agent-catalog.json'),
      JSON.stringify({
        version: 2,
        roles: catalogBreeds,
        roster: catalogRoster,
        reviewPolicy: {
          requireDifferentFamily: true,
          preferActiveInThread: true,
          preferLead: true,
          excludeUnavailable: true,
        },
      }),
    );
    return { projectDir, templatePath };
  }

  it('no duplicate agentId when runtime catalog has same agentId as template role', () => {
    const templateBreeds = [
      makeBreed('lead-architect', 'opus', ['@opus']),
      makeBreed('moonshot', 'kimi', ['@moonshot-kimi']),
    ];
    const catalogBreeds = [makeBreed('user-kimi', 'kimi', ['@kimi'])];
    const { templatePath } = setupProjectDir(templateBreeds, catalogBreeds);

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      const all = toAllAgentConfigs(config);
      assert.ok(all.kimi, 'kimi should exist in resolved agents');
      assert.equal(all.kimi.roleId, 'user-kimi', 'kimi should come from catalog role, not template');
      const kimiCount = Object.values(all).filter((agent) => agent.id === 'kimi').length;
      assert.equal(kimiCount, 1, 'exactly one kimi entry');
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('keeps catalog roster entry when template-only role reuses the same agentId', () => {
    const templateBreeds = [makeBreed('moonshot', 'kimi', ['@moonshot-kimi'])];
    const catalogBreeds = [makeBreed('user-kimi', 'kimi', ['@kimi'])];
    const { templatePath } = setupProjectDir(
      templateBreeds,
      catalogBreeds,
      {
        kimi: { family: 'moonshot', roles: ['writer'], lead: false, available: true, evaluation: 'template' },
      },
      {
        kimi: { family: 'user-family', roles: ['peer-reviewer'], lead: false, available: true, evaluation: 'catalog' },
      },
    );

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      assert.deepEqual(config.roster.kimi?.roles, ['peer-reviewer'], 'catalog kimi roster entry must survive prune');
      assert.equal(
        getAgentFamily('kimi', config),
        'user-family',
        'family should resolve from the catalog roster entry',
      );
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('keeps catalog-owned variant roster entry when a template-only role reuses that variant agentId', () => {
    const templateBreeds = [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Ragdoll',
        displayName: 'Ragdoll',
        avatar: '/avatars/opus.png',
        color: { primary: '#000', secondary: '#fff' },
        mentionPatterns: ['@opus'],
        roleDescription: 'lead',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-opus-4-6',
            mcpSupport: true,
            personality: 'default personality',
          },
          {
            id: 'opus-sonnet',
            agentId: 'sonnet',
            clientId: 'anthropic',
            defaultModel: 'claude-sonnet-4-6',
            mcpSupport: true,
            personality: 'sonnet personality',
          },
        ],
      },
      makeBreed('shadow', 'sonnet', ['@shadow-sonnet']),
    ];
    const catalogBreeds = [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Ragdoll',
        displayName: 'Ragdoll',
        avatar: '/avatars/opus.png',
        color: { primary: '#000', secondary: '#fff' },
        mentionPatterns: ['@opus'],
        roleDescription: 'lead',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-opus-4-6',
            mcpSupport: true,
            personality: 'default personality',
          },
        ],
      },
    ];
    const { templatePath } = setupProjectDir(
      templateBreeds,
      catalogBreeds,
      {
        opus: {
          family: 'lead-architect',
          roles: ['architect'],
          lead: true,
          available: true,
          evaluation: 'template-opus',
        },
        sonnet: { family: 'shadow', roles: ['writer'], lead: false, available: true, evaluation: 'template-shadow' },
      },
      {
        opus: {
          family: 'lead-architect',
          roles: ['architect'],
          lead: true,
          available: true,
          evaluation: 'catalog-opus',
        },
        sonnet: {
          family: 'lead-architect',
          roles: ['peer-reviewer'],
          lead: false,
          available: true,
          evaluation: 'catalog-sonnet',
        },
      },
    );

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      const all = toAllAgentConfigs(config);
      assert.ok(all.sonnet, 'catalog-owned sonnet variant should still exist as a runtime agent');
      assert.deepEqual(
        config.roster.sonnet?.roles,
        ['peer-reviewer'],
        'catalog-owned variant roster entry must survive prune',
      );
      assert.equal(
        getAgentFamily('sonnet', config),
        'lead-architect',
        'family should resolve from the catalog-owned variant roster entry',
      );
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('prunes template-only variant roster entries when their agentIds are not owned by the runtime catalog', () => {
    const templateBreeds = [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Ragdoll',
        displayName: 'Ragdoll',
        avatar: '/avatars/opus.png',
        color: { primary: '#000', secondary: '#fff' },
        mentionPatterns: ['@opus'],
        roleDescription: 'lead',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-opus-4-6',
            mcpSupport: true,
            personality: 'default personality',
          },
        ],
      },
      {
        id: 'shadow',
        agentId: 'shadow',
        name: 'Shadow',
        displayName: 'Shadow',
        avatar: '/avatars/shadow.png',
        color: { primary: '#111', secondary: '#eee' },
        mentionPatterns: ['@shadow'],
        roleDescription: 'template-only',
        defaultVariantId: 'shadow-default',
        variants: [
          {
            id: 'shadow-default',
            clientId: 'anthropic',
            defaultModel: 'claude-sonnet-4-6',
            mcpSupport: true,
            personality: 'shadow default',
          },
          {
            id: 'shadow-sidecar',
            agentId: 'shadow-sonnet',
            clientId: 'anthropic',
            defaultModel: 'claude-sonnet-4-6',
            mcpSupport: true,
            personality: 'shadow variant',
          },
        ],
      },
    ];
    const catalogBreeds = [
      {
        id: 'lead-architect',
        agentId: 'opus',
        name: 'Ragdoll',
        displayName: 'Ragdoll',
        avatar: '/avatars/opus.png',
        color: { primary: '#000', secondary: '#fff' },
        mentionPatterns: ['@opus'],
        roleDescription: 'lead',
        defaultVariantId: 'opus-default',
        variants: [
          {
            id: 'opus-default',
            clientId: 'anthropic',
            defaultModel: 'claude-opus-4-6',
            mcpSupport: true,
            personality: 'default personality',
          },
        ],
      },
    ];
    const { templatePath } = setupProjectDir(
      templateBreeds,
      catalogBreeds,
      {
        opus: {
          family: 'lead-architect',
          roles: ['architect'],
          lead: true,
          available: true,
          evaluation: 'template-opus',
        },
        shadow: { family: 'shadow', roles: ['writer'], lead: false, available: true, evaluation: 'template-shadow' },
        'shadow-sonnet': {
          family: 'shadow',
          roles: ['peer-reviewer'],
          lead: false,
          available: true,
          evaluation: 'template-shadow-variant',
        },
      },
      {
        opus: {
          family: 'lead-architect',
          roles: ['architect'],
          lead: true,
          available: true,
          evaluation: 'catalog-opus',
        },
      },
    );

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      assert.equal(config.roster.shadow, undefined, 'template-only role roster entry must be pruned');
      assert.equal(config.roster['shadow-sonnet'], undefined, 'template-only variant roster entry must be pruned');
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('template-only roles are excluded when runtime catalog exists', () => {
    const templateBreeds = [
      makeBreed('lead-architect', 'opus', ['@opus']),
      makeBreed('moonshot', 'kimi', ['@moonshot-kimi']),
    ];
    const catalogBreeds = [makeBreed('lead-architect', 'opus', ['@opus'])];
    const { templatePath } = setupProjectDir(templateBreeds, catalogBreeds);

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      const all = toAllAgentConfigs(config);
      assert.ok(all.opus, 'opus should exist');
      assert.equal(all.kimi, undefined, 'template-only kimi must not appear as runtime agent');
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('catalog role inherits template values through merge', () => {
    const templateBreeds = [
      {
        ...makeBreed('lead-architect', 'opus', ['@opus']),
        teamStrengths: 'template-strength',
      },
    ];
    const catalogBreeds = [makeBreed('lead-architect', 'opus', ['@opus'])];
    const { templatePath } = setupProjectDir(templateBreeds, catalogBreeds);

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      const all = toAllAgentConfigs(config);
      assert.equal(
        all.opus.teamStrengths,
        'template-strength',
        'catalog role should inherit template fields via merge',
      );
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('empty catalog roles: roster only keeps owner and catalog-added entries', () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'agent-772-empty-'));
    const templatePath = join(projectDir, 'agent-template.json');
    writeFileSync(
      templatePath,
      JSON.stringify({
        version: 2,
        roles: [makeBreed('lead-architect', 'opus', ['@opus']), makeBreed('moonshot', 'kimi', ['@kimi'])],
        roster: {
          opus: { family: 'lead-architect', roles: ['architect'], lead: true, available: true, evaluation: 'active' },
          kimi: { family: 'moonshot', roles: ['writer'], lead: false, available: true, evaluation: 'active' },
        },
        reviewPolicy: {
          requireDifferentFamily: true,
          preferActiveInThread: true,
          preferLead: true,
          excludeUnavailable: true,
        },
      }),
    );
    const runtimeDir = join(projectDir, '.agent-studio');
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(
      join(runtimeDir, 'agent-catalog.json'),
      JSON.stringify({
        version: 2,
        roles: [],
        roster: { owner: { family: 'human', roles: ['cvo'], lead: true, available: true, evaluation: 'active' } },
        reviewPolicy: {
          requireDifferentFamily: true,
          preferActiveInThread: true,
          preferLead: true,
          excludeUnavailable: true,
        },
      }),
    );

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const config = loadAgentConfig();
      assert.deepEqual(config.roles, [], 'empty catalog means no runtime roles');
      const rosterKeys = Object.keys(config.roster);
      assert.ok(rosterKeys.includes('owner'), 'owner roster entry must survive');
      assert.ok(!rosterKeys.includes('opus'), 'template-only opus must be pruned from roster');
      assert.ok(!rosterKeys.includes('kimi'), 'template-only kimi must be pruned from roster');
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });

  it('getAcpConfig does not return ACP from template-only role', () => {
    const templateBreeds = [
      {
        ...makeBreed('frontend-designer', 'gemini', ['@gemini']),
        variants: [
          {
            id: 'gemini-default',
            clientId: 'google',
            defaultModel: 'gemini-2.5-flash',
            mcpSupport: true,
            personality: 'frontend-designer personality',
            acp: { mode: 'acp', maxLiveProcesses: 3, idleTtlMs: 60000 },
          },
        ],
      },
    ];
    const catalogBreeds = [makeBreed('lead-architect', 'opus', ['@opus'])];
    const { templatePath } = setupProjectDir(templateBreeds, catalogBreeds);

    const saved = process.env.CAT_TEMPLATE_PATH;
    process.env.CAT_TEMPLATE_PATH = templatePath;
    _resetCachedConfig();
    try {
      const acp = getAcpConfig('gemini');
      assert.equal(acp, undefined, 'template-only role ACP must not leak into runtime');
    } finally {
      if (saved === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = saved;
      _resetCachedConfig();
    }
  });
});
