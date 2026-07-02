import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const { regenerateStartupCliConfigs, resolveStartupCliConfigContext } = await import(
  '../dist/config/capabilities/startup-cli-config.js'
);
const { withCapabilityLock } = await import('../dist/config/capabilities/capability-orchestrator.js');

function tomlPath(path) {
  return path.replaceAll('\\', '\\\\');
}

describe('resolveStartupCliConfigContext', () => {
  it('uses the monorepo root when the API process cwd is packages/api', async () => {
    const root = join(tmpdir(), `agent-studio-startup-config-${Date.now()}`);
    const apiCwd = join(root, 'packages', 'api');
    await mkdir(apiCwd, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');

    try {
      const context = resolveStartupCliConfigContext(apiCwd);

      assert.equal(context.projectRoot, root);
      assert.equal(context.paths.anthropic, join(root, '.mcp.json'));
      assert.equal(context.paths.openai, join(root, '.codex', 'config.toml'));
      assert.equal(context.paths.google, join(root, '.gemini', 'settings.json'));
      assert.equal(context.paths.kimi, join(root, '.kimi', 'mcp.json'));
      assert.equal(context.paths.antigravity, join(homedir(), '.gemini', 'antigravity', 'mcp_config.json'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('uses AGENT_STUDIO_WORKSPACE_ROOT for CLI config targets during runtime-worktree startup', async () => {
    const root = join(tmpdir(), `agent-studio-startup-config-workspace-${Date.now()}`);
    const runtime = join(tmpdir(), `agent-studio-startup-config-runtime-${Date.now()}`);
    const apiCwd = join(runtime, 'packages', 'api');
    await mkdir(root, { recursive: true });
    await mkdir(apiCwd, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await writeFile(join(runtime, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');

    try {
      const context = resolveStartupCliConfigContext(apiCwd, { AGENT_STUDIO_WORKSPACE_ROOT: root });

      assert.equal(context.projectRoot, root);
      assert.equal(context.paths.anthropic, join(root, '.mcp.json'));
      assert.equal(context.paths.openai, join(root, '.codex', 'config.toml'));
      assert.equal(context.paths.google, join(root, '.gemini', 'settings.json'));
      assert.equal(context.paths.kimi, join(root, '.kimi', 'mcp.json'));
      assert.equal(context.paths.antigravity, join(homedir(), '.gemini', 'antigravity', 'mcp_config.json'));
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(runtime, { recursive: true, force: true });
    }
  });

  it('regenerates workspace CLI configs with runtime MCP binaries and workspace env', async () => {
    const root = join(tmpdir(), `agent-studio-startup-regenerate-workspace-${Date.now()}`);
    const runtime = join(tmpdir(), `agent-studio-startup-regenerate-runtime-${Date.now()}`);
    const apiCwd = join(runtime, 'packages', 'api');
    await mkdir(join(root, '.agent-studio'), { recursive: true });
    await mkdir(apiCwd, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await writeFile(join(runtime, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await writeFile(
      join(root, '.agent-studio', 'capabilities.json'),
      JSON.stringify({
        version: 1,
        capabilities: [
          {
            id: 'agent-studio-memory',
            type: 'mcp',
            enabled: true,
            source: 'agent-studio',
            mcpServer: {
              command: 'node',
              args: ['/old-main/packages/mcp-server/dist/memory.js'],
            },
          },
        ],
      }),
    );

    const originalAwd = process.env.ALLOWED_WORKSPACE_DIRS;
    const originalWorkspace = process.env.AGENT_STUDIO_WORKSPACE_ROOT;
    const originalRuntime = process.env.AGENT_STUDIO_RUNTIME_ROOT;
    try {
      delete process.env.ALLOWED_WORKSPACE_DIRS;
      process.env.AGENT_STUDIO_WORKSPACE_ROOT = root;
      process.env.AGENT_STUDIO_RUNTIME_ROOT = runtime;

      const result = await regenerateStartupCliConfigs(apiCwd);

      assert.deepEqual(result, { projectRoot: root, generated: true, healed: true });
      const capabilities = JSON.parse(await readFile(join(root, '.agent-studio', 'capabilities.json'), 'utf-8'));
      assert.equal(
        capabilities.capabilities[0].mcpServer.args[0],
        join(runtime, 'packages', 'mcp-server', 'dist', 'memory.js'),
      );

      const claude = JSON.parse(await readFile(join(root, '.mcp.json'), 'utf-8'));
      assert.equal(
        claude.mcpServers['agent-studio-memory'].args[0],
        join(runtime, 'packages', 'mcp-server', 'dist', 'memory.js'),
      );
      assert.equal(claude.mcpServers['agent-studio-memory'].env.ALLOWED_WORKSPACE_DIRS, root);

      const codex = await readFile(join(root, '.codex', 'config.toml'), 'utf-8');
      assert.ok(codex.includes(tomlPath(join(runtime, 'packages', 'mcp-server', 'dist', 'memory.js'))));
      assert.match(codex, /ALLOWED_WORKSPACE_DIRS/);
      assert.ok(codex.includes(tomlPath(root)));
    } finally {
      if (originalAwd === undefined) delete process.env.ALLOWED_WORKSPACE_DIRS;
      else process.env.ALLOWED_WORKSPACE_DIRS = originalAwd;
      if (originalWorkspace === undefined) delete process.env.AGENT_STUDIO_WORKSPACE_ROOT;
      else process.env.AGENT_STUDIO_WORKSPACE_ROOT = originalWorkspace;
      if (originalRuntime === undefined) delete process.env.AGENT_STUDIO_RUNTIME_ROOT;
      else process.env.AGENT_STUDIO_RUNTIME_ROOT = originalRuntime;
      await rm(root, { recursive: true, force: true });
      await rm(runtime, { recursive: true, force: true });
    }
  });

  it('waits for the capability lock before healing and generating startup configs', async () => {
    const root = join(tmpdir(), `agent-studio-startup-lock-${Date.now()}`);
    const runtime = join(tmpdir(), `agent-studio-startup-lock-runtime-${Date.now()}`);
    const apiCwd = join(runtime, 'packages', 'api');
    await mkdir(join(root, '.agent-studio'), { recursive: true });
    await mkdir(apiCwd, { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await writeFile(join(runtime, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    await writeFile(
      join(root, '.agent-studio', 'capabilities.json'),
      JSON.stringify({
        version: 1,
        capabilities: [
          {
            id: 'agent-studio-memory',
            type: 'mcp',
            enabled: true,
            source: 'agent-studio',
            mcpServer: {
              command: 'node',
              args: ['/old-main/packages/mcp-server/dist/memory.js'],
            },
          },
        ],
      }),
    );

    let releaseLock;
    let enteredLock;
    const enteredPromise = new Promise((resolve) => {
      enteredLock = resolve;
    });
    const releasePromise = new Promise((resolve) => {
      releaseLock = resolve;
    });
    const lockPromise = withCapabilityLock(root, async () => {
      enteredLock();
      await releasePromise;
    });

    const originalWorkspace = process.env.AGENT_STUDIO_WORKSPACE_ROOT;
    const originalRuntime = process.env.AGENT_STUDIO_RUNTIME_ROOT;
    try {
      process.env.AGENT_STUDIO_WORKSPACE_ROOT = root;
      process.env.AGENT_STUDIO_RUNTIME_ROOT = runtime;
      await enteredPromise;

      let settled = false;
      const startupPromise = regenerateStartupCliConfigs(apiCwd).then((result) => {
        settled = true;
        return result;
      });

      await sleep(50);
      assert.equal(settled, false, 'startup regeneration must wait for in-flight capability writes');

      releaseLock();
      const result = await startupPromise;
      await lockPromise;
      assert.deepEqual(result, { projectRoot: root, generated: true, healed: true });
    } finally {
      releaseLock?.();
      if (originalWorkspace === undefined) delete process.env.AGENT_STUDIO_WORKSPACE_ROOT;
      else process.env.AGENT_STUDIO_WORKSPACE_ROOT = originalWorkspace;
      if (originalRuntime === undefined) delete process.env.AGENT_STUDIO_RUNTIME_ROOT;
      else process.env.AGENT_STUDIO_RUNTIME_ROOT = originalRuntime;
      await rm(root, { recursive: true, force: true });
      await rm(runtime, { recursive: true, force: true });
    }
  });
});
