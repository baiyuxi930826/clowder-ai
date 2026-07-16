import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

function readRepoFile(relativePath) {
  return readFileSync(new URL(`../../../../${relativePath}`, import.meta.url), 'utf8');
}

const TIER_1_CAPABILITIES = [
  { label: 'rich-messaging', wakeup: /rich-messaging/i, inventory: /rich-messaging/i },
  { label: 'browser-preview', wakeup: /browser-preview/i, inventory: /browser-preview/i },
  { label: 'image-generation', wakeup: /image-generation/i, inventory: /image-generation/i },
  { label: 'workspace-navigator', wakeup: /workspace-navigator/i, inventory: /workspace-navigator/i },
  { label: 'pencil-design', wakeup: /pencil-design/i, inventory: /pencil-design/i },
  { label: 'guide-interaction', wakeup: /guide-interaction/i, inventory: /guide-interaction/i },
  { label: 'expert-panel', wakeup: /expert-panel/i, inventory: /expert-panel/i },
  {
    label: 'agent_studio_propose_thread',
    wakeup: /agent_studio_propose_thread/i,
    inventory: /agent_studio_propose_thread/i,
  },
  {
    label: 'F211 external runtime sessions',
    wakeup: /F211[\s\S]*agent_studio_list_external_runtime_sessions/i,
    inventory: /F211 external runtime sessions/i,
  },
  { label: 'F212 CLI diagnostics', wakeup: /F212[\s\S]*cliDiagnostics/i, inventory: /F212 CLI diagnostics/i },
  {
    label: 'F192 Eval Hub / Verdict Handoff',
    wakeup: /F192 Eval Hub \/ Verdict Handoff/i,
    inventory: /F192 Eval Hub \/ Verdict Handoff/i,
  },
  { label: 'search_evidence', wakeup: /search_evidence/i, inventory: /search_evidence/i },
  {
    label: 'agent_studio_update_workflow',
    wakeup: /agent_studio_update_workflow/i,
    inventory: /agent_studio_update_workflow/i,
  },
];

const F192_TIER_1_CAPABILITY_SPLIT_THRESHOLD = TIER_1_CAPABILITIES.length;

function requireMappingBlock(typesSource, exportName) {
  const match = typesSource.match(new RegExp(`export const ${exportName}[\\s\\S]*?};`));
  assert.ok(match, `F192 mapping guard could not find ${exportName}; update the contract before moving it`);
  return match[0];
}

function assertPhaseCMappingGuard(typesSource) {
  const howToBlock = requireMappingBlock(typesSource, 'HOW_TO_PATH_HINTS');
  const skillIdBlock = requireMappingBlock(typesSource, 'CAPABILITY_SKILL_IDS');

  const mappedCapabilities = new Set(
    [...howToBlock.matchAll(/'([^']+)':/g), ...skillIdBlock.matchAll(/'([^']+)':/g)].map((match) => match[1]),
  );

  assert.ok(
    mappedCapabilities.size <= F192_TIER_1_CAPABILITY_SPLIT_THRESHOLD,
    `F192 capability-wakeup mappings have ${mappedCapabilities.size} hardcoded capabilities; split classifier before adding non-Tier-1 capability`,
  );
}

