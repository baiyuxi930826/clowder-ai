import { agentRegistry } from '@agent-studio/shared';

export const GAME_TEST_AGENT_IDS = ['opus', 'codex', 'gemini', 'kimi', 'game-test-a', 'game-test-b', 'game-test-c'];

export function ensureGameTestAgents() {
  const baseConfig = agentRegistry.getOrThrow('opus').config;
  for (const id of GAME_TEST_AGENT_IDS) {
    if (agentRegistry.has(id)) continue;
    agentRegistry.register(id, {
      ...baseConfig,
      id,
      name: id,
      displayName: id,
      nickname: id,
      mentionPatterns: [`@${id}`],
      roleId: 'game-test-agent',
      roleDisplayName: 'Game Test Agent',
      variantLabel: id,
      isDefaultVariant: false,
    });
  }
}
