import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function seedTemplate(projectRoot, mutateTemplate) {
  const templatePath = join(__dirname, '..', '..', '..', 'agent-template.json');
  const template = JSON.parse(await readFile(templatePath, 'utf-8'));
  if (mutateTemplate) mutateTemplate(template);
  await writeFile(join(projectRoot, 'agent-template.json'), `${JSON.stringify(template, null, 2)}\n`, 'utf-8');
}

/**
 * F171: bootstrapAgentCatalog() now creates empty catalogs (first-run quest).
 * Populate roles from the template into the catalog, stamping default
 * accountRef and source values that the old bootstrap used to do.
 */
const BUILTIN_ACCOUNT_IDS = {
  anthropic: 'claude',
  openai: 'codex',
  google: 'gemini',
  kimi: 'kimi',
  dare: 'dare',
  opencode: 'opencode',
};

async function seedCatalogBreeds(projectRoot) {
  const template = JSON.parse(await readFile(join(projectRoot, 'agent-template.json'), 'utf-8'));
  const catalogPath = join(projectRoot, '.agent-studio', 'agent-catalog.json');
  const catalog = JSON.parse(await readFile(catalogPath, 'utf-8'));
  catalog.roles = structuredClone(template.roles || []);
  for (const role of catalog.roles) {
    for (const variant of role.variants || []) {
      if (!variant.accountRef && variant.clientId && BUILTIN_ACCOUNT_IDS[variant.clientId]) {
        variant.accountRef = BUILTIN_ACCOUNT_IDS[variant.clientId];
      }
    }
  }
  if (template.roster) {
    catalog.roster = { ...(catalog.roster || {}), ...template.roster };
  }
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf-8');
}

