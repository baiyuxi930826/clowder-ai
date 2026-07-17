import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const tempDirs = [];
let savedTemplatePath;
let savedGlobalRoot;

function makeAgentalog(agentId, displayName, clientId = 'openai', defaultModel = 'gpt-5.4') {
  return {
    version: 1,
    roles: [
      {
        id: `${agentId}-role`,
        agentId,
        name: displayName,
        displayName,
        avatar: `/avatars/${agentId}.png`,
        color: { primary: '#334155', secondary: '#cbd5e1' },
        mentionPatterns: [`@${agentId}`],
        roleDescription: 'runtime agent',
        defaultVariantId: `${agentId}-default`,
        variants: [
          {
            id: `${agentId}-default`,
            clientId,
            defaultModel,
            mcpSupport: true,
            cli: { command: clientId === 'antigravity' ? 'antigravity' : 'codex', outputFormat: 'json' },
          },
        ],
      },
    ],
  };
}

function makeVersion2Config(agentId, displayName, options = {}) {
  const provider = options.provider ?? 'openai';
  const defaultModel = options.defaultModel ?? 'gpt-5.4';
  const evaluation = options.evaluation ?? `${displayName} evaluation`;
  return {
    version: 2,
    roles: makeAgentalog(agentId, displayName, provider, defaultModel).roles,
    roster: {
      [agentId]: {
        family: options.family ?? 'code-reviewer',
        roles: options.roles ?? ['peer-reviewer'],
        lead: options.lead ?? false,
        available: options.available ?? true,
        evaluation,
      },
    },
    reviewPolicy: {
      requireDifferentFamily: true,
      preferActiveInThread: true,
      preferLead: true,
      excludeUnavailable: true,
    },
    coCreator: {
      name: 'Co-worker',
      aliases: ['共创伙伴'],
      mentionPatterns: ['@co-worker', '@owner'],
    },
  };
}

function createRuntimeAgentalogProject(catalog, template = makeAgentalog('template-agent', '模板智能体')) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'agents-route-runtime-'));
  tempDirs.push(projectRoot);
  writeFileSync(join(projectRoot, 'agent-template.json'), JSON.stringify(template, null, 2));
  mkdirSync(join(projectRoot, '.agent-studio'), { recursive: true });
  writeFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), JSON.stringify(catalog, null, 2));
  return projectRoot;
}

function createTemplateOnlyProject(template) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'agents-route-template-'));
  tempDirs.push(projectRoot);
  writeFileSync(join(projectRoot, 'agent-template.json'), JSON.stringify(template, null, 2));
  return projectRoot;
}

function createMonorepoTemplateOnlyProject(template) {
  const projectRoot = createTemplateOnlyProject(template);
  writeFileSync(join(projectRoot, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
  return projectRoot;
}

function loadRepoTemplate() {
  return JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'agent-template.json'), 'utf-8'));
}

/**
 * F171: bootstrapAgentCatalog() now creates empty catalogs (first-run quest).
 * Pre-write a catalog with roles from the template so tests that operate on
 * template agents still find them. Stamps default accountRef.
 */
const BUILTIN_ACCOUNT_IDS = {
  anthropic: 'claude',
  openai: 'codex',
  google: 'gemini',
  kimi: 'kimi',
  dare: 'dare',
  opencode: 'opencode',
};

