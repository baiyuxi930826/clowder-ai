/**
 * Bug fix: anthropic protocol agents should pass account.models to
 * AGENT_STUDIO_ANTHROPIC_MODEL_OVERRIDE so ClaudeAgentService can remap
 * non-Anthropic model names via ANTHROPIC_DEFAULT_*_MODEL env vars.
 *
 * Root cause: invoke-single-agent.ts only set MODEL_OVERRIDE in the
 * opencode branch, not in the anthropic protocol branch.
 */

import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';

async function collect(iterable) {
  const msgs = [];
  for await (const msg of iterable) msgs.push(msg);
  return msgs;
}

let invokeSingleAgent;

describe('anthropic protocol model override from account.models', () => {
  before(async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'anthro-model-audit-'));
    process.env.AUDIT_LOG_DIR = tempDir;
    const mod = await import('../dist/domains/agents/services/agents/invocation/invoke-single-agent.js');
    invokeSingleAgent = mod.invokeSingleAgent;
  });

  it('sets AGENT_STUDIO_ANTHROPIC_MODEL_OVERRIDE when account has models array', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anthro-model-override-'));
    const apiDir = join(root, 'packages', 'api');
    const agentStudioDir = join(root, '.agent-studio');
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    const previousHome = process.env.HOME;
    await mkdir(apiDir, { recursive: true });
    await mkdir(agentStudioDir, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n', 'utf-8');
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = root;
    process.env.HOME = root;

    // Canonical stores: accounts.json + credentials.json (not legacy agent-catalog.json.accounts)
    await writeFile(
      join(agentStudioDir, 'agent-catalog.json'),
      JSON.stringify({ version: 2, roles: [] }, null, 2),
      'utf-8',
    );
    await writeFile(
      join(agentStudioDir, 'accounts.json'),
      JSON.stringify(
        {
          claude: {
            authType: 'api_key',
            baseUrl: 'https://dd999-proxy.example/v1',
            displayName: 'dd999-proxy',
            models: ['gpt-5.4'],
          },
        },
        null,
        2,
      ),
      'utf-8',
    );
    await writeFile(
      join(agentStudioDir, 'credentials.json'),
      JSON.stringify({ claude: { apiKey: 'sk-test-dd999' } }, null, 2),
      'utf-8',
    );

    const optionsSeen = [];
    const service = {
      async *invoke(_prompt, options) {
        optionsSeen.push(options ?? {});
        yield { type: 'done', agentId: 'opus', timestamp: Date.now() };
      },
    };

    const deps = {
      registry: {
        create: () => ({ invocationId: 'inv-model-override', callbackToken: 'tok-model' }),
        verify: async () => ({ ok: false, reason: 'unknown_invocation' }),
      },
      sessionManager: {
        get: async () => undefined,
        getOrCreate: async () => ({}),
        store: async () => {},
        delete: async () => {},
        resolveWorkingDirectory: () => '/tmp/test',
      },
      threadStore: null,
      apiUrl: 'http://127.0.0.1:3004',
    };

    const previousCwd = process.cwd();
    const previousProxyEnabled = process.env.ANTHROPIC_PROXY_ENABLED;
    try {
      process.env.ANTHROPIC_PROXY_ENABLED = '0';
      process.chdir(apiDir);
      await collect(
        invokeSingleAgent(deps, {
          agentId: 'opus',
          service,
          prompt: 'test model override',
          userId: 'user-model-override',
          threadId: 'thread-model-override',
          isLastAgent: true,
        }),
      );
    } finally {
      process.chdir(previousCwd);
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousProxyEnabled === undefined) delete process.env.ANTHROPIC_PROXY_ENABLED;
      else process.env.ANTHROPIC_PROXY_ENABLED = previousProxyEnabled;
      await rm(root, { recursive: true, force: true });
    }

    const callbackEnv = optionsSeen[0]?.callbackEnv ?? {};
    assert.equal(callbackEnv.AGENT_STUDIO_ANTHROPIC_PROFILE_MODE, 'api_key');
    assert.equal(callbackEnv.AGENT_STUDIO_ANTHROPIC_API_KEY, 'sk-test-dd999');
    assert.equal(
      callbackEnv.AGENT_STUDIO_ANTHROPIC_MODEL_OVERRIDE,
      'gpt-5.4',
      'anthropic protocol agents with account.models should set MODEL_OVERRIDE',
    );
  });

  it('does NOT set MODEL_OVERRIDE when account has no models array', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anthro-no-model-'));
    const apiDir = join(root, 'packages', 'api');
    const agentStudioDir = join(root, '.agent-studio');
    const previousGlobalRoot = process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
    const previousHome2 = process.env.HOME;
    await mkdir(apiDir, { recursive: true });
    await mkdir(agentStudioDir, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n', 'utf-8');
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = root;
    process.env.HOME = root;

    // Canonical stores: accounts.json + credentials.json (no models array)
    await writeFile(
      join(agentStudioDir, 'agent-catalog.json'),
      JSON.stringify({ version: 2, roles: [] }, null, 2),
      'utf-8',
    );
    await writeFile(
      join(agentStudioDir, 'accounts.json'),
      JSON.stringify(
        {
          claude: {
            authType: 'api_key',
            baseUrl: 'https://api.anthropic.com',
            displayName: 'direct-anthropic',
          },
        },
        null,
        2,
      ),
      'utf-8',
    );
    await writeFile(
      join(agentStudioDir, 'credentials.json'),
      JSON.stringify({ claude: { apiKey: 'sk-ant-direct' } }, null, 2),
      'utf-8',
    );

    const optionsSeen = [];
    const service = {
      async *invoke(_prompt, options) {
        optionsSeen.push(options ?? {});
        yield { type: 'done', agentId: 'opus', timestamp: Date.now() };
      },
    };

    const deps = {
      registry: {
        create: () => ({ invocationId: 'inv-no-model', callbackToken: 'tok-no-model' }),
        verify: async () => ({ ok: false, reason: 'unknown_invocation' }),
      },
      sessionManager: {
        get: async () => undefined,
        getOrCreate: async () => ({}),
        store: async () => {},
        delete: async () => {},
        resolveWorkingDirectory: () => '/tmp/test',
      },
      threadStore: null,
      apiUrl: 'http://127.0.0.1:3004',
    };

    const previousCwd = process.cwd();
    const previousProxyEnabled = process.env.ANTHROPIC_PROXY_ENABLED;
    try {
      process.env.ANTHROPIC_PROXY_ENABLED = '0';
      process.chdir(apiDir);
      await collect(
        invokeSingleAgent(deps, {
          agentId: 'opus',
          service,
          prompt: 'test no model override',
          userId: 'user-no-model',
          threadId: 'thread-no-model',
          isLastAgent: true,
        }),
      );
    } finally {
      process.chdir(previousCwd);
      if (previousGlobalRoot === undefined) delete process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT;
      else process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = previousGlobalRoot;
      if (previousHome2 === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome2;
      if (previousProxyEnabled === undefined) delete process.env.ANTHROPIC_PROXY_ENABLED;
      else process.env.ANTHROPIC_PROXY_ENABLED = previousProxyEnabled;
      await rm(root, { recursive: true, force: true });
    }

    const callbackEnv = optionsSeen[0]?.callbackEnv ?? {};
    assert.equal(callbackEnv.AGENT_STUDIO_ANTHROPIC_PROFILE_MODE, 'api_key');
    assert.equal(
      callbackEnv.AGENT_STUDIO_ANTHROPIC_MODEL_OVERRIDE,
      undefined,
      'should NOT set MODEL_OVERRIDE when account has no models',
    );
  });
});