describe('agent account binding', () => {
  it('treats bootstrapped seed agents as inheriting the active bootstrap binding', async () => {
    const { bootstrapAgentCatalog, resolveAgentCatalogPath } = await import('../dist/config/agent-catalog-store.js');
    const { loadAgentConfig, toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
    const { resolveBoundAccountRefForAgent } = await import('../dist/config/agent-account-binding.js');
    const projectRoot = await mkdtemp(join(tmpdir(), 'agent-account-binding-inherited-'));
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    try {
      await seedTemplate(projectRoot);
      bootstrapAgentCatalog(projectRoot, join(projectRoot, 'agent-template.json'));
      await seedCatalogBreeds(projectRoot);
      const agentConfig = toAllAgentConfigs(loadAgentConfig(resolveAgentCatalogPath(projectRoot))).codex;
      assert.ok(agentConfig, 'codex should be present in bootstrapped runtime catalog');
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'codex', agentConfig), 'codex');
    } finally {
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('returns explicit seed accountRef markers after bootstrap', async () => {
    const { bootstrapAgentCatalog, resolveAgentCatalogPath } = await import('../dist/config/agent-catalog-store.js');
    const { loadAgentConfig, toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
    const { resolveBoundAccountRefForAgent } = await import('../dist/config/agent-account-binding.js');
    const projectRoot = await mkdtemp(join(tmpdir(), 'agent-account-binding-explicit-'));
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    try {
      await seedTemplate(projectRoot, (template) => {
        const codexBreed = template.roles.find((role) => role.agentId === 'codex');
        if (!codexBreed) throw new Error('codex role missing from template');
        codexBreed.variants[0].accountRef = 'codex-pinned';
      });
      bootstrapAgentCatalog(projectRoot, join(projectRoot, 'agent-template.json'));
      await seedCatalogBreeds(projectRoot);
      const agentConfig = toAllAgentConfigs(loadAgentConfig(resolveAgentCatalogPath(projectRoot))).codex;
      assert.ok(agentConfig, 'codex should be present in bootstrapped runtime catalog');
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'codex', agentConfig), 'codex-pinned');
    } finally {
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('backfills legacy accountRef-only seed bindings before suppressing inherited bootstrap refs', async () => {
    const { bootstrapAgentCatalog, readAgentCatalog, resolveAgentCatalogPath } = await import(
      '../dist/config/agent-catalog-store.js'
    );
    const { toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
    const { resolveBoundAccountRefForAgent } = await import('../dist/config/agent-account-binding.js');
    const projectRoot = await mkdtemp(join(tmpdir(), 'agent-account-binding-legacy-seed-'));
    const previousTemplatePath = process.env.CAT_TEMPLATE_PATH;
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;

    try {
      // Use 'test-spark' (not 'spark') to avoid collision with the global template's
      // existing 'spark' variant agentId registered by setup-agent-registry.js.
      await seedTemplate(projectRoot, (template) => {
        const codexBreed = template.roles.find((role) => role.agentId === 'codex');
        codexBreed.variants.push({
          id: 'codex-test-spark',
          agentId: 'test-spark',
          clientId: 'openai',
          defaultModel: 'gpt-5.4-spark',
          mcpSupport: false,
          cli: { command: 'codex', outputFormat: 'json' },
        });
      });
      process.env.CAT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');
      process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;
      bootstrapAgentCatalog(projectRoot, process.env.CAT_TEMPLATE_PATH);
      await seedCatalogBreeds(projectRoot);

      const catalogPath = resolveAgentCatalogPath(projectRoot);
      const runtimeCatalog = JSON.parse(await readFile(catalogPath, 'utf-8'));
      const codexBreed = runtimeCatalog.roles.find((role) => role.agentId === 'codex');
      const sparkVariant = codexBreed?.variants.find((variant) => variant.agentId === 'test-spark');
      if (!codexBreed || !codexBreed.variants[0] || !sparkVariant) {
        throw new Error('codex seed variants missing from bootstrapped runtime catalog');
      }

      codexBreed.variants[0].accountRef = 'codex-sponsor';
      sparkVariant.accountRef = 'codex';
      await mkdir(join(projectRoot, '.agent-studio'), { recursive: true });
      await writeFile(catalogPath, `${JSON.stringify(runtimeCatalog, null, 2)}\n`, 'utf-8');

      const migratedCatalog = readAgentCatalog(projectRoot);
      const agentConfig = toAllAgentConfigs(migratedCatalog).codex;
      assert.ok(agentConfig, 'codex should still be present after migration');
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'codex', agentConfig), 'codex-sponsor');

      const migratedRaw = JSON.parse(await readFile(catalogPath, 'utf-8'));
      const migratedCodexBreed = migratedRaw.roles.find((role) => role.agentId === 'codex');
      const migratedSparkVariant = migratedCodexBreed?.variants.find((variant) => variant.agentId === 'test-spark');
      assert.equal(migratedCodexBreed?.variants[0]?.accountRef, 'codex-sponsor');
      assert.equal(migratedSparkVariant?.accountRef, 'codex');
    } finally {
      if (previousTemplatePath === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = previousTemplatePath;
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('keeps untouched seed siblings inherited after bootstrap switches to a new account', async () => {
    const { bootstrapAgentCatalog, readAgentCatalog, resolveAgentCatalogPath } = await import(
      '../dist/config/agent-catalog-store.js'
    );
    const { toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
    const { resolveBoundAccountRefForAgent } = await import('../dist/config/agent-account-binding.js');
    const { activateProviderProfile, createProviderProfile } = await import('./helpers/create-test-account.js');
    const projectRoot = await mkdtemp(join(tmpdir(), 'agent-account-binding-sibling-inherited-'));
    const previousTemplatePath = process.env.CAT_TEMPLATE_PATH;
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    try {
      // Use 'test-spark' (not 'spark') to avoid collision with the global template's
      // existing 'spark' variant agentId registered by setup-agent-registry.js.
      await seedTemplate(projectRoot, (template) => {
        const codexBreed = template.roles.find((role) => role.agentId === 'codex');
        codexBreed.variants.push({
          id: 'codex-test-spark',
          agentId: 'test-spark',
          clientId: 'openai',
          defaultModel: 'gpt-5.4-spark',
          mcpSupport: false,
          cli: { command: 'codex', outputFormat: 'json' },
        });
      });
      process.env.CAT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');
      bootstrapAgentCatalog(projectRoot, process.env.CAT_TEMPLATE_PATH);
      await seedCatalogBreeds(projectRoot);

      const catalogPath = resolveAgentCatalogPath(projectRoot);
      const runtimeCatalog = JSON.parse(await readFile(catalogPath, 'utf-8'));
      const codexBreed = runtimeCatalog.roles.find((role) => role.agentId === 'codex');
      const sparkVariant = codexBreed?.variants.find((variant) => variant.agentId === 'test-spark');
      if (!codexBreed || !codexBreed.variants[0] || !sparkVariant) {
        throw new Error('codex seed variants missing from bootstrapped runtime catalog');
      }

      codexBreed.variants[0].accountRef = 'codex-sponsor';
      sparkVariant.accountRef = 'codex';
      await writeFile(catalogPath, `${JSON.stringify(runtimeCatalog, null, 2)}\n`, 'utf-8');

      const activatedProfile = await createProviderProfile(projectRoot, {
        provider: 'openai',
        name: 'activated-openai',
        mode: 'api_key',
        authType: 'api_key',
        protocol: 'openai',
        baseUrl: 'https://api.activated.example',
        apiKey: 'sk-activated-openai',
        setActive: false,
      });
      await activateProviderProfile(projectRoot, 'openai', activatedProfile.id);

      const migratedCatalog = readAgentCatalog(projectRoot);
      const allAgents = toAllAgentConfigs(migratedCatalog);
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'codex', allAgents.codex), 'codex-sponsor');
      // Authoritative model: test-spark's explicit 'codex' binding is returned directly
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'test-spark', allAgents['test-spark']), 'codex');
    } finally {
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      if (previousTemplatePath === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = previousTemplatePath;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('resolves seed agent accountRef authoritatively — bootstrap stamps builtin binding', async () => {
    const { bootstrapAgentCatalog, resolveAgentCatalogPath } = await import('../dist/config/agent-catalog-store.js');
    const { loadAgentConfig, toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');
    const { resolveBoundAccountRefForAgent } = await import('../dist/config/agent-account-binding.js');
    const projectRoot = await mkdtemp(join(tmpdir(), 'agent-account-binding-anthropic-seed-'));
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    try {
      await seedTemplate(projectRoot);
      bootstrapAgentCatalog(projectRoot, join(projectRoot, 'agent-template.json'));
      await seedCatalogBreeds(projectRoot);
      await writeFile(
        join(projectRoot, '.agent-studio', 'accounts.json'),
        JSON.stringify(
          {
            claude: { authType: 'oauth', models: ['claude-opus-4-6'] },
            'installer-anthropic': {
              authType: 'api_key',
              displayName: 'Installer Anthropic',
              baseUrl: 'https://proxy.example.dev',
            },
          },
          null,
          2,
        ),
        'utf-8',
      );
      await writeFile(
        join(projectRoot, '.agent-studio', 'credentials.json'),
        JSON.stringify(
          {
            'installer-anthropic': { apiKey: 'sk-installer-anthropic' },
          },
          null,
          2,
        ),
        'utf-8',
      );

      const opus = toAllAgentConfigs(loadAgentConfig(resolveAgentCatalogPath(projectRoot))).opus;
      assert.ok(opus, 'opus should be present in bootstrapped runtime catalog');
      // Authoritative model: bootstrap stamps 'claude' as accountRef → returned directly
      assert.equal(resolveBoundAccountRefForAgent(projectRoot, 'opus', opus), 'claude');
    } finally {
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