function seedCatalogFromTemplate(projectRoot, templateObj) {
  const template = templateObj || JSON.parse(readFileSync(join(projectRoot, 'agent-template.json'), 'utf-8'));
  const catalogPath = join(projectRoot, '.agent-studio', 'agent-catalog.json');
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf-8'));
  } catch {
    catalog = {};
  }
  // Use version from template or existing catalog; ensure required v2 fields are present.
  const version = template.version ?? catalog.version ?? 1;
  const roles = structuredClone(template.roles || []);
  for (const role of roles) {
    for (const variant of role.variants || []) {
      if (!variant.accountRef && variant.clientId && BUILTIN_ACCOUNT_IDS[variant.clientId]) {
        variant.accountRef = BUILTIN_ACCOUNT_IDS[variant.clientId];
      }
    }
  }
  const roster = template.roster ?? catalog.roster ?? {};
  const reviewPolicy = template.reviewPolicy ??
    catalog.reviewPolicy ?? {
      requireDifferentFamily: true,
      preferActiveInThread: true,
      preferLead: true,
      excludeUnavailable: true,
    };
  const seeded =
    version >= 2
      ? { version, roles, roster, reviewPolicy, ...(template.coCreator ? { coCreator: template.coCreator } : {}) }
      : { version, roles };
  mkdirSync(join(projectRoot, '.agent-studio'), { recursive: true });
  writeFileSync(catalogPath, `${JSON.stringify(seeded, null, 2)}\n`, 'utf-8');
}

