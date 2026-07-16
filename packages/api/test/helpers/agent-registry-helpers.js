/**
 * Test helpers for F32-a AgentRegistry migration.
 *
 * Provides createTestAgentRegistry() to convert the old
 * {claudeService, codexService, geminiService} pattern
 * to an AgentRegistry instance.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let sharedTestGlobalConfigRoot = null;

function ensureTestGlobalConfigRoot() {
  if (!process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT) {
    if (!sharedTestGlobalConfigRoot) {
      sharedTestGlobalConfigRoot = mkdtempSync(join(tmpdir(), 'agent-studio-agent-registry-'));
      process.on('exit', () => {
        if (sharedTestGlobalConfigRoot) {
          rmSync(sharedTestGlobalConfigRoot, { recursive: true, force: true });
        }
      });
    }
    process.env.AGENT_STUDIO_GLOBAL_CONFIG_ROOT = sharedTestGlobalConfigRoot;
  }
}

/**
 * Ensure agentRegistry has all runtime agents registered.
 * Safe to call multiple times (skips if already registered).
 *
 * When the --import setup-agent-registry.js hook has already populated the
 * registry, this is a no-op.  Otherwise falls back to loadAgentConfig() using
 * the explicit AGENT_TEMPLATE_PATH set by the hook (resolves via dirname to
 * avoid stale catalog overlays).
 */
export async function ensureAgentRegistryPopulated() {
  const { agentRegistry } = await import('@agent-studio/shared');
  // setup-agent-registry.js (--import hook) already registered all agents
  if (agentRegistry.has('opus')) return;
  const { loadAgentConfig, toAllAgentConfigs } = await import('../../dist/config/agent-config-loader.js');
  const templatePath = process.env.AGENT_TEMPLATE_PATH;
  const allConfigs = toAllAgentConfigs(loadAgentConfig(templatePath));
  for (const [id, config] of Object.entries(allConfigs)) {
    if (!agentRegistry.has(id)) {
      agentRegistry.register(id, config);
    }
  }
}

/**
 * Create an AgentRegistry from individual service instances.
 * Drop-in replacement for the old AgentRouter constructor pattern.
 */
export async function createTestAgentRegistry(services) {
  const { AgentRegistry } = await import('../../dist/domains/agents/services/agents/registry/AgentRegistry.js');
  const registry = new AgentRegistry();
  if (services.claudeService) registry.register('opus', services.claudeService);
  if (services.codexService) registry.register('codex', services.codexService);
  if (services.geminiService) registry.register('gemini', services.geminiService);
  return registry;
}

/**
 * Convert old-style AgentRouter options to new format.
 * Usage:
 *   const router = new AgentRouter(await migrateRouterOpts({
 *     claudeService, codexService, geminiService,
 *     registry, messageStore, ...rest
 *   }));
 */
export async function migrateRouterOpts(oldOpts) {
  ensureTestGlobalConfigRoot();
  const { resetMigrationState } = await import('../../dist/config/catalog-accounts.js');
  resetMigrationState();
  await ensureAgentRegistryPopulated();
  const { claudeService, codexService, geminiService, ...rest } = oldOpts;
  const agentRegistry = await createTestAgentRegistry({ claudeService, codexService, geminiService });
  return { agentRegistry, ...rest };
}