describe('F223 Phase C capability normalization contract', () => {
  it('keeps all L0 Tier 1 capabilities in both the wakeup index and F223 inventory', () => {
    const wakeupIndex = readRepoFile('agent-studio-skills/refs/capability-wakeup-index.md');
    const inventory = readRepoFile('docs/features/assets/F223/capability-surface-inventory.md');

    for (const capability of TIER_1_CAPABILITIES) {
      assert.match(wakeupIndex, capability.wakeup, `${capability.label} missing from wakeup index`);
      assert.match(inventory, capability.inventory, `${capability.label} missing from F223 inventory`);
    }

    for (const tableLine of inventory
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => /^\| (?:[1-9]|1[0-3]) \|/.test(line))) {
      assert.match(tableLine, /\| [^|]+ \|$/, `inventory row lacks a recommended action: ${tableLine}`);
      assert.doesNotMatch(tableLine, /\| *TBD *\|/i, `inventory row still has TBD: ${tableLine}`);
    }
  });

  it('keeps underused capability MCPs discoverable through index triggers and tool descriptions', () => {
    const wakeupIndex = readRepoFile('agent-studio-skills/refs/capability-wakeup-index.md');
    const callbackTools = readRepoFile('packages/mcp-server/src/tools/callback-tools.ts');
    const externalRuntimeTools = readRepoFile('packages/mcp-server/src/tools/external-runtime-session-tools.ts');

    assert.match(wakeupIndex, /agent_studio_start_vote[\s\S]*结构化表决/);
    assert.match(callbackTools, /agent_studio_start_vote[\s\S]*Use when[\s\S]*decision/i);
    assert.match(callbackTools, /agent_studio_start_vote[\s\S]*Output:[\s\S]*vote/i);

    assert.match(wakeupIndex, /agent_studio_multi_mention[\s\S]*一次性 @ 多智能体/);
    assert.match(callbackTools, /agent_studio_multi_mention[\s\S]*REQUIRES: searchEvidenceRefs/);

    assert.match(wakeupIndex, /agent_studio_generate_document[\s\S]*正式 DOCX\/PDF/);
    assert.match(callbackTools, /agent_studio_generate_document[\s\S]*Use when[\s\S]*document generation/i);
    assert.match(callbackTools, /agent_studio_generate_document[\s\S]*Do NOT manually run pandoc/i);

    assert.match(wakeupIndex, /agent_studio_update_workflow[\s\S]*阶段进度只在聊天里说/);
    assert.match(callbackTools, /agent_studio_update_workflow[\s\S]*Use to record current stage/);
    assert.match(callbackTools, /agent_studio_update_workflow[\s\S]*resumeCapsule/);

    assert.match(wakeupIndex, /agent_studio_list_external_runtime_sessions/);
    assert.match(wakeupIndex, /agent_studio_read_external_runtime_session/);
    assert.match(
      externalRuntimeTools,
      /agent_studio_list_external_runtime_sessions[\s\S]*Use when[\s\S]*external runtime session/i,
    );
    assert.match(externalRuntimeTools, /agent_studio_read_external_runtime_session[\s\S]*Use after list/i);
  });

  it('guards F192 capability-wakeup hardcoded capability mappings from growing past Tier 1 coverage', () => {
    const typesSource = readRepoFile(
      'packages/api/src/infrastructure/harness-eval/capability-wakeup/eval-capability-wakeup-types.ts',
    );
    assertPhaseCMappingGuard(typesSource);
  });

  it('allows all 13 F192 Tier 1 mappings before the classifier split threshold', () => {
    assertPhaseCMappingGuard(`
      export const HOW_TO_PATH_HINTS = {
        'rich-messaging': 'agent-studio-skills/rich-messaging/SKILL.md',
        'workspace-navigator': 'agent-studio-skills/workspace-navigator/SKILL.md',
        'browser-preview': 'agent-studio-skills/browser-preview/SKILL.md',
        'image-generation': 'agent-studio-skills/image-generation/SKILL.md',
        'pencil-design': 'agent-studio-skills/pencil-design/SKILL.md',
        'guide-interaction': 'agent-studio-skills/guide-interaction/SKILL.md',
        'expert-panel': 'agent-studio-skills/expert-panel/SKILL.md',
        'propose-thread': 'agent-studio-skills/thread-orchestration/SKILL.md',
        'external-runtime-sessions': 'agent-studio-skills/refs/capability-wakeup-index.md',
        'cli-diagnostics': 'agent-studio-skills/refs/capability-wakeup-index.md',
        'eval-verdict': 'agent-studio-skills/refs/capability-wakeup-index.md',
        'memory-drilldown': 'agent-studio-skills/memory-navigation/SKILL.md',
        'update-workflow': 'agent-studio-skills/refs/capability-wakeup-index.md',
      };
      export const CAPABILITY_SKILL_IDS = {};
    `);
  });

  it('fails once F192 hardcoded mappings exceed the Tier 1 threshold', () => {
    assert.throws(
      () =>
        assertPhaseCMappingGuard(`
          export const HOW_TO_PATH_HINTS = {
            'rich-messaging': 'agent-studio-skills/rich-messaging/SKILL.md',
            'workspace-navigator': 'agent-studio-skills/workspace-navigator/SKILL.md',
            'browser-preview': 'agent-studio-skills/browser-preview/SKILL.md',
            'image-generation': 'agent-studio-skills/image-generation/SKILL.md',
            'pencil-design': 'agent-studio-skills/pencil-design/SKILL.md',
            'guide-interaction': 'agent-studio-skills/guide-interaction/SKILL.md',
            'expert-panel': 'agent-studio-skills/expert-panel/SKILL.md',
            'propose-thread': 'agent-studio-skills/thread-orchestration/SKILL.md',
            'external-runtime-sessions': 'agent-studio-skills/refs/capability-wakeup-index.md',
            'cli-diagnostics': 'agent-studio-skills/refs/capability-wakeup-index.md',
            'eval-verdict': 'agent-studio-skills/refs/capability-wakeup-index.md',
            'memory-drilldown': 'agent-studio-skills/memory-navigation/SKILL.md',
            'update-workflow': 'agent-studio-skills/refs/capability-wakeup-index.md',
            'new-capability-extra': 'agent-studio-skills/new-capability-extra/SKILL.md',
          };
          export const CAPABILITY_SKILL_IDS = {};
        `),
      /split classifier before adding non-Tier-1 capability/,
    );
  });

  it('fails closed when an F192 hardcoded mapping block is missing', () => {
    assert.throws(
      () =>
        assertPhaseCMappingGuard(`
          export const HOW_TO_PATH_HINTS = {
            'rich-messaging': 'agent-studio-skills/rich-messaging/SKILL.md',
          };
        `),
      /CAPABILITY_SKILL_IDS/,
    );

    assert.throws(
      () =>
        assertPhaseCMappingGuard(`
          export const CAPABILITY_SKILL_IDS = {
            'rich-messaging': 'rich-messaging',
          };
        `),
      /HOW_TO_PATH_HINTS/,
    );
  });
});