describe('agents routes read runtime catalog', { concurrency: false }, () => {
  beforeEach(() => {
    savedTemplatePath = process.env.AGENT_TEMPLATE_PATH;
    savedGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
  });

  afterEach(() => {
    if (savedTemplatePath === undefined) {
      delete process.env.AGENT_TEMPLATE_PATH;
    } else {
      process.env.AGENT_TEMPLATE_PATH = savedTemplatePath;
    }
    if (savedGlobalRoot === undefined) {
      delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    } else {
      process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = savedGlobalRoot;
    }
  });

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('GET /api/agents returns agents from runtime catalog even when not in agentRegistry', async () => {
    const projectRoot = createRuntimeAgentalogProject(makeAgentalog('runtime-agent', '运行时智能体'));
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const runtimeCat = body.agents.find((agent) => agent.id === 'runtime-agent');
    assert.ok(runtimeCat, 'runtime-agent should come from runtime catalog');
    assert.equal(runtimeCat.displayName, '运行时智能体');
    assert.deepEqual(runtimeCat.mentionPatterns, ['@runtime-agent']);
  });

  it('GET /api/agent-templates returns template agents even when runtime catalog has additional members', async () => {
    const templateConfig = makeVersion2Config('template-agent', '模板智能体', {
      family: 'lead-architect',
      roles: ['architect'],
      lead: true,
      evaluation: 'template-evaluation',
      provider: 'anthropic',
      defaultModel: 'claude-opus-4-6',
    });
    const runtimeCatalog = {
      ...templateConfig,
      roles: [...templateConfig.roles, ...makeAgentalog('runtime-agent', '运行时智能体').roles],
    };
    const projectRoot = createRuntimeAgentalogProject(runtimeCatalog, templateConfig);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agent-templates' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(Array.isArray(body.templates), 'templates should be an array');
    assert.equal(body.templates.length, 1);
    // Legacy fallback (roles path, no roleTemplates) returns role.id — makeAgentalog()
    // sets role id to '${agentId}-role', so the expected id here is 'template-agent-role'.
    assert.equal(body.templates[0].id, 'template-agent-role');
    // The legacy roles path does not include source or roster in the response.
    assert.equal(body.templates[0].name, '模板智能体');

    await app.close();
  });

  it('GET /api/agent-templates resolves the matching default variant into a create preset', async () => {
    const templateConfig = makeVersion2Config('oss-maintainer', 'Atlas（开源共建）', {
      family: 'open-source-maintenance',
      roles: ['opensource', 'maintainer'],
      provider: 'grok',
      defaultModel: 'luccc-grok-4.5',
    });
    templateConfig.roleTemplates = [
      {
        id: 'oss-maintainer-role',
        name: 'Atlas（开源共建）',
        nickname: 'Atlas',
        avatar: '/avatars/default.png',
        color: { primary: '#C2410C', secondary: '#FFEDD5' },
        roleDescription: '长期维护开源项目',
        personality: '长期主义、重证据',
        teamStrengths: 'maintainer 对齐',
      },
    ];
    const role = templateConfig.roles[0];
    role.mentionPatterns = ['@atlas', '@oss', '@maintainer'];
    role.caution = '公开动作需 operator 批准';
    role.variants[0].sessionChain = true;
    role.variants[0].strengths = ['maintainer-alignment', 'evals'];
    role.variants[0].contextBudget = {
      maxPromptTokens: 180000,
      maxContextTokens: 160000,
      maxMessages: 200,
      maxContentLengthPerMsg: 100000,
    };

    const projectRoot = createRuntimeAgentalogProject(templateConfig, templateConfig);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');
    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agent-templates' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.templates.length, 1);
    assert.deepEqual(body.templates[0], {
      ...templateConfig.roleTemplates[0],
      agentId: 'oss-maintainer',
      mentionPatterns: ['@atlas', '@oss', '@maintainer'],
      clientId: 'grok',
      defaultModel: 'luccc-grok-4.5',
      sessionChain: 'true',
      contextBudget: role.variants[0].contextBudget,
      caution: '公开动作需 operator 批准',
      strengths: ['maintainer-alignment', 'evals'],
    });

    await app.close();
  });

  it('GET /api/agents returns roster metadata without source field', async () => {
    const templateConfig = makeVersion2Config('template-agent', '模板智能体', {
      family: 'lead-architect',
      roles: ['architect', 'peer-reviewer'],
      lead: true,
      evaluation: 'seed lead',
      provider: 'anthropic',
      defaultModel: 'claude-opus-4-6',
    });
    const runtimeCatalog = {
      ...templateConfig,
      roles: [...templateConfig.roles, ...makeAgentalog('runtime-agent', '运行时智能体').roles],
    };
    const projectRoot = createRuntimeAgentalogProject(runtimeCatalog, templateConfig);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);

    const templateCat = body.agents.find((agent) => agent.id === 'template-agent');
    assert.ok(templateCat, 'template-agent should be listed');
    assert.equal(templateCat.source, undefined);
    assert.deepEqual(templateCat.roster, {
      family: 'lead-architect',
      roles: ['architect', 'peer-reviewer'],
      lead: true,
      available: true,
      evaluation: 'seed lead',
    });

    const runtimeCat = body.agents.find((agent) => agent.id === 'runtime-agent');
    assert.ok(runtimeCat, 'runtime-agent should be listed');
    assert.equal(runtimeCat.source, undefined);
    assert.equal(runtimeCat.roster, null);
  });

  it('GET /api/agents bootstraps the runtime catalog before the first read', async () => {
    const codexTemplate = makeAgentalog('codex', 'Codex');
    const dareTemplate = makeAgentalog('dare', 'Dare', 'dare', 'glm-4.7');
    const antigravityTemplate = makeAgentalog('antigravity', 'Antigravity', 'antigravity', 'gemini-bridge');
    const opencodeTemplate = makeAgentalog('opencode', 'OpenCode', 'opencode', 'claude-opus-4-6');
    const template = {
      version: 1,
      roles: [...codexTemplate.roles, ...dareTemplate.roles, ...antigravityTemplate.roles, ...opencodeTemplate.roles],
    };
    const projectRoot = createTemplateOnlyProject(template);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');
    const { _resetCachedConfig } = await import('../dist/config/agent-config-loader.js');
    _resetCachedConfig();

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    // F171: bootstrapAgentCatalog creates an empty first-run runtime catalog.
    // GET /api/agents then falls back to the public test registry rather than
    // promoting every local template role into a runtime member.
    const agentIds = body.agents.map((agent) => agent.id);
    assert.ok(agentIds.includes('codex'), 'first read should include registered public seed agent "codex"');
    assert.equal(agentIds.includes('dare'), false, 'template-only dare must not become a runtime member');
    assert.equal(agentIds.includes('opencode'), false, 'template-only opencode must not become a runtime member');

    const runtimeCatalog = JSON.parse(readFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), 'utf-8'));
    assert.ok(Array.isArray(runtimeCatalog.roles), 'bootstrapped runtime catalog should have a roles array');

    await app.close();
  });

  it('GET /api/agents falls back to the readable active project root when AGENT_TEMPLATE_PATH is stale', async () => {
    const localTemplate = makeAgentalog('local-template', '本地模板智能体');
    const projectRoot = createMonorepoTemplateOnlyProject(localTemplate);
    // F171: bootstrap now creates empty catalogs — pre-seed so the local agent is visible.
    seedCatalogFromTemplate(projectRoot, localTemplate);
    const staleRoot = mkdtempSync(join(tmpdir(), 'agents-route-catalog-stale-'));
    tempDirs.push(staleRoot);
    const previousCwd = process.cwd();
    process.chdir(projectRoot);
    process.env.AGENT_TEMPLATE_PATH = join(staleRoot, 'missing-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    try {
      await app.register(agentsRoutes);

      const res = await app.inject({ method: 'GET', url: '/api/agents' });
      assert.equal(res.statusCode, 200);
      const body = JSON.parse(res.body);
      const localTemplateCat = body.agents.find((agent) => agent.id === 'local-template');
      assert.ok(
        localTemplateCat,
        'GET /api/agents should read the local project template when AGENT_TEMPLATE_PATH is stale',
      );
      assert.equal(localTemplateCat.source, undefined);
      assert.equal(
        readFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), 'utf-8').includes('local-template'),
        true,
      );
    } finally {
      process.chdir(previousCwd);
      await app.close();
    }
  });

  it('GET /api/agents resolves seed accountRef from well-known account ID', async () => {
    const repoTemplate = loadRepoTemplate();
    const projectRoot = createTemplateOnlyProject(repoTemplate);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    const { bootstrapAgentCatalog } = await import('../dist/config/agent-catalog-store.js');
    const { writeCatalogAccount } = await import('../dist/config/catalog-accounts.js');
    const { writeCredential } = await import('../dist/config/credentials.js');
    bootstrapAgentCatalog(projectRoot, process.env.AGENT_TEMPLATE_PATH);
    // F171: bootstrap creates empty catalog — seed roles so codex appears as 'seed'.
    seedCatalogFromTemplate(projectRoot, repoTemplate);
    // baiyuxi-agent-studio#340: Custom accounts require well-known ID or explicit accountRef binding.
    // Overwrite the 'codex' well-known account with an api_key sponsor account.
    writeCatalogAccount(projectRoot, 'codex', {
      authType: 'api_key',
      baseUrl: 'https://api.codex-sponsor.example',
      models: ['gpt-5.4-mini'],
      displayName: 'Codex Sponsor',
    });
    writeCredential('codex', { apiKey: 'sk-codex-sponsor' });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const codex = body.agents.find((agent) => agent.id === 'codex');
    assert.ok(codex, 'codex should be listed');
    assert.equal(codex.source, undefined);
    assert.equal(codex.accountRef, 'codex');

    await app.close();
  });

  it('GET /api/agents/:id/status resolves runtime-only Antigravity agents', async () => {
    const projectRoot = createRuntimeAgentalogProject(
      makeAgentalog('runtime-antigravity', '运行时桥接智能体', 'antigravity', 'gemini-bridge'),
    );
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents/runtime-antigravity/status' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.id, 'runtime-antigravity');
    assert.equal(body.displayName, '运行时桥接智能体');
  });

  it('GET /api/agents includes persisted voiceConfig from runtime catalog', async () => {
    const catalog = makeAgentalog('voice-agent', '语音智能体');
    catalog.roles[0].variants[0].voiceConfig = {
      voice: 'alloy',
      langCode: 'zh-CN',
      speed: 1.1,
      refAudio: '/uploads/ref-audio-1234567890-deadbeef.wav',
      refText: '参考音频文本',
      instruct: '温和自然',
      temperature: 0.4,
    };
    const projectRoot = createRuntimeAgentalogProject(catalog);
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const voiceCat = body.agents.find((agent) => agent.id === 'voice-agent');
    assert.ok(voiceCat, 'voice-agent should be listed');
    assert.deepEqual(voiceCat.voiceConfig, catalog.roles[0].variants[0].voiceConfig);

    await app.close();
  });
});
