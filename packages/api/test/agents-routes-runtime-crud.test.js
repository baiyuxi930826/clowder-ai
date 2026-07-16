import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

import { agentRegistry, createAgentId } from '@agent-studio/shared';
import './helpers/setup-agent-registry.js';

const { parseA2AMentions } = await import('../dist/domains/agents/services/agents/routing/a2a-mentions.js');
const { _clearRuntimeOverrides, getRuntimeOverride, setRuntimeOverride } = await import(
  '../dist/config/session-strategy-overrides.js'
);
const { loadAgentConfig, toAllAgentConfigs } = await import('../dist/config/agent-config-loader.js');

const tempDirs = [];
let savedTemplatePath;

function resetRegistryToBuiltins() {
  agentRegistry.reset();
  const allConfigs = toAllAgentConfigs(loadAgentConfig());
  for (const [id, config] of Object.entries(allConfigs)) {
    agentRegistry.register(id, config);
  }
}

function makeTemplate() {
  return {
    version: 2,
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
          },
        ],
      },
    ],
    roster: {
      opus: {
        family: 'lead-architect',
        roles: ['architect'],
        lead: true,
        available: true,
        evaluation: 'primary',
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

function seedCatalogFromTemplate(projectRoot, templatePath) {
  const tpl = templatePath || join(projectRoot, 'agent-template.json');
  const template = JSON.parse(readFileSync(tpl, 'utf-8'));
  for (const role of template.roles || []) {
    for (const variant of role.variants || []) {
      if (!variant.accountRef && variant.clientId && BUILTIN_ACCOUNT_IDS[variant.clientId]) {
        variant.accountRef = BUILTIN_ACCOUNT_IDS[variant.clientId];
      }
    }
  }
  const agentStudioDir = join(projectRoot, '.agent-studio');
  mkdirSync(agentStudioDir, { recursive: true });
  writeFileSync(join(agentStudioDir, 'agent-catalog.json'), `${JSON.stringify(template, null, 2)}\n`, 'utf-8');
}

function createProjectRoot() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'agents-route-crud-'));
  tempDirs.push(projectRoot);
  process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;
  writeFileSync(join(projectRoot, 'agent-template.json'), JSON.stringify(makeTemplate(), null, 2));
  seedCatalogFromTemplate(projectRoot);
  return projectRoot;
}

function createMonorepoProjectRoot() {
  const projectRoot = createProjectRoot();
  writeFileSync(join(projectRoot, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
  return projectRoot;
}

function createProjectRootFromRepoTemplate() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'agents-route-crud-seed-'));
  tempDirs.push(projectRoot);
  process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;
  const templateDest = join(projectRoot, 'agent-template.json');
  const repoTemplate = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'agent-template.json'), 'utf-8'));
  writeFileSync(templateDest, JSON.stringify(repoTemplate, null, 2));
  seedCatalogFromTemplate(projectRoot, templateDest);
  process.env.AGENT_TEMPLATE_PATH = templateDest;
  return projectRoot;
}

describe('agents routes runtime CRUD', { concurrency: false }, () => {
  /** @type {string | undefined} */ let savedGlobalRoot;

  beforeEach(() => {
    savedTemplatePath = process.env.AGENT_TEMPLATE_PATH;
    savedGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    resetRegistryToBuiltins();
    _clearRuntimeOverrides();
  });

  afterEach(() => {
    if (savedGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = savedGlobalRoot;
    if (savedTemplatePath === undefined) {
      delete process.env.AGENT_TEMPLATE_PATH;
    } else {
      process.env.AGENT_TEMPLATE_PATH = savedTemplatePath;
    }
    resetRegistryToBuiltins();
    _clearRuntimeOverrides();
  });

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('POST /api/agents creates a normal runtime member and PATCH updates aliases immediately', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-spark',
        name: '火花智能体',
        displayName: '火花智能体',
        nickname: '小火花',
        avatar: '/avatars/spark.png',
        color: { primary: '#f97316', secondary: '#fed7aa' },
        mentionPatterns: ['@runtime-spark', '@火花智能体'],
        roleDescription: '快速执行',
        personality: '利落',
        teamStrengths: '精确点改',
        caution: '不会自动跑测试',
        strengths: ['precision', 'speed'],
        sessionChain: true,
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
        contextBudget: {
          maxPromptTokens: 24000,
          maxContextTokens: 16000,
          maxMessages: 24,
          maxContentLengthPerMsg: 6000,
        },
        mcpSupport: false,
        cli: { command: 'codex', outputFormat: 'json' },
      }),
    });
    assert.equal(createRes.statusCode, 201);
    const createdBody = JSON.parse(createRes.body);
    assert.equal(createdBody.agent.id, 'runtime-spark');
    assert.equal(createdBody.agent.clientId, 'openai');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-spark',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        displayName: '运行时火花智能体',
        nickname: '火花',
        mentionPatterns: ['@runtime-spark', '@运行时火花'],
        teamStrengths: '精确点改 + 快速修复',
        caution: '',
        strengths: ['precision', 'speed', 'surgical-edits'],
        sessionChain: false,
        contextBudget: {
          maxPromptTokens: 36000,
          maxContextTokens: 22000,
          maxMessages: 36,
          maxContentLengthPerMsg: 9000,
        },
      }),
    });
    assert.equal(patchRes.statusCode, 200);

    const listRes = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(listRes.statusCode, 200);
    const listBody = JSON.parse(listRes.body);
    const runtimeCat = listBody.agents.find((agent) => agent.id === 'runtime-spark');
    assert.ok(runtimeCat, 'runtime-spark should appear in /api/agents');
    assert.equal(runtimeCat.displayName, '运行时火花智能体');
    assert.equal(runtimeCat.nickname, '火花');
    assert.deepEqual(runtimeCat.mentionPatterns, ['@runtime-spark', '@运行时火花']);
    assert.equal(runtimeCat.teamStrengths, '精确点改 + 快速修复');
    assert.equal(runtimeCat.caution, null);
    assert.deepEqual(runtimeCat.strengths, ['precision', 'speed', 'surgical-edits']);
    assert.equal(runtimeCat.sessionChain, false);
    assert.deepEqual(runtimeCat.contextBudget, {
      maxPromptTokens: 36000,
      maxContextTokens: 22000,
      maxMessages: 36,
      maxContentLengthPerMsg: 9000,
    });

    const bindProviderRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-spark',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        accountRef: 'codex',
      }),
    });
    assert.equal(bindProviderRes.statusCode, 200);

    const clearProviderRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-spark',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        accountRef: null,
      }),
    });
    assert.equal(clearProviderRes.statusCode, 400);
    assert.match(JSON.parse(clearProviderRes.body).error, /requires a provider binding/i);

    const clearBudgetRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-spark',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        contextBudget: null,
      }),
    });
    assert.equal(clearBudgetRes.statusCode, 200);

    const listAfterClearRes = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(listAfterClearRes.statusCode, 200);
    const listAfterClearBody = JSON.parse(listAfterClearRes.body);
    const runtimeCatAfterClear = listAfterClearBody.agents.find((agent) => agent.id === 'runtime-spark');
    assert.ok(runtimeCatAfterClear, 'runtime-spark should still exist');
    assert.equal(runtimeCatAfterClear.contextBudget, undefined);
    assert.equal(runtimeCatAfterClear.accountRef, 'codex');

    const mentions = parseA2AMentions('@运行时火花 请跟进这个分支', createAgentId('opus'));
    assert.ok(mentions.includes('runtime-spark'), 'new alias should route immediately');
  });

  it('POST /api/agents persists structured cli.effort for Codex members', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-codex-effort',
        name: '运行时Code Reviewer',
        displayName: '运行时Code Reviewer',
        avatar: '/avatars/codex.png',
        color: { primary: '#16a34a', secondary: '#bbf7d0' },
        mentionPatterns: ['@runtime-codex-effort'],
        roleDescription: '审查',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
        cli: { command: 'codex', outputFormat: 'json', effort: 'xhigh' },
      }),
    });
    assert.equal(createRes.statusCode, 201);
    const createdBody = JSON.parse(createRes.body);
    assert.equal(createdBody.agent.cli?.effort, 'xhigh');

    const listRes = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(listRes.statusCode, 200);
    const listBody = JSON.parse(listRes.body);
    const runtimeCat = listBody.agents.find((agent) => agent.id === 'runtime-codex-effort');
    assert.ok(runtimeCat, 'runtime-codex-effort should appear in /api/agents');
    assert.equal(runtimeCat.cli?.effort, 'xhigh');

    const catalogPath = join(projectRoot, '.agent-studio', 'agent-catalog.json');
    const persisted = JSON.parse(readFileSync(catalogPath, 'utf-8'));
    const variant = persisted.roles.find((role) => role.agentId === 'runtime-codex-effort')?.variants?.[0];
    assert.equal(variant?.cli?.effort, 'xhigh');
  });

  it('POST /api/agents rejects illegal provider/effort combinations', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-invalid-effort',
        name: '非法Code Reviewer',
        displayName: '非法Code Reviewer',
        avatar: '/avatars/codex.png',
        color: { primary: '#16a34a', secondary: '#bbf7d0' },
        mentionPatterns: ['@runtime-invalid-effort'],
        roleDescription: '审查',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
        cli: { command: 'codex', outputFormat: 'json', effort: 'max' },
      }),
    });

    assert.equal(createRes.statusCode, 400);
    assert.match(JSON.parse(createRes.body).error, /effort/i);
  });

  it('POST /api/agents accepts kimi client with first-class default CLI commands', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    try {
      const kimiRes = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: {
          'content-type': 'application/json',
          'x-agent-studio-user': 'codex',
        },
        body: JSON.stringify({
          agentId: 'runtime-kimi',
          name: 'Kimi 智能体',
          displayName: 'Kimi 智能体',
          avatar: '/avatars/kimi.png',
          color: { primary: '#7c3aed', secondary: '#ede9fe' },
          mentionPatterns: ['@runtime-kimi'],
          roleDescription: '中文代码助手',
          clientId: 'kimi',
          accountRef: 'kimi',
          defaultModel: 'kimi-k2.5',
        }),
      });
      assert.equal(kimiRes.statusCode, 201);

      const catalog = JSON.parse(readFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), 'utf-8'));
      const roles = catalog.roles;
      const kimiVariant = roles.find((role) => role.agentId === 'runtime-kimi')?.variants?.[0];

      assert.equal(kimiVariant.clientId, 'kimi');
      assert.deepEqual(kimiVariant.cli, { command: 'kimi', outputFormat: 'stream-json' });
      assert.equal(kimiVariant.accountRef, 'kimi');
    } finally {
      await app.close();
    }
  });

  it('POST /api/agents falls back to the readable active project root when AGENT_TEMPLATE_PATH is stale', async () => {
    const projectRoot = createMonorepoProjectRoot();
    const staleRoot = mkdtempSync(join(tmpdir(), 'agents-route-crud-stale-'));
    tempDirs.push(staleRoot);
    const previousCwd = process.cwd();
    process.chdir(projectRoot);
    process.env.AGENT_TEMPLATE_PATH = join(staleRoot, 'missing-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    try {
      await app.register(agentsRoutes);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: {
          'content-type': 'application/json',
          'x-agent-studio-user': 'codex',
        },
        body: JSON.stringify({
          agentId: 'runtime-fallback',
          name: '回退智能体',
          displayName: '回退智能体',
          avatar: '/avatars/fallback.png',
          color: { primary: '#2563eb', secondary: '#bfdbfe' },
          mentionPatterns: ['@runtime-fallback'],
          roleDescription: '验证 project root fallback',
          clientId: 'openai',
          accountRef: 'codex',
          defaultModel: 'gpt-5.4',
        }),
      });

      assert.equal(createRes.statusCode, 201);
      assert.equal(existsSync(join(projectRoot, '.agent-studio', 'agent-catalog.json')), true);
      assert.equal(existsSync(join(staleRoot, '.agent-studio', 'agent-catalog.json')), false);
    } finally {
      process.chdir(previousCwd);
      await app.close();
    }
  });

  it('POST /api/agents creates Antigravity members without requiring provider selection', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-antigravity',
        name: '运行时桥接智能体',
        displayName: '运行时桥接智能体',
        avatar: '/avatars/antigravity.png',
        color: { primary: '#0f766e', secondary: '#99f6e4' },
        mentionPatterns: ['@runtime-antigravity'],
        roleDescription: '桥接通道',
        personality: '稳定',
        clientId: 'antigravity',
        defaultModel: 'gemini-bridge',
        commandArgs: ['chat', '--mode', 'agent'],
      }),
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.agent.id, 'runtime-antigravity');
    assert.equal(body.agent.clientId, 'antigravity');
    assert.equal(body.agent.defaultModel, 'gemini-bridge');

    const statusRes = await app.inject({ method: 'GET', url: '/api/agents/runtime-antigravity/status' });
    assert.equal(statusRes.statusCode, 200);
    const statusBody = JSON.parse(statusRes.body);
    assert.equal(statusBody.id, 'runtime-antigravity');
  });

  it('PATCH /api/agents/:id allows clearing antigravity commandArgs with an empty array', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-antigravity-clear',
        name: '运行时桥接智能体',
        displayName: '运行时桥接智能体',
        avatar: '/avatars/antigravity.png',
        color: { primary: '#0f766e', secondary: '#99f6e4' },
        mentionPatterns: ['@runtime-antigravity-clear'],
        roleDescription: '桥接通道',
        personality: '稳定',
        clientId: 'antigravity',
        defaultModel: 'gemini-bridge',
        commandArgs: ['chat', '--mode', 'agent'],
      }),
    });
    assert.equal(createRes.statusCode, 201);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-antigravity-clear',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        commandArgs: [],
      }),
    });
    assert.equal(patchRes.statusCode, 200);
    const patchBody = JSON.parse(patchRes.body);
    assert.equal(patchBody.agent.commandArgs, undefined);
  });

  it('POST /api/agents defaults mcpSupport=true for Codex/Gemini clients when omitted', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    for (const spec of [
      { agentId: 'runtime-openai', clientId: 'openai', accountRef: 'codex', model: 'gpt-5.4' },
      { agentId: 'runtime-gemini', clientId: 'google', accountRef: 'gemini', model: 'gemini-2.5-pro' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: {
          'content-type': 'application/json',
          'x-agent-studio-user': 'codex',
        },
        body: JSON.stringify({
          agentId: spec.agentId,
          name: `${spec.agentId}-name`,
          displayName: `${spec.agentId}-display`,
          avatar: '/avatars/runtime.png',
          color: { primary: '#334155', secondary: '#cbd5e1' },
          mentionPatterns: [`@${spec.agentId}`],
          roleDescription: 'runtime',
          clientId: spec.clientId,
          accountRef: spec.accountRef,
          defaultModel: spec.model,
        }),
      });

      assert.equal(res.statusCode, 201);
      const body = JSON.parse(res.body);
      assert.equal(body.agent.id, spec.agentId);
      assert.equal(body.agent.mcpSupport, true);
    }
  });

  it('PATCH /api/agents/:id rejects provider bindings that do not resolve to an existing account', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-codex',
        name: '运行时Code Reviewer',
        displayName: '运行时Code Reviewer',
        avatar: '/avatars/codex.png',
        color: { primary: '#16a34a', secondary: '#bbf7d0' },
        mentionPatterns: ['@runtime-codex'],
        roleDescription: '审查',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
      }),
    });
    assert.equal(createRes.statusCode, 201);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-codex',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        accountRef: 'claude-oauth',
      }),
    });
    assert.equal(patchRes.statusCode, 400);
    const patchBody = JSON.parse(patchRes.body);
    assert.match(patchBody.error, /provider "claude-oauth" not found/i);
  });

  it('POST /api/agents allows api_key bindings with different protocol than client default', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const crossProtocolProfile = await createProviderProfile(projectRoot, {
      displayName: 'OpenAI Key Profile',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.bound.example',
      apiKey: 'sk-bound-openai',
      models: ['openai/claude-sonnet-4-6'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-opencode-crossproto',
        name: '运行时Nora',
        displayName: '运行时Nora',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@runtime-opencode-crossproto'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: crossProtocolProfile.id,
        defaultModel: 'openai/claude-sonnet-4-6',
        provider: 'openai',
      }),
    });

    assert.equal(createRes.statusCode, 201, 'cross-protocol api_key binding should be allowed');
  });

  it('POST /api/agents allows cross-protocol binding after protocol retirement (#329)', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const openaiAccount = await createProviderProfile(projectRoot, {
      displayName: 'MiniMax OpenAI',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.minimaxi.com/v1',
      apiKey: 'sk-test-minimax',
      models: ['MiniMax-M2.7'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    // Protocol validation removed (#329): protocol is provider-determined,
    // not an account attribute. Cross-protocol binding is now allowed.
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-minimax-cross-protocol',
        name: '跨协议绑定智能体',
        displayName: '跨协议绑定智能体',
        avatar: '/avatars/test.png',
        color: { primary: '#ff0000', secondary: '#ffcccc' },
        mentionPatterns: ['@cross-protocol-test'],
        roleDescription: '测试用',
        clientId: 'anthropic',
        accountRef: openaiAccount.id,
        defaultModel: 'MiniMax-M2.7',
      }),
    });

    assert.equal(createRes.statusCode, 201, 'cross-protocol binding should be allowed after protocol retirement');
  });

  it('POST /api/agents strips trailing slash from model name', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    await createProviderProfile(projectRoot, {
      displayName: 'Anthropic Key',
      authType: 'api_key',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-test-anthropic',
      models: ['claude-opus-4-6'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-trailing-slash',
        name: '尾斜杠测试智能体',
        displayName: '尾斜杠测试智能体',
        avatar: '/avatars/test.png',
        color: { primary: '#00ff00', secondary: '#ccffcc' },
        mentionPatterns: ['@slash-test'],
        roleDescription: '测试用',
        clientId: 'anthropic',
        accountRef: 'anthropic-key',
        defaultModel: 'claude-opus-4-6/',
      }),
    });

    assert.equal(createRes.statusCode, 201, 'should accept model with trailing slash (stripped)');
    const body = JSON.parse(createRes.body);
    assert.equal(body.agent.defaultModel, 'claude-opus-4-6', 'trailing slash should be stripped');
  });

  it('POST /api/agents rejects pure-slash model name', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    await createProviderProfile(projectRoot, {
      displayName: 'Anthropic Key',
      authType: 'api_key',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-test-anthropic',
      models: ['claude-opus-4-6'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-pure-slash',
        name: '纯斜杠测试智能体',
        displayName: '纯斜杠测试智能体',
        avatar: '/avatars/test.png',
        color: { primary: '#ff0000', secondary: '#ffcccc' },
        mentionPatterns: ['@pure-slash'],
        roleDescription: '测试用',
        clientId: 'anthropic',
        accountRef: 'anthropic-key',
        defaultModel: '/',
      }),
    });

    assert.equal(createRes.statusCode, 400, 'pure slash model should be rejected');
  });

  it('POST /api/agents opencode+api_key: provider/model is primary, provider is legacy fallback', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;
    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const openaiProfile = await createProviderProfile(projectRoot, {
      displayName: 'OpenAI Key Profile',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.bound.example',
      apiKey: 'sk-bound-openai',
      models: ['gpt-5.4'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    // Case 1a: bare model with recognizable prefix (gpt-*) → 201 (provider inferred)
    const bareInferred = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-bare-inferred',
        name: 'NoraA',
        displayName: 'NoraA',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-bare-inferred'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'gpt-5.4',
      }),
    });
    assert.equal(bareInferred.statusCode, 201, 'bare gpt-* model → provider inferred as openai → 201');

    // Case 1b: bare model with unrecognizable name → 400 (cannot infer provider)
    const bareReject = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-bare-unknown',
        name: 'NoraA2',
        displayName: 'NoraA2',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-bare-unknown'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'custom-llm-v3',
      }),
    });
    assert.equal(bareReject.statusCode, 400, 'bare unrecognizable model → 400');
    assert.match(JSON.parse(bareReject.body).error, /provider/i);

    // Case 2: provider/model format WITHOUT provider → 201 (provider inferred from model)
    const slashAccept = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-slash-no-provider',
        name: 'NoraB',
        displayName: 'NoraB',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-slash-no-provider'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'openai/gpt-5.4',
      }),
    });
    assert.equal(slashAccept.statusCode, 201, 'provider/model without provider → 201');

    // Case 3: bare model WITH provider → 201 (legacy fallback path)
    const bareAccept = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-bare-with-provider',
        name: 'NoraC',
        displayName: 'NoraC',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-bare-with-provider'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'gpt-5.4',
        provider: 'openai',
      }),
    });
    assert.equal(bareAccept.statusCode, 201, 'bare model + provider → 201');

    // Case 4: trailing-slash model (normalized to bare by schema) → 201 if
    // the bare name is recognizable, 400 if not.
    // 'minimax/' → 'minimax' → inferred as minimax provider → 201
    const trailingSlashInferred = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-trailing-slash',
        name: 'NoraD',
        displayName: 'NoraD',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-trailing-slash'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'minimax/',
      }),
    });
    assert.equal(
      trailingSlashInferred.statusCode,
      201,
      'trailing-slash → normalized bare model → provider inferred → 201',
    );

    // Case 4b: unrecognizable trailing-slash model → still 400
    const trailingSlashReject = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-trailing-slash-unk',
        name: 'NoraD2',
        displayName: 'NoraD2',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-trailing-slash-unk'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: openaiProfile.id,
        defaultModel: 'mystery-llm/',
      }),
    });
    assert.equal(trailingSlashReject.statusCode, 400, 'trailing-slash unrecognizable model → 400');

    // Case 5: namespaced model from account's model list WITHOUT provider → 400
    // "z-ai/glm-4.7" exists in account models → it's a model namespace, not provider/model
    const { createProviderProfile: createProfile2 } = await import('./helpers/create-test-account.js');
    const orProfile = await createProfile2(projectRoot, {
      displayName: 'OpenRouter Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://openrouter.ai/api',
      apiKey: 'sk-or',
      models: ['z-ai/glm-4.7', 'z-ai/glm-4.6'],
    });
    const namespacedReject = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-namespaced-no-provider',
        name: 'NoraE',
        displayName: 'NoraE',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-namespaced-no-provider'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: orProfile.id,
        defaultModel: 'z-ai/glm-4.7',
      }),
    });
    assert.equal(namespacedReject.statusCode, 400, 'namespaced model from account model list without provider → 400');

    // Case 6: canonical provider/model that ALSO appears in account models → 201
    // minimax account stores both bare "MiniMax-M2.7" and canonical "minimax/MiniMax-M2.7"
    const { createProviderProfile: createProfile3 } = await import('./helpers/create-test-account.js');
    const mmProfile = await createProfile3(projectRoot, {
      displayName: 'MiniMax Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.minimax.io/v1',
      apiKey: 'sk-mm',
      models: ['MiniMax-M2.7', 'minimax/MiniMax-M2.7'],
    });
    const canonicalAccept = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-canonical-in-list',
        name: 'NoraF',
        displayName: 'NoraF',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-canonical-in-list'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: mmProfile.id,
        defaultModel: 'minimax/MiniMax-M2.7',
      }),
    });
    assert.equal(
      canonicalAccept.statusCode,
      201,
      'canonical provider/model in account list (bare form also present) → 201',
    );

    // Case 7: canonical-only model list (no bare alias) WITHOUT provider → 201
    // Account stores only "openai/gpt-5.4" (no bare "gpt-5.4") — still canonical, not namespaced.
    // Distinguished from Case 5 by absence of sibling models sharing the same prefix.
    const { createProviderProfile: createProfile4 } = await import('./helpers/create-test-account.js');
    const canonicalOnlyProfile = await createProfile4(projectRoot, {
      displayName: 'Canonical-Only Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.canonical.example',
      apiKey: 'sk-co',
      models: ['openai/gpt-5.4'],
    });
    const canonicalOnlyAccept = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-canonical-only',
        name: 'NoraG',
        displayName: 'NoraG',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-canonical-only'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: canonicalOnlyProfile.id,
        defaultModel: 'openai/gpt-5.4',
      }),
    });
    assert.equal(canonicalOnlyAccept.statusCode, 201, 'canonical-only model list (no bare alias, singleton) → 201');

    // Case 8: multi-model canonical provider list WITHOUT provider → 201
    // Account stores multiple models under the same known provider prefix.
    // Must NOT be confused with openrouter-style namespace siblings.
    const { createProviderProfile: createProfile5 } = await import('./helpers/create-test-account.js');
    const multiCanonicalProfile = await createProfile5(projectRoot, {
      displayName: 'Multi-Canonical Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.openai.example',
      apiKey: 'sk-mc',
      models: ['openai/gpt-5.4', 'openai/gpt-4.1'],
    });
    const multiCanonicalAccept = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { 'content-type': 'application/json', 'x-agent-studio-user': 'codex' },
      body: JSON.stringify({
        agentId: 'oc-multi-canonical',
        name: 'NoraH',
        displayName: 'NoraH',
        avatar: '/avatars/opencode.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@oc-multi-canonical'],
        roleDescription: '审查',
        clientId: 'opencode',
        accountRef: multiCanonicalProfile.id,
        defaultModel: 'openai/gpt-5.4',
      }),
    });
    assert.equal(
      multiCanonicalAccept.statusCode,
      201,
      'multi-model canonical provider list (known prefix, siblings) → 201',
    );
  });

  it('baiyuxi-agent-studio#223 P1 regression: openrouter + foreign-prefix model preserves full model namespace', async () => {
    // Regression test for: provider=openrouter + defaultModel=z-ai/glm-4.7
    // The model's first segment "z-ai" is NOT the provider prefix — it is the
    // model's namespace within OpenRouter. stripOwnProviderPrefix must keep it.
    const { deriveOpenCodeApiType, generateOpenCodeRuntimeConfig } = await import(
      '../dist/domains/agents/services/agents/providers/opencode-config-template.js'
    );

    // Replicate invoke-single-agent.ts logic: stripOwnProviderPrefix + ensureModelInList
    const ocProviderName = 'openrouter';
    const defaultModel = 'z-ai/glm-4.7';
    const bareModel = defaultModel.startsWith(`${ocProviderName}/`)
      ? defaultModel.slice(ocProviderName.length + 1)
      : defaultModel;
    const assembledModel = `${ocProviderName}/${bareModel}`;

    // bareModel should be the full "z-ai/glm-4.7" (not stripped to "glm-4.7")
    assert.equal(bareModel, 'z-ai/glm-4.7', 'foreign-prefix model should not be stripped');
    assert.equal(assembledModel, 'openrouter/z-ai/glm-4.7', 'assembled model preserves full namespace');

    // ensureModelInList: bare model should be in the list
    const accountModels = ['z-ai/glm-4.7'];
    const hasModel = accountModels.includes(bareModel) || accountModels.includes(defaultModel);
    assert.ok(hasModel, 'models list should include the bare model');

    // Generate config and verify model key matches
    const config = generateOpenCodeRuntimeConfig({
      providerName: ocProviderName,
      models: accountModels,
      defaultModel: assembledModel,
      apiType: 'openai',
    });
    assert.equal(config.model, 'openrouter/z-ai/glm-4.7');
    assert.ok(config.provider.openrouter.models['z-ai/glm-4.7'], 'config models key matches the model namespace');

    // Also test: same-provider prefix IS stripped (no double-prefix)
    const sameProviderModel = 'openrouter/google/gemini-3-flash';
    const sameBare = sameProviderModel.startsWith(`${ocProviderName}/`)
      ? sameProviderModel.slice(ocProviderName.length + 1)
      : sameProviderModel;
    assert.equal(sameBare, 'google/gemini-3-flash', 'same-provider prefix is correctly stripped');
    assert.equal(`${ocProviderName}/${sameBare}`, 'openrouter/google/gemini-3-flash', 'no double-prefix');

    // P1 regression: ensureModelInList must replace prefixed form with bare, not early-return
    const prefixedModels = ['openrouter/google/gemini-3-flash', 'other-model'];
    const ensuredBare = sameBare; // google/gemini-3-flash
    // Simulate ensureModelInList logic: bare not in list, but prefixed IS → replace
    const hasBare = prefixedModels.includes(ensuredBare);
    assert.equal(hasBare, false, 'bare model is NOT in prefixed list');
    assert.ok(prefixedModels.includes(sameProviderModel), 'prefixed form IS in list');
    const corrected = prefixedModels.map((m) => (m === sameProviderModel ? ensuredBare : m));
    assert.deepEqual(corrected, ['google/gemini-3-flash', 'other-model'], 'prefixed form replaced with bare');

    // Verify config uses corrected models
    const correctedConfig = generateOpenCodeRuntimeConfig({
      providerName: ocProviderName,
      models: corrected,
      defaultModel: `${ocProviderName}/${ensuredBare}`,
      apiType: 'openai',
    });
    assert.ok(correctedConfig.provider.openrouter.models['google/gemini-3-flash'], 'bare key in config');
    assert.equal(
      correctedConfig.provider.openrouter.models['openrouter/google/gemini-3-flash'],
      undefined,
      'prefixed key NOT in config',
    );
  });

  it('baiyuxi-agent-studio#223 P1 regression: apiType derived solely from providerName (protocol retired)', async () => {
    // deriveOpenCodeApiType now only uses providerName; account-level protocol
    // is no longer consulted. This test verifies the new single-source behavior.
    const { deriveOpenCodeApiType } = await import(
      '../dist/domains/agents/services/agents/providers/opencode-config-template.js'
    );

    const scenarios = [
      { ocProviderName: 'maas', expected: 'openai' },
      { ocProviderName: 'deepseek', expected: 'openai' },
      { ocProviderName: 'anthropic', expected: 'anthropic' },
      { ocProviderName: 'google', expected: 'google' },
      { ocProviderName: 'openrouter', expected: 'openai' },
      { ocProviderName: 'openai-responses', expected: 'openai-responses' },
      { ocProviderName: undefined, expected: 'openai' },
    ];

    for (const { ocProviderName, expected } of scenarios) {
      const apiType = deriveOpenCodeApiType(ocProviderName);
      assert.equal(apiType, expected, `ocProviderName=${ocProviderName} → ${expected}`);
    }
  });

  it('baiyuxi-agent-studio#223 legacy compat: PATCH allows editing an opencode+api_key member without provider', async () => {
    // Regression: legacy opencode+api_key configs created before baiyuxi-agent-studio#223 have no
    // provider. Editing these members (e.g. changing defaultModel) must not
    // fail validation. The invoke path skips the baiyuxi-agent-studio#223 config block when absent.
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = projectRoot;

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const legacyProfile = await createProviderProfile(projectRoot, {
      displayName: 'Legacy MaaS Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.legacy-maas.example',
      apiKey: 'sk-legacy-maas',
      models: ['glm-5', 'glm-4-plus'],
    });

    // Create the agent directly via createRuntimeAgent (bypasses POST validation)
    // to simulate a legacy config without provider.
    const { createRuntimeAgent } = await import('../dist/config/runtime-agent-catalog.js');
    createRuntimeAgent(projectRoot, {
      agentId: 'legacy-oc-member',
      name: '旧Nora',
      displayName: '旧Nora',
      avatar: '/avatars/opencode.png',
      color: { primary: '#0f172a', secondary: '#e2e8f0' },
      mentionPatterns: ['@legacy-oc'],
      roleDescription: '测试',
      clientId: 'opencode',
      accountRef: legacyProfile.id,
      defaultModel: 'glm-5',
      mcpSupport: false,
      cli: { command: 'opencode', outputFormat: 'text' },
      // No provider (model provider name) — this is the legacy state
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');
    const app = Fastify();
    await app.register(agentsRoutes);

    // PATCH with defaultModel change — triggers providerConfigTouched
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/legacy-oc-member',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({ defaultModel: 'glm-4-plus' }),
    });
    assert.equal(patchRes.statusCode, 200, 'legacy member model edit should succeed without provider');

    // Editor always sends accountRef even when unchanged — must still succeed
    const editorPatchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/legacy-oc-member',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({ defaultModel: 'glm-4-plus', accountRef: legacyProfile.id }),
    });
    assert.equal(editorPatchRes.statusCode, 200, 'unchanged accountRef in PATCH should not defeat legacy compat');

    // But switching accountRef on a legacy member WITHOUT provider must be rejected —
    // a new binding requires provider.
    const { createProviderProfile: createProfile2 } = await import('./helpers/create-test-account.js');
    const newProfile = await createProfile2(projectRoot, {
      displayName: 'New DeepSeek Key',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://api.deepseek.example',
      apiKey: 'sk-deepseek',
      models: ['deepseek-r2'],
    });

    const switchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/legacy-oc-member',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({ accountRef: newProfile.id }),
    });
    assert.equal(switchRes.statusCode, 400, 'switching account on legacy member without provider should be rejected');
  });

  it('POST /api/agents rejects agentId values that are not lowercase-safe identifiers', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: '__proto__',
        name: '危险 ID',
        displayName: '危险 ID',
        avatar: '/avatars/runtime.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@danger'],
        roleDescription: '审查',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
      }),
    });

    assert.equal(createRes.statusCode, 400);
    const createBody = JSON.parse(createRes.body);
    assert.equal(createBody.error, 'Invalid request');
    assert.ok(
      createBody.details.some(
        (issue) =>
          Array.isArray(issue.path) &&
          issue.path.includes('agentId') &&
          /agentId must use lowercase letters/i.test(String(issue.message)),
      ),
      'expected agentId validation issue in details',
    );
  });

  it('POST /api/agents rejects builtin bindings from the wrong client family even when protocol matches', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const cases = [
      {
        agentId: 'runtime-dare-wrong-builtin',
        clientId: 'dare',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
      },
      {
        agentId: 'runtime-opencode-wrong-builtin',
        clientId: 'opencode',
        accountRef: 'claude',
        defaultModel: 'claude-sonnet-4-6',
      },
    ];

    for (const spec of cases) {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: {
          'content-type': 'application/json',
          'x-agent-studio-user': 'codex',
        },
        body: JSON.stringify({
          agentId: spec.agentId,
          name: spec.agentId,
          displayName: spec.agentId,
          avatar: '/avatars/runtime.png',
          color: { primary: '#0f172a', secondary: '#e2e8f0' },
          mentionPatterns: [`@${spec.agentId}`],
          roleDescription: '审查',
          clientId: spec.clientId,
          accountRef: spec.accountRef,
          defaultModel: spec.defaultModel,
        }),
      });

      assert.equal(createRes.statusCode, 400);
      const createBody = JSON.parse(createRes.body);
      assert.match(createBody.error, new RegExp(`incompatible with client "${spec.clientId}"`, 'i'));
    }
  });

  it('POST /api/agents allows third-party gateway bindings for google client', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const apiKeyProfile = await createProviderProfile(projectRoot, {
      displayName: 'Gemini Proxy',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://proxy.example/openrouter',
      apiKey: 'sk-openrouter-proxy',
      models: ['openrouter/google/gemini-3-flash-preview'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-gemini-non-builtin',
        name: 'runtime-gemini-non-builtin',
        displayName: 'runtime-gemini-non-builtin',
        avatar: '/avatars/runtime.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@runtime-gemini-non-builtin'],
        roleDescription: '审查',
        clientId: 'google',
        accountRef: apiKeyProfile.id,
        defaultModel: 'openrouter/google/gemini-3-flash-preview',
      }),
    });

    assert.equal(createRes.statusCode, 201);
  });

  it('POST /api/agents rejects official Google endpoints for google api_key bindings', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const apiKeyProfile = await createProviderProfile(projectRoot, {
      displayName: 'Gemini Official API',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'sk-google-official',
      models: ['gemini-2.5-pro'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-gemini-official-api',
        name: 'runtime-gemini-official-api',
        displayName: 'runtime-gemini-official-api',
        avatar: '/avatars/runtime.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@runtime-gemini-official-api'],
        roleDescription: '审查',
        clientId: 'google',
        accountRef: apiKeyProfile.id,
        defaultModel: 'gemini-2.5-pro',
      }),
    });

    assert.equal(createRes.statusCode, 400);
    const createBody = JSON.parse(createRes.body);
    assert.match(createBody.error, /requires builtin OAuth for official Google endpoints/i);
  });

  it('POST /api/agents rejects malformed third-party gateway baseUrl for google client', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { createProviderProfile } = await import('./helpers/create-test-account.js');
    const apiKeyProfile = await createProviderProfile(projectRoot, {
      displayName: 'Gemini Broken Proxy',
      authType: 'api_key',
      protocol: 'openai',
      baseUrl: 'not-a-valid-url',
      apiKey: 'sk-broken-proxy',
      models: ['openrouter/google/gemini-3-flash-preview'],
    });

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-gemini-broken-proxy',
        name: 'runtime-gemini-broken-proxy',
        displayName: 'runtime-gemini-broken-proxy',
        avatar: '/avatars/runtime.png',
        color: { primary: '#0f172a', secondary: '#e2e8f0' },
        mentionPatterns: ['@runtime-gemini-broken-proxy'],
        roleDescription: '审查',
        clientId: 'google',
        accountRef: apiKeyProfile.id,
        defaultModel: 'openrouter/google/gemini-3-flash-preview',
      }),
    });

    assert.equal(createRes.statusCode, 400);
    const createBody = JSON.parse(createRes.body);
    assert.match(createBody.error, /requires a valid baseUrl/i);
  });

  it('PATCH /api/agents/:id validates seed model edits against the active bootstrap account', async () => {
    const projectRoot = createProjectRootFromRepoTemplate();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const { bootstrapAgentCatalog } = await import('../dist/config/agent-catalog-store.js');
    const { writeCatalogAccount } = await import('../dist/config/catalog-accounts.js');
    const { writeCredential } = await import('../dist/config/credentials.js');
    bootstrapAgentCatalog(projectRoot, process.env.AGENT_TEMPLATE_PATH);
    // baiyuxi-agent-studio#340: Overwrite the 'codex' well-known account with an api_key sponsor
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

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/codex',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        defaultModel: 'gpt-5.4-mini',
      }),
    });

    assert.equal(patchRes.statusCode, 200);
    const patchBody = JSON.parse(patchRes.body);
    assert.equal(patchBody.agent.defaultModel, 'gpt-5.4-mini');
    assert.equal(patchBody.agent.accountRef, 'codex');
  });

  it('PATCH /api/agents/:id rebases inherited seed binding when switching client families', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');
    const app = Fastify();
    await app.register(agentsRoutes);

    const beforeRes = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(beforeRes.statusCode, 200);
    const beforeBody = JSON.parse(beforeRes.body);
    const opusBefore = beforeBody.agents.find((agent) => agent.id === 'opus');
    assert.ok(opusBefore, 'seed opus member must exist');
    assert.equal(opusBefore.clientId, 'anthropic');
    assert.equal(opusBefore.accountRef, 'claude');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/opus',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      // Simulate editor payload carrying the previous visible accountRef while switching client.
      body: JSON.stringify({
        clientId: 'openai',
        defaultModel: 'gpt-5.4',
        accountRef: opusBefore.accountRef,
      }),
    });

    assert.equal(patchRes.statusCode, 200);
    const patchBody = JSON.parse(patchRes.body);
    assert.equal(patchBody.agent.clientId, 'openai');
    assert.equal(patchBody.agent.defaultModel, 'gpt-5.4');
    assert.equal(patchBody.agent.accountRef, 'codex');
  });

  it('PATCH /api/agents/:id resets stale CLI config when switching client families', async () => {
    const projectRoot = createProjectRootFromRepoTemplate();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');
    const app = Fastify();
    await app.register(agentsRoutes);

    // First, set a non-default CLI config (including effort) on opus (anthropic)
    const firstPatchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/opus',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        cli: {
          command: 'claude',
          outputFormat: 'stream-json',
          effort: 'low', // Non-default for anthropic (default is 'max')
        },
      }),
    });

    assert.equal(firstPatchRes.statusCode, 200);

    // Verify the non-default effort was persisted
    let runtimeCatalog = JSON.parse(readFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), 'utf-8'));
    let opusBreed = runtimeCatalog.roles.find((role) => role.agentId === 'opus');
    let opusVariant = opusBreed.variants.find((variant) => variant.id === opusBreed.defaultVariantId);
    assert.equal(opusVariant.cli.effort, 'low', 'non-default effort should be persisted');

    // Now switch to openai provider
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/opus',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        clientId: 'openai',
        defaultModel: 'gpt-5.4',
      }),
    });

    assert.equal(patchRes.statusCode, 200);
    const patchBody = JSON.parse(patchRes.body);
    assert.equal(patchBody.agent.clientId, 'openai');
    assert.equal(patchBody.agent.defaultModel, 'gpt-5.4');

    // Verify CLI was reset to openai defaults (including effort)
    runtimeCatalog = JSON.parse(readFileSync(join(projectRoot, '.agent-studio', 'agent-catalog.json'), 'utf-8'));
    opusBreed = runtimeCatalog.roles.find((role) => role.agentId === 'opus');
    opusVariant = opusBreed.variants.find((variant) => variant.id === opusBreed.defaultVariantId);
    assert.ok(opusVariant, 'runtime opus default variant should exist');
    assert.deepEqual(
      opusVariant.cli,
      {
        command: 'codex',
        outputFormat: 'json',
        effort: 'xhigh', // Reset to openai's default
      },
      'CLI should be reset to openai defaults including effort',
    );
  });

  it('PATCH /api/agents/:id allows non-provider edits for a seed research member', async () => {
    const projectRoot = createProjectRootFromRepoTemplate();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');
    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/agents/kimi',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        nickname: 'Nora审计版',
      }),
    });
    assert.equal(res.statusCode, 200);
  });

  it('PATCH /api/agents/:id returns 400 when runtime catalog validation rejects the update', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-review-bot',
        name: '运行时审查智能体',
        displayName: '运行时审查智能体',
        avatar: '/avatars/review.png',
        color: { primary: '#334155', secondary: '#cbd5e1' },
        mentionPatterns: ['@runtime-review-bot'],
        roleDescription: '审查',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
      }),
    });
    assert.equal(createRes.statusCode, 201);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-review-bot',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        mentionPatterns: ['@runtime-review-bot', '@opus'],
      }),
    });
    assert.equal(patchRes.statusCode, 400);
    const patchBody = JSON.parse(patchRes.body);
    assert.match(patchBody.error, /@opus.*opus/i);
  });

  it('POST /api/agents still requires a concrete provider binding for dare and opencode clients', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const res = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-dare',
        name: '运行时审计智能体',
        displayName: '运行时审计智能体',
        avatar: '/avatars/dare.png',
        color: { primary: '#0f172a', secondary: '#cbd5e1' },
        mentionPatterns: ['@runtime-dare'],
        roleDescription: '审计',
        clientId: 'dare',
        defaultModel: 'dare-1',
      }),
    });

    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body);
    assert.match(body.error, /requires a provider binding/i);
  });

  it('PATCH /api/agents/:id persists roster availability toggles for existing members', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const disableRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/opus',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        available: false,
      }),
    });

    assert.equal(disableRes.statusCode, 200);
    const disableBody = JSON.parse(disableRes.body);
    assert.equal(disableBody.agent.roster.available, false);

    const enableRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/opus',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        available: true,
      }),
    });

    assert.equal(enableRes.statusCode, 200);
    const enableBody = JSON.parse(enableRes.body);
    assert.equal(enableBody.agent.roster.available, true);
  });

  it('DELETE /api/agents/:id removes runtime session-strategy override for deleted agent', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-strategy-agent',
        name: '策略智能体',
        displayName: '策略智能体',
        avatar: '/avatars/strategy.png',
        color: { primary: '#155e75', secondary: '#a5f3fc' },
        mentionPatterns: ['@runtime-strategy-agent'],
        roleDescription: '策略验证',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
      }),
    });
    assert.equal(createRes.statusCode, 201);

    await setRuntimeOverride('runtime-strategy-agent', {
      strategy: 'compress',
      thresholds: { warn: 0.55, action: 0.8 },
    });
    assert.ok(getRuntimeOverride('runtime-strategy-agent'));

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: '/api/agents/runtime-strategy-agent',
      headers: { 'x-agent-studio-user': 'codex' },
    });
    assert.equal(deleteRes.statusCode, 200);
    assert.equal(getRuntimeOverride('runtime-strategy-agent'), undefined);
  });

  it('DELETE /api/agents/:id removes runtime members from subsequent reads', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-temp',
        name: '临时智能体',
        displayName: '临时智能体',
        avatar: '/avatars/temp.png',
        color: { primary: '#64748b', secondary: '#cbd5e1' },
        mentionPatterns: ['@runtime-temp'],
        roleDescription: '临时成员',
        personality: '临时',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.4',
        mcpSupport: false,
        cli: { command: 'codex', outputFormat: 'json' },
      }),
    });
    assert.equal(createRes.statusCode, 201);

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: '/api/agents/runtime-temp',
      headers: {
        'x-agent-studio-user': 'codex',
      },
    });
    assert.equal(deleteRes.statusCode, 200);

    const listRes = await app.inject({ method: 'GET', url: '/api/agents' });
    const listBody = JSON.parse(listRes.body);
    assert.equal(
      listBody.agents.some((agent) => agent.id === 'runtime-temp'),
      false,
    );
  });

  it('POST and PATCH /api/agents preserve editable variant labels', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({
        agentId: 'runtime-variant',
        name: '运行时Code Reviewer',
        displayName: 'Code Reviewer',
        variantLabel: 'GPT-5.5',
        avatar: '/avatars/codex.png',
        color: { primary: '#16a34a', secondary: '#bbf7d0' },
        mentionPatterns: ['@runtime-variant'],
        roleDescription: '代码审查',
        personality: '严谨',
        clientId: 'openai',
        accountRef: 'codex',
        defaultModel: 'gpt-5.5',
        mcpSupport: true,
        cli: { command: 'codex', outputFormat: 'json' },
      }),
    });
    assert.equal(createRes.statusCode, 201);
    assert.equal(JSON.parse(createRes.body).agent.variantLabel, 'GPT-5.5');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-variant',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({ variantLabel: 'GPT-5.6' }),
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(JSON.parse(patchRes.body).agent.variantLabel, 'GPT-5.6');

    const clearRes = await app.inject({
      method: 'PATCH',
      url: '/api/agents/runtime-variant',
      headers: {
        'content-type': 'application/json',
        'x-agent-studio-user': 'codex',
      },
      body: JSON.stringify({ variantLabel: null }),
    });
    assert.equal(clearRes.statusCode, 200);
    assert.equal(JSON.parse(clearRes.body).agent.variantLabel, undefined);
  });

  it('DELETE /api/agents/:id allows deletion of any member', async () => {
    const projectRoot = createProjectRoot();
    process.env.AGENT_TEMPLATE_PATH = join(projectRoot, 'agent-template.json');

    const Fastify = (await import('fastify')).default;
    const { agentsRoutes } = await import('../dist/routes/agents.js');

    const app = Fastify();
    await app.register(agentsRoutes);

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: '/api/agents/opus',
      headers: {
        'x-agent-studio-user': 'codex',
      },
    });
    assert.equal(deleteRes.statusCode, 200);
    const deleteBody = JSON.parse(deleteRes.body);
    assert.equal(deleteBody.deleted, true);

    const listRes = await app.inject({ method: 'GET', url: '/api/agents' });
    assert.equal(listRes.statusCode, 200);
    const listBody = JSON.parse(listRes.body);
    assert.equal(
      listBody.agents.some((agent) => agent.id === 'opus'),
      false,
    );
  });
});
